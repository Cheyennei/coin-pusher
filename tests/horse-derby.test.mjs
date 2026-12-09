import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DERBY_HORSES,
  QUINELLA_PAIRS,
  DERBY_MAX_BET,
  DERBY_HISTORY_LIMIT,
  buildRoundBoard,
  buildRacePlan,
  sampleDerbyRace,
  calculateBetPayout,
  HorseDerbyEngine,
} from '../js/horse-derby.js';
import { analyzeDerbyTrend, paintDerbyTrendBoard } from '../js/derby-trend.js';
import { createCloudServer } from '../server/cloud-arcade.mjs';

function makeSeededRng(seed = 1234567) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function connectWS(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const queue = [];
    const waiters = [];
    ws.addEventListener('message', (ev) => {
      if (typeof ev.data !== 'string') return;
      const msg = JSON.parse(ev.data);
      const idx = waiters.findIndex((w) => w.pred(msg));
      if (idx >= 0) {
        const w = waiters.splice(idx, 1)[0];
        clearTimeout(w.timer);
        w.resolve(msg);
      } else {
        queue.push(msg);
      }
    });
    ws.nextMsg = (pred, timeoutMs = 4000) => {
      const hitIdx = queue.findIndex(pred);
      if (hitIdx >= 0) return Promise.resolve(queue.splice(hitIdx, 1)[0]);
      return new Promise((res, rej) => {
        const timer = setTimeout(() => rej(new Error('WS nextMsg timeout')), timeoutMs);
        waiters.push({ pred, resolve: res, timer });
      });
    };
    ws.addEventListener('open', () => resolve(ws), { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
}

test('HorseDerby board odds, race trajectory, and finish order are consistent and monotonic', () => {
  assert.equal(DERBY_HORSES.length, 6);
  assert.equal(QUINELLA_PAIRS.length, 15);

  const normalBoard = buildRoundBoard(makeSeededRng(42), 'normal');
  const doubleBoard = buildRoundBoard(makeSeededRng(42), 'double');
  for (let h = 1; h <= 6; h++) {
    assert.ok(normalBoard.winOdds[h] >= 1.8);
    assert.ok(doubleBoard.winOdds[h] > normalBoard.winOdds[h]);
  }
  for (const key of QUINELLA_PAIRS) {
    assert.ok(normalBoard.quinellaOdds[key] >= 3.5);
    assert.ok(doubleBoard.quinellaOdds[key] > normalBoard.quinellaOdds[key]);
  }

  const order = [6, 2, 4, 1, 5, 3];
  const plan = buildRacePlan(order, makeSeededRng(99));
  const atStart = sampleDerbyRace(plan, 0);
  assert.ok(atStart.every((s) => s.distance === 0));

  // 单调前进校验
  let prev = atStart;
  for (const p of [0.2, 0.5, 0.78, 0.92, 1.0]) {
    const cur = sampleDerbyRace(plan, p);
    for (let i = 0; i < 6; i++) {
      assert.ok(cur[i].distance > prev[i].distance, `Horse ${i + 1} must advance monotonically at ${p}`);
    }
    prev = cur;
  }

  // 冲线时刻 (t = 0.92) 严格对齐预定名次 [6, 2, 4, 1, 5, 3]
  const atFinish = sampleDerbyRace(plan, 0.92);
  const byRank = [...atFinish].sort((a, b) => a.rank - b.rank).map((s) => s.id);
  assert.deepEqual(byRank, order);
  const champ = atFinish.find((s) => s.id === 6);
  assert.ok(Math.abs(champ.distance - 1.0) < 1e-6);
});

test('HorseDerbyEngine enforces limits, hides racePlan during betting, and settles win + quinella payouts', () => {
  const settlements = [];
  const engine = new HorseDerbyEngine({
    rng: makeSeededRng(777),
    onSettle: (s) => settlements.push(s),
  });

  // 下注阶段公开状态绝不提前暴露 racePlan 或 winner
  const pubBetting = engine.publicState(Date.now(), 'p1');
  assert.equal(pubBetting.phase, 'betting');
  assert.equal(pubBetting.racePlan, null);
  assert.equal(pubBetting.winner, null);

  assert.equal(engine.placeBet('p1', { kind: 'win', target: 3, amount: 20, name: 'Alice' }).ok, true);
  assert.equal(engine.placeBet('p1', { kind: 'quinella', target: '2-3', amount: 10, name: 'Alice' }).ok, true);
  assert.equal(engine.placeBet('p1', { kind: 'win', target: 1, amount: DERBY_MAX_BET }).ok, false);

  engine.startRacing(Date.now(), [3, 2]);
  assert.equal(engine.phase, 'racing');
  assert.equal(engine.placeBet('p1', { kind: 'win', target: 3, amount: 5 }).ok, false);
  assert.ok(engine.publicState(Date.now(), 'p1').racePlan);

  const expected = calculateBetPayout(
    engine.playerSlip('p1'),
    3,
    2,
    engine.board.winOdds,
    engine.board.quinellaOdds
  );
  assert.equal(expected.hits.length, 2);
  assert.ok(expected.totalPayout > 30);

  engine.finishRaceAndSettle(Date.now());
  assert.equal(engine.phase, 'result');
  assert.equal(settlements.length, 1);
  assert.equal(settlements[0].payouts[0].totalPayout, expected.totalPayout);
  assert.equal(engine.history[0].quinella, '2-3');
});

test('HorseDerbyEngine wealth-based dynamic odds favor low-asset players over high-asset whales', () => {
  const runTrials = (assetValue) => {
    const rng = makeSeededRng(20261202);
    let wins = 0;
    const N = 1200;
    for (let i = 0; i < N; i++) {
      const eng = new HorseDerbyEngine({
        rng,
        getPlayerAssets: () => assetValue,
      });
      eng.placeBet('tester', { kind: 'win', target: 1, amount: 50 });
      eng.startRacing(Date.now());
      if (eng.winner.first === 1) wins++;
    }
    return wins;
  };

  const lowAssetWins = runTrials(200);    // 1.288x 加成
  const highAssetWins = runTrials(30000); // 0.458x 限制
  assert.ok(
    lowAssetWins > highAssetWins + 60,
    `Expected low-asset wins (${lowAssetWins}) to exceed high-asset wins (${highAssetWins}) significantly`
  );
  assert.ok(highAssetWins > 50, 'High-asset player must still retain non-zero fair winning chance');
});

test('CloudArcade multiplayer derby syncs bets, enforces proximity, grows jackpots, and credits payouts', async () => {
  const app = createCloudServer();
  await app.ready;
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const url = `ws://127.0.0.1:${app.server.address().port}/ws`;
  let ws1, ws2;
  try {
    ws1 = await connectWS(url);
    ws2 = await connectWS(url);
    ws1.send(JSON.stringify({ type: 'join' }));
    ws2.send(JSON.stringify({ type: 'join' }));
    const w1 = await ws1.nextMsg((m) => m.type === 'welcome');
    const w2 = await ws2.nextMsg((m) => m.type === 'welcome');
    assert.equal(w1.derby.phase, 'betting');

    const g1 = app.arcade.guests.get(w1.token);
    const g2 = app.arcade.guests.get(w2.token);

    // 1. 未走到赛马沙盘前下注被拒
    g1.x = -2500;
    g1.z = 1200;
    ws1.send(JSON.stringify({ type: 'derby_bet', bets: [{ kind: 'win', target: 2, amount: 10 }] }));
    assert.equal((await ws1.nextMsg((m) => m.type === 'derby_error')).type, 'derby_error');

    // 2. 给两人发放随身代币并站到赛马沙盘旁下注
    app.arcade.accounts.change(g1.accountId, -100, 100);
    app.arcade.accounts.change(g2.accountId, -100, 100);
    g1.x = 0; g1.z = 2600;
    g2.x = 200; g2.z = 2600;

    const jpBefore = app.arcade.jackpots.snapshot().reduce((a, b) => a + b, 0);
    ws1.send(JSON.stringify({
      type: 'derby_bet',
      bets: [
        { kind: 'win', target: 2, amount: 20 },
        { kind: 'quinella', target: '2-5', amount: 10 },
      ],
    }));
    const ack1 = await ws1.nextMsg((m) => m.type === 'derby_bet_ok');
    assert.equal(ack1.mySlip.total, 30);
    assert.equal(app.arcade.wallet(g1).carried, 70);

    const jpAfter = app.arcade.jackpots.snapshot().reduce((a, b) => a + b, 0);
    assert.ok(jpAfter > jpBefore, 'Derby bets should contribute to shared JackpotBank');

    // 玩家 2 收到池底同步广播并下注另一匹马
    const poolSync = await ws2.nextMsg((m) => m.type === 'derby_pool');
    assert.equal(poolSync.poolTotals.total, 30);

    ws2.send(JSON.stringify({ type: 'derby_bet', bets: [{ kind: 'win', target: 4, amount: 15 }] }));
    await ws2.nextMsg((m) => m.type === 'derby_bet_ok');

    // 3. 权威服务端开闸锁定 [2, 5] 冠亚军并结算派彩
    const winOdds2 = app.arcade.derby.board.winOdds[2];
    const qOdds25 = app.arcade.derby.board.quinellaOdds['2-5'];
    const expectedPayout = Math.max(21, Math.round(20 * winOdds2)) + Math.max(11, Math.round(10 * qOdds25));

    app.arcade.derby.startRacing(Date.now(), [2, 5]);
    const racingMsg = await ws1.nextMsg((m) => m.type === 'derby_state' && m.derby.phase === 'racing');
    assert.deepEqual(racingMsg.derby.racePlan.finishOrder.slice(0, 2), [2, 5]);

    app.arcade.derby.finishRaceAndSettle(Date.now());
    const res1 = await ws1.nextMsg((m) => m.type === 'derby_result');
    const res2 = await ws2.nextMsg((m) => m.type === 'derby_result');
    assert.equal(res1.totalPayout, expectedPayout);
    assert.equal(res2.totalPayout, 0);
    assert.equal(app.arcade.wallet(g1).carried, 70 + expectedPayout);
    assert.equal(app.arcade.wallet(g2).carried, 85);
    assert.deepEqual(app.arcade.accounts.state(g1.accountId).machineActivity.derby.totals,
      { input:30,payout:expectedPayout,entries:2,redeemed:0 });

    // 大奖触发全厅金色播报
    if (expectedPayout >= 60 || qOdds25 >= 15) {
      const annTick = await ws2.nextMsg((m) => m.type === 'cloud_tick' && Array.isArray(m.ann) && m.ann.some((a) => a.unit === 'derby'));
      assert.ok(annTick);
    }
  } finally {
    ws1?.close();
    ws2?.close();
    await app.close();
  }
});

test('makeHorseDerbyTable builds 3D meshes and animates betting, racing, and result states cleanly', async () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: () => ({
      width: 64,
      height: 64,
      getContext: () => new Proxy({}, {
        get: (_t, p) => (p === 'createLinearGradient' || p === 'createRadialGradient'
          ? () => ({ addColorStop() {} })
          : () => ({ width: 12 })),
      }),
    }),
  };
  try {
    const T = await import('../vendor/three-0.180.0/three.module.min.js');
    const { makeHorseDerbyTable } = await import('../js/derby-world.js');
    const room = new T.Group();
    const obstacles = [];
    const table = makeHorseDerbyTable(room, obstacles, { x: 0, z: 3380, reach: 1120 }, false);
    assert.equal(obstacles.length, 1);

    const eng = new HorseDerbyEngine({ rng: makeSeededRng(2026) });
    assert.equal(table.update(eng.publicState(Date.now()), 1.0), null);
    const landscape = table.frameCamera(1.8);
    assert.ok(landscape.isOrthographicCamera);
    assert.ok(landscape.right > landscape.top);
    const portrait = table.frameCamera(0.55);
    assert.ok(portrait.top > portrait.right);
    assert.ok(portrait.position.x > 0);
    eng.startRacing(Date.now(), [4, 1]);
    const racing = table.update({ ...eng.publicState(Date.now()), liveElapsedMs: 6000 }, 2.5);
    assert.deepEqual(racing.map(horse => horse.rank), [1, 2, 3, 4, 5, 6]);
    eng.finishRaceAndSettle(Date.now());
    const finish = table.update(eng.publicState(Date.now()), 4.0);
    assert.deepEqual(finish.slice(0, 2).map(horse => horse.id), [4, 1]);
    assert.ok(table.trendStand);
    assert.equal(table.trendHitTargets.length, 2);
    assert.ok(table.trendObstacle && table.trendObstacle.w > 0);
  } finally {
    globalThis.document = prevDoc;
  }
});

