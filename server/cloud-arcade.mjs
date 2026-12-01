/**
 * 《大魔术师 / Magic Circus》纯云端权威三连机服务端（零外部依赖原生 Node.js ESM）
 *
 * - 权威托管全部 3 台推币机的真实物理（BoardPhysics + PusherPhysics + CenterScreen）
 * - 二进制增量推币同步（只发移动/新增/移除的硬币，单帧 ~0.5~1.5KB，较全量 JSON 降幅 20~50 倍，1Mbps 带宽可丝滑支撑多人同时围观）
 * - 按需订阅分流：机台视角仅 15Hz 推送当前观看的机台动态；大厅漫游 7.5Hz 推送三连机增量；无人且空闲 10s 自动休眠 0% CPU
 *
 * 运行方式：node server/cloud-arcade.mjs --host 127.0.0.1 --port 8766
 */

// 1. Headless DOM / Canvas / Audio 轻量垫片（必须在 import 业务模块前注入）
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

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { upgradeWebSocket } from './ws-lite.mjs';

const {
  SYMBOLS,
  MAGICIAN_INDEX,
  POOL_MAX,
  MACHINE_COUNT,
  machineX,
} = await import('../js/config.js');
const { audio } = await import('../js/audio.js');
const { EffectsLayer, BoardPhysics, PusherPhysics } = await import('../js/physics.js');
const { CenterScreen } = await import('../js/screen.js');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const SEAT_X = [-1000, 0, 1000];
const SEAT_Z = 710;
const GRACE_MS = 15000;
const CAPACITY = 48;
const JP_KEYS = ['JP1', 'JP2', 'JP3', 'ALL'];
const JP_BASE = { JP1: 500, JP2: 1000, JP3: 3000, ALL: 3500 };

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

let currentAudioUnit = null;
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
    if (currentAudioUnit) currentAudioUnit.pushSfx(sfxName, args[0]);
  };
}
audio.playPegHit = () => {};
audio.playCoinClink = () => {};
audio.playReelTick = () => {};
audio.playStackAdd = (lv) => {
  if (currentAudioUnit) currentAudioUnit.pushSfx('stack_add', lv);
};

const r10 = (v) => Math.round((v || 0) * 10);
const r100 = (v) => Math.round((v || 0) * 100);
const r1000 = (v) => Math.round((v || 0) * 1000);
const clampI16 = (v) => Math.max(-32768, Math.min(32767, Math.round(v || 0)));

/**
 * 云端权威单台推币机实例
 */
