/**
 * 《黄金皇家赛马机 / Royal Golden Derby》前后端共用核心引擎（零 DOM 依赖）
 *
 * - 6 匹皇家赛马：支持「独赢 WIN」（6 选 1 猜冠军）与「连赢 QUINELLA」（15 组无序前二名）
 * - 三种场次：标准皇家杯 / 🌟 黄金双倍场（全场赔率 ×2） / 🔥 黑马狂飙场（冷门高赔频出）
 * - 自动循环状态机：betting（18s 押注）→ racing（12.5s 逆袭跑马）→ result（6s 冲线派彩）
 * - 深度接入 wealthOddsMultiplier：综合本局押注玩家的总资产动态乘数平滑调节开奖权重
 * - 超轻量同步：服务端封盘时仅需下发一次紧凑 racePlan，客户端 60FPS 确定性复现完整超车冲刺曲线
 */

import { wealthOddsMultiplier } from './jackpots.js';

export const DERBY_HORSES = Object.freeze([
  Object.freeze({ id: 1, name: '赤焰金驹', coat: 0xa83824, mane: 0x2a120c, saddle: 0xe63946, color: '#ff6b6b', baseWeight: 0.26 }),
  Object.freeze({ id: 2, name: '苍蓝疾风', coat: 0xc68e53, mane: 0x3b2313, saddle: 0x2563eb, color: '#60a5fa', baseWeight: 0.21 }),
  Object.freeze({ id: 3, name: '翡翠流星', coat: 0x6f4528, mane: 0x1e130b, saddle: 0x10b981, color: '#34d399', baseWeight: 0.18 }),
  Object.freeze({ id: 4, name: '紫电皇冠', coat: 0xdcd2be, mane: 0xf6f1e5, saddle: 0x9333ea, color: '#c084fc', baseWeight: 0.14 }),
  Object.freeze({ id: 5, name: '曜黑白龙', coat: 0x262932, mane: 0x0f1117, saddle: 0xf59e0b, color: '#fbbf24', baseWeight: 0.12 }),
  Object.freeze({ id: 6, name: '暗金黑马', coat: 0x4b2d1d, mane: 0xd9a441, saddle: 0xec4899, color: '#f472b6', baseWeight: 0.09 }),
]);

export const QUINELLA_PAIRS = Object.freeze([
  '1-2', '1-3', '1-4', '1-5', '1-6',
  '2-3', '2-4', '2-5', '2-6',
  '3-4', '3-5', '3-6',
  '4-5', '4-6',
  '5-6',
]);

export const DERBY_CHIPS = Object.freeze([1, 5, 10, 50]);
export const DERBY_MAX_BET = 500;
export const DERBY_HISTORY_LIMIT = 30;
export const DERBY_IDLE_TIMEOUT_MS = 30000;

export const DERBY_TIMING = Object.freeze({
  bettingMs: 18000,
  racingMs: 12500,
  resultMs: 6000,
});

export const DERBY_SPECIAL_LABELS = Object.freeze({
  normal: '皇家常规杯',
  double: '🌟 黄金双倍场 ×2',
  dark: '🔥 黑马狂飙场',
});

export function normalizeQuinellaKey(a, b) {
  const x = Number(a), y = Number(b);
  if (!Number.isInteger(x) || !Number.isInteger(y) || x === y || x < 1 || x > 6 || y < 1 || y > 6) return null;
  return x < y ? `${x}-${y}` : `${y}-${x}`;
}

function roundWinOdds(raw) {
  if (raw >= 20) return Math.min(60, Math.round(raw));
  if (raw >= 10) return Math.round(raw * 2) / 2;
  return Math.max(1.8, Math.round(raw * 10) / 10);
}

function roundQuinellaOdds(raw) {
  if (raw >= 30) return Math.min(260, Math.round(raw / 5) * 5);
  if (raw >= 12) return Math.round(raw);
  return Math.max(3.5, Math.round(raw * 2) / 2);
}

/**
 * 生成单局实力分布与独赢/连赢赔率表
 */
