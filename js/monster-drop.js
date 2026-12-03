/**
 * 《超级落球大转盘 / Monster Drop · 幸运弹球王》前后端共用核心引擎（零 DOM 依赖）
 *
 * 街机核心玩法：
 * - 16 孔恒速旋转大奖圆盘（含 JACKPOT 超级彩金孔、MONSTER 20球黄金瀑布孔、MYSTERY 神秘转轮孔、+2免费球孔、常规返币孔）
 * - 真实时机预判：机械爪松开后经 0.56s 自由落体触盘，再经双段胶圈弹跳落入圆孔
 * - D-R-O-P 四字母集灯保底：点亮全部 4 盏灯额外触发 12 球黄金小瀑布！
 * - 深度联动 wealthOddsMultiplier：低资产玩家擦边金孔更容易导流进洞，高资产大户孔沿回弹更强平滑控水
 * - 极简同步：每颗球仅下发几十字节轨迹描述，任意客户端 60FPS 闭式复现 3D 弹跳与狂暴球雨
 */

import { wealthOddsMultiplier } from './jackpots.js';

export const DROP_BASE_COST = 5;
export const DROP_MULTIPLIERS = Object.freeze([1, 2, 5]);
export const DROP_JACKPOT_BASE = 250;
export const DROP_LETTERS = Object.freeze(['D', 'R', 'O', 'P']);

// 几何与物理时钟常量（机台局部坐标系：中心 0,0，正面朝 +Z）
export const DROP_GEOM = Object.freeze({
  wheelY: 620,
  clawY: 1360,
  wheelRadius: 292,
  holeRadius: 206,
  ballRadius: 23,
  wheelOmega: 1.65, // rad/s，约 3.81 秒旋转一圈
  fallMs: 560,
  bounce1Ms: 380,
  bounce2Ms: 220,
  sinkMs: 160,
  totalMs: 1320,
});

// 16 孔顺时针/逆时针均匀排布（index 0..15，局部角 theta = index * 2π / 16）
// 精心交错排布大奖孔与常规孔，让玩家预判瞄准时既有挑战又有安全垫
export const DROP_SECTORS = Object.freeze([
  Object.freeze({ index: 0,  type: 'jackpot', label: 'JACKPOT', coins: 0,  color: '#fbbf24', rim: '#fef08a', major: true }),
  Object.freeze({ index: 1,  type: 'coins',   label: '2币',     coins: 2,  color: '#6d28d9', rim: '#c4b5fd', letter: 0 }), // D
  Object.freeze({ index: 2,  type: 'coins',   label: '8币',     coins: 8,  color: '#d97706', rim: '#fcd34d' }),
  Object.freeze({ index: 3,  type: 'bonus',   label: '+2球',    coins: 4,  freeBalls: 2, color: '#059669', rim: '#6ee7b7' }),
  Object.freeze({ index: 4,  type: 'coins',   label: '4币',     coins: 4,  color: '#0284c7', rim: '#7dd3fc', letter: 1 }), // R
  Object.freeze({ index: 5,  type: 'mystery', label: '神秘奖',  coins: 0,  color: '#0d9488', rim: '#5eead4', major: true }),
  Object.freeze({ index: 6,  type: 'coins',   label: '15币',    coins: 15, color: '#2563eb', rim: '#93c5fd' }),
  Object.freeze({ index: 7,  type: 'coins',   label: '2币',     coins: 2,  color: '#7e22ce', rim: '#d8b4fe' }),
  Object.freeze({ index: 8,  type: 'monster', label: '狂暴20球', coins: 10, frenzyBalls: 20, color: '#be123c', rim: '#fda4af', major: true }),
  Object.freeze({ index: 9,  type: 'coins',   label: '4币',     coins: 4,  color: '#0369a1', rim: '#7dd3fc', letter: 2 }), // P/O -> O
  Object.freeze({ index: 10, type: 'coins',   label: '8币',     coins: 8,  color: '#b45309', rim: '#fcd34d' }),
  Object.freeze({ index: 11, type: 'bonus',   label: '+2球',    coins: 4,  freeBalls: 2, color: '#10b981', rim: '#6ee7b7' }),
  Object.freeze({ index: 12, type: 'coins',   label: '30币',    coins: 30, color: '#ea580c', rim: '#fdba74', major: true }),
  Object.freeze({ index: 13, type: 'coins',   label: '4币',     coins: 4,  color: '#0891b2', rim: '#67e8f9', letter: 3 }), // P
  Object.freeze({ index: 14, type: 'mystery', label: '神秘奖',  coins: 0,  color: '#0f766e', rim: '#5eead4', major: true }),
  Object.freeze({ index: 15, type: 'coins',   label: '15币',    coins: 15, color: '#1d4ed8', rim: '#93c5fd' }),
]);