class CloudMachineUnit {
  constructor(arcade, index) {
    this.arcade = arcade;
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
    this.lastSfxAt = new Map();

    // 记录上一次增量广播时每枚推盘币的压缩位置，仅广播发生明显移动或新增/移除的币（省带宽 20~50x）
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
    // 给初始预铺硬币分配稳定短 ID
    for (const c of this.pusher.coins) this._ensureCid(c);

    this.screen = new CenterScreen({
      onAwardPrize: (amount, title) => {
        const amt = Math.round(amount);
        this.totalRewarded += amt;
        this.board.queuePayout(amt);
        this.pushToast(`🎉 ${title}！+${amt} 奖励币正从右上轨道吐出`);
        if (amt >= 30 || /JP|ALL|小玛丽|叠叠乐/.test(title)) {
          const occ = this.arcade.occupantOf(this.index);
          const who = occ ? `游客 ${occ.id}` : '玩家';
          this.arcade.broadcastAnnouncement(`🎉 ${who} 在 ${this.index + 1} 号机爆出「${title}」（+${amt} 币）！`, this.index);
        }
        this.touch();
      },
      onResetJackpot: (jpKey) => {
        this.jackpots[jpKey] = JP_BASE[jpKey] || 500;
      },
      onModeChange: (mode) => {
        this.board.allHolesActive = (mode === 'stacker');
        if (mode === 'mary' || mode === 'stacker') {
          const occ = this.arcade.occupantOf(this.index);
          const who = occ ? `游客 ${occ.id}` : '玩家';
          this.arcade.broadcastAnnouncement(
            `🎰 ${who} 在 ${this.index + 1} 号机触发了「${mode === 'mary' ? '小玛丽' : '叠叠乐'}」小游戏！`,
            this.index
          );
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

  isAwake(nowMs, hasOccupant) {
    return hasOccupant || this.hasPendingPlay || (nowMs - this.lastActivityAt < 10000);
  }

  accrueJackpot() {
    const key = JP_KEYS[Math.floor(Math.random() * JP_KEYS.length)];
    this.jackpots[key] += 0.5 + (Math.random() * 2 - 1) * 0.2;
  }

  step(dt) {
    currentAudioUnit = this;
    try {
      const rewardActive = this.rewardActive;
      this.board.update(dt, rewardActive, false);
      this.screen.update(dt, this.pools, this.jackpots, this.board.payoutQueue);
      if (this.spinQueue > 0 && !rewardActive && this.screen.startSpin()) {
        this.spinQueue--;
      }
      this.pusher.update(dt, true);
      this.dirtyDynamic = true;
    } finally {
      currentAudioUnit = null;
    }
  }

  handleCommand(action, payload = {}) {
    currentAudioUnit = this;
    try {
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
    } finally {
      currentAudioUnit = null;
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

  /**
   * 编码超紧凑二进制动态帧（Little-Endian）：
   * - fullCoins = true：发送全部推盘硬币（新接入或切台时仅发 1 次）
   * - fullCoins = false：仅发送相对上次广播移动 >= 0.5 单位的硬币与移除 ID（带宽降 20~50 倍！）
   */
  encodeBinaryFrame(fullCoins = false) {
    const b = this.board;
    const p = this.pusher;

    // 计算推盘币全量或增量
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

    // 20 字节固定头 + 各数组长度字段 (12 字节) + 数据体
    const totalBytes =
      18 +
      2 + bc.length * 10 +
      2 + pcList.length * 12 +
      2 + removedIds.length * 2 +
      2 + ic.length * 12 +
      2 + fc.length * 12 +
      2 + uc.length * 12;

    const buf = Buffer.allocUnsafe(totalBytes);
    let o = 0;
    buf[o++] = 0x01; // packet type: binary machine frame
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

    // 1. 钉板币 bc (每枚 10 字节)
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

    // 2. 推盘币 pc (每枚 12 字节)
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

    // 3. 移除的推盘币 ID (每个 2 字节)
    buf.writeUInt16LE(removedIds.length, o); o += 2;
    for (const id of removedIds) {
      buf.writeUInt16LE(id, o); o += 2;
    }

    // 4. 入井币 ic (每枚 12 字节)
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

    // 5. 落槽币 fc (每枚 12 字节)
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

    // 6. 拾取币 uc (每枚 12 字节)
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

    return buf;
  }

  /** 二进制编码静态币槽或收币筐（仅在数量变化时发送，每枚仅 8 字节，较 JSON 小 4 倍） */
  encodeStaticBinary(kind) {
    const isTray = kind === 'tray';
    const list = isTray ? this.pusher.trayCoins : this.pusher.basketCoins;
    const rev = isTray ? this.pusher.trayRevision : this.basketRevision;
    const buf = Buffer.allocUnsafe(8 + list.length * 8);
    let o = 0;
    buf[o++] = isTray ? 0x02 : 0x03; // 0x02 = tray, 0x03 = basket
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
    return buf;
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

  fullMetaSnapshot() {
    return {
      i: this.index,
      meta: this.packMeta(true),
    };
  }

  buildJsonDelta() {
    const out = { i: this.index };
    let changed = false;

    const meta = this.packMeta(false);
    const metaHash = JSON.stringify(meta);
    if (metaHash !== this.lastSentMetaHash) {
      this.lastSentMetaHash = metaHash;
      out.meta = meta;
      changed = true;
    }

    if (this.events.length > 0) {
      out.ev = this.events;
      this.events = [];
      changed = true;
    }

    return changed ? out : null;
  }
}

class Guest {
  constructor(number) {
    this.token = crypto.randomBytes(24).toString('base64url');
    this.id = number;
    this.x = -545 + ((number - 1) % 4) * 340;
    this.z = 1690 + (Math.floor((number - 1) / 4) % 3) * 290;
    this.yaw = 0;
    this.seat = null;
    this.watching = null;
    this.cardCoins = 0;
    this.ws = null;
    this.instance = null;
    this.expires = 0;
    this.lastMove = Date.now();
    this.travelBudget = 180;
    // 记录该客户端已全量同步过的机台（切台时若之前被跳过增量，立即补一帧全量二进制帧！）
    this.syncedUnits = new Set();
  }

  publicState() {
    return {
      id: this.id,
      x: Math.round(this.x),
      z: Math.round(this.z),
      yaw: Math.round(this.yaw * 1000) / 1000,
      seat: this.seat,
      watching: this.watching,
      online: this.ws !== null,
    };
  }
}

export class CloudArcade {
  constructor() {
    this.guests = new Map();
    this.sequence = 0;
    this.hallDirty = false;
    this.announcements = [];
    this.broadcastTickCount = 0;
    this.units = Array.from({ length: MACHINE_COUNT }, (_, i) => new CloudMachineUnit(this, i));
    // 初始化基线快照
    for (const u of this.units) {
      for (const c of u.pusher.coins) {
        u.lastSentPc.set(u._ensureCid(c), {
          x: r10(c.x), y: r10(c.y), z: r10(c.z), e: 0,
        });
      }
      u.lastSentTrayRev = u.pusher.trayRevision;
      u.lastSentBasketRev = u.basketRevision;
    }
  }

  occupantOf(seatIndex) {
    for (const g of this.guests.values()) {
      if (g.seat === seatIndex) return g;
    }
    return null;
  }

  broadcastAnnouncement(text, unitIndex) {
    this.announcements.push({ text, unit: unitIndex });
  }

  expire(nowMs = Date.now()) {
    for (const [token, g] of this.guests) {
      if (g.ws === null && g.expires <= nowMs) {
        this.guests.delete(token);
        this.hallDirty = true;
      }
    }
  }

  join(token, ws, instance) {
    const now = Date.now();
    this.expire(now);
    let guest = typeof token === 'string' ? this.guests.get(token) : null;
    const duplicateTab = guest && guest.ws !== null && (!instance || instance !== guest.instance);
    if (!guest || duplicateTab) {
      if (this.guests.size >= CAPACITY) return null;
      this.sequence++;
      guest = new Guest(this.sequence);
      this.guests.set(guest.token, guest);
    }
    guest.instance = instance;
    guest.ws = ws;
    guest.lastMove = now;
    guest.syncedUnits.clear();
    this.hallDirty = true;
    return guest;
  }

  sendFullMachineToGuest(g, unitIndex) {
    if (!g.ws || g.ws.readyState !== 1) return;
    const u = this.units[unitIndex];
    if (!u) return;
    g.ws.sendBinary(u.encodeBinaryFrame(true));
    g.ws.sendBinary(u.encodeStaticBinary('tray'));
    g.ws.sendBinary(u.encodeStaticBinary('basket'));
    g.syncedUnits.add(unitIndex);
  }

  hallSnapshot() {
    const list = [];
    for (const g of this.guests.values()) {
      if (g.ws !== null || g.seat !== null) list.push(g.publicState());
    }
    return list;
  }

  handleAction(g, msg) {
    const kind = msg.type;
    if (kind === 'move' && g.seat === null) {
      const { x, z, yaw } = msg;
      if (![x, z, yaw].every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 100000)) return null;
      const now = Date.now();
      g.travelBudget = Math.min(660, g.travelBudget + ((now - g.lastMove) / 1000) * 1350);
      g.lastMove = now;
      const dist = Math.hypot(x - g.x, z - g.z);
      if (dist > g.travelBudget || Math.abs(x) > 3290 || z < -890 || z > 4930) {
        return { type: 'correct', x: g.x, z: g.z };
      }
      g.travelBudget -= dist;
      g.x = x;
      g.z = z;
      g.yaw = yaw;
      this.hallDirty = true;
      return null;
    }

    if (kind === 'sit') {
      const index = msg.seat;
      if (!Number.isInteger(index) || index < 0 || index >= SEAT_X.length) return null;
      const available = !this.occupantOf(index);
      const near = Math.hypot(g.x - SEAT_X[index], g.z - SEAT_Z) < 620 && g.z > SEAT_Z - 190;
      if (g.seat === null && near && available) {
        g.seat = index;
        g.watching = index;
        g.x = SEAT_X[index];
        g.z = SEAT_Z;
        g.yaw = 0;
        this.units[index].touch();
        this.sendFullMachineToGuest(g, index);
        this.hallDirty = true;
      }
      return { type: 'seat', seat: g.seat };
    }

    if (kind === 'stand' && g.seat !== null) {
      g.seat = null;
      g.watching = null;
      g.z = SEAT_Z + 240;
      g.yaw = Math.PI;
      g.travelBudget = 180;
      // 回到大厅后补齐其他机台状态
      for (let i = 0; i < this.units.length; i++) {
        if (!g.syncedUnits.has(i)) this.sendFullMachineToGuest(g, i);
      }
      this.hallDirty = true;
      return { type: 'seat', seat: null };
    }

    if (kind === 'watch') {
      const unitIdx = msg.unit;
      if (unitIdx === null) {
        g.watching = g.seat;
        if (g.watching === null) {
          for (let i = 0; i < this.units.length; i++) {
            if (!g.syncedUnits.has(i)) this.sendFullMachineToGuest(g, i);
          }
        }
        this.hallDirty = true;
        return null;
      }
      if (Number.isInteger(unitIdx) && unitIdx >= 0 && unitIdx < this.units.length) {
        g.watching = unitIdx;
        // 切过去围观时立刻补一帧该机台的完整最新硬币快照，确保 100% 精准对齐
        this.sendFullMachineToGuest(g, unitIdx);
        this.hallDirty = true;
      }
      return null;
    }

    if (kind === 'cmd') {
      const unitIdx = msg.unit;
      if (g.seat === null || unitIdx !== g.seat) return null;
      const unit = this.units[unitIdx];
      if (!unit) return null;
      unit.handleCommand(msg.action, msg.payload || {});
      return null;
    }

    if (kind === 'drain_basket') {
      let total = 0;
      for (const u of this.units) {
        if (u.pusher.basketCoins.length > 0) {
          total += u.pusher.basketCoins.length;
          u.pusher.basketCoins.length = 0;
          u.basketRevision++;
          u.touch();
        }
      }
      if (total > 0) g.cardCoins += total;
      return { type: 'basket_drained', amount: total, cardCoins: g.cardCoins };
    }

    return null;
  }

  stepPhysics(dt, nowMs = Date.now()) {
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (u.isAwake(nowMs, this.occupantOf(i) !== null)) {
        u.step(dt);
      }
    }
  }

  broadcastAll() {
    this.broadcastTickCount++;
    const online = [];
    for (const g of this.guests.values()) {
      if (g.ws && g.ws.readyState === 1) online.push(g);
    }
    if (!online.length) return;

    if (this.hallDirty) {
      this.hallDirty = false;
      const hallPayload = JSON.stringify({ type: 'hall', players: this.hallSnapshot() });
      for (const g of online) g.ws.send(hallPayload);
    }

    // 1. 构建每台机的轻量 JSON meta/event 差量 + 按需二进制动态/静态帧
    const jsonDeltas = [];
    const binDynFrames = new Array(this.units.length).fill(null);
    const binTrayFrames = new Array(this.units.length).fill(null);
    const binBasketFrames = new Array(this.units.length).fill(null);

    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      const jd = u.buildJsonDelta();
      if (jd) jsonDeltas.push(jd);

      if (u.dirtyDynamic) {
        u.dirtyDynamic = false;
        binDynFrames[i] = u.encodeBinaryFrame(false);
      }
      if (u.pusher.trayRevision !== u.lastSentTrayRev) {
        u.lastSentTrayRev = u.pusher.trayRevision;
        binTrayFrames[i] = u.encodeStaticBinary('tray');
      }
      if (u.basketRevision !== u.lastSentBasketRev) {
        u.lastSentBasketRev = u.basketRevision;
        binBasketFrames[i] = u.encodeStaticBinary('basket');
      }
    }

    // 2. 下发极轻的 meta/事件/全厅播报 JSON（全员共享，仅几百字节）
    const ann = this.announcements.length ? this.announcements.splice(0) : null;
    if (jsonDeltas.length || ann) {
      const msg = { type: 'cloud_tick', u: jsonDeltas };
      if (ann) msg.ann = ann;
      const payload = JSON.stringify(msg);
      for (const g of online) g.ws.send(payload);
    }

    // 3. 按需订阅发送二进制硬币帧：
    //    - 正在看特定机台 (watching !== null) 的人：只发那 1 台的 15Hz 二进制增量帧，其他看不见的 2 台跳过并标记未同步（省 66% 带宽！）
    //    - 在大厅漫游 (watching === null) 的人：收到所有变动机台的二进制增量帧（若在大厅跳过则记待补全）
    for (const g of online) {
      for (let i = 0; i < this.units.length; i++) {
        const isWatched = g.watching === null || g.watching === i;
        if (!isWatched) {
          if (binDynFrames[i] || binTrayFrames[i] || binBasketFrames[i]) {
            g.syncedUnits.delete(i);
          }
          continue;
        }
        if (binDynFrames[i]) {
          if (!g.syncedUnits.has(i)) {
            this.sendFullMachineToGuest(g, i);
            continue;
          }
          g.ws.sendBinary(binDynFrames[i]);
        }
        if (binTrayFrames[i]) g.ws.sendBinary(binTrayFrames[i]);
        if (binBasketFrames[i]) g.ws.sendBinary(binBasketFrames[i]);
      }
    }
  }
}

export function createCloudServer({ host = '127.0.0.1', port = 8766 } = {}) {
  const arcade = new CloudArcade();
  const extraOrigins = new Set((process.env.HALL_ORIGINS || '').split(',').filter(Boolean));

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        cloud: true,
        binary: true,
        online: [...arcade.guests.values()].filter((g) => g.ws !== null).length,
      }));
      return;
    }

    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const safePath = path.resolve(ROOT, rel);
    if (!safePath.startsWith(ROOT)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.stat(safePath, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(safePath).toLowerCase();
      const headers = { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' };
      if (rel.startsWith('assets/') || rel.startsWith('vendor/') || rel.startsWith('js/') || rel === 'style.css') {
        headers['Cache-Control'] = 'public, max-age=604800';
      } else if (rel === 'index.html') {
        headers['Cache-Control'] = 'no-cache';
      }
      res.writeHead(200, headers);
      fs.createReadStream(safePath).pipe(res);
    });
  });