export function buildRoundBoard(rng = Math.random, forcedSpecial = null) {
  let special = forcedSpecial;
  if (!special) {
    const r = rng();
    special = r < 0.15 ? 'double' : r < 0.25 ? 'dark' : 'normal';
  }

  const rawWeights = DERBY_HORSES.map((h) => {
    const base = special === 'dark' ? (0.13 + (0.26 - h.baseWeight) * 0.55) : h.baseWeight;
    const form = 0.72 + rng() * 0.64; // 当局临场状态波动
    return base * form;
  });
  const sumW = rawWeights.reduce((a, b) => a + b, 0);
  const probs = rawWeights.map((w) => w / sumW);

  // 30 种有序冠亚军精确 Harville 概率 P(1st = i, 2nd = j)
  const orderedOutcomes = [];
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      if (i === j) continue;
      const p = probs[i] * (probs[j] / Math.max(1e-6, 1 - probs[i]));
      orderedOutcomes.push({ first: i + 1, second: j + 1, prob: p });
    }
  }

  const mult = special === 'double' ? 2 : 1;
  const rtp = 0.92;

  const winOdds = {};
  for (let i = 0; i < 6; i++) {
    winOdds[i + 1] = roundWinOdds((rtp / probs[i]) * mult);
  }

  const quinellaOdds = {};
  for (const key of QUINELLA_PAIRS) {
    const [a, b] = key.split('-').map(Number);
    const pab = probs[a - 1] * (probs[b - 1] / Math.max(1e-6, 1 - probs[a - 1]));
    const pba = probs[b - 1] * (probs[a - 1] / Math.max(1e-6, 1 - probs[b - 1]));
    quinellaOdds[key] = roundQuinellaOdds((rtp / Math.max(0.004, pab + pba)) * mult);
  }

  return { special, probs, orderedOutcomes, winOdds, quinellaOdds };
}

/**
 * 为已敲定的名次生成富有戏剧悬念的分段跑马剧本（紧凑可序列化）
 * finishOrder: 长度 6 的马号数组 [冠军, 亚军, 季军, 第4, 第5, 第6]
 */
export function buildRacePlan(finishOrder, rng = Math.random) {
  // 冲线时刻定在 progress = 0.92（留最后 8% 作冲过终点线后的顺势减速跑，观感自然不急刹）
  const finishDistances = [1.0];
  for (let rank = 1; rank < 6; rank++) {
    const gap = rank === 1
      ? 0.006 + rng() * 0.015 // 冠亚军经常上演半马身~鼻尖绝杀
      : 0.012 + rng() * 0.022;
    finishDistances.push(finishDistances[rank - 1] - gap);
  }

  // 每匹马在 t = [0, 0.25, 0.55, 0.80, 0.92, 1.00] 的归一化路程节点
  // 让前中期领跑者与最终冠军错位，制造弯道超车与直道逆袭！
  const tracks = {};
  for (let rank = 0; rank < 6; rank++) {
    const horseId = finishOrder[rank];
    const dEnd = finishDistances[rank];
    // 跑法风格：0=早熟领放，1=均速推进，2=末脚后追绝杀
    const style = rank === 0
      ? (rng() < 0.58 ? 2 : rng() < 0.5 ? 1 : 0)
      : rank === 1
        ? (rng() < 0.45 ? 0 : 1)
        : Math.floor(rng() * 3);

    let p25 = 0.25 * dEnd;
    let p55 = 0.56 * dEnd;
    let p80 = 0.84 * dEnd;

    if (style === 0) {
      // 早段猛冲抢头马，后段略微掉速
      p25 += 0.024 + rng() * 0.014;
      p55 += 0.026 + rng() * 0.014;
      p80 += 0.010 + rng() * 0.008;
    } else if (style === 2) {
      // 前半程蓄力落后，最后直道爆出金色末脚狂追！
      p25 -= 0.018 + rng() * 0.014;
      p55 -= 0.022 + rng() * 0.014;
      p80 -= 0.012 + rng() * 0.008;
    } else {
      p25 += (rng() - 0.5) * 0.016;
      p55 += (rng() - 0.5) * 0.018;
      p80 += (rng() - 0.5) * 0.012;
    }

    // 保证路程严格单调递增
    p25 = Math.max(0.16, Math.min(0.32, p25));
    p55 = Math.max(p25 + 0.20, Math.min(0.65, p55));
    p80 = Math.max(p55 + 0.18, Math.min(dEnd - 0.09, p80));
    const p100 = dEnd + (0.068 - rank * 0.004); // 冲过终点线后继续顺跑缓冲

    tracks[horseId] = [
      0,
      Number(p25.toFixed(4)),
      Number(p55.toFixed(4)),
      Number(p80.toFixed(4)),
      Number(dEnd.toFixed(4)),
      Number(p100.toFixed(4)),
    ];
  }

  return { finishOrder: [...finishOrder], tracks };
}

