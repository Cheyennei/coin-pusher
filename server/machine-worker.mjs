/**
 * 单台推币机独立 Worker 线程（由 server/cloud-arcade.mjs 启动 3 个并行实例）
 *
 * - 独立运行 1 台机的 BoardPhysics + PusherPhysics + CenterScreen（40Hz 固定步长 + 单帧 18ms 时间预算防雪崩）
 * - 独立编码超紧凑二进制帧（0x01 动态增量/全量、0x02 币槽、0x03 收币筐），通过 Transferable 零拷贝发给主线程广播
 * - 彻底把物理计算与主线程 WebSocket I/O 隔离，充分利用多核 CPU（2核/4核自动扩展）
 */

if (typeof globalThis.window === 'undefined') globalThis.window = {};
if (typeof globalThis.Image === 'undefined') {
  globalThis.Image = class {
    set src(_) {}
    decode() { return Promise.resolve(); }
  };
}
if (typeof globalThis.document === 'undefined') {
  const noop = () => {};
  const grad = () => ({ addColorStop: noop });
  const fakeCtx = new Proxy({}, {
    get: (_t, prop) => (prop === 'createLinearGradient' || prop === 'createRadialGradient' ? grad : noop),
  });
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => fakeCtx }),
  };
}

import { parentPort, workerData } from 'node:worker_threads';

const {
  SYMBOLS,
  MAGICIAN_INDEX,
  POOL_MAX,
  machineX,
} = await import('../js/config.js');
const { audio } = await import('../js/audio.js');
const { EffectsLayer, BoardPhysics, PusherPhysics } = await import('../js/physics.js');
const { CenterScreen } = await import('../js/screen.js');

const JP_KEYS = ['JP1', 'JP2', 'JP3', 'ALL'];
const JP_BASE = { JP1: 500, JP2: 1000, JP3: 3000, ALL: 3500 };

const r10 = (v) => Math.round((v || 0) * 10);
const r100 = (v) => Math.round((v || 0) * 100);
const r1000 = (v) => Math.round((v || 0) * 1000);
const clampI16 = (v) => Math.max(-32768, Math.min(32767, Math.round(v || 0)));

const unitIndex = workerData.index;
let occupantId = null;
let unitRef = null;

// 挂钩 audio，将本 Worker 内触发的音效转为云端事件
const SFX_MAP = {
  playDrop: 'drop',
  playPayoutEject: 'payout',
  playBonusSpin: 'spin',
  playHoleScore: 'score',
  playWin: 'win',
  playJackpot: 'jackpot',
  playMaryOut: 'mary_out',
  playCoinCollected: 'collect',
  playReelStop: 'reel_stop',
  playMaryTick: 'mary_tick',
};
for (const [method, sfxName] of Object.entries(SFX_MAP)) {
  audio[method] = (...args) => {
    if (unitRef) unitRef.pushSfx(sfxName, args[0]);
  };
}
audio.playPegHit = () => {};
audio.playCoinClink = () => {};
audio.playReelTick = () => {};
audio.playStackAdd = (lv) => {
  if (unitRef) unitRef.pushSfx('stack_add', lv);
};