const TWO_PI = Math.PI * 2;
const SECTOR_STEP = TWO_PI / DROP_SECTORS.length;

// 瀑布狂欢球的落点权重池（不套娃触发新一轮 monster 瀑布，保证单轮清爽爆发）
const FRENZY_SECTOR_POOL = [1, 2, 4, 6, 7, 9, 10, 12, 13, 15, 2, 6, 10, 4, 9];

const MYSTERY_TABLE = [
  { coins: 12, weight: 34 },
  { coins: 20, weight: 28 },
  { coins: 35, weight: 20 },
  { coins: 60, weight: 12 },
  { coins: 100, weight: 6 },
];

export function wrapAngle(rad) {
  return ((rad % TWO_PI) + TWO_PI) % TWO_PI;
}

/**
 * 给定 epochMs 与当前时间戳 nowMs，计算转盘当前精确旋转角（rad）
 */
export function wheelAngleAt(epochMs, nowMs) {
  return wrapAngle(((nowMs - epochMs) / 1000) * DROP_GEOM.wheelOmega);
}

/**
 * 第 sectorIndex 号孔在给定转盘旋转角 wheelAngle 下的机台局部平面坐标 (x, z)
 * 当 wheelAngle + theta == 0 时，孔恰好位于正前方 (0, +holeRadius) 机械爪正下方！
 */
export function sectorPositionAt(sectorIndex, wheelAngle) {
  const theta = sectorIndex * SECTOR_STEP;
  const a = wheelAngle + theta;
  return {
    x: Math.sin(a) * DROP_GEOM.holeRadius,
    z: Math.cos(a) * DROP_GEOM.holeRadius,
    angle: a,
  };
}

function rollMysteryCoins(rng) {
  const sum = MYSTERY_TABLE.reduce((acc, it) => acc + it.weight, 0);
  let r = rng() * sum;
  for (const item of MYSTERY_TABLE) {
    r -= item.weight;
    if (r <= 0) return item.coins;
  }
  return 15;
}

/**
 * 根据松手瞬间的转盘角度与玩家总资产动态乘数，计算真实的触盘弹跳与最终进洞编号
 */
export function resolveDropOutcome({
  releaseWheelAngle,
  rng = Math.random,
  wealthMult = 1.0,
  isFrenzy = false,
}) {
  if (isFrenzy) {
    const targetSector = FRENZY_SECTOR_POOL[Math.floor(rng() * FRENZY_SECTOR_POOL.length)];
    return {
      targetSector,
      startX: (rng() - 0.5) * 180,
      startZ: (rng() - 0.5) * 140,
      hitX: (rng() - 0.5) * 190,
      hitZ: (rng() - 0.5) * 190,
    };
  }

  // 正常瞄准球：从正前方机械爪 (0, clawY, holeRadius) 垂直落下
  // 到达盘面时的转盘角 = releaseWheelAngle + fallSec * omega
  const hitWheelAngle = releaseWheelAngle + (DROP_GEOM.fallMs / 1000) * DROP_GEOM.wheelOmega;
  // 此时正下方 (x=0, z=+holeRadius) 对应的盘面局部角为 -hitWheelAngle
  // 加上机械爪微幅物理释放抖动与胶圈一次弹跳偏移（约 ±0.65 个扇区标准范围，预判准就能打进目标邻域！）
  const jitter = (rng() - 0.5) * SECTOR_STEP * 1.15;
  const localHitAngle = wrapAngle(-hitWheelAngle + jitter);
  const exactIdx = localHitAngle / SECTOR_STEP;
  let sectorIdx = Math.round(exactIdx) % 16;

  // 结合 wealthOddsMultiplier 进行自然的孔沿导流/回弹修正（仅移动 ±1 邻孔，视觉完全连续真实！）
  const sector = DROP_SECTORS[sectorIdx];
  if (sector.major && wealthMult < 0.999) {
    // 大户高资产控水：撞在大奖孔胶圈上有 (1 - wealthMult) 概率弹向相邻普通孔
    if (rng() > wealthMult) {
      const shift = rng() < 0.5 ? 1 : 15;
      sectorIdx = (sectorIdx + shift) % 16;
    }
  } else if (!sector.major && wealthMult > 1.001) {
    // 低资产新手扶持：如果擦在大奖孔隔壁 1 格内，有概率顺倒角滑入隔壁大奖孔！
    const leftIdx = (sectorIdx + 15) % 16;
    const rightIdx = (sectorIdx + 1) % 16;
    const neighborMajor = DROP_SECTORS[leftIdx].major ? leftIdx : (DROP_SECTORS[rightIdx].major ? rightIdx : -1);
    if (neighborMajor >= 0) {
      const assistProb = Math.min(0.45, (wealthMult - 1.0) * 1.2);
      if (rng() < assistProb) sectorIdx = neighborMajor;
    }
  }

  return {
    targetSector: sectorIdx,
    startX: 0,
    startZ: DROP_GEOM.holeRadius,
    hitX: (rng() - 0.5) * 26,
    hitZ: DROP_GEOM.holeRadius + (rng() - 0.5) * 22,
  };
}

