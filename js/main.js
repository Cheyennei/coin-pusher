import { ArcadeHall } from './hall.js';
import { SYMBOLS, MAGICIAN_INDEX, POOL_MAX, MACHINE_COUNT, machineX, machineShouldRun } from './config.js';
import { MachineView } from './scene.js';
import { isFoodPusher } from './service-layout.js';
import { FoodWheel } from './food-wheel.js';
import { audio } from './audio.js';
import { EffectsLayer, BoardPhysics, PusherPhysics } from './physics.js';
import { CenterScreen } from './screen.js';

// JP 奖池位：每投一个币随机给其中一个奖池位累计 0.5 ± 0.2（内部小数累计，满 1 才对外显示，奖励只发整数）
import { JACKPOT_BASE, JACKPOT_KEYS, jackpotContribution } from './jackpots.js';

/**
 * 一台独立的推币机：独立的币槽/推盘/钉板/大屏/奖池/统计。三连机共三台。
 */
class MachineUnit {
  constructor(game, index) {
    this.game = game;
    this.index = index;
    this.x = machineX(index);
    this.food=isFoodPusher(index) ? new FoodWheel() : null;

    this.totalInserted = 0;
    this.totalCollected = 0;
    this.totalRewarded = 0;
    this.totalSideLost = 0;
    this.spinQueue = 0;
    this.pools = SYMBOLS.map(s => s.initPool);
    this.jackpots = game.sharedJackpots;
    this.bgTick = 0;
    this.lastDropAt = -Infinity;
    this.machineAwake = false;
    this.cloudRewardActive = false;
    this._cloudTarget = null;
    this._pcMap = new Map();
    this._bcMap = new Map();

    this.effects = new EffectsLayer();

    this.pusher = new PusherPhysics({
      onFrontFall: count => { if (this.isActive) audio.playFrontFall(count); },
      onDeckContact: () => audio.playDeckLanding(),
      onCoinCollected: (n) => {
        this.totalCollected += n;
      },
      onCoinLostSide: (n) => {
        this.totalSideLost += n;
      },
      onOutletJam: (jam) => {
        this.toast(jam
          ? '⛔ 出币口被币堆堵住了！把槽里的币收到随身腾出空间'
          : '✅ 币堆已降下，出币口恢复出币');
        if (this.isActive) game.syncJamPanel();
      },
    });

    this.screen = new CenterScreen({
      getJackpots: () => this.jackpots,
      getPlayerAssets: () => (this.game.hall?.cardCoins ?? 0) + (this.game.hall?.carriedCoins ?? 0) + this.pusher.trayCount,
      onAwardPrize: (amount, title) => {
        if (amount <= 0) return;
        // 中奖奖励硬币统一进入右上角出币口轨道队列吐出（且不参与 SPIN），并计入后台总奖励数
        this.totalRewarded += Math.round(amount);
        this.board.queuePayout(amount);
        this.toast(`🎉 ${title}！+${amount} 奖励币正从右上轨道吐出`);
      },
      onModeChange: (mode) => {
        this.board.allHolesActive = (mode === 'stacker');
        if (this.isActive) game.updateModeUI(mode);
      },
      onToast: (msg) => this.toast(msg),
    });

    this.board = new BoardPhysics(this.effects, {
      onBonusSpin: () => {
        this.spinQueue++;
      },
      onEnterHole: (holeIdx, isLit, coin, hx, hy, isOutTriggered = false, duringReward = false) => {
        if(this.food && coin.foodBall) {
          const {reward,amount,started}=this.food.settle(holeIdx,coin.foodBonus);
          this.totalRewarded+=amount;
          this.effects.floatText(hx,hy-12,started?'欢乐小厨房！':amount?`+${amount} 币`:`${reward.name} +1`,'#ffd19e',16);
          if(started) this.toast('欢乐小厨房开启 · 5 颗免费球');
          if(amount) audio.playWin(); else audio.playHoleScore();
          if(this.isActive) game.updateModeUI(this.screen.mode);
          return;
        }
        // 穿过下方图案通道后，从哪落下去就精准垂直落到下方推盘完全对应的横坐标位置！
        this.pusher.dropCoinFromTop(coin.x, coin.isFreeStacker ? 'silver' : 'gold', coin.vx, coin.vy, coin.rot);

        if (this.screen.mode === 'stacker' && coin.isFreeStacker) {
          this.effects.burst(hx, hy, '#38f2ff', 14);
          this.effects.floatText(hx, hy - 14, `${SYMBOLS[holeIdx].name} 叠+1层`, '#67e8f9', 14);
          this.screen.onStackerHoleLand(holeIdx, this.pools);
        } else if (!duringReward && !coin.isRewardCoin && isLit) {
          if (isOutTriggered) {
            // 生效后的普通币命中本轮 OUT 图案。
            this.pools[holeIdx] = 0;
            this.effects.burst(hx, hy, '#f43f5e', 18);
            this.effects.floatText(hx, hy - 14, `${SYMBOLS[holeIdx].name} OUT清零!`, '#fb7185', 15);
            this.toast(`⚠️ 命中 OUT 预警图案「${SYMBOLS[holeIdx].name}」，累积分数已清零！`);
            audio.playMaryOut();
          } else if (this.pools[holeIdx] < POOL_MAX) {
            this.pools[holeIdx] = Math.min(POOL_MAX, this.pools[holeIdx] + 1);
            this.effects.burst(hx, hy, '#fde047', 10);
            this.effects.floatText(hx, hy - 12, `${SYMBOLS[holeIdx].name}+1`, '#fef08a', 14);
            audio.playHoleScore();
          } else {
            this.effects.floatText(hx, hy - 12, 'MAX 100', '#fb7185', 13);
          }
        }
      },
    }, Boolean(this.food));
  }

  get isActive() {
    return this.game.active === this && this.game.hall?.playing;
  }

  toast(text) {
    if (this.isActive) this.game.showToast(text);
  }

  get rewardActive() {
    return this.board.isRewardPayoutBusy() || this.screen.isInRewardSequence || this.screen.mode !== 'slot';
  }

  get hasPendingPlay() {
    const { board, pusher } = this;
    return Boolean(this.food?.pending) || this.spinQueue > 0 || this.screen.spinning || this.rewardActive ||
      board.feedQueue.length > 0 || board.coins.length > 0 || pusher.landingQueue.length > 0 ||
      pusher.frontFallCount > 0 || pusher.intakeCoins.length > 0 || pusher.fallingCoins.length > 0 ||
      pusher.coins.some(c => c.z < -pusher.H || c.entryHeight > 0) ||
      pusher.pickupCoins.length > 0 || (pusher.dispenserQueue > 0 && !pusher.outletJammed);
  }

