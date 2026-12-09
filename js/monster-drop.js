/**
 * 《超级落球大转盘 / Monster Drop · 幸运弹球王》高风险 · 高收益街机引擎（零 DOM 依赖）
 *
 * 街机高波动核心设计（High Risk, High Reward）：
 * - 单发高注门槛：基础 10 币/球，支持 1×(10币) / 3×(30币) / 10×(100币豪赌) 三档！
 * - 刀尖舔血盘面：全盘设 6 个「💀 0币 吞球黑洞」作为大奖孔左右护城河，外加 3 个 2币微返孔；
 * - 真实窄口胶圈物理（Rim Deflection）：👑彩金(500+币)、🌋狂暴25球、🔥100币暴击等金孔采用超窄胶圈口径，
 *   哪怕瞄准了金孔，只要偏差超出中心窄窗就会砸在金孔胶圈边沿高高弹起，滚入隔壁「💀 0币」黑洞！
 *   而一旦真正锁死中心一杆进洞，瞬间爆出 10倍 ~ 100倍+ 巨额回报！
 * - 集灯惊魂博弈：点亮 D·R·O·P 四灯送 15 球黄金瀑布，但掉进「💀 0币」黑洞有概率震灭 1 盏已亮字母灯！
 * - 深度联动 wealthOddsMultiplier：按玩家总资产动态缩放金孔有效进洞口径
 */

import { wealthOddsMultiplier } from './jackpots.js';
import { RELAY, createRelay, judgeGates, relayPosition, releaseAt } from './drop-relay.js';

export const DROP_BASE_COST = 10;
export const DROP_MULTIPLIERS = Object.freeze([1, 3, 10]);
export const DROP_JACKPOT_BASE = 500;
export const DROP_LETTERS = Object.freeze(['D', 'R', 'O', 'P']);

// 几何与物理时钟常量（转盘提速至 2.35 rad/s ≈ 2.67s/圈，考验眼力与果断预判！）
export const DROP_GEOM = Object.freeze({
  wheelY: 620,
  clawY: 1360,
  wheelRadius: 292,
  holeRadius: 206,
  ballRadius: 23,
  wheelOmega: 2.35,
  fallMs: 540,
  bounce1Ms: 390,
  bounce2Ms: 220,
  sinkMs: 160,
  totalMs: 1310,
  faceHeight: 2,
});

/**
 * 16 孔高风险高收益排布：
 * - holeScale: 3D 圆盘上绘制的视觉孔径缩放（金孔明显更窄更精致，0币黑洞宽大贪婪！）
 * - aperture: 扇区内有效进洞中心窗口占比 (0..1]，超出该窗口砸在厚胶圈上会弹入相邻护城河孔！
 */