/**
 * 闭式 60FPS 3D 弹跳轨迹采样器：给定球参数与当前时间 nowMs，返回机台局部 3D 坐标 (x, y, z) 与阶段
 */
export function sampleBallPose(ball, epochMs, nowMs) {
  const elapsed = nowMs - ball.spawnAt;
  if (elapsed < 0) return { visible: false };
  if (elapsed >= DROP_GEOM.totalMs) return { visible: false, done: true };

  const { wheelY, clawY, ballRadius, fallMs, bounce1Ms, bounce2Ms, sinkMs } = DROP_GEOM;
  const surfaceY = wheelY + ballRadius + 4;

  // 预先锁定这颗球在第二跳结束进洞时刻 (tLock) 的世界局部孔位，以及第一跳落地中点
  const tBounce1End = ball.spawnAt + fallMs + bounce1Ms;
  const tLock = tBounce1End + bounce2Ms;
  const posAtLock = sectorPositionAt(ball.targetSector, wheelAngleAt(epochMs, tLock));
  const midX = (ball.hitX + posAtLock.x) * 0.5;
  const midZ = (ball.hitZ + posAtLock.z) * 0.5;

  // 阶段 1：自由加速下落 (0 ~ 560ms)
  if (elapsed < fallMs) {
    const u = elapsed / fallMs;
    const x = ball.startX + (ball.hitX - ball.startX) * u;
    const z = ball.startZ + (ball.hitZ - ball.startZ) * u;
    const y = clawY - (clawY - surfaceY) * (u * u);
    return { visible: true, phase: 'fall', x, y, z };
  }

  // 阶段 2：第一次撞击盘面胶圈高弹跳 (560 ~ 940ms)
  const e1 = elapsed - fallMs;
  if (e1 < bounce1Ms) {
    const u = e1 / bounce1Ms;
    const x = ball.hitX + (midX - ball.hitX) * u;
    const z = ball.hitZ + (midZ - ball.hitZ) * u;
    const arc = 4 * u * (1 - u);
    const y = surfaceY + arc * 155;
    return { visible: true, phase: 'bounce1', x, y, z };
  }

  // 阶段 3：第二次轻巧弹跳精准落入目标圆孔 (940 ~ 1160ms)
  const e2 = e1 - bounce1Ms;
  if (e2 < bounce2Ms) {
    const u = e2 / bounce2Ms;
    const x = midX + (posAtLock.x - midX) * u;
    const z = midZ + (posAtLock.z - midZ) * u;
    const arc = 4 * u * (1 - u);
    const y = surfaceY + arc * 52 - u * 8;
    return { visible: true, phase: 'bounce2', x, y, z };
  }

  // 阶段 4：落入圆孔后随旋转盘同步转动并向下穿过孔洞 (1160 ~ 1320ms)
  const e3 = e2 - bounce2Ms;
  const u = Math.min(1, e3 / sinkMs);
  const liveHole = sectorPositionAt(ball.targetSector, wheelAngleAt(epochMs, nowMs));
  const y = surfaceY - 8 - u * u * 78;
  return { visible: true, phase: 'sink', x: liveHole.x, y, z: liveHole.z };
}

/**
 * 《超级落球大转盘》权威状态机（支持云端全厅同频观看 & 单机本地运行）
 */
