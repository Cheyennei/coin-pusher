/**
 * 《弹珠欢乐园 / 经典红灯打弹珠机》前后端共用核心引擎（零 DOM 依赖）
 *
 * 完整还原经典台湾街机打弹珠玩法：
 * 1. 玩家自由选择投入随身代币数（1 / 2 / 5 / 10 / 20 / 50 币）；
 * 2. 机器随机摇出本局倍率（2× ~ 20×），并按倍率在底部 14 个金属隔片槽中随机点亮对应数量的红灯
 *    （倍率越低红灯越多、倍率越高红灯越少，高倍一发入魂！）；
 * 3. 玩家按住弹簧拉杆自由蓄力并松手发射亮银钢珠，钢珠沿右侧滑道冲上弧形顶拱、叮当穿过金属钉阵落入底部 14 槽；
 * 4. 钢珠落入亮起红灯的槽位即赢得「投入币数 × 本局倍率」枚随身代币！
 */

import { wealthOddsMultiplier } from './jackpots.js';

export const PINBALL_BETS = Object.freeze([1, 2, 5, 10, 20, 50]);
export const PINBALL_SLOT_COUNT = 14;

/**
 * 随机倍率与亮红灯数量对应表（共 14 槽）：
 * 基准均匀落槽加权 RTP ≈ 84.5%，高倍刺激、低倍稳健
 */
export const PINBALL_TIERS = Object.freeze([
  Object.freeze({ mult: 2,  lights: 6, weight: 28, tag: '双倍稳健' }),
  Object.freeze({ mult: 3,  lights: 4, weight: 25, tag: '三倍畅玩' }),
  Object.freeze({ mult: 4,  lights: 3, weight: 19, tag: '四倍进阶' }),
  Object.freeze({ mult: 5,  lights: 2, weight: 13, tag: '五倍高能' }),
  Object.freeze({ mult: 8,  lights: 1, weight: 7,  tag: '八倍单灯' }),
  Object.freeze({ mult: 12, lights: 1, weight: 5,  tag: '十二倍金灯', rare: true }),
  Object.freeze({ mult: 20, lights: 1, weight: 3,  tag: '二十倍王者', rare: true }),
]);

// 钉板局部 2D 几何常量（x ∈ [-185, +185], y ∈ [0, 495]，y 向上）
export const PINBALL_BOARD = Object.freeze({
  leftWall: -176,
  playRightWall: 148,   // 14 槽区域右边界（发射滑道在 148..182）
  outerRightWall: 182,
  laneCenterX: 166,
  laneTopY: 348,        // 滑道内隔板顶部，超过此高度进入顶弧自由区
  archCenterY: 312,
  archRadius: 182,      // 顶弧半径，最高点 y = 494
  slotTopY: 96,         // 14 槽金属隔片顶部高度
  slotFloorY: 22,       // 槽底承接高度
  launchY: 44,
  ballRadius: 7.8,
  pegRadius: 4.8,
  gravity: 820,
});

// 6 排错落金属圆钉阵（覆盖玩区 x ∈ [-160, +134], y ∈ [132, 390]）
function generatePegs() {
  const pegs = [];
  const rows = [
    { y: 378, count: 6,  span: 244 },
    { y: 332, count: 7,  span: 274 },
    { y: 286, count: 6,  span: 256 },
    { y: 240, count: 7,  span: 280 },
    { y: 194, count: 6,  span: 258 },
    { y: 148, count: 7,  span: 284 },
  ];
  const midX = (PINBALL_BOARD.leftWall + PINBALL_BOARD.playRightWall) * 0.5; // -14
  for (const r of rows) {
    for (let i = 0; i < r.count; i++) {
      const u = r.count === 1 ? 0 : (i / (r.count - 1)) - 0.5;
      pegs.push(Object.freeze({
        x: Math.round((midX + u * r.span) * 10) / 10,
        y: r.y,
      }));
    }
  }
  return Object.freeze(pegs);
}

export const PINBALL_PEGS = generatePegs();

export function slotCenterX(slotIdx) {
  const { leftWall, playRightWall } = PINBALL_BOARD;
  const w = (playRightWall - leftWall) / PINBALL_SLOT_COUNT;
  return leftWall + (slotIdx + 0.5) * w;
}