export const DROP_SECTORS = Object.freeze([
  Object.freeze({ index: 0,  type: 'jackpot', label: '👑彩金',   coins: 0,   holeScale: 0.68, aperture: 0.020, color: '#b45309', rim: '#fde047', major: true }),
  Object.freeze({ index: 1,  type: 'miss',    label: '💀0币',    coins: 0,   holeScale: 1.15, aperture: 1.00,  color: '#18181b', rim: '#71717a' }),
  Object.freeze({ index: 2,  type: 'coins',   label: '2币',      coins: 2,   holeScale: 0.96, aperture: 1.00,  color: '#4c1d95', rim: '#a78bfa', letter: 0 }), // D
  Object.freeze({ index: 3,  type: 'miss',    label: '💀0币',    coins: 0,   holeScale: 1.15, aperture: 1.00,  color: '#18181b', rim: '#71717a' }),
  Object.freeze({ index: 4,  type: 'coins',   label: '45币',     coins: 45,  holeScale: 0.84, aperture: 0.28,  color: '#0284c7', rim: '#7dd3fc', major: true }),
  Object.freeze({ index: 5,  type: 'miss',    label: '💀0币',    coins: 0,   holeScale: 1.15, aperture: 1.00,  color: '#18181b', rim: '#71717a' }),
  Object.freeze({ index: 6,  type: 'mystery', label: '🎁暴击?',  coins: 0,   holeScale: 0.82, aperture: 0.24,  color: '#0f766e', rim: '#5eead4', major: true }),
  Object.freeze({ index: 7,  type: 'coins',   label: '2币',      coins: 2,   holeScale: 0.96, aperture: 1.00,  color: '#581c87', rim: '#c084fc', letter: 1 }), // R
  Object.freeze({ index: 8,  type: 'monster', label: '🌋25球',   coins: 20,  frenzyBalls: 25, holeScale: 0.68, aperture: 0.044, color: '#be123c', rim: '#fda4af', major: true }),
  Object.freeze({ index: 9,  type: 'miss',    label: '💀0币',    coins: 0,   holeScale: 1.15, aperture: 1.00,  color: '#18181b', rim: '#71717a' }),
  Object.freeze({ index: 10, type: 'bonus',   label: '⭐+2球',   coins: 0,   freeBalls: 2, holeScale: 0.84, aperture: 0.28, color: '#047857', rim: '#6ee7b7', major: true }),
  Object.freeze({ index: 11, type: 'coins',   label: '2币',      coins: 2,   holeScale: 0.96, aperture: 1.00,  color: '#4c1d95', rim: '#a78bfa', letter: 2 }), // O
  Object.freeze({ index: 12, type: 'coins',   label: '100币',    coins: 100, holeScale: 0.74, aperture: 0.125, color: '#c2410c', rim: '#fdba74', major: true }),
  Object.freeze({ index: 13, type: 'miss',    label: '💀0币',    coins: 0,   holeScale: 1.15, aperture: 1.00,  color: '#18181b', rim: '#71717a' }),
  Object.freeze({ index: 14, type: 'coins',   label: '20币',     coins: 20,  holeScale: 0.88, aperture: 0.36,  color: '#1d4ed8', rim: '#93c5fd', letter: 3 }), // P
  Object.freeze({ index: 15, type: 'miss',    label: '💀0币',    coins: 0,   holeScale: 1.15, aperture: 1.00,  color: '#18181b', rim: '#71717a' }),
]);

const TWO_PI = Math.PI * 2;
const SECTOR_STEP = TWO_PI / DROP_SECTORS.length;

// 黄金瀑布球落点分布池（高波动：25 球合计期望约 185 币 × 倍率，偶发连中 100币 狂飙至 400+ 币！）
const FRENZY_SECTOR_POOL = [
  1, 3, 5, 9, 13, 15, 1, 5, 9, // 9 个 0币
  2, 7, 11, 2, 7, 11,          // 6 个 2币
  14, 14,                      // 2 个 20币
  4,                           // 1 个 35币
  6,                           // 1 个 神秘暴击
  12,                          // 1 个 100币暴击！
];

// 神秘暴击转轮：大起大落（可小亏 0~5 币，也可一发暴击 120 / 260 币！）
const MYSTERY_TABLE = [
  { coins: 0,   weight: 22 },
  { coins: 5,   weight: 30 },
  { coins: 25,  weight: 24 },
  { coins: 60,  weight: 14 },
  { coins: 120, weight: 7 },
  { coins: 260, weight: 3 },
];

export function wrapAngle(rad) {
  return ((rad % TWO_PI) + TWO_PI) % TWO_PI;
}

export function wheelAngleAt(epochMs, nowMs) {
  return wrapAngle(((nowMs - epochMs) / 1000) * DROP_GEOM.wheelOmega);
}

export function sectorPositionAt(sectorIndex, wheelAngle) {
  const theta = sectorIndex * SECTOR_STEP;
  const a = wheelAngle + theta;
  return {
    x: Math.sin(a) * DROP_GEOM.holeRadius,
    z: Math.cos(a) * DROP_GEOM.holeRadius,
    angle: a,
  };
}

export function dropMouthRadius(sector) {
  return DROP_GEOM.ballRadius * (1.1 + (sector.holeScale - .68) * .8);
}

function rollMysteryCoins(rng) {
  const sum = MYSTERY_TABLE.reduce((acc, it) => acc + it.weight, 0);
  let r = rng() * sum;
  for (const item of MYSTERY_TABLE) {
    r -= item.weight;
    if (r <= 0) return item.coins;
  }
  return 5;
}