  /** 每投一个币：随机给一个 JP 位累计 0.5 ± 0.2（不对外显示小数，满 1 才显示） */
  accrueJackpot() {
    const { index, cents } = jackpotContribution();
    const key = JACKPOT_KEYS[index];
    this.jackpots[key] = (Math.round(this.jackpots[key] * 100) + cents) / 100;
  }

  update(dt, compact = false) {
    // 判断当前是否处于奖励流程（连线展示、横幅吐币、钉板奖励币下落或小游戏局 -> 奖励期间图案不 +1，且 BONUS SPIN 停靠最右边！）
    const rewardActive = this.rewardActive;
    this.board.update(dt, rewardActive, compact);
    this.food?.update(dt,()=>{
      if (!this.pusher.tryReleaseFoodReward()) return false;
      audio.playPayoutEject();
      return true;
    });
    // 奖励币从右上角出币口出来时立即扣除（直接绑定 payoutQueue）
    this.screen.update(dt, this.pools, this.jackpots, this.board.remainingRewardCoins());

    // startSpin 同时检查未中奖停留、中奖展示、吐币和小游戏状态。
    if (this.spinQueue > 0 && !rewardActive && this.screen.startSpin()) {
      this.spinQueue--;
    }

    this.pusher.update(dt, compact);
    this.effects.update(dt);
  }

  /** 应用来自云端权威服务端的实时差量/全量快照 */
  applyCloudSnapshot(snap, isFull = false) {
    const b = this.board;
    const p = this.pusher;
    const sc = this.screen;

    if (snap.dyn) {
      const { s, bc, pc, ic, fc, uc } = snap.dyn;
      const wiperAngle = s[0] / 1000;
      const wiperLocked = Boolean(s[1]);
      const spinX = s[2] / 10;
      const spinFlash = s[3] / 100;
      const ledPhase = s[4] / 100;
      const pusherY = s[5] / 10;
      const pusherTime = s[6] / 100;

      const lockChanged = b.wiperLocked !== wiperLocked;
      b.wiperLocked = wiperLocked;
      b.spinFlash = spinFlash;
      b.ledPhase = ledPhase;
      p.pusherTime = pusherTime;
      if (isFull || !this._cloudTarget) {
        b.wiperAngle = wiperAngle;
        b.spinX = spinX;
        p.pusherY = pusherY;
      }
      this._cloudTarget = { wiperAngle, spinX, pusherY };
      if (lockChanged && this.isActive) this.game.syncWiperButton();

      const nextBc = new Array(bc.length / 4);
      for (let i = 0, k = 0; i < bc.length; i += 4, k++) {
        nextBc[k] = { x: bc[i] / 10, y: bc[i + 1] / 10, rot: bc[i + 2] / 100, isFreeStacker: bc[i + 3] === 1 };
      }
      b.coins = nextBc;

      const nextPc = new Array(pc.length / 8);
      for (let i = 0, k = 0; i < pc.length; i += 8, k++) {
        nextPc[k] = {
          x: pc[i] / 10, y: pc[i + 1] / 10, z: pc[i + 2] / 10,
          rot: pc[i + 3] / 100, tiltY: pc[i + 4] / 100,
          entryHeight: pc[i + 5] / 10, clearance: pc[i + 6] / 10,
          tint: pc[i + 7] === 1 ? 'silver' : 'gold',
        };
      }
      p.coins = nextPc;

      const nextIc = new Array(ic.length / 6);
      for (let i = 0, k = 0; i < ic.length; i += 6, k++) {
        nextIc[k] = {
          x: ic[i] / 10, y: ic[i + 1] / 10, z: ic[i + 2] / 10,
          tiltX: ic[i + 3] / 100, rot: ic[i + 4] / 100, tiltY: 0,
          tint: ic[i + 5] === 1 ? 'silver' : 'gold',
        };
      }
      p.intakeCoins = nextIc;

      const nextFc = new Array(fc.length / 6);
      for (let i = 0, k = 0; i < fc.length; i += 6, k++) {
        nextFc[k] = {
          x: fc[i] / 10, y: fc[i + 1] / 10, z: fc[i + 2] / 10,
          tiltX: fc[i + 3] / 100, rot: fc[i + 4] / 100, tiltY: 0,
          tint: fc[i + 5] === 1 ? 'silver' : 'gold',
        };
      }
      p.fallingCoins = nextFc;

      const nextUc = new Array(uc.length / 6);
      for (let i = 0, k = 0; i < uc.length; i += 6, k++) {
        nextUc[k] = {
          x: uc[i] / 10, y: uc[i + 1] / 10, z: uc[i + 2] / 10,
          t: uc[i + 3] / 100, rot: uc[i + 4] / 100,
          tint: uc[i + 5] === 1 ? 'silver' : 'gold',
        };
      }
      p.pickupCoins = nextUc;
    }

    if (snap.meta) {
      const m = snap.meta;
      if(this.food && m.food) {
        const changed=this.food.last?.id!==m.food.last?.id || this.food.free!==m.food.free || this.food.inMini!==m.food.inMini;
        this.food.restore(m.food);
        if(changed && this.isActive) this.game.updateModeUI(this.screen.mode);
      }
      for (let i = 0; i < 8; i++) this.pools[i] = m.pools[i];
      this.jackpots.JP1 = m.jp[0];
      this.jackpots.JP2 = m.jp[1];
      this.jackpots.JP3 = m.jp[2];
      this.jackpots.ALL = m.jp[3];

      const st = m.st;
      this.totalInserted = st[0];
      this.totalCollected = st[1];
      this.totalRewarded = st[2];
      this.totalSideLost = st[3];
      this.spinQueue = st[4];
      b.payoutQueue = st[5];
      p.dispenserQueue = st[6];
      const jamChanged = p.outletJammed !== Boolean(st[7]);
      p.outletJammed = Boolean(st[7]);
      this.cloudRewardActive = Boolean(st[8]);
      this.machineAwake = st[9] === undefined || Boolean(st[9]);
      if (jamChanged && this.isActive) this.game.syncJamPanel();

      if (m.bd) {
        b.litSlots = m.bd.lit;
        b.litHoles = new Set(m.bd.lit);
        b.allHolesActive = Boolean(m.bd.all);
        b.currentOutSymbols = m.bd.out;
        b.outWarmup = m.bd.outPhase === 'warning' ? 1 : 0;
        b.outPaused = m.bd.outPhase === 'paused';
        b.outDangerHoles = new Set(m.bd.out);
        for (let i = 0; i < b.holeCount; i++) b.holeFlash[i] = (m.bd.hf[i] || 0) / 100;
      }

      if (m.sc) {
        const s = m.sc;
        const modeChanged = sc.mode !== s.m;
        sc.mode = s.m;
        sc.grid = s.g;
        sc.displayGrid = s.dg;
        sc.spinning = Boolean(s.sp);
        sc.spinElapsed = s.se / 100;
        sc.colStopped = s.cs.map((v) => Boolean(v));
        sc.reelPos = s.rp.map((v) => v / 100);
        sc.reelTarget = s.rt;
        sc.reelBounce = s.rb.map((v) => v / 100);
        if (s.rs) sc.reelStrips = s.rs;
        sc.lastWinAmount = s.lw;
        sc.winningLines = s.wl;
        sc.pendingReward = s.pr ? { timer: 1 } : null;
        sc.banner = s.bn;
        if (s.mr) sc.mary = s.mr;
        if (s.sk) sc.stacker = s.sk;
        sc.animTime = s.at / 100;
        if (modeChanged && this.isActive) this.game.updateModeUI(sc.mode);
      }
    }

    if (snap.tray) {
      const d = snap.tray.d;
      const arr = new Array(d.length / 5);
      for (let i = 0, k = 0; i < d.length; i += 5, k++) {
        arr[k] = { x: d[i] / 10, y: d[i + 1] / 10, z: d[i + 2] / 10, rot: d[i + 3] / 100, tint: d[i + 4] === 1 ? 'silver' : 'gold' };
      }
      p.trayCoins = arr;
      p.trayRevision = snap.tray.rev;
    }

    if (Array.isArray(snap.ev)) {
      const viewing = this.isActive;
      for (const ev of snap.ev) {
        if (ev.t === 'fx') {
          if (ev.k === 'b') this.effects.burst(ev.x / 10, ev.y / 10, ev.c, ev.n);
          else if (ev.k === 't') this.effects.floatText(ev.x / 10, ev.y / 10, ev.s, ev.c, ev.z);
        } else if (ev.t === 'toast' && viewing) {
          this.game.showToast(ev.s);
        } else if (ev.t === 'sfx' && viewing) {
          this.game.playCloudSfx(ev.n, ev.a);
        }
      }
    }
  }