test('analyzeDerbyTrend computes misses, streaks, hot/cold horses, quinellas, and paints board cleanly', () => {
  // 最新在前：第5期 #2冠#5亚, 第4期 #1冠#2亚, 第3期 #1冠#4亚, 第2期 #6冠#1亚, 第1期 #2冠#3亚
  const history = [
    { roundId: 5, first: 2, second: 5, third: 1, quinella: '2-5', winOdds: 4.2, quinellaOdds: 15, special: 'normal' },
    { roundId: 4, first: 1, second: 2, third: 3, quinella: '1-2', winOdds: 3.1, quinellaOdds: 8.5, special: 'double' },
    { roundId: 3, first: 1, second: 4, third: 6, quinella: '1-4', winOdds: 2.8, quinellaOdds: 11, special: 'normal' },
    { roundId: 2, first: 6, second: 1, third: 5, quinella: '1-6', winOdds: 12, quinellaOdds: 26, special: 'dark' },
    { roundId: 1, first: 2, second: 3, third: 4, quinella: '2-3', winOdds: 4.5, quinellaOdds: 14, special: 'normal' },
  ];

  const trend = analyzeDerbyTrend(history, 30);
  assert.equal(trend.total, 5);
  // 彩票店走势顺序：由旧到新（#1 在首行，#5 在末行）
  assert.deepEqual(trend.rows.map((r) => r.roundId), [1, 2, 3, 4, 5]);
  assert.equal(trend.rows[0].sum, 5);   // 2 + 3
  assert.equal(trend.rows[0].span, 1);  // |2 - 3|
  assert.equal(trend.rows[0].parity, '双');
  assert.equal(trend.rows[0].size, '小');
  assert.equal(trend.rows[3].isRepeat, true); // #4 与 #3 均为 1 号连庄

  // 1 号：赢 2 次（第3、4期），当前遗漏 1（第5期），最大遗漏 2（第1、2期），最大连出 2
  const st1 = trend.horseStats[0];
  assert.equal(st1.wins, 2);
  assert.equal(st1.currentMiss, 1);
  assert.equal(st1.maxMiss, 2);
  assert.equal(st1.maxStreak, 2);

  // 2 号：赢 2 次（第1、5期），当前遗漏 0，最大遗漏 3（第2、3、4期）
  const st2 = trend.horseStats[1];
  assert.equal(st2.wins, 2);
  assert.equal(st2.currentMiss, 0);
  assert.equal(st2.maxMiss, 3);

  // 3/4/5 号全程未夺冠，当前遗漏均为 5
  assert.equal(trend.horseStats[2].currentMiss, 5);
  assert.equal(trend.hotHorse.id, 2); // 1 号与 2 号同为 2 冠，2 号最近刚出排最热
  assert.equal(trend.coldHorse.currentMiss, 5);
  assert.equal(trend.doubleCount, 1);
  assert.equal(trend.darkCount, 1);

  // seedHistoryCount 与 initialHistory 校验
  const seeded = new HorseDerbyEngine({ rng: makeSeededRng(20261209), seedHistoryCount: 16 });
  assert.equal(seeded.history.length, 16);
  assert.equal(seeded.roundId, 17);
  const restored = new HorseDerbyEngine({ rng: makeSeededRng(1), initialHistory: seeded.history });
  assert.equal(restored.history.length, 16);
  assert.equal(restored.roundId, 17);

  // 超过 DERBY_HISTORY_LIMIT 时自动截断到 30 期
  for (let i = 0; i < 20; i++) {
    restored.startRacing(Date.now());
    restored.finishRaceAndSettle(Date.now());
    restored.startBettingRound(Date.now());
  }
  assert.equal(restored.history.length, DERBY_HISTORY_LIMIT);

  // Canvas 走势图绘制冒烟
  const calls = [];
  const fakeCtx = new Proxy({}, {
    get: (_t, prop) => {
      if (prop === 'createLinearGradient') return () => ({ addColorStop() {} });
      return (...args) => { calls.push([prop, args]); };
    },
  });
  paintDerbyTrendBoard(fakeCtx, 1024, 1120, restored.history, { roundId: restored.roundId, phase: 'betting' });
  assert.ok(calls.length > 100);
});