  const activeSockets = new Set();

  server.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const origin = req.headers.origin;
    const reqHost = req.headers.host || '';
    const allowed = new Set(['https://cheyennei.github.io', `http://${reqHost}`, `https://${reqHost}`, ...extraOrigins]);
    if (origin && !allowed.has(origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const ws = upgradeWebSocket(req, socket, head, { maxMsgSize: 8192 });
    if (!ws) return;
    activeSockets.add(ws);

    let guest = null;
    let joined = false;
    let rateStart = Date.now();
    let rateCount = 0;

    const joinTimeout = setTimeout(() => {
      if (!joined) ws.close(1008, 'Join timeout');
    }, 5000);

    ws.on('message', (raw) => {
      if (typeof raw !== 'string') return;
      const now = Date.now();
      if (now - rateStart >= 1000) {
        rateStart = now;
        rateCount = 0;
      }
      if (++rateCount > 90) {
        ws.close(1008, 'Rate limit');
        return;
      }
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;

      if (!joined) {
        if (msg.type !== 'join') {
          ws.close(1008, 'Expected join');
          return;
        }
        clearTimeout(joinTimeout);
        const token = typeof msg.token === 'string' ? msg.token : null;
        const instance = typeof msg.instance === 'string' && msg.instance.length <= 80 ? msg.instance : null;
        const prev = token ? arcade.guests.get(token) : null;
        const prevWs = prev ? prev.ws : null;
        guest = arcade.join(token, ws, instance);
        if (!guest) {
          ws.close(1013, 'Hall full');
          return;
        }
        if (guest === prev && prevWs && prevWs !== ws) {
          prevWs.close(1001, 'Reconnected');
        }
        joined = true;
        ws.send(JSON.stringify({
          type: 'welcome',
          cloud: true,
          token: guest.token,
          self: guest.publicState(),
          cardCoins: guest.cardCoins,
          players: arcade.hallSnapshot(),
          machines: arcade.units.map((u) => u.fullMetaSnapshot()),
        }));
        // 紧接着下发 3 台机紧凑二进制初始币海快照
        for (let i = 0; i < arcade.units.length; i++) {
          arcade.sendFullMachineToGuest(guest, i);
        }
        return;
      }

      if (!guest || guest.ws !== ws) return;
      const reply = arcade.handleAction(guest, msg);
      if (reply) ws.send(JSON.stringify(reply));
    });

    ws.on('close', () => {
      clearTimeout(joinTimeout);
      activeSockets.delete(ws);
      if (guest && guest.ws === ws) {
        guest.ws = null;
        guest.expires = Date.now() + GRACE_MS;
        arcade.hallDirty = true;
      }
    });
  });