  /** 零拷贝解码来自云端的二进制动态/静态帧（带宽暴降 20~50 倍，并复用对象供 60FPS 平滑插值） */
  applyCloudBinary(view) {
    const type = view.getUint8(0);
    const b = this.board;
    const p = this.pusher;

    if (type === 0x02) {
      // 静态币槽 (0x02)
      const rev = view.getUint32(2, true);
      const count = view.getUint16(6, true);
      const arr = new Array(count);
      let o = 8;
      for (let i = 0; i < count; i++) {
        arr[i] = {
          x: view.getInt16(o, true) / 10,
          y: view.getInt16(o + 2, true) / 10,
          z: view.getInt16(o + 4, true) / 10,
          rot: view.getUint8(o + 6) / 40,
          tint: view.getUint8(o + 7) === 1 ? 'silver' : 'gold',
        };
        o += 8;
      }
      p.trayCoins = arr;
      p.trayRevision = rev;
      return;
    }

    if (type !== 0x01) return;

    const isFull = view.getUint8(2) === 1;
    const wiperLocked = view.getUint8(3) === 1;
    const wiperAngle = view.getInt16(4, true) / 1000;
    const spinX = view.getInt16(6, true) / 10;
    const spinFlash = view.getInt16(8, true) / 100;
    const ledPhase = view.getInt16(10, true) / 100;
    const pusherY = view.getInt16(12, true) / 10;
    const pusherTime = view.getInt16(14, true) / 100;

    const lockChanged = b.wiperLocked !== wiperLocked;
    b.wiperLocked = wiperLocked;
    b.spinFlash = spinFlash;
    b.ledPhase = ledPhase;
    p.pusherTime = pusherTime;
    if (isFull || !this._cloudTarget) {
      b.wiperAngle = wiperAngle;
      b.spinX = spinX;
      p.pusherY = pusherY;
    }
    this._cloudTarget = { wiperAngle, spinX, pusherY };
    if (lockChanged && this.isActive) this.game.syncWiperButton();

    let o = 18;

    // 1. 钉板币 bc（按 ID 复用并插值，下落 60FPS 丝滑不跳帧）
    const bcCount = view.getUint16(o, true); o += 2;
    const nextBcMap = new Map();
    const nextBcArr = new Array(bcCount);
    for (let i = 0; i < bcCount; i++) {
      const id = view.getUint16(o, true);
      const tx = view.getInt16(o + 2, true) / 10;
      const ty = view.getInt16(o + 4, true) / 10;
      const trot = view.getInt16(o + 6, true) / 100;
      const isFree = view.getUint8(o + 8) === 1;
      const foodBall=view.getUint8(o+9)===1;
      o += 10;
      let c = this._bcMap.get(id);
      if (c && Math.hypot(tx - c.x, ty - c.y) < 160) {
        c.tx = tx; c.ty = ty; c.trot = trot; c.isFreeStacker = isFree;
      } else {
        c = { x: tx, y: ty, rot: trot, tx, ty, trot, isFreeStacker: isFree };
      }
      c.foodBall=foodBall;
      nextBcMap.set(id, c);
      nextBcArr[i] = c;
    }
    this._bcMap = nextBcMap;
    b.coins = nextBcArr;

    // 2. 推盘币 pc（增量更新 + 按 ID 复用 + 60FPS 平滑插值）
    const pcCount = view.getUint16(o, true); o += 2;
    const pcStart = o;
    let pcTopologyChanged = false;
    if (isFull) {
      this._pcMap.clear();
      pcTopologyChanged = true;
    }
    for (let i = 0; i < pcCount; i++) {
      const id = view.getUint16(o, true);
      const tx = view.getInt16(o + 2, true) / 10;
      const ty = view.getInt16(o + 4, true) / 10;
      const tz = view.getInt16(o + 6, true) / 10;
      const trot = view.getInt16(o + 8, true) / 100;
      const entryHeight = view.getUint8(o + 10) * 2;
      const f = view.getUint8(o + 11);
      const tint = (f & 1) === 1 ? 'silver' : 'gold';
      const clearance = (f >> 1) / 3;
      o += 12;

      let c = this._pcMap.get(id);
      if (c && !isFull && Math.hypot(tx - c.x, ty - c.y) < 90) {
        c.tx = tx; c.ty = ty; c.tz = tz; c.trot = trot;
        c.entryHeight = entryHeight; c.clearance = clearance; c.tint = tint;
        c._moving = true;
      } else {
        c = {
          x: tx, y: ty, z: tz, rot: trot, tiltY: 0,
          tx, ty, tz, trot, _moving: false,
          entryHeight, clearance, tint,
        };
        this._pcMap.set(id, c);
        pcTopologyChanged = true;
      }
    }

    // 3. 移除已掉落出盘的推盘币
    const remCount = view.getUint16(o, true); o += 2;
    for (let i = 0; i < remCount; i++) {
      const id = view.getUint16(o, true); o += 2;
      if (this._pcMap.delete(id)) pcTopologyChanged = true;
    }
    if (pcTopologyChanged) {
      p.coins = Array.from(this._pcMap.values());
    }

    // 4. 入井币 ic
    const icCount = view.getUint16(o, true); o += 2;
    const nextIc = new Array(icCount);
    for (let i = 0; i < icCount; i++) {
      nextIc[i] = {
        x: view.getInt16(o + 2, true) / 10,
        y: view.getInt16(o + 4, true) / 10,
        z: view.getInt16(o + 6, true) / 10,
        tiltX: view.getInt16(o + 8, true) / 100,
        tint: view.getUint8(o + 10) === 1 ? 'silver' : 'gold',
        rot: view.getUint8(o + 11) / 40,
        tiltY: 0,
      };
      o += 12;
    }
    p.intakeCoins = nextIc;

    // 5. 落槽币 fc
    const fcCount = view.getUint16(o, true); o += 2;
    const nextFc = new Array(fcCount);
    for (let i = 0; i < fcCount; i++) {
      nextFc[i] = {
        x: view.getInt16(o + 2, true) / 10,
        y: view.getInt16(o + 4, true) / 10,
        z: view.getInt16(o + 6, true) / 10,
        tiltX: view.getInt16(o + 8, true) / 100,
        tint: view.getUint8(o + 10) === 1 ? 'silver' : 'gold',
        rot: view.getUint8(o + 11) / 40,
        tiltY: 0,
      };
      o += 12;
    }
    p.fallingCoins = nextFc;

    // 6. 拾取币 uc
    const ucCount = view.getUint16(o, true); o += 2;
    const nextUc = new Array(ucCount);
    for (let i = 0; i < ucCount; i++) {
      nextUc[i] = {
        x: view.getInt16(o + 2, true) / 10,
        y: view.getInt16(o + 4, true) / 10,
        z: view.getInt16(o + 6, true) / 10,
        t: view.getInt16(o + 8, true) / 100,
        tint: view.getUint8(o + 10) === 1 ? 'silver' : 'gold',
        rot: view.getUint8(o + 11) / 40,
      };
      o += 12;
    }
    p.pickupCoins = nextUc;
    if (view.byteLength - o === pcCount * 4) {
      for (let i = 0; i < pcCount; i++, o += 4) {
        const c = this._pcMap.get(view.getUint16(pcStart + i*12, true));
        const q = {x:view.getInt8(o), y:view.getInt8(o+1), z:view.getInt8(o+2), w:view.getInt8(o+3)};
        const length = Math.hypot(q.x,q.y,q.z,q.w) || 1;
        q.x /= length; q.y /= length; q.z /= length; q.w /= length;
        c.targetQ = q;
        if (!c.q || isFull) c.q = {...q};
      }
    }
  }