test('CloudArcade persists derby trend history to disk across restarts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'derby-trend-persist-'));
  let app1, app2;
  try {
    app1 = createCloudServer({ machineStateDir: dir, stateFile: path.join(dir, 'accounts.json') });
    await app1.ready;
    assert.equal(app1.arcade.derby.history.length, 16);
    const roundBefore = app1.arcade.derby.roundId;

    app1.arcade.derby.startRacing(Date.now(), [6, 3]);
    app1.arcade.derby.finishRaceAndSettle(Date.now());
    assert.equal(app1.arcade.derby.history[0].roundId, roundBefore);
    assert.equal(app1.arcade.derby.history[0].quinella, '3-6');
    await app1.close();
    app1 = null;

    app2 = createCloudServer({ machineStateDir: dir, stateFile: path.join(dir, 'accounts.json') });
    await app2.ready;
    assert.equal(app2.arcade.derby.history.length, 17);
    assert.equal(app2.arcade.derby.history[0].roundId, roundBefore);
    assert.equal(app2.arcade.derby.history[0].quinella, '3-6');
    assert.equal(app2.arcade.derby.roundId, roundBefore + 1);
  } finally {
    if (app1) await app1.close();
    if (app2) await app2.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HorseDerbyEngine stops after 30s with no seated players, finishes in-progress race first, and wakes on sit', () => {
  let t = 100_000;
  const eng = new HorseDerbyEngine({
    rng: makeSeededRng(20261209),
    idleTimeoutMs: 30_000,
  });

  // 1. 有人入座后正常开跑
  eng.setActiveViewers(1, t);
  eng.startBettingRound(t);
  eng.placeBet('p1', { kind: 'win', target: 1, amount: 10 });
  t += 18_000;
  eng.tick(t);
  assert.equal(eng.phase, 'racing');

  // 2. 正在跑马中途最后一人离座，就算离座超过 30 秒，正在进行的赛马也必须完整跑完结算后才关闭
  eng.setActiveViewers(0, t + 1000);
  eng.emptySinceMs = t - 35_000; // 模拟已无人超过 30 秒
  assert.equal(eng.tick(t + 5000), false);
  assert.equal(eng.phase, 'racing', '正在进行的赛马绝不能中途强停');

  // 跑完 12.5s 后正常冲线派彩进入 result
  t += 12_500;
  assert.equal(eng.tick(t), true);
  assert.equal(eng.phase, 'result');
  assert.equal(eng.history.length, 1);

  // result 展示 6s 结束后，因无人满 30 秒，自动关闭进入 idle 休眠
  t += 6_000;
  assert.equal(eng.tick(t), true);
  assert.equal(eng.phase, 'idle');
  assert.equal(eng.tick(t + 60_000), false, '休眠后不再空转');

  // 3. 新玩家坐上赛马座椅，立刻唤醒进入 betting
  eng.setActiveViewers(1, t + 61_000);
  assert.equal(eng.phase, 'betting');

  // 4. 新局开始后马上离座：在 30 秒内会正常开跑并赛完，赛完结果展示结束后因无人已满 30 秒自动关闭休眠
  const wakeAt = t + 61_000;
  eng.setActiveViewers(0, wakeAt + 1_000);
  // 18s 下注结束时无人仅 17s (<30s)，正常开跑
  eng.tick(wakeAt + 18_000);
  assert.equal(eng.phase, 'racing');
  // 12.5s 跑完冲线（此时无人 29.5s），进入 result
  eng.tick(wakeAt + 30_500);
  assert.equal(eng.phase, 'result');
  // 6s 结果展示结束（此时无人 35.5s >= 30s），自动关闭进入 idle
  assert.equal(eng.tick(wakeAt + 36_500), true);
  assert.equal(eng.phase, 'idle');
});
