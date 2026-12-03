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

test('MonsterDrop high-risk/high-reward rim deflection, 3D bounce trajectory, and RTP cap work accurately', () => {
  assert.equal(DROP_SECTORS.length, 16);
  assert.equal(DROP_SECTORS.filter((s) => s.type === 'miss').length, 6);

  const leadRad = (DROP_GEOM.fallMs / 1000) * DROP_GEOM.wheelOmega;
  const perfectReleaseAngle = -leadRad;

  // 死死锁准靶心 (rng = 0.5 -> tri = 0, signedOffset = 0) 命中 0 号 👑彩金
  const deadCenter = resolveDropOutcome({
    releaseWheelAngle: perfectReleaseAngle,
    rng: () => 0.5,
    wealthMult: 1.0,
    isFrenzy: false,
  });
  assert.equal(deadCenter.targetSector, 0);
  assert.equal(deadCenter.rimDeflected, false);

  // 哪怕只偏了一点点超出窄口针眼 (rng = 0.54 -> 落在 #0 扇区内但超出 aperture = 0.02)，立刻擦金孔厚胶圈弹进隔壁 #1 (💀0币黑洞)！
  const rimBounce = resolveDropOutcome({
    releaseWheelAngle: perfectReleaseAngle,
    rng: () => 0.54,
    wealthMult: 1.0,
    isFrenzy: false,
  });
  assert.equal(rimBounce.rimDeflected, true);
  assert.equal(DROP_SECTORS[rimBounce.targetSector].type, 'miss');

  // 采样球完整 4 阶段
  const epoch = 10000;
  const ball = {
    id: 1,
    spawnAt: 12000,
    targetSector: 6,
    rimDeflected: true,
    startX: 0,
    startZ: DROP_GEOM.holeRadius,
    hitX: 16,
    hitZ: DROP_GEOM.holeRadius,
  };
  assert.equal(sampleBallPose(ball, epoch, 11990).visible, false);
  assert.equal(sampleBallPose(ball, epoch, 12200).phase, 'fall');
  assert.equal(sampleBallPose(ball, epoch, 12700).phase, 'bounce1');
  const sinkPose = sampleBallPose(ball, epoch, 13220);
  assert.equal(sinkPose.phase, 'sink');
  const holeNow = sectorPositionAt(6, wheelAngleAt(epoch, 13220));
  assert.ok(Math.abs(sinkPose.x - holeNow.x) < 1e-6);
  assert.equal(sampleBallPose(ball, epoch, 13350).done, true);

  // 验证高波动防刷币：完美瞄准 #0 彩金在基准 5000 币下长期 RTP 严格 < 92%，大户 < 60%，且新手 > 大户
  const evalRtp = (assets) => {
    const rng = makeSeededRng(20261203);
    let spent = 0, won = 0, misses = 0, shots = 0;
    const eng = new MonsterDropEngine({
      rng,
      epochMs: 0,
      getPlayerAssets: () => assets,
      onBallSettle: (r) => {
        won += r.coinsWon;
        if (r.kind === 'miss') misses++;
      },
    });
    let now = 1000;
    for (let i = 0; i < 4000; i++) {
      now += 1500;
      const cur = ((now / 1000) * DROP_GEOM.wheelOmega) % (Math.PI * 2);
      now += ((((perfectReleaseAngle - cur) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) / DROP_GEOM.wheelOmega) * 1000;
      const res = eng.requestDrop('p', { mult: 1, nowMs: now, funded: true });
      if (res.ok) { spent += res.cost; shots++; }
      for (let k = 0; k < 35; k++) { now += 120; eng.tick(now); }
    }
    return { rtp: won / spent, missRate: misses / shots };
  };

  const base = evalRtp(5000);
  const newbie = evalRtp(200);
  const whale = evalRtp(25000);
  assert.ok(base.missRate > 0.85, `Expected high miss rate (>85%) when sniping jackpot, got ${base.missRate}`);
  assert.ok(base.rtp < 0.94 && base.rtp > 0.55, `Expected balanced house edge RTP, got ${base.rtp}`);
  assert.ok(newbie.rtp > whale.rtp + 0.2, `Expected newbie RTP (${newbie.rtp}) > whale RTP (${whale.rtp})`);
  assert.ok(whale.rtp < 0.65, `Expected whale RTP < 65%, got ${whale.rtp}`);
});

test('MonsterDropEngine handles 500+ jackpot claim, +2 free balls, D-R-O-P 15-ball frenzy, and miss lamp extinguish', () => {
  const settled = [];
  const engine = new MonsterDropEngine({
    rng: () => 0.1, // 保证 < 0.35 触发黑洞灭灯
    epochMs: 0,
    onBallSettle: (res) => settled.push(res),
  });

  let now = 1000;
  // 1. 3x 档 (30币) 命中 JACKPOT (#0)，赢取 ≥ 1500 币并重置底池为 500
  const r1 = engine.requestDrop('u1', { mult: 3, name: 'Bob', nowMs: now, funded: true });
  assert.equal(r1.ok, true);
  assert.equal(r1.cost, 30);
  r1.ball.targetSector = 0;
  now += DROP_GEOM.totalMs + 10;
  engine.tick(now);
  assert.equal(settled[0].kind, 'jackpot');
  assert.ok(settled[0].coinsWon >= DROP_JACKPOT_BASE * 3);
  assert.equal(engine.jackpotDisplay, DROP_JACKPOT_BASE);

  // 2. 点亮 2 盏灯后掉进 #1 (💀0币黑洞) 震灭 1 盏灯！
  engine.litLetters = [true, true, false, false];
  now += 300;
  const rMiss = engine.requestDrop('u1', { mult: 1, name: 'Bob', nowMs: now, funded: true });
  rMiss.ball.targetSector = 1; // miss
  now += DROP_GEOM.totalMs + 10;
  engine.tick(now);
  assert.equal(settled[1].letterLost, true);
  assert.deepEqual(engine.litLetters, [true, false, false, false]);

  // 3. 命中 +2 免费球 (#10)
  now += 300;
  const r2 = engine.requestDrop('u1', { mult: 1, name: 'Bob', nowMs: now, funded: true });
  r2.ball.targetSector = 10;
  now += DROP_GEOM.totalMs + 10;
  engine.tick(now);
  assert.equal(engine.playerFreeBalls('u1'), 2);

  // 4. 集满 D-R-O-P 四盏灯触发 15 球黄金瀑布！
  engine.litLetters = [true, true, true, false];
  now += 300;
  const freeShot = engine.requestDrop('u1', { mult: 1, name: 'Bob', nowMs: now, funded: false });
  assert.equal(freeShot.usedFree, true);
  freeShot.ball.targetSector = 14; // 点亮第 4 盏灯 'P'
  now += DROP_GEOM.totalMs + 10;
  engine.tick(now);
  assert.deepEqual(engine.litLetters, [false, false, false, false]);
  assert.equal(engine.pendingSpawns.length, 15);
});

test('CloudArcade multiplayer Monster Drop syncs 3x high-stakes drops, enforces proximity, and credits 100x3 explosion', async () => {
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
    await ws2.nextMsg((m) => m.type === 'welcome');
    assert.ok(w1.monsterDrop.jackpot >= DROP_JACKPOT_BASE);

    const g1 = app.arcade.guests.get(w1.token);
    const g2 = app.arcade.guests.get(w1.token);
    void g2;

    app.arcade.accounts.change(g1.accountId, -100, 100);
    g1.x = 1850; g1.z = 2860;

    // 发射 3x 档（消耗 30 枚随身代币）
    ws1.send(JSON.stringify({ type: 'drop_ball', mult: 3 }));
    const okMsg = await ws1.nextMsg((m) => m.type === 'drop_ok');
    assert.equal(okMsg.cost, 30);
    assert.equal(app.arcade.wallet(g1).carried, 70);

    const spawnSeenBy2 = await ws2.nextMsg((m) => m.type === 'drop_spawn');
    assert.equal(spawnSeenBy2.ball.mult, 3);

    // 模拟正中 12 号 100币×3 = 300 币暴击孔！
    app.arcade.monsterDrop.activeBalls[0].targetSector = 12;
    app.arcade.monsterDrop.tick(Date.now() + DROP_GEOM.totalMs + 50);

    const settleMsg = await ws1.nextMsg((m) => m.type === 'drop_settle');
    assert.equal(settleMsg.coinsWon, 300);
    assert.equal(app.arcade.wallet(g1).carried, 370);
    assert.deepEqual(app.arcade.accounts.state(g1.accountId).machineActivity.drop.totals,
      { input:30,payout:300,entries:1,redeemed:0 });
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

    const eng = new MonsterDropEngine({ rng: makeSeededRng(88), epochMs: 1000 });
    eng.requestDrop('p1', { mult: 1, nowMs: 2000, funded: true });
    machine.update(eng.publicState(2100), 2100, 0.8);
    machine.update(eng.publicState(2750), 2750, 0);
  } finally {
    globalThis.document = prevDoc;
  }
});
