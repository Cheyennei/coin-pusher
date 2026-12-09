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
import { JackpotBank } from './jackpot-bank.mjs';
import { importMachineSeed, readMachineState, restoreMachineState, saveMachineState } from './machine-state.mjs';
import { jackpotContribution } from '../js/jackpots.js';
import { isFoodPusher } from '../js/service-layout.js';
import { FoodWheel } from '../js/food-wheel.js';

const {
  SYMBOLS,
  MAGICIAN_INDEX,
  POOL_MAX,
  machineX,
  machineShouldRun,
} = await import('../js/config.js');
const { audio } = await import('../js/audio.js');
const { EffectsLayer, BoardPhysics, PusherPhysics } = await import('../js/physics.js');
const { CenterScreen } = await import('../js/screen.js');

const r10 = (v) => Math.round((v || 0) * 10);
const r100 = (v) => Math.round((v || 0) * 100);
const r1000 = (v) => Math.round((v || 0) * 1000);
const clampI16 = (v) => Math.max(-32768, Math.min(32767, Math.round(v || 0)));

// A signed byte per quaternion component, appended after the legacy sections.
function packedRotation(c) {
  const q = c.q;
  const half = c.rot / 2;
  const x = q?.x ?? 0, y = q?.y ?? Math.sin(half);
  const z = q?.z ?? 0, w = q?.w ?? Math.cos(half);
  const scale = w < 0 ? -127 : 127;
  return ((Math.round(x*scale) & 255) | ((Math.round(y*scale) & 255) << 8) |
    ((Math.round(z*scale) & 255) << 16) | (Math.round(w*scale) << 24));
}

