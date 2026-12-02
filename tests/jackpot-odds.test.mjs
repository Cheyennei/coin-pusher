import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = {};
globalThis.Image = class {
  set src(_) {}
  decode() { return Promise.resolve(); }
};
globalThis.document = {
  createElement: () => ({
    width: 0, height: 0,
    getContext: () => new Proxy({}, {
      get: (_t, prop) => (prop === 'createLinearGradient' || prop === 'createRadialGradient'
        ? () => ({ addColorStop() {} })
        : () => {}),
    }),
  }),
};

const { JACKPOT_BASE, JACKPOT_ODDS, WEALTH_ODDS, jackpotOdds, wealthOddsMultiplier } = await import('../js/jackpots.js');
const { MAGICIAN_INDEX } = await import('../js/config.js');
const { CenterScreen } = await import('../js/screen.js');

test('jackpotOdds scales linearly from base to cap with jackpot overflow and resets per tier', () => {
  const baseOdds = jackpotOdds(JACKPOT_BASE);
  assert.equal(baseOdds.JP1, JACKPOT_ODDS.JP1.base);
  assert.equal(baseOdds.JP2, JACKPOT_ODDS.JP2.base);
  assert.equal(baseOdds.JP3, JACKPOT_ODDS.JP3.base);
  assert.equal(baseOdds.ALL, JACKPOT_ODDS.ALL.base);

  // 单池 +125 币对应等效全厅投币 1000 币 (125 * 8 = 1000)
  const at1000 = jackpotOdds({
    JP1: JACKPOT_BASE.JP1 + 125,
    JP2: JACKPOT_BASE.JP2 + 125,
    JP3: JACKPOT_BASE.JP3 + 125,
    ALL: JACKPOT_BASE.ALL + 125,
  });
  assert.ok(Math.abs(at1000.JP1 - 0.017) < 1e-9);
  assert.ok(Math.abs(at1000.JP2 - 0.0058) < 1e-9);
  assert.ok(Math.abs(at1000.JP3 - 0.0017) < 1e-9);
  assert.ok(Math.abs(at1000.ALL - 0.0009) < 1e-9);

  // 兼容数组格式输入 [jp1, jp2, jp3, all]（云端 JackpotBank 快照格式）
  const fromArr = jackpotOdds([
    JACKPOT_BASE.JP1 + 125,
    JACKPOT_BASE.JP2 + 125,
    JACKPOT_BASE.JP3 + 125,
    JACKPOT_BASE.ALL + 125,
  ]);
  assert.deepEqual(fromArr, at1000);

  // 极高水位精确封顶
  const capped = jackpotOdds({ JP1: 99999, JP2: 99999, JP3: 99999, ALL: 99999 });
  assert.equal(capped.JP1, JACKPOT_ODDS.JP1.max);
  assert.equal(capped.JP2, JACKPOT_ODDS.JP2.max);
  assert.equal(capped.JP3, JACKPOT_ODDS.JP3.max);
  assert.equal(capped.ALL, JACKPOT_ODDS.ALL.max);

  // 仅重置 JP1 后，JP1 回落到基础概率，JP2/JP3/ALL 仍保持高水位
  const afterJp1Reset = jackpotOdds({
    JP1: JACKPOT_BASE.JP1,
    JP2: JACKPOT_BASE.JP2 + 125,
    JP3: JACKPOT_BASE.JP3 + 125,
    ALL: JACKPOT_BASE.ALL + 125,
  });
  assert.equal(afterJp1Reset.JP1, JACKPOT_ODDS.JP1.base);
  assert.ok(Math.abs(afterJp1Reset.JP2 - 0.0058) < 1e-9);
});

test('CenterScreen.rollBalancedGrid honors dynamic JP odds and rolls valid ALL full-board grids', (t) => {
  const jackpots = {
    JP1: JACKPOT_BASE.JP1 + 125, // 1.70%
    JP2: JACKPOT_BASE.JP2 + 125, // 0.58%
    JP3: JACKPOT_BASE.JP3 + 125, // 0.17%
    ALL: JACKPOT_BASE.ALL + 125, // 0.09%
  };
  const screen = new CenterScreen({ getJackpots: () => jackpots });
  const odds = jackpotOdds(jackpots);

  // 精确定位到 4 个 JP 区间中点验证生成盘面
  const targets = [
    { name: 'JP1', r: 0.077 + odds.JP1 * 0.5, check: (g) => g[3] === MAGICIAN_INDEX && g[4] === MAGICIAN_INDEX && g[5] === MAGICIAN_INDEX },
    { name: 'JP2', r: 0.077 + odds.JP1 + odds.JP2 * 0.5, check: (g) => g[0] === MAGICIAN_INDEX && g[1] === MAGICIAN_INDEX && g[2] === MAGICIAN_INDEX },
    { name: 'JP3', r: 0.077 + odds.JP1 + odds.JP2 + odds.JP3 * 0.5, check: (g) => g[6] === MAGICIAN_INDEX && g[7] === MAGICIAN_INDEX && g[8] === MAGICIAN_INDEX },
    { name: 'ALL', r: 0.077 + odds.JP1 + odds.JP2 + odds.JP3 + odds.ALL * 0.5, check: (g) => g.every((v) => v === g[0]) && g[0] !== MAGICIAN_INDEX },
  ];

  for (const item of targets) {
    let calls = 0;
    const mock = t.mock.method(Math, 'random', () => (calls++ === 0 ? item.r : 0.25));
    const grid = screen.rollBalancedGrid();
    mock.mock.restore();
    assert.equal(item.check(grid), true, `${item.name} grid mismatch: ${grid.join(',')}`);
  }
});