export class MonsterDropEngine {
  constructor({
    rng = Math.random,
    epochMs = Date.now(),
    getPlayerAssets = null,
    onBallSpawn = null,
    onBallSettle = null,
    onStateChange = null,
  } = {}) {
    this.rng = rng;
    this.epochMs = epochMs;
    this.getPlayerAssets = getPlayerAssets;
    this.onBallSpawn = onBallSpawn;
    this.onBallSettle = onBallSettle;
    this.onStateChange = onStateChange;

    this.nextBallId = 1;
    this.jackpotCents = DROP_JACKPOT_BASE * 100; // 基础彩金池 250 币
    this.litLetters = [false, false, false, false]; // D - R - O - P
    this.activeBalls = []; // 在飞球队列
    this.pendingSpawns = []; // 狂暴瀑布待倾泻队列 [{ dueAt, playerId, name, mult, isGold }]
    this.freeBalls = new Map(); // playerId -> 剩余免费球数量
    this.lastDropAt = new Map(); // 防极端连点节流
    this.recentWins = []; // 最近 6 条大奖播报记录
  }

  get jackpotDisplay() {
    return Math.floor(this.jackpotCents / 100);
  }

  playerFreeBalls(playerId) {
    return this.freeBalls.get(playerId) || 0;
  }

  /**
   * 玩家拍下放球按钮：优先消耗该玩家的免费球，否则返回需扣除的随身代币数由外部校验扣款
   */
  requestDrop(playerId, { mult = 1, name = '', nowMs = Date.now(), funded = false } = {}) {
    if (!DROP_MULTIPLIERS.includes(mult)) {
      return { ok: false, error: '无效的落球倍率档位' };
    }
    const prevAt = this.lastDropAt.get(playerId) || 0;
    if (nowMs - prevAt < 150) {
      return { ok: false, error: '放球太快啦，请看准孔位再拍！' };
    }
    if (this.activeBalls.length >= 36) {
      return { ok: false, error: '机舱内球雨正满，请稍等片刻' };
    }

    let usedFree = false;
    const freeLeft = this.playerFreeBalls(playerId);
    const cost = DROP_BASE_COST * mult;
    if (freeLeft > 0) {
      this.freeBalls.set(playerId, freeLeft - 1);
      usedFree = true;
    } else if (!funded) {
      return { ok: false, needsCoins: cost };
    }

    this.lastDropAt.set(playerId, nowMs);
    // 付费落球按投入币数的 24% 注入超级落球独立彩金池（越玩池子越大！）
    if (!usedFree) {
      this.jackpotCents = Math.min(999900, this.jackpotCents + Math.round(cost * 24));
    }

    const ball = this._spawnSingleBall({
      playerId,
      name,
      mult: usedFree ? 1 : mult,
      isFrenzy: false,
      isGold: false,
      nowMs,
    });

    return {
      ok: true,
      usedFree,
      cost: usedFree ? 0 : cost,
      freeBalls: this.playerFreeBalls(playerId),
      ball,
    };
  }

  _spawnSingleBall({ playerId, name, mult, isFrenzy, isGold, nowMs }) {
    const releaseWheelAngle = wheelAngleAt(this.epochMs, nowMs);
    const assets = typeof this.getPlayerAssets === 'function' ? this.getPlayerAssets(playerId) : null;
    const wealthMult = wealthOddsMultiplier(assets);
    const outcome = resolveDropOutcome({
      releaseWheelAngle,
      rng: this.rng,
      wealthMult,
      isFrenzy,
    });

    const ball = {
      id: this.nextBallId++,
      playerId,
      name,
      mult,
      isFrenzy,
      isGold: Boolean(isGold),
      spawnAt: nowMs,
      releaseWheelAngle: Number(releaseWheelAngle.toFixed(5)),
      targetSector: outcome.targetSector,
      startX: Math.round(outcome.startX * 10) / 10,
      startZ: Math.round(outcome.startZ * 10) / 10,
      hitX: Math.round(outcome.hitX * 10) / 10,
      hitZ: Math.round(outcome.hitZ * 10) / 10,
    };

    this.activeBalls.push(ball);
    this.onBallSpawn?.(this.publicBall(ball), this);
    return ball;
  }

  _scheduleFrenzy(playerId, name, mult, count, startMs) {
    for (let i = 0; i < count; i++) {
      this.pendingSpawns.push({
        dueAt: startMs + 90 + i * 105,
        playerId,
        name,
        mult,
        isGold: true,
      });
    }
  }

  publicBall(b) {
    return {
      id: b.id,
      spawnAt: b.spawnAt,
      targetSector: b.targetSector,
      startX: b.startX,
      startZ: b.startZ,
      hitX: b.hitX,
      hitZ: b.hitZ,
      isGold: b.isGold,
      mult: b.mult,
    };
  }