  // 40Hz 云端权威物理循环（显著降低单核 CPU 占用，同时保持精准刚体与推盘手感）
  let lastPhysicsAt = Date.now();
  let acc = 0;
  const STEP = 1 / 40;
  const physicsTimer = setInterval(() => {
    const now = Date.now();
    const dt = Math.min(0.1, Math.max(0, (now - lastPhysicsAt) / 1000));
    lastPhysicsAt = now;
    acc += dt;
    let steps = 0;
    while (acc >= STEP && steps < 3) {
      arcade.stepPhysics(STEP, now);
      acc -= STEP;
      steps++;
    }
  }, 24);

  // 15Hz 极紧凑二进制增量广播（每 66ms，1Mbps 带宽可丝滑支撑多人同时围观！）
  const broadcastTimer = setInterval(() => {
    arcade.expire();
    arcade.broadcastAll();
  }, 66);

  // 10 秒心跳检测清理僵尸连接
  const heartbeatTimer = setInterval(() => {
    for (const ws of activeSockets) {
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
    }
  }, 10000);

  const close = () => new Promise((resolve) => {
    clearInterval(physicsTimer);
    clearInterval(broadcastTimer);
    clearInterval(heartbeatTimer);
    for (const ws of activeSockets) ws.terminate();
    server.close(() => resolve());
  });

  return { server, arcade, host, port, close };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let host = '127.0.0.1';
  let port = 8766;
  for (let i = 2; i < process.argv.length; i++) {
    if (process.argv[i] === '--host' && process.argv[i + 1]) host = process.argv[++i];
    else if (process.argv[i] === '--port' && process.argv[i + 1]) port = Number(process.argv[++i]);
  }
  const app = createCloudServer({ host, port });
  app.server.listen(port, host, () => {
    console.log(`======== Cloud Arcade (Binary Delta) running on http://${host}:${port} ========`);
  });
}