test('wealthOddsMultiplier boosts below 5000 coins and smoothly restricts above 5000 coins', () => {
  // 未传值回退 1.0，保持兼容
  assert.equal(wealthOddsMultiplier(null), 1);
  assert.equal(wealthOddsMultiplier(undefined), 1);
  assert.equal(wealthOddsMultiplier(NaN), 1);

  // 关键档位精确值校验
  assert.ok(Math.abs(wealthOddsMultiplier(0) - WEALTH_ODDS.maxMult) < 1e-9);
  assert.ok(Math.abs(wealthOddsMultiplier(-50) - WEALTH_ODDS.maxMult) < 1e-9);
  assert.ok(Math.abs(wealthOddsMultiplier(200) - 1.288) < 1e-9);
  assert.ok(Math.abs(wealthOddsMultiplier(2500) - 1.15) < 1e-9);
  assert.ok(Math.abs(wealthOddsMultiplier(5000) - 1.0) < 1e-9);
  assert.ok(Math.abs(wealthOddsMultiplier(10000) - 0.675) < 1e-9);
  assert.ok(Math.abs(wealthOddsMultiplier(20000) - 0.5125) < 1e-9);
  assert.ok(Math.abs(wealthOddsMultiplier(50000) - 0.415) < 1e-9);

  // 单调递减且永不跌破 minMult 保底
  const points = [0, 200, 1000, 2500, 4000, 5000, 7500, 10000, 15000, 20000, 50000, 500000];
  for (let i = 1; i < points.length; i++) {
    assert.ok(wealthOddsMultiplier(points[i]) < wealthOddsMultiplier(points[i - 1]));
  }
  assert.ok(wealthOddsMultiplier(1e9) > WEALTH_ODDS.minMult);
  assert.ok(wealthOddsMultiplier(1e9) - WEALTH_ODDS.minMult < 1e-4);
});

test('CenterScreen.rollBalancedGrid applies wealthOddsMultiplier across all prize tiers', (t) => {
  const jackpots = {
    JP1: JACKPOT_BASE.JP1 + 125, // 1.70%
    JP2: JACKPOT_BASE.JP2,
    JP3: JACKPOT_BASE.JP3,
    ALL: JACKPOT_BASE.ALL,
  };
  let assets = 200; // 1.288x -> 非 JP 总概率 7.7% * 1.288 = 9.9176%, JP1 = 1.7% * 1.288 = 2.1896%
  const screen = new CenterScreen({
    getJackpots: () => jackpots,
    getPlayerAssets: () => assets,
  });

  // 在原 1.0x 下 r = 0.088 位于 JP1 区间；在 200 币 1.288x 下 0.088 < 0.051*1.288 + 0.015*1.288 + 0.003*1.288 = 0.088872，应中双线而非 JP1；
  // r = 0.11 位于低资产扩展后的 JP1 区间 (0.099176 ~ 0.121072)，在 1.0x 下原本必为未中奖
  let calls = 0;
  let mock = t.mock.method(Math, 'random', () => (calls++ === 0 ? 0.11 : 0.25));
  let grid = screen.rollBalancedGrid();
  mock.mock.restore();
  assert.equal(grid[3], MAGICIAN_INDEX);
  assert.equal(grid[4], MAGICIAN_INDEX);
  assert.equal(grid[5], MAGICIAN_INDEX);

  // 切到 20000 币大户 (0.5125x)：全部奖项合计约 (0.077 + 0.0181) * 0.5125 = 0.04874，r = 0.06 必然 Miss
  assets = 20000;
  calls = 0;
  mock = t.mock.method(Math, 'random', () => (calls++ === 0 ? 0.06 : 0.25));
  grid = screen.rollBalancedGrid();
  mock.mock.restore();
  // 验证确实是未中奖盘面（无任意三连线、非全盘）
  const lines = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 4, 8], [2, 4, 6]];
  assert.ok(lines.every(([a, b, c]) => !(grid[a] === grid[b] && grid[b] === grid[c])));
});