/**
 * 计算落球触盘与窄孔厚胶圈弹开结果：
 * - 瞄准球先受真实机械爪抖动 (±0.78 扇区三角分布，既保留眼力技术上限，又避免机器人脚本 100% 锁死靶心)
 * - 若落在窄口金孔胶圈外沿 (|fracOffset| > effAperture)，第一跳仍真实砸在金孔边缘，随后弹进隔壁 0币 黑洞！
 */
export function resolveDropOutcome({
  releaseWheelAngle,
  rng = Math.random,
  wealthMult = 1.0,
  isFrenzy = false,
}) {
  if (isFrenzy) {
    const targetSector = FRENZY_SECTOR_POOL[Math.floor(rng() * FRENZY_SECTOR_POOL.length)];
    const startX = (rng() - 0.5) * 132;
    const startZ = -137 + (rng() - 0.5) * 26;
    return {
      targetSector,
      rimDeflected: false,
      startX,
      startZ,
      hitX: startX + (rng() - 0.5) * 90,
      hitZ: startZ - 27 + (rng() - 0.5) * 34,
    };
  }

  const hitWheelAngle = releaseWheelAngle + (DROP_GEOM.fallMs / 1000) * DROP_GEOM.wheelOmega;
  // 双随机三角分布高弹橡胶球触盘弹跳散射（±1.68 扇区：眼准显著提高落点密度，但撞针与胶圈仍具真实随机散射）
  const tri = ((rng() + rng()) * 0.5 - 0.5) * 2; // [-1, 1]
  const jitter = tri * SECTOR_STEP * 1.68;
  const localHitAngle = wrapAngle(-hitWheelAngle + jitter);

  const exactPos = localHitAngle / SECTOR_STEP;
  let candIdx = Math.round(exactPos) % 16;
  // 距该扇区圆心的归一化半宽偏移 [-1, +1]（0 为正中心，±1 为扇区边界）
  let signedOffset = (exactPos - Math.round(exactPos)) * 2;

  const candSector = DROP_SECTORS[candIdx];
  let targetSector = candIdx;
  let rimDeflected = false;

  if (candSector.aperture < 1.0) {
    // 动态资产乘数缩放金孔有效口径（低资产略放宽，高资产大户收紧口径更易弹开）
    const effAperture = Math.max(0.008, Math.min(0.88, candSector.aperture * wealthMult));
    if (Math.abs(signedOffset) > effAperture) {
      // 砸在金孔厚胶圈上弹飞！滑向偏离侧的相邻护城河黑洞！
      const dir = signedOffset > 0 ? 1 : (signedOffset < 0 ? 15 : (rng() < 0.5 ? 1 : 15));
      targetSector = (candIdx + dir) % 16;
      rimDeflected = true;
    }
  }

  return {
    targetSector,
    rimDeflected,
    startX: 0,
    startZ: DROP_GEOM.holeRadius,
    // 第一跳真实砸在正前方瞄准圈（若擦边弹飞则略带侧向撞击偏移，视觉上真切看到“砸在金孔边沿弹飞”！）
    hitX: rimDeflected ? (signedOffset >= 0 ? 16 : -16) : (rng() - 0.5) * 14,
    hitZ: DROP_GEOM.holeRadius + (rng() - 0.5) * 14,
  };
}

/**
 * 闭式 60FPS 3D 弹跳轨迹采样器
 */