  /** 云端 15Hz 二进制增量帧之间的 60FPS 平滑插值（推盘、雨刷、钉板币、推盘币全面顺滑无跳帧） */
  interpolateCloud(dt) {
    const k = 1 - Math.exp(-dt * 20);
    if (this._cloudTarget) {
      this.board.wiperAngle += (this._cloudTarget.wiperAngle - this.board.wiperAngle) * k;
      this.board.spinX += (this._cloudTarget.spinX - this.board.spinX) * k;
      this.pusher.pusherY += (this._cloudTarget.pusherY - this.pusher.pusherY) * k;
    }
    const bc = this.board.coins;
    for (let i = 0; i < bc.length; i++) {
      const c = bc[i];
      if (c.tx === undefined) continue;
      c.x += (c.tx - c.x) * k;
      c.y += (c.ty - c.y) * k;
      c.rot += (c.trot - c.rot) * k;
    }
    const pc = this.pusher.coins;
    for (let i = 0; i < pc.length; i++) {
      const c = pc[i];
      if (!c._moving) continue;
      const dx = c.tx - c.x, dy = c.ty - c.y, dz = c.tz - c.z;
      let aligned = true;
      if (c.targetQ) {
        const a = c.q, b = c.targetQ;
        const dot = a.x*b.x + a.y*b.y + a.z*b.z + a.w*b.w;
        aligned = Math.abs(dot) > .99999;
        if (aligned) Object.assign(a, b);
        else {
          const k2 = dot < 0 ? -k : k;
          const x = a.x*(1-k)+b.x*k2, y = a.y*(1-k)+b.y*k2;
          const z = a.z*(1-k)+b.z*k2, w = a.w*(1-k)+b.w*k2;
          const norm = Math.hypot(x,y,z,w);
          a.x = x/norm; a.y = y/norm; a.z = z/norm; a.w = w/norm;
        }
      }
      if (aligned && dx * dx + dy * dy + dz * dz < 0.02) {
        c.x = c.tx; c.y = c.ty; c.z = c.tz; c.rot = c.trot;
        c._moving = false;
      } else {
        c.x += dx * k;
        c.y += dy * k;
        c.z += dz * k;
        c.rot += (c.trot - c.rot) * k;
      }
    }
    if (this.machineAwake) this.screen.animTime += dt;
    this.effects.update(dt);
  }
}

class CoinPusherGame {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.accumulator = 0;

    this.autoDrop = false;
    this.autoTimer = 0;
    this.burstQueue = 0;
    this.burstTimer = 0;
    this.collecting = false;
    this.collectTimer = 0;
    this.lastTime = performance.now();
    this.nextHUDUpdate = 0;

    // 三连机：三台机器各自独立运行，当前入座的那一台为 active
    this.sharedJackpots = { ...JACKPOT_BASE };
    this.units = Array.from({ length: MACHINE_COUNT }, (_, i) => new MachineUnit(this, i));
    this.active = this.units[1];