class WorkerMachineUnit {
  constructor(index) {
    this.index = index;
    this.x = machineX(index);

    this.totalInserted = 0;
    this.totalCollected = 0;
    this.totalRewarded = 0;
    this.totalSideLost = 0;
    this.spinQueue = 0;
    this.pools = SYMBOLS.map((s) => s.initPool);
    this.jackpots = { JP1: 535, JP2: 1022, JP3: 3270, ALL: 3659 };

    this.nextCid = 1;
    this.basketRevision = 0;
    this.lastSentTrayRev = -1;
    this.lastSentBasketRev = -1;
    this.lastSentMetaHash = '';
    this.lastSentSpinKey = '';
    this.lastActivityAt = Date.now();
    this.dirtyDynamic = true;
    this.events = [];
    this.announcements = [];
    this.lastSfxAt = new Map();
    this.lastSentPc = new Map();

    this.effects = new EffectsLayer();
    this.effects.burst = (x, y, color = '#ffd452', count = 14) => {
      this.events.push({ t: 'fx', k: 'b', x: r10(x), y: r10(y), c: color, n: count });
    };
    this.effects.floatText = (x, y, text, color = '#ffd452', size = 16) => {
      this.events.push({ t: 'fx', k: 't', x: r10(x), y: r10(y), s: text, c: color, z: size });
    };

    this.pusher = new PusherPhysics({
      onCoinCollected: (n) => {
        this.totalCollected += n;
        this.touch();
      },
      onCoinLostSide: (n) => {
        this.totalSideLost += n;
      },
      onOutletJam: (jam) => {
        this.pushToast(jam
          ? '⛔ 出币口被币堆堵住了！把币收进收币筐腾出空间'
          : '✅ 币堆已降下，出币口恢复出币');
      },
    });
    for (const c of this.pusher.coins) {
      const id = this._ensureCid(c);
      this.lastSentPc.set(id, { x: r10(c.x), y: r10(c.y), z: r10(c.z), e: 0 });
    }
    this.lastSentTrayRev = this.pusher.trayRevision;
    this.lastSentBasketRev = this.basketRevision;

    this.screen = new CenterScreen({
      onAwardPrize: (amount, title) => {
        const amt = Math.round(amount);
        this.totalRewarded += amt;
        this.board.queuePayout(amt);
        this.pushToast(`🎉 ${title}！+${amt} 奖励币正从右上轨道吐出`);
        if (amt >= 30 || /JP|ALL|小玛丽|叠叠乐/.test(title)) {
          const who = occupantId !== null ? `游客 ${occupantId}` : '玩家';
          this.announcements.push({
            text: `🎉 ${who} 在 ${this.index + 1} 号机爆出「${title}」（+${amt} 币）！`,
            unit: this.index,
          });
        }
        this.touch();
      },
      onResetJackpot: (jpKey) => {
        this.jackpots[jpKey] = JP_BASE[jpKey] || 500;
      },
      onModeChange: (mode) => {
        this.board.allHolesActive = (mode === 'stacker');
        if (mode === 'mary' || mode === 'stacker') {
          const who = occupantId !== null ? `游客 ${occupantId}` : '玩家';
          this.announcements.push({
            text: `🎰 ${who} 在 ${this.index + 1} 号机触发了「${mode === 'mary' ? '小玛丽' : '叠叠乐'}」小游戏！`,
            unit: this.index,
          });
        }
        this.touch();
      },
      onToast: (msg) => this.pushToast(msg),
    });

    this.board = new BoardPhysics(this.effects, {
      onBonusSpin: () => {
        this.spinQueue++;
        this.touch();
      },
      onEnterHole: (holeIdx, isLit, coin, hx, hy, isOutTriggered = false, duringReward = false) => {
        this.pusher.dropCoinFromTop(coin.x, coin.isFreeStacker ? 'silver' : 'gold', coin.vx);

        if (this.screen.mode === 'stacker' && coin.isFreeStacker) {
          this.effects.burst(hx, hy, '#38f2ff', 14);
          this.effects.floatText(hx, hy - 14, `${SYMBOLS[holeIdx].name} 叠+1层`, '#67e8f9', 14);
          this.screen.onStackerHoleLand(holeIdx, this.pools);
        } else if (!duringReward && !coin.isRewardCoin && isLit) {
          if (isOutTriggered) {
            this.pools[holeIdx] = 0;
            this.effects.burst(hx, hy, '#f43f5e', 18);
            this.effects.floatText(hx, hy - 14, `${SYMBOLS[holeIdx].name} OUT清零!`, '#fb7185', 15);
            this.pushToast(`⚠️ 命中 OUT 预警图案「${SYMBOLS[holeIdx].name}」，累积分数已清零！`);
            this.pushSfx('mary_out');
          } else if (this.pools[holeIdx] < POOL_MAX) {
            this.pools[holeIdx] = Math.min(POOL_MAX, this.pools[holeIdx] + 1);
            this.effects.burst(hx, hy, '#fde047', 10);
            this.effects.floatText(hx, hy - 12, `${SYMBOLS[holeIdx].name}+1`, '#fef08a', 14);
            this.pushSfx('score');
          } else {
            this.effects.floatText(hx, hy - 12, 'MAX 100', '#fb7185', 13);
          }
        }
        this.touch();
      },
    });
  }