const PLAN_TIMES = [0, 0.25, 0.55, 0.80, 0.92, 1.0];

function evalPiecewiseSmooth(nodes, t) {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped <= 0) return { pos: 0, speed: 0 };
  for (let i = 0; i < PLAN_TIMES.length - 1; i++) {
    const t0 = PLAN_TIMES[i], t1 = PLAN_TIMES[i + 1];
    if (clamped <= t1 || i === PLAN_TIMES.length - 2) {
      const u = (clamped - t0) / (t1 - t0);
      const d0 = nodes[i], d1 = nodes[i + 1];
      // 起步段采用加速曲线，冲线后采用轻微减速曲线，中段平滑过渡
      let f = u;
      let df = 1;
      if (i === 0) {
        f = u * u * (2 - u); // 闸门弹开快速提速
        df = 2 * u * (1 - u) + u * u;
      } else if (i === PLAN_TIMES.length - 2) {
        f = 1 - Math.pow(1 - u, 1.45); // 过线后自然收缰减速
        df = 1.45 * Math.pow(1 - u, 0.45);
      } else {
        // 轻微余弦柔化段间速度拐点
        const linear = u;
        const smooth = u * u * (3 - 2 * u);
        f = linear * 0.78 + smooth * 0.22;
        df = 0.78 + 0.22 * 6 * u * (1 - u);
      }
      const pos = d0 + (d1 - d0) * f;
      const speed = ((d1 - d0) / (t1 - t0)) * Math.max(0.15, df);
      return { pos, speed };
    }
  }
  return { pos: nodes[nodes.length - 1], speed: 0.4 };
}

/**
 * 给定 racePlan 和归一化时间 progress01 ∈ [0, 1]，返回 6 匹马的实时路程、速度、冲刺光效与实时排名
 */
export function sampleDerbyRace(racePlan, progress01) {
  if (!racePlan || !racePlan.tracks) {
    return DERBY_HORSES.map((h, idx) => ({
      id: h.id,
      distance: 0,
      speed: 0,
      boosting: false,
      rank: idx + 1,
    }));
  }
  const states = DERBY_HORSES.map((h) => {
    const nodes = racePlan.tracks[h.id] || [0, 0.25, 0.55, 0.82, 0.96, 1.02];
    const { pos, speed } = evalPiecewiseSmooth(nodes, progress01);
    const finalSpurt = (nodes[4] - nodes[3]) / (0.92 - 0.80);
    const boosting = progress01 >= 0.74 && progress01 <= 0.93 && finalSpurt > 1.24;
    return { id: h.id, distance: pos, speed, boosting, rank: 1 };
  });

  const sorted = [...states].sort((a, b) => b.distance - a.distance);
  sorted.forEach((s, idx) => { s.rank = idx + 1; });
  return states;
}

/**
 * 计算单张注单在指定冠亚军结果下的总返奖币数（向下取整到整数枚，最低中奖至少返本+1）
 */
export function calculateBetPayout(slip, first, second, winOdds, quinellaOdds) {
  if (!slip) return { totalPayout: 0, hits: [] };
  const qKey = normalizeQuinellaKey(first, second);
  let total = 0;
  const hits = [];

  const winAmt = slip.win?.[first] || 0;
  if (winAmt > 0) {
    const odds = winOdds[first] || 2;
    const prize = Math.max(winAmt + 1, Math.round(winAmt * odds));
    total += prize;
    hits.push({ kind: 'win', target: String(first), bet: winAmt, odds, prize });
  }

  const qAmt = qKey ? (slip.quinella?.[qKey] || 0) : 0;
  if (qAmt > 0) {
    const odds = quinellaOdds[qKey] || 5;
    const prize = Math.max(qAmt + 1, Math.round(qAmt * odds));
    total += prize;
    hits.push({ kind: 'quinella', target: qKey, bet: qAmt, odds, prize });
  }

  return { totalPayout: total, hits };
}

/**
 * 权威赛马机状态机（云端主线程全局 1 实例，单机模式本地 1 实例）
 */