  /**
   * 推进在飞球入洞结算与狂暴瀑布连发
   */
  tick(nowMs = Date.now()) {
    let dirty = false;

    // 1. 倾泻到点的狂暴黄金瀑布球
    while (this.pendingSpawns.length > 0 && this.pendingSpawns[0].dueAt <= nowMs) {
      if (this.activeBalls.length >= 36) break;
      const item = this.pendingSpawns.shift();
      this._spawnSingleBall({
        playerId: item.playerId,
        name: item.name,
        mult: item.mult,
        isFrenzy: true,
        isGold: item.isGold,
        nowMs,
      });
      dirty = true;
    }

    // 2. 检查已到达进洞终点的球并结算派奖
    for (let i = this.activeBalls.length - 1; i >= 0; i--) {
      const b = this.activeBalls[i];
      if (nowMs - b.spawnAt < DROP_GEOM.totalMs) continue;
      this.activeBalls.splice(i, 1);
      this._settleBall(b, nowMs);
      dirty = true;
    }

    if (dirty) this.onStateChange?.(this);
    return dirty;
  }

  _settleBall(ball, nowMs) {
    const sector = DROP_SECTORS[ball.targetSector];
    const mult = ball.mult || 1;
    let coinsWon = 0;
    let freeAdded = 0;
    let frenzyTriggered = 0;
    let title = sector.label;
    let kind = sector.type;

    if (sector.type === 'jackpot') {
      const basePool = Math.max(DROP_JACKPOT_BASE, Math.floor(this.jackpotCents / 100));
      coinsWon = basePool * mult;
      this.jackpotCents = DROP_JACKPOT_BASE * 100; // 重置回底池 250
      title = mult > 1 ? `👑 超级彩金 ×${mult}` : '👑 JACKPOT 超级彩金';
    } else if (sector.type === 'monster') {
      coinsWon = sector.coins * mult;
      frenzyTriggered = sector.frenzyBalls;
      this._scheduleFrenzy(ball.playerId, ball.name, mult, frenzyTriggered, nowMs);
      title = `🌋 MONSTER DROP 狂暴 ${frenzyTriggered} 球瀑布`;
    } else if (sector.type === 'mystery') {
      const baseMys = rollMysteryCoins(this.rng);
      coinsWon = baseMys * mult;
      title = `🎁 神秘转轮 +${coinsWon}币`;
    } else if (sector.type === 'bonus') {
      coinsWon = sector.coins * mult;
      freeAdded = (sector.freeBalls || 2) * mult;
      this.freeBalls.set(ball.playerId, this.playerFreeBalls(ball.playerId) + freeAdded);
      title = `⭐ 幸运连发 +${freeAdded} 免费球`;
    } else {
      coinsWon = sector.coins * mult;
      title = `命中 ${sector.label}${mult > 1 ? ` ×${mult}` : ''}`;
    }

    // D - R - O - P 四字母集灯判定（集满 4 盏触发 12 球黄金瀑布！）
    let dropBonusFrenzy = 0;
    if (typeof sector.letter === 'number' && !this.litLetters[sector.letter]) {
      this.litLetters[sector.letter] = true;
      if (this.litLetters.every(Boolean)) {
        this.litLetters = [false, false, false, false];
        dropBonusFrenzy = 12;
        this._scheduleFrenzy(ball.playerId, ball.name, mult, dropBonusFrenzy, nowMs);
        title += ' · 集齐 D-R-O-P 触发 12 球瀑布！';
      }
    }

    if (coinsWon >= 30 || sector.type === 'jackpot' || sector.type === 'monster' || dropBonusFrenzy > 0) {
      this.recentWins.unshift({
        id: ball.id,
        name: ball.name || '玩家',
        title,
        coins: coinsWon,
      });
      if (this.recentWins.length > 6) this.recentWins.pop();
    }

    this.onBallSettle?.({
      ballId: ball.id,
      playerId: ball.playerId,
      name: ball.name,
      sectorIndex: ball.targetSector,
      kind,
      title,
      coinsWon,
      freeAdded,
      frenzyTriggered: frenzyTriggered + dropBonusFrenzy,
      freeBalls: this.playerFreeBalls(ball.playerId),
      jackpot: this.jackpotDisplay,
      litLetters: [...this.litLetters],
    });
  }

  publicState(nowMs = Date.now(), forPlayerId = null) {
    return {
      serverNow: nowMs,
      epochMs: this.epochMs,
      jackpot: this.jackpotDisplay,
      litLetters: [...this.litLetters],
      pendingFrenzy: this.pendingSpawns.length,
      balls: this.activeBalls.map((b) => this.publicBall(b)),
      recentWins: this.recentWins,
      ...(forPlayerId !== null ? { freeBalls: this.playerFreeBalls(forPlayerId) } : {}),
    };
  }
}