export function sampleBallPose(ball, epochMs, nowMs) {
  const elapsed = nowMs - ball.spawnAt;
  if (elapsed < 0) return { visible: false };
  if (elapsed >= DROP_GEOM.totalMs) return { visible: false, done: true };

  const { wheelY, ballRadius, faceHeight, fallMs, bounce1Ms, bounce2Ms, sinkMs } = DROP_GEOM;
  const clawY = ball.startY ?? DROP_GEOM.clawY;
  const surfaceY = wheelY + faceHeight + ballRadius;

  if (elapsed < fallMs) {
    const u = elapsed / fallMs;
    const x = ball.startX + (ball.hitX - ball.startX) * u;
    const z = ball.startZ + (ball.hitZ - ball.startZ) * u;
    const y = clawY - (clawY - surfaceY) * (u * u);
    return { visible: true, phase: 'fall', x, y, z };
  }

  const rebound = elapsed - fallMs;
  const captureAt = bounce1Ms + bounce2Ms;
  if (rebound < captureAt) {
    const first = rebound < bounce1Ms;
    const lowHopMs = bounce2Ms - 65;
    const local = first ? rebound : rebound - bounce1Ms;
    const hopMs = first ? bounce1Ms : lowHopMs;
    const progress = Math.min(1, local / hopMs);
    const isRolling = !first && local >= lowHopMs;
    const t = rebound / captureAt;
    const startAngle = Math.atan2(ball.hitX, ball.hitZ);
    const catchAngle = wheelAngleAt(epochMs, ball.spawnAt + fallMs + captureAt) + ball.targetSector * SECTOR_STEP;
    const travel = wrapAngle(catchAngle - startAngle + Math.PI) - Math.PI;
    // Join the hole with the wheel's tangential speed to avoid a sideways snap at capture.
    const carry = t * t * (t - 1) * DROP_GEOM.wheelOmega * captureAt / 1000;
    const angle = startAngle + travel * t * (2 - t) + carry;
    const startRadius = Math.hypot(ball.hitX, ball.hitZ);
    const radius = DROP_GEOM.holeRadius + (startRadius - DROP_GEOM.holeRadius) * (1 - t) ** 2 -
      Math.sin(Math.PI * t) ** 2 * (ball.rimDeflected ? 8 : 13);
    const restitution = first ? (ball.rimDeflected ? 1.12 : .92) : 1;
    const height = (clawY - surfaceY) * (hopMs / fallMs) ** 2 / 4 * restitution;
    const y = surfaceY + 4 * progress * (1 - progress) * height;
    const squash = Math.sin(Math.PI * Math.min(local, 44) / 44) * (first ? .085 : .035);
    return { visible: true, phase: isRolling ? 'roll' : first ? 'bounce1' : 'bounce2',
      x: Math.sin(angle) * radius, y, z: Math.cos(angle) * radius, squash };
  }

  const u = (rebound - captureAt) / sinkMs;
  const liveHole = sectorPositionAt(ball.targetSector, wheelAngleAt(epochMs, nowMs));
  const y = surfaceY - (u * .14 + u * u * .86) * 77;
  return { visible: true, phase: 'sink', x: liveHole.x, y, z: liveHole.z };
}

/**
 * 《超级落球大转盘》权威状态机
 */
export class MonsterDropEngine {
  constructor({
    rng = Math.random,
    epochMs = Date.now(),
    getPlayerAssets = null,
    onBallSpawn = null,
    onBallSettle = null,
    onRelay = null,
    onStateChange = null,
  } = {}) {
    this.rng = rng;
    this.epochMs = epochMs;
    this.getPlayerAssets = getPlayerAssets;
    this.onBallSpawn = onBallSpawn;
    this.onBallSettle = onBallSettle;
    this.onRelay = onRelay;
    this.relays = new Map();
    this.onStateChange = onStateChange;

    this.nextBallId = 1;
    this.jackpotCents = DROP_JACKPOT_BASE * 100; // 底池 500 币
    this.litLetters = [false, false, false, false];
    this.activeBalls = [];
    this.pendingSpawns = [];
    this.freeBalls = new Map();
    this.lastDropAt = new Map();
    this.recentWins = [];
  }

  get jackpotDisplay() {
    return Math.floor(this.jackpotCents / 100);
  }

  playerFreeBalls(playerId) {
    return this.freeBalls.get(playerId) || 0;
  }