const unitIndex = workerData.index;
let occupantId = null;
let occupantPlayId = null;
let occupantWalletAssets = null;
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
    this.food=isFoodPusher(index) ? new FoodWheel() : null;

    const totals = workerData.totals;
    this.totalInserted = (totals?.tray ?? 0) + (totals?.carried ?? 0);
    this.totalCollected = totals?.front ?? 0;
    this.totalRewarded = totals?.awarded ?? 0;
    this.totalSideLost = totals?.side ?? 0;
    this.queuedSpins = Array(workerData.spins ?? 0).fill(null);
    this.restoredGrid = workerData.reel ?? null;
    this.waitingForResume = this.spinQueue > 0;
    this.spinPlayId = null;
    this.pools = SYMBOLS.map((s) => s.initPool);
    this.jackpots = new JackpotBank({ buffer: workerData.jackpots });
    this.records = [];

    this.nextCid = 1;
    this.lastSentTrayRev = -1;
    this.lastSentMetaHash = '';
    this.lastSentSpinKey = '';
    this.lastDropAt = -Infinity;
    this.dirtyDynamic = true;
    this.dirtyState = true;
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
      onFrontFall: count => this.pushSfx('front_fall',count),
      onDeckContact: () => this.pushSfx('deck_contact'),
      onCoinCollected: (n) => {
        this.totalCollected += n;
        this.record('front', n);
        this.touch();
      },
      onCoinLostSide: (n) => {
        this.totalSideLost += n;
        this.record('side', n);
      },
      onOutletJam: (jam) => {
        this.pushToast(jam
          ? '⛔ 出币口被币堆堵住了！把槽里的币收到随身腾出空间'
          : '✅ 币堆已降下，出币口恢复出币');
      },
    }, workerData.trayCoins ?? 0);
    this.screen = new CenterScreen({
      onAwardPrize: (amount, title, parts) => {
        const amt = Math.round(amount);
        this.record('reward', amt, this.spinPlayId, { title, parts });
        if (!amt) return;
        this.totalRewarded += amt;
        this.board.queuePayout(amt);
        this.pushToast(`🎉 ${title}！+${amt} 奖励币正从右上轨道吐出`);
        if (amt >= 30 || /JP|ALL|小玛丽|叠叠乐/.test(title)) {
          this.announcements.push({
            text: `🎉 ${this.index + 1} 号机爆出「${title}」（+${amt} 币）！`,
            unit: this.index,
          });
        }
        this.touch();
      },
      getJackpots: () => this.jackpots.snapshot().map((cents) => cents / 100),
      getPlayerAssets: () => (occupantWalletAssets === null ? null : occupantWalletAssets + this.pusher.trayCount),
      claimJackpot: key => {
        const prize = this.jackpots.claim(key);
        this.record('jackpot', prize, this.spinPlayId);
        return prize;
      },
      onModeChange: (mode) => {
        this.board.allHolesActive = (mode === 'stacker');
        if (mode === 'mary' || mode === 'stacker') {
          const title = mode === 'mary' ? '触发小玛丽' : '触发叠叠乐';
          this.record('bonus', 0, this.spinPlayId, { title });
          this.announcements.push({
            text: `🎰 ${this.index + 1} 号机${title}！`,
            unit: this.index,
          });
        }
        this.touch();
      },
      onToast: (msg) => this.pushToast(msg),
    });

    this.board = new BoardPhysics(this.effects, {
      onBonusSpin: coin => {
        this.queuedSpins.push(coin.playId);
        this.touch();
      },
      onEnterHole: (holeIdx, isLit, coin, hx, hy, isOutTriggered = false, duringReward = false) => {
        if(this.food && coin.foodBall) {
          const {reward,amount,started}=this.food.settle(holeIdx,coin.foodBonus);
          const title=reward.kind==='star' && amount ? '集满30星' : reward.name;
          if(amount) {
            this.totalRewarded+=amount;
            this.record('reward',amount,coin.playId,{title});
          }
          if(started) this.record('bonus',0,coin.playId,{title:'欢乐小厨房'});
          this.effects.floatText(hx,hy-12,started?'欢乐小厨房！':amount?`+${amount} 币`:`${title} +1`,'#ffd19e',16);
          this.pushSfx(amount?'win':'score');
          this.touch();
          return;
        }
        this.pusher.dropCoinFromTop(coin.x, coin.isFreeStacker ? 'silver' : 'gold', coin.vx, coin.vy, coin.rot);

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
    }, Boolean(this.food));
    const saved = readMachineState(workerData.stateFile);
    if (saved) restoreMachineState(this, saved);
    else if (workerData.legacy) importMachineSeed(this, workerData.legacy);

    for (const c of this.pusher.coins) {
      const id = this._ensureCid(c);
      this.lastSentPc.set(id, { x: r10(c.x), y: r10(c.y), z: r10(c.z), e: 0 });
    }
    this.lastSentTrayRev = this.pusher.trayRevision;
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
    this.dirtyDynamic = true;
    this.dirtyState = true;
  }

  saveState(force = false) {
    if (!workerData.stateFile || (!force && !this.dirtyState)) return;
    saveMachineState(workerData.stateFile, this);
    this.dirtyState = false;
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
    return Boolean(this.food?.pending) || (this.spinQueue > 0 && !this.waitingForResume) || this.screen.spinning || this.rewardActive ||
      board.feedQueue.length > 0 || board.coins.length > 0 || pusher.landingQueue.length > 0 ||
      pusher.frontFallCount > 0 || pusher.intakeCoins.length > 0 || pusher.fallingCoins.length > 0 ||
      pusher.coins.some(c => c.z < -pusher.H || c.entryHeight > 0) ||
      pusher.pickupCoins.length > 0 || (pusher.dispenserQueue > 0 && !pusher.outletJammed);
  }

  isAwake(nowMs) {
    return machineShouldRun(this.hasPendingPlay, occupantId !== null, this.lastDropAt, nowMs);
  }

  get spinQueue() {
    return this.queuedSpins.length + Number(this.restoredGrid !== null);
  }

  record(type, amount, id = null, details = {}) {
    this.records.push({ type, amount, id, ...details });
  }

  accrueJackpot() {
    const { index, cents } = jackpotContribution();
    this.jackpots.add(index, cents);
  }

  startSpin(playId, forcedGrid = null) {
    if (!this.screen.startSpin(forcedGrid)) return false;
    this.spinPlayId = playId;
    this.record('spins', 1, playId);
    return true;
  }

  step(dt) {
    const rewardActive = this.rewardActive;
    this.board.update(dt, rewardActive, false);
    this.food?.update(dt,()=>{
      if (!this.pusher.tryReleaseFoodReward()) return false;
      audio.playPayoutEject();
      return true;
    });
    this.screen.update(dt, this.pools, null, this.board.remainingRewardCoins());
    if (this.spinQueue > 0 && !this.waitingForResume && !rewardActive &&
        this.startSpin(this.restoredGrid ? null : this.queuedSpins[0], this.restoredGrid)) {
      if (this.restoredGrid) this.restoredGrid = null;
      else this.queuedSpins.shift();
    }
    this.pusher.update(dt, true);
    this.touch();
  }

  handleCommand(action, payload = {}) {
    this.touch();
    if (action === 'wiper') {
      const locked = this.board.toggleWiperLock();
      this.pushToast(locked ? '🔒 雨刷已固定在当前角度' : '↔ 雨刷已恢复左右摇摆');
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
      this.pushToast(`⚠️ 「${SYMBOLS[bestIdx].name}」进入 OUT 预警，红灯后新投的普通币命中才清零`);
      return;
    }
    if (this.screen.mode !== 'slot') {
      this.pushToast('当前正在小游戏中，请等待本轮结算');
      return;
    }
    if (act === 'spin') {
      this.queuedSpins.push(occupantPlayId);
      return;
    }
    const forced = {
      'win-line':  [0, 0, 0, 2, 4, 6, 3, 5, 7],
      'win-diag':  [3, 2, 5, 6, 3, 7, 4, 0, 3],
      'win-multi': [4, 1, 6, 6, 6, 6, 6, 6, 6],
      'all':       Array(9).fill(0),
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
      if (!this.startSpin(occupantPlayId, forced)) {
        this.pushToast('滚轮正在旋转中，请稍候');
      }
    }
  }

  coinAction(action, reserved, playId) {
    this.touch();
    if (action === 'drop') {
      if(this.food?.inMini && !this.food.free) return {spentCarried:false};
      if(this.food?.free>0) {
        this.lastDropAt=Date.now();
        this.food.launch(true);
        this.board.spawnCoin('food-free',playId);
        this.record('free',1,playId);
        return {spentCarried:false};
      }
      if (this.screen.mode === 'stacker') {
        if (this.screen.consumeStackerCoin()) {
          this.lastDropAt = Date.now();
          this.board.spawnCoin('stacker', playId);
          this.record('free', 1, playId);
        }
        return { spentCarried: false };
      }
      if (!reserved && !this.pusher.takeCoinFromTray()) return { needsCarried: true };
      this.lastDropAt = Date.now();
      this.totalInserted++;
      this.accrueJackpot();
      this.food?.launch();
      this.board.spawnCoin(this.food ? 'food' : 'normal',playId);
      this.record(reserved ? 'carried' : 'tray', 1, playId);
      return { spentCarried: Boolean(reserved) };
    }
    const amount = this.pusher.takeCoinsFromTray(reserved);
    if (amount) {
      this.pushSfx('collect');
    }
    return { amount };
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
        const rotation = packedRotation(c);
        const prev = this.lastSentPc.get(id);
        if (!prev || Math.abs(qx - prev.x) >= 5 || Math.abs(qy - prev.y) >= 5 || Math.abs(qz - prev.z) >= 4 || qe !== prev.e || rotation !== prev.rotation) {
          pcList.push(c);
          this.lastSentPc.set(id, { x: qx, y: qy, z: qz, e: qe, rotation });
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
      2 + pcList.length * 16 +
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
      buf[o++] = c.foodBall ? 1 : 0;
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

    for (const c of pcList) {
      buf.writeInt32LE(packedRotation(c), o);
      o += 4;
    }
    return ab;
  }

  encodeTrayBinary() {
    const list = this.pusher.trayCoins;
    const rev = this.pusher.trayRevision;
    const ab = new ArrayBuffer(8 + list.length * 8);
    const buf = Buffer.from(ab);
    let o = 0;
    buf[o++] = 0x02;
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
      ...(this.food ? {food:this.food.snapshot()} : {}),
      jp: this.jackpots.display(),
      st: [
        this.totalInserted, this.totalCollected, this.totalRewarded, this.totalSideLost,
        this.spinQueue, b.payoutQueue, p.dispenserQueue, p.outletJammed ? 1 : 0,
        this.rewardActive ? 1 : 0, this.isAwake(Date.now()) ? 1 : 0,
      ],
      bd: {
        lit: b.litSlots,
        all: b.allHolesActive ? 1 : 0,
        out: b.currentOutSymbols, outPhase: b.outPhase,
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

    if (this.dirtyDynamic) {
      this.dirtyDynamic = false;
      dynAb = this.encodeBinaryFrame(false);
      transfers.push(dynAb);
    }
    if (this.pusher.trayRevision !== this.lastSentTrayRev) {
      this.lastSentTrayRev = this.pusher.trayRevision;
      trayAb = this.encodeTrayBinary();
      transfers.push(trayAb);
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
    const records = this.records.length ? this.records.splice(0) : null;

    if (!dynAb && !trayAb && !meta && !ev && !ann && !records) return;

    parentPort.postMessage({
      type: 'delta',
      i: this.index,
      dynAb,
      trayAb,
      meta,
      ev,
      ann,
      records,
      trayCount: this.pusher.trayCount,
      totalInserted: this.totalInserted,
      coinCount: this.pusher.coins.length,
    }, transfers);
  }

  emitFull(targetToken = null) {
    const dynAb = this.encodeBinaryFrame(true);
    const trayAb = this.encodeTrayBinary();
    const meta = this.packMeta(true);
    parentPort.postMessage({
      type: 'full',
      i: this.index,
      targetToken,
      dynAb,
      trayAb,
      meta,
      trayCount: this.pusher.trayCount,
      totalInserted: this.totalInserted,
      coinCount: this.pusher.coins.length,
    }, [dynAb, trayAb]);
  }
}

const unit = new WorkerMachineUnit(unitIndex);
unitRef = unit;
unit.saveState(true);

// 初始化完成：立刻推送全量快照给主线程缓存
unit.emitFull(null);

// 30Hz 独立物理循环（与云端 Rapier 30Hz 步进 1:1 对齐，避免单帧双次求解，并保留余量 acc 保证 1.0x 真实流速不慢动作）
let lastPhysicsAt = Date.now();
let acc = 0;
const STEP = 1 / 30;
const physicsTimer = setInterval(() => {
  const now = Date.now();
  if (!unit.isAwake(now)) {
    if(occupantId!==null) unit.food?.advance(Math.min(.1,Math.max(0,(now-lastPhysicsAt)/1000)));
    lastPhysicsAt = now;
    acc = 0;
    return;
  }
  const dt = Math.min(0.1, Math.max(0, (now - lastPhysicsAt) / 1000));
  lastPhysicsAt = now;
  acc = Math.min(0.12, acc + dt);
  const start = performance.now();
  let steps = 0;
  while (acc >= STEP && steps < 2) {
    unit.step(STEP);
    acc -= STEP;
    steps++;
    if (performance.now() - start >= 28) {
      // 超出单次预算时仅让出事件循环、保留 acc 余量在下一次补齐，绝不无故丢弃时间导致慢动作
      break;
    }
  }
}, 16);

// 15Hz 增量编码并零拷贝回传主线程
const emitTimer = setInterval(() => {
  unit.emitDelta();
}, 66);

const stateTimer = setInterval(() => {
  try {
    unit.saveState();
  } catch (error) {
    console.error(`Unable to save machine ${unitIndex + 1}:`, error);
  }
}, 3000);

parentPort.on('message', (msg) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'cmd') {
    unit.handleCommand(msg.action, msg.payload || {});
    unit.emitDelta();
  } else if (msg.type === 'occupant') {
    occupantId = msg.id;
    occupantPlayId = msg.playId;
    occupantWalletAssets = typeof msg.walletAssets === 'number' && Number.isFinite(msg.walletAssets)
      ? msg.walletAssets
      : null;
    if (occupantId === null) unit.lastDropAt = -Infinity;
    else if (unit.waitingForResume) {
      unit.waitingForResume = false;
      unit.touch();
    }
  } else if (msg.type === 'occupant_assets') {
    occupantWalletAssets = typeof msg.walletAssets === 'number' && Number.isFinite(msg.walletAssets)
      ? msg.walletAssets
      : null;
  } else if (msg.type === 'full_request') {
    unit.emitFull(msg.targetToken || null);
  } else if (msg.type === 'coin_action') {
    const result = unit.coinAction(msg.action, msg.reserved, msg.playId);
    parentPort.postMessage({ type: 'coin_action', reqId: msg.reqId, ...result });
    unit.emitDelta();
  } else if (msg.type === 'restore_coins') {
    unit.pusher.seedInitialTrayCoins(msg.count);
    unit.touch();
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
    clearInterval(stateTimer);
    unit.emitDelta();
    unit.saveState(true);
    parentPort.close();
  }
});