    this.view = new MachineView(this.canvas, this);
    this.hall = new ArcadeHall(this);
    this.bindUI();
    this.updateModeUI('slot');
    requestAnimationFrame((t) => this.loop(t));
  }

  /** 是否处于纯云端权威联机模式 */
  get cloudMode() {
    return Boolean(this.hall?.network?.cloud);
  }

  /** 是否处于围观模式（机台视角但当前看的不是自己入座的机台） */
  get isSpectating() {
    if (!this.hall?.playing) return false;
    return this.hall.seatIndex === null || this.active.index !== this.hall.seatIndex;
  }

  /** 将云端下发的 3 台机快照同步到本地 3D 视图模型 */
  applyCloudMachines(list, isFull = false) {
    for (const snap of list) {
      const unit = this.units[snap.i];
      if (unit) unit.applyCloudSnapshot(snap, isFull);
    }
  }

  /** 将云端下发的二进制帧路由至对应机台零拷贝解码 */
  applyCloudBinary(arrayBuffer) {
    if (!arrayBuffer || arrayBuffer.byteLength < 4) return;
    const view = new DataView(arrayBuffer);
    const unitIndex = view.getUint8(1);
    const unit = this.units[unitIndex];
    if (unit) unit.applyCloudBinary(view);
  }

  /** 播放来自云端事件的本地音效 */
  playCloudSfx(name, arg) {
    switch (name) {
      case 'drop': audio.playDrop(); break;
      case 'deck_contact': audio.playDeckLanding(); break;
      case 'front_fall': audio.playFrontFall(arg); break;
      case 'payout': audio.playPayoutEject(); break;
      case 'spin': audio.playBonusSpin(); break;
      case 'score': audio.playHoleScore(); break;
      case 'win': audio.playWin(); break;
      case 'jackpot': audio.playJackpot(); break;
      case 'mary_out': audio.playMaryOut(); break;
      case 'collect': audio.playCoinCollected(true); break;
      case 'reel_stop': audio.playReelStop(arg || 0); break;
      case 'mary_tick': audio.playMaryTick(); break;
      case 'stack_add': audio.playStackAdd(arg || 1); break;
    }
  }

  /** 全厅大奖实时播报条（可点击直接切过去围观爆奖机台！） */
  showAnnouncement(text, unitIndex) {
    const bar = document.getElementById('announce-bar');
    if (!bar) {
      this.showToast(text);
      return;
    }
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'announce-pill';
    item.textContent = `${text}（点击围观）`;
    item.onclick = () => {
      if (unitIndex === 'derby') {
        if (this.hall.playing && this.isSpectating) this.hall.standUp();
        if (!this.hall.playing) this.hall.openDerby(true);
      } else if (unitIndex === 'drop') {
        if (this.hall.playing && this.isSpectating) this.hall.standUp();
        if (!this.hall.playing) this.hall.openDrop(true);
      } else if (unitIndex === 'pinball') {
        if (this.hall.playing && this.isSpectating) this.hall.standUp();
        if (!this.hall.playing) this.hall.openPinball(true);
      } else if (this.cloudMode && Number.isInteger(unitIndex)) {
        this.hall.watchMachine(unitIndex);
      }
      item.remove();
    };
    bar.appendChild(item);
    setTimeout(() => item.remove(), 5500);
  }

  /** 刷新顶部「1号 / 2号 / 3号」实时云端看台切换条与围观状态栏 */
  updateCloudUI() {
    const switcher = document.getElementById('cloud-switcher');
    const spectBar = document.getElementById('spectator-bar');
    const leaveBtn = document.getElementById('btn-leave-seat');
    const spectating = this.isSpectating;
    const online = this.cloudMode;
    document.getElementById('btn-refill').hidden = online;
    document.getElementById('btn-debug-toggle').hidden = online && !this.hall.network.allowDebug;
    if (online && !this.hall.network.allowDebug) {
      document.getElementById('debug-card').classList.add('collapsed');
    }
    document.getElementById('carried-stat').hidden = false;
    if (spectating) document.body.dataset.spectating = '1';
    else delete document.body.dataset.spectating;

    if (leaveBtn) {
      leaveBtn.textContent = this.hall?.seatIndex !== null ? '起身离座' : '退出围观';
      leaveBtn.title = leaveBtn.textContent + '（E）';
    }

    if (switcher) {
      switcher.hidden = !this.cloudMode;
      if (this.cloudMode) {
        const net = this.hall.network;
        const mySeat = this.hall.seatIndex;
        const buttons = switcher.querySelectorAll('.unit-tab');
        buttons.forEach((btn, idx) => {
          const u = this.units[idx];
          const isMine = mySeat === idx;
          const occ = net.occupant(idx);
          const hot = u.cloudRewardActive || u.board.payoutQueue > 0 || u.screen.mode !== 'slot';
          const who = isMine ? '我' : occ ? `游客${occ.id}` : '空闲';
          const viewing = this.hall.playing && this.active.index === idx;
          btn.classList.toggle('viewing', viewing);
          btn.classList.toggle('mine', isMine);
          btn.classList.toggle('occupied', Boolean(occ));
          btn.classList.toggle('hot', hot);
          const machine=isFoodPusher(idx) ? `${idx+1}号美食嘉年华` : `${idx+1}号`;
          const label = `${machine}·${who}${hot ? '🔥' : u.machineAwake ? '' : ' · 休眠'}`;
          if (btn.textContent !== label) btn.textContent = label;
        });
      }
    }

    if (spectBar) {
      spectBar.hidden = !spectating;
      if (spectating) {
        const idx = this.active.index;
        const occ = this.hall.network.occupant(idx);
        const label = document.getElementById('spectator-label');
        const returnBtn = document.getElementById('btn-return-seat');
        if (label) {
          label.textContent = occ
            ? `👁️ 实时围观 · ${idx + 1} 号机（游客 ${occ.id} 游玩中）`
            : `👁️ 实时围观 · ${idx + 1} 号机（空闲）`;
        }
        if (returnBtn) {
          const hasSeat = this.hall.seatIndex !== null;
          returnBtn.textContent = hasSeat ? `🎮 回到我的 ${this.hall.seatIndex + 1} 号机` : '🚶 退出围观回大厅';
        }
      }
    }
  }

  /** 入座或围观后切换到对应机台：HUD、模式提示、雨刷按钮、3D 视图都跟随该机台 */
  setActiveUnit(index) {
    this.active = this.units[index];
    document.getElementById('machine-title').textContent=isFoodPusher(index)
      ? `美食嘉年华 · ${index+1} 号` : 'MAGIC CIRCUS · 3D 推币机';
    this.collecting = false;
    this.collectTimer = 0;
    this.autoDrop = false;
    this.autoTimer = 0;
    this.burstQueue = 0;
    document.getElementById('btn-auto').classList.remove('active');
    document.getElementById('auto-status').textContent = '关闭';
    this.updateModeUI(this.screen.mode);
    this.syncWiperButton();
    this.syncJamPanel();
    this.view.setActiveUnit(index);
    this.updateCloudUI();
  }

  syncWiperButton() {
    const locked = this.board.wiperLocked;
    document.getElementById('btn-wiper').classList.toggle('locked', locked);
    document.getElementById('wiper-title').textContent = locked ? '🔒 刷子固定' : '↔ 刷子摇摆';
    document.getElementById('wiper-sub').textContent = locked ? '按 W 恢复摇摆' : '按 W 键固定';
  }

  /** 币槽里的实体币数 === 玩家真实可用币数 */
  get credits() {
    return this.active.pusher.trayCount;
  }

  toggleWiper() {
    if (this.isSpectating) return;
    if (this.cloudMode) {
      this.hall.network.sendCmd(this.active.index, 'wiper');
      return;
    }
    const locked = this.board.toggleWiperLock();
    this.syncWiperButton();
    this.showToast(locked ? '🔒 雨刷已固定在当前角度' : '↔ 雨刷已恢复左右摇摆');
  }

  syncJamPanel() {
    const panel = document.getElementById('jam-panel');
    panel.hidden = !this.hall.playing || this.isSpectating;
    if (panel.hidden) {
      this.collecting = false;
      this.collectTimer = 0;
      this.collectPanelState = '';
      return;
    }
    const p = this.pusher;
    const carried = this.hall.carriedCount();
    const status = p.outletJammed ? '出币口受阻' : '机前收币槽';
    const state = [p.trayCount, carried, this.collecting, status].join('/');
    if (state === this.collectPanelState) return;
    this.collectPanelState = state;
    panel.classList.toggle('blocked', p.outletJammed);
    panel.querySelector('.jam-title').textContent = status;
    document.getElementById('collect-progress').textContent = `槽内 ${p.trayCount} · 随身 ${carried}`;
    const btn = document.getElementById('btn-collect');
    btn.disabled = !this.collecting && !p.trayCount;
    btn.classList.toggle('collecting', this.collecting);
    btn.setAttribute('aria-pressed', String(this.collecting));
    btn.querySelector('span').textContent = this.collecting ? '暂停收币' : '收到随身';
  }

  /** 开始/停止自动收币：每 0.06 秒把币槽顶上的币直接收到随身 */
  toggleCollect() {
    if (!this.hall.playing || this.isSpectating) return;
    this.collecting = !this.collecting;
    this.collectTimer = 0;
    this.showToast(this.collecting ? '🪙 正在把槽里的币收到随身…' : '🪙 已停止收币');
    this.syncJamPanel();
  }

  updateCollect(dt) {
    if (!this.collecting || this.isSpectating) return;
    const p = this.pusher;
    this.collectTimer += dt;
    const step = 0.06;
    while (this.collectTimer >= step) {
      this.collectTimer -= step;
      if (!p.trayCoins.length) {
        this.collecting = false;
        this.showToast('🪙 币槽里的币已全部收到随身');
        this.syncJamPanel();
        break;
      }
      if (this.cloudMode) {
        this.hall.network.sendCmd(this.active.index, 'collect', { count: 3 });
      } else {
        const taken = p.takeCoinsFromTray(3);
        if (taken > 0) {
          this.hall.carriedCoins += taken;
          this.hall.updateWallet();
          audio.playCoinCollected();
        }
      }
    }
    this.syncJamPanel();
  }

  bindUI() {
    const btnDrop = document.getElementById('btn-drop');
    const btnWiper = document.getElementById('btn-wiper');
    const btnAuto = document.getElementById('btn-auto');
    const btnBurst = document.getElementById('btn-burst');
    const btnRefill = document.getElementById('btn-refill');
    const btnSound = document.getElementById('btn-sound');
    const btnRules = document.getElementById('btn-rules');
    const btnCloseRules = document.getElementById('btn-close-rules');
    const rulesModal = document.getElementById('rules-modal');
    const btnDebugToggle = document.getElementById('btn-debug-toggle');
    const debugCard = document.getElementById('debug-card');

    btnDrop.addEventListener('click', () => this.tryDropCoin());
    btnWiper.addEventListener('click', () => this.toggleWiper());
    document.getElementById('btn-collect')?.addEventListener('click', () => this.toggleCollect());

    btnAuto.addEventListener('click', () => {
      this.autoDrop = !this.autoDrop;
      btnAuto.classList.toggle('active', this.autoDrop);
      document.getElementById('auto-status').textContent = this.autoDrop ? '运行中' : '关闭';
    });

    btnBurst.addEventListener('click', () => {
      this.burstQueue += 5;
    });

    btnRefill.addEventListener('click', () => {
      if (this.isSpectating) return;
      if (this.cloudMode) {
        this.hall.network.sendCmd(this.active.index, 'refill');
        return;
      }
      if (this.pusher.trayCount > 1500) {
        this.showToast('币槽已经堆满了，没法再补币');
        return;
      }
      // 币槽是真实实体币：补 100 枚就是真的往币槽里再堆 100 枚
      this.pusher.seedInitialTrayCoins(100);
      this.showToast('🪙 已向硬币槽补充 100 枚代币！');
      audio.playWin();
    });

    // 顶部 1/2/3 号机云端实时看台切换条
    document.querySelectorAll('#cloud-switcher .unit-tab').forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        if (!this.cloudMode) return;
        this.hall.watchMachine(idx);
      });
    });

    document.getElementById('btn-return-seat')?.addEventListener('click', () => {
      if (this.hall.seatIndex !== null) this.hall.returnToMySeat();
      else this.hall.standUp();
    });

    btnSound.addEventListener('click', () => {
      const on = audio.toggle();
      btnSound.textContent = on ? '🔊 音效' : '🔇 静音';
    });

    btnRules.addEventListener('click', () => {
      const food=Boolean(this.active.food);
      document.getElementById('rules-title').textContent=food?'美食嘉年华 · 玩法规则':'大魔术师 · 玩法规则';
      document.getElementById('food-rules').hidden=!food;
      document.getElementById('circus-rules').hidden=food;
      rulesModal.classList.remove('hidden');
    });
    btnCloseRules.addEventListener('click', () => rulesModal.classList.add('hidden'));
    rulesModal.addEventListener('click', (e) => {
      if (e.target === rulesModal) rulesModal.classList.add('hidden');
    });

    btnDebugToggle.addEventListener('click', () => {
      debugCard.classList.toggle('collapsed');
    });

    const btnResetStats = document.getElementById('btn-reset-stats');
    if (btnResetStats) {
      btnResetStats.addEventListener('click', () => {
        if (this.isSpectating) return;
        if (this.cloudMode) {
          this.hall.network.sendCmd(this.active.index, 'reset_stats');
          return;
        }
        this.totalInserted = 0;
        this.totalCollected = 0;
        this.totalRewarded = 0;
        this.totalSideLost = 0;
        this.showToast('📊 后台运营统计已清零');
      });
    }

    window.addEventListener('keydown', (e) => {
      if (!this.hall.playing || !this.hall.canMouseLook || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
      if (e.code === 'Space' && e.target.closest?.('#btn-collect')) return;
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        this.tryDropCoin();
      } else if (e.code === 'KeyW' && !e.repeat) {
        e.preventDefault();
        this.toggleWiper();
      }
    });

    document.querySelectorAll('.dbg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.handleDebugAction(btn.dataset.action);
      });
    });
  }

  handleDebugAction(act) {
    if (this.isSpectating) {
      this.showToast('当前为围观模式，无法操作他人的机台');
      return;
    }
    if (this.cloudMode) {
      this.hall.network.sendCmd(this.active.index, 'debug', { act });
      return;
    }
    if (act === 'boost-pools') {
      for (let i = 0; i < 8; i++) {
        this.pools[i] = Math.min(POOL_MAX, this.pools[i] + 20);
      }
      this.showToast('✨ 全部 8 个图案池 +20（上限100）');
      audio.playHoleScore();
      return;
    }

    if (act === 'out-warn') {
      // 挑选当前分数最高的图案测试 OUT 预警
      let bestIdx = 0;
      for (let i = 1; i < 8; i++) {
        if (this.pools[i] > this.pools[bestIdx]) bestIdx = i;
      }
      this.board.triggerDebugOutWarning(bestIdx);
      this.showToast(`⚠️ 「${SYMBOLS[bestIdx].name}」进入 OUT 预警，红灯后新投的普通币命中才清零`);
      return;
    }

    if (this.screen.mode !== 'slot') {
      this.showToast('当前正在小游戏中，请等待本轮结算');
      return;
    }

    if (act === 'spin') {
      this.spinQueue++;
      return;
    }

    // 强制测试各种中奖组合
    const forced = {
      // 上横线扇子 (×1)
      'win-line':  [0, 0, 0, 2, 4, 6, 3, 5, 7],
      // 左上→右下水晶球斜线 (×2)
      'win-diag':  [3, 2, 5, 6, 3, 7, 4, 0, 3],
      // 复刻实拍图一盘面：中横线钻戒(×1) + 下横线钻戒(×1) + 右上→左下钻戒斜线(×2) = 4 倍钻戒池！
      'win-multi': [4, 1, 6, 6, 6, 6, 6, 6, 6],
      // 中行 3 魔术师 -> JP1
      'jp1':       [0, 2, 3, MAGICIAN_INDEX, MAGICIAN_INDEX, MAGICIAN_INDEX, 4, 5, 6],
      // 上行 3 魔术师 -> JP2
      'jp2':       [MAGICIAN_INDEX, MAGICIAN_INDEX, MAGICIAN_INDEX, 2, 4, 5, 6, 7, 0],
      // 下行 3 魔术师 -> JP3
      'jp3':       [2, 3, 4, 5, 6, 7, MAGICIAN_INDEX, MAGICIAN_INDEX, MAGICIAN_INDEX],
      // 左上→右下 3 魔术师 -> 小玛丽
      'mary':      [MAGICIAN_INDEX, 2, 3, 4, MAGICIAN_INDEX, 5, 6, 7, MAGICIAN_INDEX],
      // 右上→左下 3 魔术师 -> 叠叠乐
      'stacker':   [2, 3, MAGICIAN_INDEX, 4, MAGICIAN_INDEX, 5, MAGICIAN_INDEX, 6, 7],
    }[act];

    if (forced) {
      if (this.board.payoutQueue > 0 || this.screen.isInRewardSequence) {
        this.showToast('上一轮奖励流程尚未结束，结束后才能开始下一次抽奖');
        return;
      }
      if (!this.screen.startSpin(forced)) {
        this.showToast('滚轮正在旋转中，请稍候');
      }
    }
  }

  tryDropCoin() {
    if (!this.hall.playing || this.isSpectating) return;
    const food=this.active.food;
    if(food?.inMini && !food.free) {
      this.showToast('免费球正在落下，稍候结算。');
      return;
    }
    if (this.cloudMode || this.pusher.trayCount || this.hall.carriedCoins || food?.free || this.screen.mode === 'stacker') this.hall.hand.use(food?'ball':'pay');
    if (this.cloudMode) {
      this.hall.network.sendCmd(this.active.index, 'drop');
      return;
    }
    if(food?.free>0) {
      this.active.lastDropAt=performance.now();
      food.launch(true);
      this.board.spawnCoin('food-free');
      this.updateModeUI(this.screen.mode);
      return;
    }
    if (this.screen.mode === 'stacker') {
      if (this.screen.consumeStackerCoin()) {
        this.active.lastDropAt = performance.now();
        this.board.spawnCoin('stacker');
      }
      return;
    }

    if (this.pusher.trayCount > 0) {
      // 从币槽币堆顶取走一枚实体币投入
      this.pusher.takeCoinFromTray();
    } else if (this.hall.carriedCoins > 0) {
      // 槽空时自动消耗随身代币投入
      this.hall.carriedCoins--;
      this.hall.updateWallet();
    } else {
      this.showToast('硬币槽和随身都已空！点击左下角「+100 补币」补充硬币槽');
      this.autoDrop = false;
      document.getElementById('btn-auto').classList.remove('active');
      document.getElementById('auto-status').textContent = '关闭';
      return;
    }

    this.totalInserted++;
    this.active.accrueJackpot();
    this.active.lastDropAt = performance.now();

    food?.launch();
    this.board.spawnCoin(food?'food':'normal');
  }

  onUnfundedDrop(index) {
    if (this.active.index !== index || !this.hall.playing || this.isSpectating) return;
    this.autoDrop = false;
    this.burstQueue = 0;
    document.getElementById('btn-auto').classList.remove('active');
    document.getElementById('auto-status').textContent = '关闭';
    this.showToast('币槽和随身代币均已用完，请起身到服务台取币');
  }

  updateModeUI(mode) {
    const badge = document.getElementById('ui-mode-badge');
    const tip = document.getElementById('ui-mode-tip');
    const dropBtnTitle = document.querySelector('#btn-drop .btn-title');
    if (!badge || !tip) return;

    badge.className = 'mode-badge';
    const food=this.active.food;
    document.getElementById('side-jackpots').hidden=Boolean(food);
    document.querySelector('#btn-auto .btn-title').textContent=food ? '自动发球' : '自动投币';
    if(food) {
      const mini=food.free>0 || food.inMini>0;
      badge.textContent=mini ? '欢乐小厨房 · 美食奖励翻倍' : '主游戏 · 美食落球转盘';
      tip.textContent=mini ? `还可发射 ${food.free} 颗免费球。进洞按屏幕下方标示结算。` :
        '球落洞后按洞口当时显示的奖励结算。集满 30 星发 30 币，集满 10 个头像开启欢乐小厨房。奖励币沿右侧黄色螺旋滑道落到推盘。';
      dropBtnTitle.textContent=food.free ? `发射免费球 · ${food.free}` : food.inMini ? '等待免费球落洞' : '发射球';
      return;
    }
    if (mode === 'slot') {
      badge.textContent = '主游戏 · 推币抽奖';
      tip.textContent = '硬币从右上轨道滚入双刷（按 W 键切换摇摆/固定）；下方每次随机亮 2 个灯（可相同），命中图案 +1 后间隔 0.2 秒再亮起下一组图案（奖励期间图案不 +1）；每盏亮灯独立有 15% 概率成为 OUT，同一图案只抽一次。先黄灯预警 1.5 秒，红灯后新投的普通币命中该图案才清零。';
      dropBtnTitle.textContent = '🪙 投入代币';
    } else if (mode === 'mary') {
      badge.classList.add('mary');
      badge.textContent = '🎰 小玛丽小游戏 (免费跑灯)';
      tip.textContent = '灯光循环跑动：停在图案拿到当前累积分数，停在 OUT 结束并结算已得奖励到推盘（无倍数）。';
      dropBtnTitle.textContent = '🪙 投入代币';
    } else if (mode === 'stacker') {
      badge.classList.add('stacker');
      badge.textContent = '🏗️ 叠叠乐小游戏 (6枚免费币)';
      tip.textContent = '点击投币从右上轨道发射免费币！落入 8 列图案洞向上叠图案（倍率 1/3/5/10/20/30），任一列叠满 6 个触达 FINISH 提前结算！';
      dropBtnTitle.textContent = '✨ 发射免费币 (叠叠乐)';
    }
  }

  showToast(text) {
    const layer = document.getElementById('toast-layer');
    if (!layer) return;
    const el = document.createElement('div');
    el.className = 'toast-msg';
    el.textContent = text;
    layer.appendChild(el);
    setTimeout(() => el.remove(), 1850);
  }

  updateHUD() {
    document.getElementById('ui-credits').textContent = this.credits;
    document.getElementById('ui-carried').textContent = this.hall.carriedCount();
    document.getElementById('ui-won').textContent = this.totalCollected;
    const lostEl = document.getElementById('ui-lost');
    if (lostEl) lostEl.textContent = this.totalSideLost;
    document.getElementById('ui-payout').textContent = this.active.food?.pending ?? this.board.payoutQueue;
    document.getElementById('ui-spin-label').textContent=this.active.food ? '免费球' : '待转 SPIN';
    document.getElementById('ui-spins').textContent = this.active.food?.free ?? this.spinQueue;
    const jamEl = document.getElementById('ui-jam');
    if (jamEl) {
      // 机内已出币但还没能掉进币槽的币（出币口被币堆堵住时会在这里排队）
      jamEl.textContent = this.pusher.dispenserQueue;
      jamEl.classList.toggle('pink', this.pusher.outletJammed);
      jamEl.classList.toggle('muted', !this.pusher.outletJammed);
    }

    document.getElementById('side-jp1').textContent = Math.floor(this.jackpots.JP1);
    document.getElementById('side-jp2').textContent = Math.floor(this.jackpots.JP2);
    document.getElementById('side-jp3').textContent = Math.floor(this.jackpots.JP3);
    document.getElementById('side-jpall').textContent = Math.floor(this.jackpots.ALL);

    this.syncJamPanel();

    // 更新后台运营统计指标（投币数、出币数、奖励数、侧方回收数、总的回报率）
    const insEl = document.getElementById('stat-inserted');
    if (insEl) {
      insEl.textContent = this.totalInserted;
      document.getElementById('stat-collected').textContent = this.totalCollected;
      document.getElementById('stat-rewarded').textContent = this.totalRewarded;
      document.getElementById('stat-sidelost').textContent = this.totalSideLost;
      const awardRateEl = document.getElementById('stat-award-rate');
      if (awardRateEl) {
        awardRateEl.textContent = this.totalInserted > 0
          ? ((this.totalRewarded / this.totalInserted) * 100).toFixed(1) + '%'
          : '0.0%';
      }
      const rtp = this.totalInserted > 0
        ? ((this.totalCollected / this.totalInserted) * 100).toFixed(1) + '%'
        : '0.0%';
      document.getElementById('stat-rtp').textContent = rtp;
    }
  }

  update(dt) {
    this.hall.update(dt);
    const playing = this.hall.playing;
    if (playing && !this.isSpectating) {
      this.updateCollect(dt);
      if (this.burstQueue > 0) {
        this.burstTimer += dt;
        if (this.burstTimer >= 0.16) {
          this.burstTimer = 0;
          this.burstQueue--;
          this.tryDropCoin();
        }
      }

      if (this.autoDrop) {
        this.autoTimer += dt;
        const interval = this.screen.mode === 'stacker' ? 0.55 : 0.42;
        if (this.autoTimer >= interval) {
          this.autoTimer = 0;
          this.tryDropCoin();
        }
      }
    }

    // 纯云端模式：所有物理与中奖由阿里云服务器权威计算，本地仅做 60FPS 平滑插值与特效渲染（手机几乎零 CPU 占用！）
    if (this.cloudMode) {
      for (const unit of this.units) {
        unit.interpolateCloud(dt);
      }
      return;
    }

    // 单机模式也按机台单独休眠，未结算的奖励继续处理。
    if (!this.hall.network.solo) return;
    const compact = this.view.compact;
    const now = performance.now();
    for (const unit of this.units) {
      const isActive = playing && unit === this.active;
      if (!isActive) unit.lastDropAt = -Infinity;
      unit.machineAwake = machineShouldRun(unit.hasPendingPlay, isActive, unit.lastDropAt, now);
      if(isActive && !unit.machineAwake) unit.food?.advance(dt);
      if (!unit.machineAwake) continue;
      if (isActive) {
        unit.update(dt, compact);
        continue;
      }
      unit.bgTick = (unit.bgTick + 1) % 2;
      if (unit.bgTick) continue;
      audio.quiet = true;
      unit.update(dt * 2, compact);
      audio.quiet = false;
    }
  }

  loop(now) {
    requestAnimationFrame((t) => this.loop(t));
    // 固定物理步长使碰撞和摇臂不依赖渲染帧率；返回后台标签时舍弃长暂停。
    const backlogLimit = this.view.compact ? 0.05 : 0.12;
    this.accumulator = Math.min(backlogLimit, this.accumulator + Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    const step = 1 / 60;
    while (this.accumulator >= step) {
      this.update(step);
      this.accumulator -= step;
    }
    if (now >= this.nextHUDUpdate) {
      if (this.hall.playing) {
        this.updateHUD();
        const power = document.getElementById('machine-power');
        power.hidden = this.active.machineAwake;
        const label = this.isSpectating ? '机台休眠' : this.active.food ? '休眠 · 发球启动' : '休眠 · 投币启动';
        if (power.textContent !== label) power.textContent = label;
      }
      if (this.cloudMode) this.updateCloudUI();
      this.nextHUDUpdate = now + 100;
    }
    this.view.render();
  }
}

// 当前入座机台的状态以属性形式透传，原有 UI / 调试按钮代码无需关心是哪一台
for (const key of ['totalInserted', 'totalCollected', 'totalRewarded', 'totalSideLost', 'spinQueue',
  'pools', 'jackpots', 'effects', 'pusher', 'screen', 'board']) {
  Object.defineProperty(CoinPusherGame.prototype, key, {
    get() { return this.active[key]; },
    set(value) { this.active[key] = value; },
  });
}

function startGame() {
  try {
    window.__game = new CoinPusherGame();
  } catch (error) {
    console.error(error);
    const status = document.getElementById('scene-error');
    status.hidden = false;
    status.textContent = '3D 场景启动失败。请使用支持 WebGL 2 的浏览器并开启硬件加速，然后刷新。';
    const login = document.getElementById('login-dialog');
    if (login.open) document.getElementById('login-status').textContent = status.textContent;
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startGame, {once:true});
else startGame();