  _ensureCid(coin) {
    if (!coin._cid) {
      let id = this.nextCid++;
      if (this.nextCid > 65500) this.nextCid = 1;
      coin._cid = id;
    }
    return coin._cid;
  }

  touch() {
    this.lastActivityAt = Date.now();
    this.dirtyDynamic = true;
  }

  pushToast(text) {
    this.events.push({ t: 'toast', s: text });
  }

  pushSfx(name, arg) {
    const now = Date.now();
    const minGap = name === 'payout' || name === 'collect' ? 75 : 40;
    if (now - (this.lastSfxAt.get(name) || 0) < minGap) return;
    this.lastSfxAt.set(name, now);
    this.events.push(arg !== undefined ? { t: 'sfx', n: name, a: arg } : { t: 'sfx', n: name });
  }

  get rewardActive() {
    return this.board.isRewardPayoutBusy() || this.screen.isInRewardSequence || this.screen.mode !== 'slot';
  }

  get hasPendingPlay() {
    const { board, pusher } = this;
    return this.spinQueue > 0 || this.screen.spinning || this.rewardActive ||
      board.feedQueue.length > 0 || board.coins.length > 0 || pusher.landingQueue.length > 0 ||
      pusher.intakeCoins.length > 0 || pusher.fallingCoins.length > 0 ||
      pusher.pickupCoins.length > 0 || (pusher.dispenserQueue > 0 && !pusher.outletJammed);
  }

  isAwake(nowMs) {
    return occupantId !== null || this.hasPendingPlay || (nowMs - this.lastActivityAt < 10000);
  }

  accrueJackpot() {
    const key = JP_KEYS[Math.floor(Math.random() * JP_KEYS.length)];
    this.jackpots[key] += 0.5 + (Math.random() * 2 - 1) * 0.2;
  }

  step(dt) {
    const rewardActive = this.rewardActive;
    this.board.update(dt, rewardActive, false);
    this.screen.update(dt, this.pools, this.jackpots, this.board.payoutQueue);
    if (this.spinQueue > 0 && !rewardActive && this.screen.startSpin()) {
      this.spinQueue--;
    }
    this.pusher.update(dt, true);
    this.dirtyDynamic = true;
  }

  handleCommand(action, payload = {}) {
    this.touch();
    if (action === 'drop') {
      if (this.screen.mode === 'stacker') {
        if (this.screen.consumeStackerCoin()) {
          this.board.spawnCoin('stacker');
        }
        return;
      }
      if (this.pusher.trayCount <= 0) {
        this.pushToast('硬币槽已空！点击左下角「+100 补币」补充硬币槽');
        return;
      }
      this.pusher.takeCoinFromTray();
      this.totalInserted++;
      this.accrueJackpot();
      this.board.spawnCoin('normal');
      return;
    }

    if (action === 'wiper') {
      const locked = this.board.toggleWiperLock();
      this.pushToast(locked ? '🔒 雨刷已固定在当前角度' : '↔ 雨刷已恢复左右摇摆');
      return;
    }

    if (action === 'refill') {
      if (this.pusher.trayCount > 1500) {
        this.pushToast('币槽已经堆满了，没法再补币');
        return;
      }
      this.pusher.seedInitialTrayCoins(100);
      this.pushToast('🪙 已向硬币槽补充 100 枚代币！');
      this.pushSfx('win');
      return;
    }

    if (action === 'collect') {
      const count = Math.max(1, Math.min(10, Number(payload.count) || 3));
      const moved = this.pusher.collectTrayToBasket(count);
      if (moved > 0) {
        this.basketRevision++;
        this.pushSfx('collect');
      }
      return;
    }

    if (action === 'reset_stats') {
      this.totalInserted = 0;
      this.totalCollected = 0;
      this.totalRewarded = 0;
      this.totalSideLost = 0;
      this.pushToast('📊 后台运营统计已清零');
      return;
    }

    if (action === 'debug') {
      this.handleDebug(payload.act);
    }
  }