export function slotIndexForX(x) {
  const { leftWall, playRightWall } = PINBALL_BOARD;
  const w = (playRightWall - leftWall) / PINBALL_SLOT_COUNT;
  const idx = Math.floor((x - leftWall) / w);
  return Math.max(0, Math.min(PINBALL_SLOT_COUNT - 1, idx));
}

function makePrng(seed) {
  let s = (seed >>> 0) || 123456789;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * 按当前玩家总资产动态乘数，随机摇出本局倍率与亮起的红灯槽位数组
 */
export function rollPinballRound(rng = Math.random, wealthMult = 1.0) {
  const mult = typeof wealthMult === 'number' && Number.isFinite(wealthMult) ? wealthMult : 1.0;

  // 高资产大户略微降低高倍/多灯权重，低资产玩家略提高高倍权重（平滑无断崖）
  const weights = PINBALL_TIERS.map((t) => {
    if (t.mult >= 12) return t.weight * Math.max(0.35, mult);
    if (t.mult <= 3) return t.weight * (mult < 1 ? 0.85 : 1.08);
    return t.weight;
  });
  const totalW = weights.reduce((a, b) => a + b, 0);
  let r = rng() * totalW;
  let tier = PINBALL_TIERS[0];
  for (let i = 0; i < PINBALL_TIERS.length; i++) {
    r -= weights[i];
    if (r <= 0) {
      tier = PINBALL_TIERS[i];
      break;
    }
  }

  // 在 14 个槽位中随机挑选 tier.lights 个不重复红灯槽位（按升序排列方便显示）
  const pool = Array.from({ length: PINBALL_SLOT_COUNT }, (_, i) => i);
  const litSlots = [];
  for (let k = 0; k < tier.lights; k++) {
    const idx = Math.floor(rng() * pool.length);
    litSlots.push(pool.splice(idx, 1)[0]);
  }
  litSlots.sort((a, b) => a - b);

  return {
    mult: tier.mult,
    lights: tier.lights,
    tag: tier.tag,
    rare: Boolean(tier.rare),
    litSlots,
  };
}

/**
 * 确定性 2D 倾斜钉板刚体弹跳物理仿真：
 * - power ∈ [0.18, 1.0] 控制弹簧拉杆发射初速（力度轻落右侧、力度重沿顶弧飞向左半区）
 * - 返回 60Hz 紧凑坐标轨迹 path: [[x, y], ...]、撞钉时刻数组 pegHitsMs、总时长 durationMs 与最终落入槽位 landingSlot
 */
export function simulatePinballShot({ power = 0.65, seed = 1 } = {}) {
  const rng = makePrng(seed);
  const clampedPower = Math.max(0.18, Math.min(1.0, Number(power) || 0.65));
  const {
    leftWall, playRightWall, outerRightWall, laneCenterX,
    laneTopY, archCenterY, archRadius, slotTopY, slotFloorY,
    ballRadius, pegRadius, gravity,
  } = PINBALL_BOARD;

  const slotW = (playRightWall - leftWall) / PINBALL_SLOT_COUNT;
  const minDistPeg = ballRadius + pegRadius;
  const minDistPegSq = minDistPeg * minDistPeg;

  // 起点位于右侧弹簧拉杆顶端
  let x = laneCenterX;
  let y = PINBALL_BOARD.launchY;
  let vx = (rng() - 0.5) * 10;
  // 力度决定冲上顶拱后的初速：轻拉落右半区、中拉落中区、重拉绕满顶弧落左半区！
  let vy = 725 + clampedPower * 285 + (rng() - 0.5) * 44;
  let exitedLane = false;

  const path = [[Math.round(x * 10) / 10, Math.round(y * 10) / 10]];
  const pegHitsMs = [];
  const pegStrengths = [];
  let lastPegSoundMs = -100;

  const dt = 1 / 120;
  const maxSteps = 120 * 7; // 最多 7 秒
  let settled = false;

  for (let step = 1; step <= maxSteps; step++) {
    // 1. 重力积分 + 极轻微空气与玻璃面阻尼
    vy -= gravity * dt;
    vx *= 0.9992;
    vy *= 0.9992;
    x += vx * dt;
    y += vy * dt;

    // 2. 顶部圆弧拱门约束（当 y >= archCenterY 时沿圆弧内壁反射/贴壁滑行）
    if (y >= archCenterY) {
      const dx = x;
      const dy = y - archCenterY;
      const dist = Math.hypot(dx, dy);
      const maxR = archRadius - ballRadius;
      if (dist > maxR && dist > 1e-4) {
        const nx = dx / dist;
        const ny = dy / dist;
        x = nx * maxR;
        y = archCenterY + ny * maxR;
        const vn = vx * nx + vy * ny;
        if (vn > 0) {
          // 沿弧光滑滑行（低法向反弹 + 低切向摩擦，高度还原钢珠冲顶绕弧手感！）
          vx -= 1.25 * vn * nx;
          vy -= 1.25 * vn * ny;
          vx *= 0.992;
          vy *= 0.992;
        }
      }
    }

    // 3. 左右外壁与单向防回流发射滑道隔板
    if (x < leftWall + ballRadius) {
      x = leftWall + ballRadius;
      if (vx < 0) vx = -vx * 0.62;
    }
    if (x > outerRightWall - ballRadius) {
      x = outerRightWall - ballRadius;
      if (vx > 0) vx = -vx * 0.62;
    }

    // 判定钢珠是否已经冲出右侧发射滑道进入左侧主钉板区
    if (!exitedLane && x <= playRightWall - ballRadius) {
      exitedLane = true;
    }

    // 未出滑道时保持在滑道内，出滑道后单向门关闭，右侧主墙挡在 playRightWall
    if (!exitedLane && y < laneTopY) {
      if (x < playRightWall + ballRadius) {
        x = playRightWall + ballRadius;
        if (vx < 0) vx = -vx * 0.35;
      }
    } else if (exitedLane && y < laneTopY) {
      if (x > playRightWall - ballRadius) {
        x = playRightWall - ballRadius;
        if (vx > 0) vx = -vx * 0.62;
      }
    }

    // 4. 金属圆钉碰撞（主钉板区内）
    if (exitedLane && y > slotTopY && y < 420) {
      for (let i = 0; i < PINBALL_PEGS.length; i++) {
        const p = PINBALL_PEGS[i];
        const dx = x - p.x;
        const dy = y - p.y;
        const dSq = dx * dx + dy * dy;
        if (dSq < minDistPegSq && dSq > 1e-6) {
          const d = Math.sqrt(dSq);
          const nx = dx / d;
          const ny = dy / d;
          x = p.x + nx * (minDistPeg + 0.2);
          y = p.y + ny * (minDistPeg + 0.2);
          const vn = vx * nx + vy * ny;
          if (vn < 0) {
            const rest = 0.56;
            vx -= (1 + rest) * vn * nx;
            vy -= (1 + rest) * vn * ny;
            // 极微防死平衡扰动，避免钢珠停在钉子正顶点
            if (Math.abs(vx) < 18) vx += (rng() < 0.5 ? -1 : 1) * (24 + rng() * 20);
            const nowMs = Math.round(step * dt * 1000);
            if (nowMs - lastPegSoundMs >= 42) {
              lastPegSoundMs = nowMs;
              pegHitsMs.push(nowMs);
              pegStrengths.push(Math.min(1, -vn / 540));
            }
          }
        }
      }
    }

    // 5. 底部 14 槽金属隔片碰撞与进槽引导
    if (exitedLane && y <= slotTopY + ballRadius) {
      for (let dIdx = 1; dIdx < PINBALL_SLOT_COUNT; dIdx++) {
        const divX = leftWall + dIdx * slotW;
        if (y >= slotTopY) {
          // 隔片顶部圆帽碰撞
          const dx = x - divX;
          const dy = y - slotTopY;
          const capR = ballRadius + 2.2;
          const dSq = dx * dx + dy * dy;
          if (dSq < capR * capR && dSq > 1e-6) {
            const d = Math.sqrt(dSq);
            const nx = dx / d;
            const ny = dy / d;
            x = divX + nx * capR;
            y = slotTopY + ny * capR;
            const vn = vx * nx + vy * ny;
            if (vn < 0) {
              vx -= 1.45 * vn * nx;
              vy -= 1.45 * vn * ny;
              if (Math.abs(vx) < 22) vx += (dx >= 0 ? 1 : -1) * 28;
            }
          }
        } else {
          // 已进入槽道内部：左右金属壁限位
          const halfThick = 1.6;
          if (Math.abs(x - divX) < ballRadius + halfThick) {
            x = x >= divX ? divX + ballRadius + halfThick : divX - ballRadius - halfThick;
            vx = -vx * 0.3;
          }
        }
      }
    }

    // 6. 槽底停球判定
    if (exitedLane && y <= slotFloorY + ballRadius) {
      y = slotFloorY + ballRadius;
      if (Math.abs(vy) < 65) {
        path.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
        settled = true;
        break;
      } else {
        vy = -vy * 0.28;
        vx *= 0.6;
      }
    }

    // 如果发力太轻导致没出滑道就掉回滑道底部，自动给一个补推使其飞出顶弧，永不卡死！
    if (!exitedLane && y <= 46 && vy < 0) {
      y = PINBALL_BOARD.launchY + 2;
      vy = 940;
    }

    // 每 2 步 (60Hz) 记录 1 个轨迹点
    if (step % 2 === 0) {
      path.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
    }
  }

  const landingSlot = slotIndexForX(x);
  const center = slotCenterX(landingSlot);
  // The last few millimetres roll to the centre of the slot rather than snap to it.
  for (let frame = 1; frame <= 5; frame++) {
    const remaining = (1 - frame / 5) ** 2;
    const endX = center + (x - center) * remaining;
    const endY = slotFloorY + ballRadius + (settled ? 0 : (y - slotFloorY - ballRadius) * remaining);
    path.push([Math.round(endX * 10) / 10, Math.round(endY * 10) / 10]);
  }

  return {
    landingSlot,
    path,
    pegHitsMs,
    pegStrengths,
    durationMs: Math.round((path.length - 1) * (1000 / 60)),
  };
}

/**
 * 给定轨迹 path 和已过去毫秒数 elapsedMs，60FPS 平滑插值钢珠 2D 坐标
 */
export function samplePinballPath(path, elapsedMs) {
  if (!Array.isArray(path) || path.length === 0) return { x: PINBALL_BOARD.laneCenterX, y: PINBALL_BOARD.launchY, done: true };
  const frameF = Math.max(0, elapsedMs / (1000 / 60));
  const idx = Math.floor(frameF);
  if (idx >= path.length - 1) {
    const last = path[path.length - 1];
    return { x: last[0], y: last[1], done: true };
  }
  const frac = frameF - idx;
  const a = path[idx];
  const b = path[idx + 1];
  return {
    x: a[0] + (b[0] - a[0]) * frac,
    y: a[1] + (b[1] - a[1]) * frac,
    done: false,
  };
}

/**
 * 《弹珠欢乐园》单人/云端权威状态机（支持多玩家各自独立局，互不抢球！）
 */
export class PinballArcadeEngine {
  constructor({ rng = Math.random, getPlayerAssets = null, onSettle = null } = {}) {
    this.rng = rng;
    this.getPlayerAssets = getPlayerAssets;
    this.onSettle = onSettle;
    this.nextRoundId = 1;
    this.sessions = new Map(); // playerId -> { roundId, phase: 'armed'|'flying', bet, mult, lights, tag, rare, litSlots, shot, launchedAt, settleAt, name }
    this.recentWins = [];
  }

  playerState(playerId) {
    const s = this.sessions.get(playerId);
    if (!s) return { phase: 'idle' };
    return {
      roundId: s.roundId,
      phase: s.phase,
      bet: s.bet,
      mult: s.mult,
      lights: s.lights,
      tag: s.tag,
      rare: s.rare,
      litSlots: [...s.litSlots],
    };
  }

  /**
   * 第 1 步：玩家投币并随机摇出倍率 + 点亮对应红灯（进入 'armed' 待发射状态）
   */
  startRound(playerId, { bet = 5, name = '' } = {}) {
    if (!PINBALL_BETS.includes(bet)) {
      return { ok: false, error: '请选择有效的投币档位' };
    }
    const cur = this.sessions.get(playerId);
    if (cur && (cur.phase === 'armed' || cur.phase === 'flying')) {
      return { ok: false, error: '当前弹珠局尚未结束，请先发射并等待落槽' };
    }

    const assets = typeof this.getPlayerAssets === 'function' ? this.getPlayerAssets(playerId) : null;
    const wealthMult = wealthOddsMultiplier(assets);
    const rolled = rollPinballRound(this.rng, wealthMult);

    const session = {
      roundId: this.nextRoundId++,
      phase: 'armed',
      bet,
      name,
      mult: rolled.mult,
      lights: rolled.lights,
      tag: rolled.tag,
      rare: rolled.rare,
      litSlots: rolled.litSlots,
      wealthMult,
      shot: null,
      launchedAt: 0,
      settleAt: 0,
    };
    this.sessions.set(playerId, session);

    return {
      ok: true,
      round: this.playerState(playerId),
    };
  }

  /**
   * 第 2 步：玩家蓄力松手发射钢珠，计算完整物理弹跳轨迹并预约到点派彩
   */
  launchBall(playerId, { power = 0.65, nowMs = Date.now(), forcedSeed = null } = {}) {
    const s = this.sessions.get(playerId);
    if (!s || s.phase !== 'armed') {
      return { ok: false, error: '请先选择投入币数并开始新局' };
    }
    const clampedPower = Math.max(0.18, Math.min(1.0, Number(power) || 0.65));
    let seed = forcedSeed !== null ? (forcedSeed >>> 0) : Math.floor(this.rng() * 0xffffffff) >>> 0;
    let shot = simulatePinballShot({ power: clampedPower, seed });
    let hitRed = s.litSlots.includes(shot.landingSlot);

    // 总资产动态概率调控（完全通过真实物理种子重采样实现，轨迹 100% 物理可复现无穿模）：
    // >5000 币大户命中红灯时按 (1 - wealthMult) 概率重采一次撞钉微扰；
    // <5000 币新手未中时按 (wealthMult - 1) 概率给予一次幸运重采机会。
    if (forcedSeed === null) {
      const wm = s.wealthMult ?? 1.0;
      if (wm < 1.0 && hitRed && this.rng() > wm) {
        seed = Math.floor(this.rng() * 0xffffffff) >>> 0;
        shot = simulatePinballShot({ power: clampedPower, seed });
        hitRed = s.litSlots.includes(shot.landingSlot);
      } else if (wm > 1.0 && !hitRed && this.rng() < Math.min(0.45, (wm - 1.0) * 1.1)) {
        seed = Math.floor(this.rng() * 0xffffffff) >>> 0;
        shot = simulatePinballShot({ power: clampedPower, seed });
        hitRed = s.litSlots.includes(shot.landingSlot);
      }
    }

    const payout = hitRed ? s.bet * s.mult : 0;

    s.phase = 'flying';
    s.shot = {
      seed,
      power: clampedPower,
      landingSlot: shot.landingSlot,
      durationMs: shot.durationMs,
      hitRed,
      payout,
    };
    s.launchedAt = nowMs;
    s.settleAt = nowMs + shot.durationMs;

    return {
      ok: true,
      launch: {
        roundId: s.roundId,
        bet: s.bet,
        mult: s.mult,
        litSlots: [...s.litSlots],
        power: clampedPower,
        seed,
        durationMs: shot.durationMs,
        landingSlot: shot.landingSlot,
      },
    };
  }

  /**
   * 推进所有飞行中的钢珠，到点即触发派彩回调并清理局状态
   */
  tick(nowMs = Date.now()) {
    let settledAny = false;
    for (const [playerId, s] of this.sessions.entries()) {
      if (s.phase !== 'flying') continue;
      if (nowMs < s.settleAt) continue;

      const result = {
        roundId: s.roundId,
        playerId,
        name: s.name,
        bet: s.bet,
        mult: s.mult,
        lights: s.lights,
        litSlots: [...s.litSlots],
        landingSlot: s.shot.landingSlot,
        hitRed: s.shot.hitRed,
        payout: s.shot.payout,
      };
      this.sessions.delete(playerId);

      if (result.hitRed && (result.payout >= 40 || result.mult >= 8)) {
        this.recentWins.unshift({
          id: result.roundId,
          name: result.name || '玩家',
          mult: result.mult,
          payout: result.payout,
        });
        if (this.recentWins.length > 6) this.recentWins.pop();
      }

      this.onSettle?.(result);
      settledAny = true;
    }
    return settledAny;
  }
}
