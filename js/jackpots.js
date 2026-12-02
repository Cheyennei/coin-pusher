export const JACKPOT_BASE = Object.freeze({ JP1: 500, JP2: 1000, JP3: 3000, ALL: 3500 });
export const JACKPOT_KEYS = Object.keys(JACKPOT_BASE);

/**
 * 动态 JP 概率参数（爽玩娱乐档，按单次 SPIN 概率计）：
 * - 每投 1 币随机向 4 个 JP 池之一注水 0.5 ± 0.2（均摊单池 +0.125 币/投币）
 * - 因此单池增量 overflow = max(0, 当前池值 - 底池) 对应的等效全厅投币数约为 overflow * 8
 * - 任意一档开出并重置回底池后，仅该档概率回落至 base，其余未开档位继续累计上涨
 */
export const JACKPOT_ODDS = Object.freeze({
  JP1: Object.freeze({ base: 0.0020, perCoin: 0.0015 / 100, max: 0.050 }),
  JP2: Object.freeze({ base: 0.0008, perCoin: 0.0005 / 100, max: 0.030 }),
  JP3: Object.freeze({ base: 0.0002, perCoin: 0.00015 / 100, max: 0.020 }),
  ALL: Object.freeze({ base: 0.0001, perCoin: 0.00008 / 100, max: 0.015 }),
});

/**
 * 基于玩家总资产（账户余额 + 随身代币 + 所坐机台币槽）的双向平滑动态概率参数：
 * - 5000 币为分界点（1.00× 原概率）
 * - 0 ~ 5000 币：资产越低加成越高，线性平滑至最高 1.30×
 * - > 5000 币：资产越多衰减越明显，双曲平滑收敛至保底 0.35×（10,000 币约 0.675×）
 */
export const WEALTH_ODDS = Object.freeze({
  pivot: 5000,
  maxMult: 1.30,
  minMult: 0.35,
  halfSpan: 5000,
});

/**
 * 计算玩家总资产对应的实时中奖概率乘数。
 * 未提供或非有限数值时回退 1.0（保持原标准概率）。
 */
export function wealthOddsMultiplier(totalAssets = null) {
  if (typeof totalAssets !== 'number' || !Number.isFinite(totalAssets)) return 1;
  const assets = Math.max(0, totalAssets);
  const { pivot, maxMult, minMult, halfSpan } = WEALTH_ODDS;
  if (assets <= pivot) {
    return 1 + (maxMult - 1) * (1 - assets / pivot);
  }
  return minMult + (1 - minMult) * (halfSpan / (halfSpan + (assets - pivot)));
}

/**
 * 根据当前 JP 奖池水位计算各档 JP 的单次 SPIN 实时概率。
 * 兼容对象 { JP1, JP2, JP3, ALL } 或顺序数组 [jp1, jp2, jp3, all]。
 */
export function jackpotOdds(jackpots = null) {
  const result = {};
  for (let i = 0; i < JACKPOT_KEYS.length; i++) {
    const key = JACKPOT_KEYS[i];
    const cfg = JACKPOT_ODDS[key];
    const baseVal = JACKPOT_BASE[key];
    let current = baseVal;
    if (Array.isArray(jackpots)) {
      if (typeof jackpots[i] === 'number' && Number.isFinite(jackpots[i])) current = jackpots[i];
    } else if (jackpots && typeof jackpots[key] === 'number' && Number.isFinite(jackpots[key])) {
      current = jackpots[key];
    }
    const overflow = Math.max(0, current - baseVal);
    const eqCoins = overflow * 8;
    result[key] = Math.min(cfg.max, cfg.base + eqCoins * cfg.perCoin);
  }
  return result;
}

export function jackpotContribution() {
  const index = Math.floor(Math.random() * JACKPOT_KEYS.length);
  const cents = 30 + Math.round(Math.random() * 40);
  return { index, cents };
}