  handleDebug(act) {
    if (act === 'boost-pools') {
      for (let i = 0; i < 8; i++) this.pools[i] = Math.min(POOL_MAX, this.pools[i] + 20);
      this.pushToast('✨ 全部 8 个图案池 +20（上限100）');
      this.pushSfx('score');
      return;
    }
    if (act === 'out-warn') {
      let bestIdx = 0;
      for (let i = 1; i < 8; i++) if (this.pools[i] > this.pools[bestIdx]) bestIdx = i;
      this.board.triggerDebugOutWarning(bestIdx);
      this.pushToast(`⚠️ 「${SYMBOLS[bestIdx].name}」已亮满30次进入右侧 OUT 框！若硬币穿过该亮灯图案将被清零`);
      return;
    }
    if (this.screen.mode !== 'slot') {
      this.pushToast('当前正在小游戏中，请等待本轮结算');
      return;
    }
    if (act === 'spin') {
      this.spinQueue++;
      return;
    }
    const forced = {
      'win-line':  [0, 0, 0, 2, 4, 6, 3, 5, 7],
      'win-diag':  [3, 2, 5, 6, 3, 7, 4, 0, 3],
      'win-multi': [4, 1, 6, 6, 6, 6, 6, 6, 6],
      'jp1':       [0, 2, 3, MAGICIAN_INDEX, MAGICIAN_INDEX, MAGICIAN_INDEX, 4, 5, 6],
      'jp2':       [MAGICIAN_INDEX, MAGICIAN_INDEX, MAGICIAN_INDEX, 2, 4, 5, 6, 7, 0],
      'jp3':       [2, 3, 4, 5, 6, 7, MAGICIAN_INDEX, MAGICIAN_INDEX, MAGICIAN_INDEX],
      'mary':      [MAGICIAN_INDEX, 2, 3, 4, MAGICIAN_INDEX, 5, 6, 7, MAGICIAN_INDEX],
      'stacker':   [2, 3, MAGICIAN_INDEX, 4, MAGICIAN_INDEX, 5, MAGICIAN_INDEX, 6, 7],
    }[act];
    if (forced) {
      if (this.board.payoutQueue > 0 || this.screen.isInRewardSequence) {
        this.pushToast('上一轮奖励流程尚未结束，结束后才能开始下一次抽奖');
        return;
      }
      if (!this.screen.startSpin(forced)) {
        this.pushToast('滚轮正在旋转中，请稍候');
      }
    }
  }

  drainBasket() {
    const count = this.pusher.basketCoins.length;
    if (count > 0) {
      this.pusher.basketCoins.length = 0;
      this.basketRevision++;
      this.touch();
    }
    return count;
  }

