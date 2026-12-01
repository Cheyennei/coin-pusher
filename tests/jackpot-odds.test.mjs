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

const { JACKPOT_BASE, JACKPOT_ODDS, jackpotOdds } = await import('../js/jackpots.js');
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