export class HorseDerbyEngine {
  constructor({
    rng = Math.random,
    timing = DERBY_TIMING,
    idleTimeoutMs = DERBY_IDLE_TIMEOUT_MS,
    getPlayerAssets = null,
    onRoundChange = null,
    onSettle = null,
    initialHistory = null,
    seedHistoryCount = 0,
  } = {}) {
    this.rng = rng;
    this.timing = { ...DERBY_TIMING, ...timing };
    this.idleTimeoutMs = Math.max(0, Number(idleTimeoutMs) || 0);
    this.getPlayerAssets = getPlayerAssets;
    this.onRoundChange = onRoundChange;
    this.onSettle = onSettle;

    this.roundId = 0;
    this.phase = 'betting';
    this.phaseStartedAt = 0;
    this.phaseDurationMs = this.timing.bettingMs;
    this.activeViewers = 0;
    this.emptySinceMs = Date.now();
    this.board = null;
    this.racePlan = null;
    this.winner = null; // { first, second, third, quinella }
    this.bets = new Map(); // playerId -> { total, win: {1..6}, quinella: {'1-2': amt}, name }
    this.poolTotals = { total: 0, win: {}, quinella: {} };
    this.history = []; // 最近 30 局 [{ roundId, first, second, third, quinella, winOdds, quinellaOdds, special }]

    if (Array.isArray(initialHistory) && initialHistory.length > 0) {
      const valid = initialHistory
        .filter((e) => e && Number.isInteger(e.first) && Number.isInteger(e.second) && e.first >= 1 && e.first <= 6 && e.second >= 1 && e.second <= 6 && e.first !== e.second)
        .slice(0, DERBY_HISTORY_LIMIT)
        .map((e, idx) => ({
          roundId: Number.isInteger(e.roundId) && e.roundId > 0 ? e.roundId : (initialHistory.length - idx),
          first: e.first,
          second: e.second,
          third: Number.isInteger(e.third) && e.third >= 1 && e.third <= 6 ? e.third : null,
          quinella: e.quinella || normalizeQuinellaKey(e.first, e.second),
          winOdds: Number(e.winOdds) || 3,
          quinellaOdds: Number(e.quinellaOdds) || 10,
          special: e.special === 'double' || e.special === 'dark' ? e.special : 'normal',
        }));
      this.history = valid;
      this.roundId = valid.reduce((maxId, e) => Math.max(maxId, e.roundId), 0);
    } else if (Number.isInteger(seedHistoryCount) && seedHistoryCount > 0) {
      this._seedInitialHistory(Math.min(DERBY_HISTORY_LIMIT, seedHistoryCount));
    }

    this.startBettingRound(Date.now());
  }

  _seedInitialHistory(count) {
    for (let k = 0; k < count; k++) {
      this.roundId++;
      this.board = buildRoundBoard(this.rng);
      const order = this._drawFinishOrder(null);
      const [first, second, third] = order;
      const quinella = normalizeQuinellaKey(first, second);
      this.history.unshift({
        roundId: this.roundId,
        first,
        second,
        third,
        quinella,
        winOdds: this.board.winOdds[first],
        quinellaOdds: this.board.quinellaOdds[quinella],
        special: this.board.special,
      });
    }
    if (this.history.length > DERBY_HISTORY_LIMIT) {
      this.history.length = DERBY_HISTORY_LIMIT;
    }
  }

  startBettingRound(nowMs = Date.now(), forcedSpecial = null) {
    this.roundId++;
    this.phase = 'betting';
    this.phaseStartedAt = nowMs;
    this.phaseDurationMs = this.timing.bettingMs;
    this.board = buildRoundBoard(this.rng, forcedSpecial);
    this.racePlan = null;
    this.winner = null;
    this.bets.clear();
    this.poolTotals = { total: 0, win: {}, quinella: {} };
    this.onRoundChange?.('betting', this);
  }

  playerSlip(playerId) {
    const s = this.bets.get(playerId);
    if (!s) return { total: 0, win: {}, quinella: {} };
    return {
      total: s.total,
      win: { ...s.win },
      quinella: { ...s.quinella },
    };
  }

  /**
   * 校验并记录一笔押注（扣款由调用方在确认 ok:true 后或外部原子执行）
   */
  placeBet(playerId, { kind, target, amount, name = '' }) {
    if (this.phase !== 'betting') {
      return { ok: false, error: '已封盘开跑，请等待下一局下注' };
    }
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return { ok: false, error: '押注数量无效' };
    }
    let key = null;
    if (kind === 'win') {
      const h = Number(target);
      if (!Number.isInteger(h) || h < 1 || h > 6) return { ok: false, error: '请选择 1~6 号赛马' };
      key = h;
    } else if (kind === 'quinella') {
      key = typeof target === 'string' && QUINELLA_PAIRS.includes(target) ? target : null;
      if (!key) return { ok: false, error: '连赢组合无效' };
    } else {
      return { ok: false, error: '押注类型无效' };
    }