  encodeBinaryFrame(fullCoins = false) {
    const b = this.board;
    const p = this.pusher;
    const pcList = [];
    const removedIds = [];

    if (fullCoins) {
      for (const c of p.coins) {
        this._ensureCid(c);
        pcList.push(c);
      }
    } else {
      const alive = new Set();
      for (const c of p.coins) {
        const id = this._ensureCid(c);
        alive.add(id);
        const qx = r10(c.x), qy = r10(c.y), qz = r10(c.z);
        const qe = Math.min(255, Math.max(0, Math.round((c.entryHeight || 0) / 2)));
        const prev = this.lastSentPc.get(id);
        if (!prev || Math.abs(qx - prev.x) >= 5 || Math.abs(qy - prev.y) >= 5 || Math.abs(qz - prev.z) >= 4 || qe !== prev.e) {
          pcList.push(c);
          this.lastSentPc.set(id, { x: qx, y: qy, z: qz, e: qe });
        }
      }
      for (const id of this.lastSentPc.keys()) {
        if (!alive.has(id)) {
          removedIds.push(id);
          this.lastSentPc.delete(id);
        }
      }
    }

    const bc = b.coins;
    const ic = p.intakeCoins;
    const fc = p.fallingCoins;
    const uc = p.pickupCoins;

    const totalBytes =
      18 +
      2 + bc.length * 10 +
      2 + pcList.length * 12 +
      2 + removedIds.length * 2 +
      2 + ic.length * 12 +
      2 + fc.length * 12 +
      2 + uc.length * 12;

    // 使用独立 ArrayBuffer 以便直接 Transferable 零拷贝发往主线程
    const ab = new ArrayBuffer(totalBytes);
    const buf = Buffer.from(ab);
    let o = 0;
    buf[o++] = 0x01;
    buf[o++] = this.index;
    buf[o++] = fullCoins ? 1 : 0;
    buf[o++] = b.wiperLocked ? 1 : 0;

    buf.writeInt16LE(clampI16(r1000(b.wiperAngle)), o); o += 2;
    buf.writeInt16LE(clampI16(r10(b.spinX)), o); o += 2;
    buf.writeInt16LE(clampI16(r100(b.spinFlash)), o); o += 2;
    buf.writeInt16LE(clampI16(r100(b.ledPhase % 62.83)), o); o += 2;
    buf.writeInt16LE(clampI16(r10(p.pusherY)), o); o += 2;
    buf.writeInt16LE(clampI16(r100(p.pusherTime % 300)), o); o += 2;
    buf.writeUInt16LE(p.trayCount, o); o += 2;

    buf.writeUInt16LE(bc.length, o); o += 2;
    for (const c of bc) {
      const bid = ((c.id + 1) & 0xffff) || 1;
      buf.writeUInt16LE(bid, o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.x)), o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.y)), o); o += 2;
      buf.writeInt16LE(clampI16(r100(c.rot)), o); o += 2;
      buf[o++] = c.isFreeStacker ? 1 : 0;
      buf[o++] = 0;
    }

    buf.writeUInt16LE(pcList.length, o); o += 2;
    for (const c of pcList) {
      buf.writeUInt16LE(c._cid, o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.x)), o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.y)), o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.z)), o); o += 2;
      buf.writeInt16LE(clampI16(r100(c.rot)), o); o += 2;
      buf[o++] = Math.min(255, Math.max(0, Math.round((c.entryHeight || 0) / 2)));
      const clr = Math.min(127, Math.max(0, Math.round((c.clearance || 0) * 3)));
      buf[o++] = (clr << 1) | (c.tint === 'silver' ? 1 : 0);
    }

    buf.writeUInt16LE(removedIds.length, o); o += 2;
    for (const id of removedIds) {
      buf.writeUInt16LE(id, o); o += 2;
    }

    buf.writeUInt16LE(ic.length, o); o += 2;
    for (const c of ic) {
      buf.writeUInt16LE(this._ensureCid(c), o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.x)), o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.y)), o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.z)), o); o += 2;
      buf.writeInt16LE(clampI16(r100(c.tiltX)), o); o += 2;
      buf[o++] = c.tint === 'silver' ? 1 : 0;
      buf[o++] = Math.round(((c.rot || 0) % 6.283 + 6.283) % 6.283 * 40);
    }

    buf.writeUInt16LE(fc.length, o); o += 2;
    for (const c of fc) {
      buf.writeUInt16LE(this._ensureCid(c), o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.x)), o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.y)), o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.z)), o); o += 2;
      buf.writeInt16LE(clampI16(r100(c.tiltX)), o); o += 2;
      buf[o++] = c.tint === 'silver' ? 1 : 0;
      buf[o++] = Math.round(((c.rot || 0) % 6.283 + 6.283) % 6.283 * 40);
    }

    buf.writeUInt16LE(uc.length, o); o += 2;
    for (const c of uc) {
      buf.writeUInt16LE(this._ensureCid(c), o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.x)), o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.y)), o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.z)), o); o += 2;
      buf.writeInt16LE(clampI16(r100(c.t)), o); o += 2;
      buf[o++] = c.tint === 'silver' ? 1 : 0;
      buf[o++] = Math.round(((c.rot || 0) % 6.283 + 6.283) % 6.283 * 40);
    }

    return ab;
  }

  encodeStaticBinary(kind) {
    const isTray = kind === 'tray';
    const list = isTray ? this.pusher.trayCoins : this.pusher.basketCoins;
    const rev = isTray ? this.pusher.trayRevision : this.basketRevision;
    const ab = new ArrayBuffer(8 + list.length * 8);
    const buf = Buffer.from(ab);
    let o = 0;
    buf[o++] = isTray ? 0x02 : 0x03;
    buf[o++] = this.index;
    buf.writeUInt32LE(rev >>> 0, o); o += 4;
    buf.writeUInt16LE(list.length, o); o += 2;
    for (const c of list) {
      buf.writeInt16LE(clampI16(r10(c.x)), o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.y)), o); o += 2;
      buf.writeInt16LE(clampI16(r10(c.z)), o); o += 2;
      buf[o++] = Math.round(((c.rot || 0) % 6.283 + 6.283) % 6.283 * 40);
      buf[o++] = c.tint === 'silver' ? 1 : 0;
    }
    return ab;
  }

  packMeta(forceFull = false) {
    const b = this.board;
    const p = this.pusher;
    const sc = this.screen;
    const spinKey = sc.spinning ? sc.reelTarget.join(',') + ':' + sc.grid.join(',') : '';
    const includeStrips = forceFull || (sc.spinning && spinKey !== this.lastSentSpinKey);
    if (includeStrips) this.lastSentSpinKey = spinKey;

    return {
      pools: this.pools,
      jp: [
        Math.floor(this.jackpots.JP1),
        Math.floor(this.jackpots.JP2),
        Math.floor(this.jackpots.JP3),
        Math.floor(this.jackpots.ALL),
      ],
      st: [
        this.totalInserted, this.totalCollected, this.totalRewarded, this.totalSideLost,
        this.spinQueue, b.payoutQueue, p.dispenserQueue, p.outletJammed ? 1 : 0,
        this.rewardActive ? 1 : 0,
      ],
      bd: {
        lit: b.litSlots,
        all: b.allHolesActive ? 1 : 0,
        out: b.currentOutSymbols,
        hf: b.holeFlash.map((v) => r100(v)),
      },
      sc: {
        m: sc.mode,
        g: sc.grid,
        dg: sc.displayGrid,
        sp: sc.spinning ? 1 : 0,
        se: r100(sc.spinElapsed),
        cs: sc.colStopped.map((v) => (v ? 1 : 0)),
        rp: sc.reelPos.map((v) => r100(v)),
        rt: sc.reelTarget,
        rb: sc.reelBounce.map((v) => r100(v)),
        rs: includeStrips ? sc.reelStrips : null,
        lw: sc.lastWinAmount,
        wl: sc.winningLines.map((w) => ({
          line: w.line, symIdx: w.symIdx, prize: w.prize, title: w.title,
        })),
        pr: sc.pendingReward ? 1 : 0,
        bn: sc.banner,
        mr: sc.mode === 'mary' ? sc.mary : null,
        sk: sc.mode === 'stacker' ? sc.stacker : null,
        at: r100(sc.animTime),
      },
    };
  }

  emitDelta() {
    const transfers = [];
    let dynAb = null;
    let trayAb = null;
    let basketAb = null;

    if (this.dirtyDynamic) {
      this.dirtyDynamic = false;
      dynAb = this.encodeBinaryFrame(false);
      transfers.push(dynAb);
    }
    if (this.pusher.trayRevision !== this.lastSentTrayRev) {
      this.lastSentTrayRev = this.pusher.trayRevision;
      trayAb = this.encodeStaticBinary('tray');
      transfers.push(trayAb);
    }
    if (this.basketRevision !== this.lastSentBasketRev) {
      this.lastSentBasketRev = this.basketRevision;
      basketAb = this.encodeStaticBinary('basket');
      transfers.push(basketAb);
    }

    let meta = null;
    const candidateMeta = this.packMeta(false);
    const metaHash = JSON.stringify(candidateMeta);
    if (metaHash !== this.lastSentMetaHash) {
      this.lastSentMetaHash = metaHash;
      meta = candidateMeta;
    }

    const ev = this.events.length ? this.events.splice(0) : null;
    const ann = this.announcements.length ? this.announcements.splice(0) : null;

    if (!dynAb && !trayAb && !basketAb && !meta && !ev && !ann) return;

    parentPort.postMessage({
      type: 'delta',
      i: this.index,
      dynAb,
      trayAb,
      basketAb,
      meta,
      ev,
      ann,
      trayCount: this.pusher.trayCount,
      totalInserted: this.totalInserted,
      coinCount: this.pusher.coins.length,
    }, transfers);
  }

  emitFull(targetToken = null) {
    const dynAb = this.encodeBinaryFrame(true);
    const trayAb = this.encodeStaticBinary('tray');
    const basketAb = this.encodeStaticBinary('basket');
    const meta = this.packMeta(true);
    parentPort.postMessage({
      type: 'full',
      i: this.index,
      targetToken,
      dynAb,
      trayAb,
      basketAb,
      meta,
      trayCount: this.pusher.trayCount,
      totalInserted: this.totalInserted,
      coinCount: this.pusher.coins.length,
    }, [dynAb, trayAb, basketAb]);
  }
}

