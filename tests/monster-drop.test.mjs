import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DROP_GEOM,
  DROP_SECTORS,
  DROP_JACKPOT_BASE,
  wheelAngleAt,
  sectorPositionAt,
  resolveDropOutcome,
  sampleBallPose,
  MonsterDropEngine,
} from '../js/monster-drop.js';
import { createCloudServer } from '../server/cloud-arcade.mjs';

function makeSeededRng(seed = 987654321) {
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

test('MonsterDrop timing aim, 3D bounce trajectory, and wealth dynamic odds work accurately', () => {
  assert.equal(DROP_SECTORS.length, 16);

  // 当转盘释放角使得 fallMs 后孔 #0 (JACKPOT) 正好转到正前方 (0, +holeRadius) 时：
  const leadRad = (DROP_GEOM.fallMs / 1000) * DROP_GEOM.wheelOmega;
  const perfectReleaseAngle = -leadRad;

  // 在零抖动 trung点 rng=0.5 且基准资产乘数 1.0 下，精准命中 0 号 JACKPOT 扇区
  const exact = resolveDropOutcome({
    releaseWheelAngle: perfectReleaseAngle,
    rng: () => 0.5,
    wealthMult: 1.0,
    isFrenzy: false,
  });
  assert.equal(exact.targetSector, 0);

  // 采样球完整 4 阶段（自由下落 -> 第一跳 -> 第二跳 -> 入洞随转下沉 -> 完成）
  const epoch = 10000;
  const ball = {
    id: 1,
    spawnAt: 12000,
    targetSector: 6,
    startX: 0,
    startZ: DROP_GEOM.holeRadius,
    hitX: 5,
    hitZ: DROP_GEOM.holeRadius - 4,
  };
  assert.equal(sampleBallPose(ball, epoch, 11990).visible, false);
  const fPose = sampleBallPose(ball, epoch, 12200);
  assert.equal(fPose.phase, 'fall');
  assert.ok(fPose.y > DROP_GEOM.wheelY && fPose.y < DROP_GEOM.clawY);

  const b1Pose = sampleBallPose(ball, epoch, 12700);
  assert.equal(b1Pose.phase, 'bounce1');
  assert.ok(b1Pose.y > DROP_GEOM.wheelY + DROP_GEOM.ballRadius + 20);

  const sinkPose = sampleBallPose(ball, epoch, 13250);
  assert.equal(sinkPose.phase, 'sink');
  const holeNow = sectorPositionAt(6, wheelAngleAt(epoch, 13250));
  assert.ok(Math.abs(sinkPose.x - holeNow.x) < 1e-6);
  assert.ok(Math.abs(sinkPose.z - holeNow.z) < 1e-6);
  assert.equal(sampleBallPose(ball, epoch, 13350).done, true);

  // 验证总资产双向动态乘数对大奖孔命中率的调节
  const countMajorHits = (wealthMult) => {
    const rng = makeSeededRng(20261203);
    let hits = 0;
    for (let i = 0; i < 1000; i++) {
      const out = resolveDropOutcome({
        releaseWheelAngle: perfectReleaseAngle + (rng() - 0.5) * 0.28,
        rng,
        wealthMult,
        isFrenzy: false,
      });
      if (DROP_SECTORS[out.targetSector].major) hits++;
    }
    return hits;
  };
  const lowWealthHits = countMajorHits(1.29);  // 200 币新手加成
  const highWealthHits = countMajorHits(0.42); // 50000 币大户控水
  assert.ok(
    lowWealthHits > highWealthHits + 120,
    `Expected low-wealth major hits (${lowWealthHits}) > high-wealth hits (${highWealthHits})`
  );
  assert.ok(highWealthHits > 50, 'High-wealth player still retains fair non-zero major hit chance');
});

test('MonsterDropEngine handles jackpot claim/reset, +2 free balls, D-R-O-P 4-letter frenzy, and 20-ball monster drop', () => {
  const settled = [];
  const engine = new MonsterDropEngine({
    rng: makeSeededRng(555),
    epochMs: 0,
    onBallSettle: (res) => settled.push(res),
  });

  let now = 1000;
  // 1. 投币增加彩金池，强制测试命中 JACKPOT (#0)
  const r1 = engine.requestDrop('u1', { mult: 2, name: 'Bob', nowMs: now, funded: true });
  assert.equal(r1.ok, true);
  assert.equal(r1.cost, 10);
  assert.ok(engine.jackpotCents > DROP_JACKPOT_BASE * 100);
  r1.ball.targetSector = 0; // JACKPOT
  now += DROP_GEOM.totalMs + 10;
  engine.tick(now);
  assert.equal(settled.length, 1);
  assert.equal(settled[0].kind, 'jackpot');
  assert.ok(settled[0].coinsWon >= DROP_JACKPOT_BASE * 2);
  assert.equal(engine.jackpotDisplay, DROP_JACKPOT_BASE);

  // 2. 命中 +2 免费球 (#3)，下一次落球自动免币消耗免费球
  now += 300;
  const r2 = engine.requestDrop('u1', { mult: 1, name: 'Bob', nowMs: now, funded: true });
  r2.ball.targetSector = 3; // +2 free balls
  now += DROP_GEOM.totalMs + 10;
  engine.tick(now);
  assert.equal(engine.playerFreeBalls('u1'), 2);

  now += 300;
  const freeShot = engine.requestDrop('u1', { mult: 1, name: 'Bob', nowMs: now, funded: false });
  assert.equal(freeShot.ok, true);
  assert.equal(freeShot.usedFree, true);
  assert.equal(freeShot.cost, 0);
  assert.equal(engine.playerFreeBalls('u1'), 1);

  // 3. 集满 D-R-O-P 四盏字母灯 (sectors 1, 4, 9, 13) 触发 12 球黄金瀑布！
  engine.litLetters = [true, true, true, false];
  freeShot.ball.targetSector = 13; // 点亮第 4 盏灯 'P'
  now += DROP_GEOM.totalMs + 10;
  engine.tick(now);
  assert.deepEqual(engine.litLetters, [false, false, false, false]);
  assert.equal(engine.pendingSpawns.length, 12);

  // 快进时间让全部 12 颗黄金瀑布球倾泻并结算完毕
  for (let step = 0; step < 35; step++) {
    now += 150;
    engine.tick(now);
  }
  assert.equal(engine.pendingSpawns.length, 0);
  assert.equal(engine.activeBalls.length, 0);
  assert.equal(settled.length, 2 + 1 + 12);
});

test('CloudArcade multiplayer Monster Drop syncs spawns, enforces proximity, grows jackpots, and credits payouts', async () => {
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
    assert.ok(w1.monsterDrop.jackpot >= DROP_JACKPOT_BASE);

    const g1 = app.arcade.guests.get(w1.token);
    const g2 = app.arcade.guests.get(w2.token);

    // 远离落球机时发射被拒
    g1.x = -2000; g1.z = 1200;
    ws1.send(JSON.stringify({ type: 'drop_ball', mult: 1 }));
    assert.equal((await ws1.nextMsg((m) => m.type === 'drop_error')).type, 'drop_error');

    // 站到落球机前并补充随身代币发射 2x 球（消耗 10 币）
    app.arcade.accounts.change(g1.accountId, -50, 50);
    g1.x = 1850; g1.z = 2860;
    g2.x = 1850; g2.z = 2920;

    const sharedJpBefore = app.arcade.jackpots.snapshot().reduce((a, b) => a + b, 0);
    ws1.send(JSON.stringify({ type: 'drop_ball', mult: 2 }));
    const okMsg = await ws1.nextMsg((m) => m.type === 'drop_ok');
    assert.equal(okMsg.cost, 10);
    assert.equal(app.arcade.wallet(g1).carried, 40);

    // 旁观者玩家 2 实时收到球坠落广播 drop_spawn
    const spawnSeenBy2 = await ws2.nextMsg((m) => m.type === 'drop_spawn');
    assert.equal(spawnSeenBy2.ball.mult, 2);
    assert.ok(app.arcade.jackpots.snapshot().reduce((a, b) => a + b, 0) > sharedJpBefore);

    // 推进结算（模拟球落入 12 号 30币×2 = 60币孔位）
    app.arcade.monsterDrop.activeBalls[0].targetSector = 12;
    const future = Date.now() + DROP_GEOM.totalMs + 50;
    app.arcade.monsterDrop.tick(future);

    const settleMsg = await ws1.nextMsg((m) => m.type === 'drop_settle');
    assert.equal(settleMsg.coinsWon, 60);
    assert.equal(app.arcade.wallet(g1).carried, 100);
    const annMsg = await ws2.nextMsg((m) => m.type === 'cloud_tick' && m.ann?.some((a) => a.unit === 'drop'));
    assert.ok(annMsg);
  } finally {
    ws1?.close();
    ws2?.close();
    await app.close();
  }
});

test('makeMonsterDropMachine builds 3D acrylic cylinder cabinet and updates spinning wheel & balls cleanly', async () => {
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
    const { makeMonsterDropMachine } = await import('../js/drop-world.js');
    const room = new T.Group();
    const obstacles = [];
    const machine = makeMonsterDropMachine(room, obstacles, { x: 2360, z: 2860, reach: 940 }, false);
    assert.equal(obstacles.length, 1);
    assert.ok(machine.frameCamera(1.25));
    assert.ok(machine.frameCamera(0.6));

    const eng = new MonsterDropEngine({ rng: makeSeededRng(88), epochMs: 1000 });
    eng.requestDrop('p1', { mult: 1, nowMs: 2000, funded: true });
    machine.update(eng.publicState(2100), 2100, 0.8);
    machine.update(eng.publicState(2750), 2750, 0);
  } finally {
    globalThis.document = prevDoc;
  }
});