    let slip = this.bets.get(playerId);
    if (!slip) {
      slip = { total: 0, win: {}, quinella: {}, name };
    }
    if (slip.total + amount > DERBY_MAX_BET) {
      return { ok: false, error: `单局最多押注 ${DERBY_MAX_BET} 枚代币` };
    }

    if (!this.bets.has(playerId)) this.bets.set(playerId, slip);
    if (name) slip.name = name;
    slip.total += amount;
    this.poolTotals.total += amount;
    if (kind === 'win') {
      slip.win[key] = (slip.win[key] || 0) + amount;
      this.poolTotals.win[key] = (this.poolTotals.win[key] || 0) + amount;
    } else {
      slip.quinella[key] = (slip.quinella[key] || 0) + amount;
      this.poolTotals.quinella[key] = (this.poolTotals.quinella[key] || 0) + amount;
    }

    return { ok: true, slip: this.playerSlip(playerId) };
  }

  /**
   * 封盘并结合场上下注玩家的总资产动态概率乘数抽出本局完整名次
   */
  _drawFinishOrder(forcedFirstSecond = null) {
    const outcomes = this.board.orderedOutcomes;
    let chosen = null;

    if (Array.isArray(forcedFirstSecond) && forcedFirstSecond.length >= 2) {
      chosen = { first: forcedFirstSecond[0], second: forcedFirstSecond[1] };
    } else {
      const playerMults = new Map();
      if (this.bets.size > 0 && typeof this.getPlayerAssets === 'function') {
        for (const playerId of this.bets.keys()) {
          const assets = this.getPlayerAssets(playerId);
          playerMults.set(playerId, wealthOddsMultiplier(assets));
        }
      }

      const weights = outcomes.map((out) => {
        if (this.bets.size === 0 || playerMults.size === 0) return out.prob;
        let totalPrize = 0;
        let weightedMult = 0;
        for (const [playerId, slip] of this.bets.entries()) {
          const { totalPayout } = calculateBetPayout(
            slip, out.first, out.second, this.board.winOdds, this.board.quinellaOdds
          );
          if (totalPayout > 0) {
            const m = playerMults.get(playerId) ?? 1;
            totalPrize += totalPayout;
            weightedMult += totalPayout * m;
          }
        }
        const factor = totalPrize > 0 ? (weightedMult / totalPrize) : 1.0;
        return out.prob * factor;
      });

      const sum = weights.reduce((a, b) => a + b, 0);
      let r = this.rng() * sum;
      chosen = outcomes[outcomes.length - 1];
      for (let i = 0; i < outcomes.length; i++) {
        r -= weights[i];
        if (r <= 0) {
          chosen = outcomes[i];
          break;
        }
      }
    }

    // 按剩余马匹的实力权重依次抽出第 3 ~ 第 6 名
    const order = [chosen.first, chosen.second];
    const remaining = [1, 2, 3, 4, 5, 6].filter((id) => !order.includes(id));
    while (remaining.length > 0) {
      const subW = remaining.map((id) => this.board.probs[id - 1]);
      const sum = subW.reduce((a, b) => a + b, 0);
      let r = this.rng() * sum;
      let pickIdx = remaining.length - 1;
      for (let i = 0; i < remaining.length; i++) {
        r -= subW[i];
        if (r <= 0) {
          pickIdx = i;
          break;
        }
      }
      order.push(remaining.splice(pickIdx, 1)[0]);
    }
    return order;
  }

  startRacing(nowMs = Date.now(), forcedFirstSecond = null) {
    const finishOrder = this._drawFinishOrder(forcedFirstSecond);
    this.phase = 'racing';
    this.phaseStartedAt = nowMs;
    this.phaseDurationMs = this.timing.racingMs;
    this.racePlan = buildRacePlan(finishOrder, this.rng);
    const [first, second, third] = finishOrder;
    this.winner = {
      first,
      second,
      third,
      quinella: normalizeQuinellaKey(first, second),
    };
    this.onRoundChange?.('racing', this);
  }

  finishRaceAndSettle(nowMs = Date.now()) {
    this.phase = 'result';
    this.phaseStartedAt = nowMs;
    this.phaseDurationMs = this.timing.resultMs;

    const { first, second, third, quinella } = this.winner;
    const entry = {
      roundId: this.roundId,
      first,
      second,
      third: third ?? null,
      quinella,
      winOdds: this.board.winOdds[first],
      quinellaOdds: this.board.quinellaOdds[quinella],
      special: this.board.special,
    };
    this.history.unshift(entry);
    if (this.history.length > DERBY_HISTORY_LIMIT) this.history.pop();

    const payouts = [];
    for (const [playerId, slip] of this.bets.entries()) {
      const { totalPayout, hits } = calculateBetPayout(
        slip, first, second, this.board.winOdds, this.board.quinellaOdds
      );
      payouts.push({
        playerId,
        name: slip.name,
        totalBet: slip.total,
        totalPayout,
        netGain: totalPayout - slip.total,
        hits,
      });
    }

    this.onSettle?.({
      roundId: this.roundId,
      winner: { ...entry },
      payouts,
    });
    this.onRoundChange?.('result', this);
  }

  setActiveViewers(count, nowMs = Date.now()) {
    const next = Math.max(0, Math.floor(Number(count) || 0));
    this.activeViewers = next;
    if (next > 0) {
      this.emptySinceMs = null;
      if (this.phase === 'idle') {
        this.startBettingRound(nowMs);
      }
    } else if (this.emptySinceMs === null) {
      this.emptySinceMs = nowMs;
    }
  }

  isIdleExpired(nowMs = Date.now()) {
    return (
      this.activeViewers === 0 &&
      this.emptySinceMs !== null &&
      nowMs - this.emptySinceMs >= this.idleTimeoutMs
    );
  }

  enterIdle(nowMs = Date.now()) {
    if (this.phase === 'idle') return;
    this.phase = 'idle';
    this.phaseStartedAt = nowMs;
    this.phaseDurationMs = 0;
    this.racePlan = null;
    this.winner = null;
    this.bets.clear();
    this.poolTotals = { total: 0, win: {}, quinella: {} };
    this.onRoundChange?.('idle', this);
  }

  tick(nowMs = Date.now()) {
    if (this.phase === 'idle') return false;
    const elapsed = nowMs - this.phaseStartedAt;
    if (this.phase === 'betting') {
      // 无人入座满 30 秒且本局无人下注时直接停止休眠；若已有人下注则照常跑完本局
      if (this.bets.size === 0 && this.isIdleExpired(nowMs)) {
        this.enterIdle(nowMs);
        return true;
      }
      if (elapsed < this.phaseDurationMs) return false;
      this.startRacing(nowMs);
      return true;
    }
    if (this.phase === 'racing') {
      // 正在进行的赛马必须完整赛完并派彩，绝不中途截断
      if (elapsed < this.phaseDurationMs) return false;
      this.finishRaceAndSettle(nowMs);
      return true;
    }
    if (elapsed < this.phaseDurationMs) return false;
    if (this.isIdleExpired(nowMs)) {
      this.enterIdle(nowMs);
      return true;
    }
    this.startBettingRound(nowMs);
    return true;
  }

  /**
   * 生成发给客户端的紧凑公开快照（不含其他玩家私密明细；在 racing 阶段才暴露 racePlan，防下注阶段剧透！）
   */
  publicState(nowMs = Date.now(), forPlayerId = null) {
    const isIdle = this.phase === 'idle';
    const elapsedMs = isIdle ? 0 : Math.max(0, Math.min(this.phaseDurationMs, nowMs - this.phaseStartedAt));
    const remainingMs = isIdle ? 0 : Math.max(0, this.phaseDurationMs - elapsedMs);
    return {
      roundId: this.roundId,
      phase: this.phase,
      activeViewers: this.activeViewers,
      special: this.board.special,
      elapsedMs: Math.round(elapsedMs),
      durationMs: this.phaseDurationMs,
      remainingMs: Math.round(remainingMs),
      winOdds: this.board.winOdds,
      quinellaOdds: this.board.quinellaOdds,
      poolTotals: {
        total: this.poolTotals.total,
        win: { ...this.poolTotals.win },
        quinella: { ...this.poolTotals.quinella },
      },
      racePlan: this.phase === 'betting' || isIdle ? null : this.racePlan,
      winner: this.phase === 'result' ? this.winner : null,
      history: this.history,
      ...(forPlayerId !== null ? { mySlip: this.playerSlip(forPlayerId) } : {}),
    };
  }
}