const unit = new WorkerMachineUnit(unitIndex);
unitRef = unit;

// 初始化完成：立刻推送全量快照给主线程缓存
unit.emitFull(null);

// 40Hz 独立物理循环 + 单次 18ms 时间预算保护（彻底杜绝追帧死亡螺旋）
let lastPhysicsAt = Date.now();
let acc = 0;
const STEP = 1 / 40;
const physicsTimer = setInterval(() => {
  const now = Date.now();
  if (!unit.isAwake(now)) {
    lastPhysicsAt = now;
    acc = 0;
    return;
  }
  const dt = Math.min(0.08, Math.max(0, (now - lastPhysicsAt) / 1000));
  lastPhysicsAt = now;
  acc += dt;
  const start = performance.now();
  let steps = 0;
  while (acc >= STEP && steps < 2) {
    unit.step(STEP);
    acc -= STEP;
    steps++;
    if (performance.now() - start >= 18) {
      // 超出单帧预算时丢弃多余积压，优先把控制权交回事件循环确保消息与广播零阻塞
      acc = 0;
      break;
    }
  }
}, 24);

// 15Hz 增量编码并零拷贝回传主线程
const emitTimer = setInterval(() => {
  unit.emitDelta();
}, 66);

parentPort.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'cmd') {
    unit.handleCommand(msg.action, msg.payload || {});
    unit.emitDelta();
  } else if (msg.type === 'occupant') {
    occupantId = msg.id;
    if (occupantId !== null) unit.touch();
  } else if (msg.type === 'full_request') {
    unit.emitFull(msg.targetToken || null);
  } else if (msg.type === 'drain_basket') {
    const count = unit.drainBasket();
    parentPort.postMessage({ type: 'basket_drained', i: unit.index, reqId: msg.reqId, count });
    unit.emitDelta();
  } else if (msg.type === 'step_fast') {
    // 仅供自动化测试快进使用
    const frames = Math.min(600, Math.max(1, Number(msg.frames) || 1));
    const dt = Number(msg.dt) || STEP;
    const t0 = performance.now();
    for (let k = 0; k < frames; k++) unit.step(dt);
    const ms = performance.now() - t0;
    unit.emitDelta();
    parentPort.postMessage({ type: 'step_fast_done', i: unit.index, reqId: msg.reqId, ms });
  } else if (msg.type === 'shutdown') {
    clearInterval(physicsTimer);
    clearInterval(emitTimer);
    process.exit(0);
  }
});