  requestDrop(playerId, { mult = 1, name = '', nowMs = Date.now(), funded = false, relay = false } = {}) {
    if (!DROP_MULTIPLIERS.includes(mult)) {
      return { ok: false, error: '无效的落球倍率档位' };
    }
    const prevAt = this.lastDropAt.get(playerId) || 0;
    if (nowMs - prevAt < 160) {
      return { ok: false, error: '放球太快啦，请看准金孔再拍！' };
    }
    if (this.relays.has(playerId)) return {ok:false,error:'这颗球还在轨道中'};
    if (this.activeBalls.length + this.relays.size >= 36) {
      return { ok: false, error: '机舱内球雨正满，请稍等片刻' };
    }

    let usedFree = false;
    const freeLeft = this.playerFreeBalls(playerId);
    const cost = (relay ? RELAY.cost : DROP_BASE_COST) * mult;
    if (freeLeft > 0) {
      this.freeBalls.set(playerId, freeLeft - 1);
      usedFree = true;
    } else if (!funded) {
      return { ok: false, needsCoins: cost };
    }

    this.lastDropAt.set(playerId, nowMs);
    // 每次付费落球按投入额的 18% 注入独立超级彩金池（如 100币豪赌一发池子直涨 +18币！）
    if (!usedFree) {
      this.jackpotCents = Math.min(999900, this.jackpotCents + Math.round(cost * 18));
    }

    if (relay) {
      const run=createRelay(this.nextBallId++,nowMs,this.rng);
      const entry={run,name,mult:usedFree ? 1 : mult};
      this.relays.set(playerId,entry);
      this.onRelay?.(run,playerId);
      return {ok:true,usedFree,cost:usedFree ? 0 : cost,freeBalls:this.playerFreeBalls(playerId),relayId:run.id};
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

  controlRelay(playerId,id,command,lane,now=Date.now()) {
    const entry=this.relays.get(playerId);
    if (!entry || entry.run.id!==id) return false;
    const {run}=entry;
    const changed=judgeGates(run,now);
    if (now>=releaseAt(run) || (command==='release' && now>=run.start+RELAY.finish)) {
      this.finishRelay(playerId,entry,Math.min(now,releaseAt(run)));
      return true;
    }
    if (command==='steer' && [-1,0,1].includes(lane) && run.results.length<3 &&
        lane!==run.lane && (entry.lastSteer===undefined || now-entry.lastSteer>=55)) {
      entry.lastSteer=now;
      run.from=relayPosition(run,now).lane;
      run.lane=lane;
      run.moved=now;
      this.onRelay?.(run,playerId);
      return true;
    }
    if (changed) this.onRelay?.(run,playerId);
    return false;
  }

  finishRelay(playerId,{run,name,mult},nowMs) {
    this.relays.delete(playerId);
    this.onRelay?.({id:run.id,done:true},playerId);
    this._spawnSingleBall({playerId,name,mult,isFrenzy:false,isGold:false,nowMs,run});
  }

  _spawnSingleBall({ playerId, name, mult, isFrenzy, isGold, nowMs, run }) {
    const releaseWheelAngle = wheelAngleAt(this.epochMs, nowMs);
    const guide=run && relayPosition(run,nowMs);
    const launchAngle=guide ? Math.atan2(guide.x,guide.z) : 0;
    const assets = typeof this.getPlayerAssets === 'function' ? this.getPlayerAssets(playerId) : null;
    const wealthMult = wealthOddsMultiplier(assets);
    const outcome = resolveDropOutcome({
      releaseWheelAngle:releaseWheelAngle-launchAngle,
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
      rimDeflected: Boolean(outcome.rimDeflected),
      spawnAt: nowMs,
      releaseWheelAngle: Number(releaseWheelAngle.toFixed(5)),
      targetSector: outcome.targetSector,
      startX: Math.round(outcome.startX * 10) / 10,
      startZ: Math.round(outcome.startZ * 10) / 10,
      hitX: Math.round(outcome.hitX * 10) / 10,
      hitZ: Math.round(outcome.hitZ * 10) / 10,
    };

    if (guide) {
      ball.startX=guide.x;
      ball.startZ=guide.z;
      ball.startY=guide.y;
      const x=outcome.hitX, z=outcome.hitZ;
      ball.hitX=x*Math.cos(launchAngle)+z*Math.sin(launchAngle);
      ball.hitZ=z*Math.cos(launchAngle)-x*Math.sin(launchAngle);
      ball.gatesHit=run.results.filter(Boolean).length;
    }
    this.activeBalls.push(ball);
    this.onBallSpawn?.(this.publicBall(ball), this);
    return ball;
  }

  _scheduleFrenzy(playerId, name, mult, count, startMs) {
    for (let i = 0; i < count; i++) {
      this.pendingSpawns.push({
        dueAt: startMs + 85 + i * 95,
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
      startY: b.startY,
      hitX: b.hitX,
      hitZ: b.hitZ,
      isGold: b.isGold,
      rimDeflected: b.rimDeflected,
      mult: b.mult,
    };
  }

  tick(nowMs = Date.now()) {
    let dirty = false;
    for (const [owner,entry] of this.relays) {
      const changed=judgeGates(entry.run,nowMs);
      const end=releaseAt(entry.run);
      if (nowMs>=end) { this.finishRelay(owner,entry,end); dirty=true; }
      else if (changed) this.onRelay?.(entry.run,owner);
    }

    while (this.pendingSpawns.length > 0 && this.pendingSpawns[0].dueAt <= nowMs) {
      if (this.activeBalls.length + this.relays.size >= 36) break;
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
    let letterLost = false;
    let title = sector.label;
    const kind = sector.type;

    if (sector.type === 'jackpot') {
      const basePool = Math.max(DROP_JACKPOT_BASE, Math.floor(this.jackpotCents / 100));
      coinsWon = basePool * mult;
      this.jackpotCents = DROP_JACKPOT_BASE * 100;
      title = mult > 1 ? `👑 超级彩金 ×${mult}` : '👑 JACKPOT 超级彩金';
    } else if (sector.type === 'monster') {
      coinsWon = sector.coins * mult;
      frenzyTriggered = sector.frenzyBalls;
      this._scheduleFrenzy(ball.playerId, ball.name, mult, frenzyTriggered, nowMs);
      title = `🌋 狂暴 ${frenzyTriggered} 球大瀑布`;
    } else if (sector.type === 'mystery') {
      const baseMys = rollMysteryCoins(this.rng);
      coinsWon = baseMys * mult;
      title = coinsWon > 0 ? `🎁 神秘暴击 +${coinsWon}币` : '🎁 神秘空盒 (0币)';
    } else if (sector.type === 'bonus') {
      coinsWon = 0;
      freeAdded = (sector.freeBalls || 2) * mult;
      this.freeBalls.set(ball.playerId, this.playerFreeBalls(ball.playerId) + freeAdded);
      title = `⭐ 绝境续命 +${freeAdded} 免费球`;
    } else if (sector.type === 'miss') {
      coinsWon = 0;
      title = ball.rimDeflected ? '💥 擦着金孔胶圈弹进黑洞 (0币)' : '💀 落入吞球黑洞 (0币)';
      // 非瀑布的普通球掉进 0币黑洞时，有 35% 概率震灭一盏已点亮的字母灯！
      if (!ball.isFrenzy && this.rng() < 0.35) {
        const litIndices = [0, 1, 2, 3].filter((idx) => this.litLetters[idx]);
        if (litIndices.length > 0) {
          const dropIdx = litIndices[litIndices.length - 1];
          this.litLetters[dropIdx] = false;
          letterLost = true;
          title += ` · 震灭 [${DROP_LETTERS[dropIdx]}] 灯`;
        }
      }
    } else {
      coinsWon = sector.coins * mult;
      title = `命中 ${sector.label}${mult > 1 ? ` ×${mult}` : ''}`;
    }

    // D - R - O - P 四字母集灯（仅非瀑布普通球可点亮，集满 4 盏触发 15 球黄金瀑布！）
    let dropBonusFrenzy = 0;
    if (!ball.isFrenzy && typeof sector.letter === 'number' && !this.litLetters[sector.letter]) {
      this.litLetters[sector.letter] = true;
      if (this.litLetters.every(Boolean)) {
        this.litLetters = [false, false, false, false];
        dropBonusFrenzy = 15;
        this._scheduleFrenzy(ball.playerId, ball.name, mult, dropBonusFrenzy, nowMs);
        title += ' · 集齐 D-R-O-P 爆发 15 球黄金瀑布！';
      }
    }

    const gatePrize=(RELAY.prizes[ball.gatesHit] ?? 0)*mult;
    coinsWon+=gatePrize;
    if (coinsWon >= 80 || sector.type === 'jackpot' || sector.type === 'monster' || dropBonusFrenzy > 0) {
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
      gatesHit:ball.gatesHit,
      gatePrize,
      kind,
      rimDeflected: ball.rimDeflected,
      letterLost,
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
      relays:[...this.relays].map(([owner,{run}])=>({...run,results:run.results.slice(),mine:owner===forPlayerId})),
      recentWins: this.recentWins,
      ...(forPlayerId !== null ? { freeBalls: this.playerFreeBalls(forPlayerId) } : {}),
    };
  }
}
