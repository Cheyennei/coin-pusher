import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three-0.180.0/three.module.min.js';
import {
  PINBALL_BETS,
  PINBALL_BOARD,
  PINBALL_SLOT_COUNT,
  PINBALL_TIERS,
  rollPinballRound,
  simulatePinballShot,
  samplePinballPath,
  slotCenterX,
  PinballArcadeEngine,
} from '../js/pinball-game.js';
import { makePinballMachine } from '../js/pinball-world.js';
import { SERVICE } from '../js/service-layout.js';
import { createCloudServer } from '../server/cloud-arcade.mjs';

function makeSeededRng(seed = 20261203) {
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

test('Pinball round rolling matches multiplier-to-red-light mapping and slot bounds', () => {
  const rng = makeSeededRng(112233);
  const tierMap = new Map(PINBALL_TIERS.map((t) => [t.mult, t.lights]));
  const seenMults = new Set();

  for (let i = 0; i < 400; i++) {
    const r = rollPinballRound(rng, 1.0);
    assert.equal(tierMap.get(r.mult), r.lights);
    assert.equal(r.litSlots.length, r.lights);
    assert.equal(new Set(r.litSlots).size, r.lights, '红灯槽位不得重复');
    for (const s of r.litSlots) {
      assert.ok(Number.isInteger(s) && s >= 0 && s < PINBALL_SLOT_COUNT);
    }
    seenMults.add(r.mult);
  }
  assert.ok(seenMults.has(2) && seenMults.has(3) && seenMults.has(5));
});

test('Pinball physics simulation is deterministic, spans all slots, and respects plunger power', () => {
  const s1 = simulatePinballShot({ power: 0.62, seed: 424242 });
  const s2 = simulatePinballShot({ power: 0.62, seed: 424242 });
  assert.deepEqual(s1.landingSlot, s2.landingSlot);
  assert.equal(s1.durationMs, s2.durationMs);
  assert.ok(s1.path.length > 20);
  assert.ok(s1.pegHitsMs.length >= 2);
  assert.equal(s1.pegHitsMs.length, s1.pegStrengths.length);
  assert.ok(s1.pegStrengths.every(strength => strength > 0 && strength <= 1));

  const mid = samplePinballPath(s1.path, s1.durationMs * 0.5);
  assert.equal(mid.done, false);
  assert.ok(Number.isFinite(mid.x) && Number.isFinite(mid.y));
  const end = samplePinballPath(s1.path, s1.durationMs + 50);
  assert.equal(end.done, true);
  assert.ok(Math.abs(end.x - slotCenterX(s1.landingSlot)) <= .051);
  assert.equal(end.y, PINBALL_BOARD.slotFloorY + PINBALL_BOARD.ballRadius);

  let softSum = 0, hardSum = 0;
  const covered = new Set();
  const N = 120;
  for (let i = 0; i < N; i++) {
    const soft = simulatePinballShot({ power: 0.25, seed: 1000 + i * 17 });
    const midShot = simulatePinballShot({ power: 0.60, seed: 2000 + i * 19 });
    const hard = simulatePinballShot({ power: 0.96, seed: 3000 + i * 23 });
    softSum += soft.landingSlot;
    hardSum += hard.landingSlot;
    covered.add(soft.landingSlot);
    covered.add(midShot.landingSlot);
    covered.add(hard.landingSlot);
  }
  // 轻拉偏右侧高序号槽，重拉偏左侧低序号槽
  assert.ok(softSum / N > hardSum / N + 1.5, `轻拉均槽 ${(softSum / N).toFixed(2)} 应明显大于重拉 ${(hardSum / N).toFixed(2)}`);
  assert.ok(covered.size >= 12, `三档力度应覆盖至少 12/14 个槽，实际 ${covered.size}`);
});

test('PinballArcadeEngine RTP is bounded and responds to wealthOddsMultiplier', () => {
  const evalRtp = (assets) => {
    const rng = makeSeededRng(778899);
    let spent = 0, won = 0;
    const eng = new PinballArcadeEngine({
      rng,
      getPlayerAssets: () => assets,
      onSettle: (r) => { won += r.payout; },
    });
    let t = 1000;
    for (let i = 0; i < 600; i++) {
      const start = eng.startRound('p1', { bet: 10, name: 'Test', nowMs: t });
      assert.equal(start.ok, true);
      spent += 10;
      const launch = eng.launchBall('p1', { power: 0.3 + (i % 7) * 0.1, nowMs: t + 100 });
      assert.equal(launch.ok, true);
      t += launch.launch.durationMs + 200;
      eng.tick(t);
    }
    return won / spent;
  };

  const rtpNewbie = evalRtp(500);
  const rtpBase = evalRtp(5000);
  const rtpWhale = evalRtp(60000);

  assert.ok(rtpNewbie > rtpWhale, `新手 RTP(${rtpNewbie.toFixed(3)}) 应高于大户(${rtpWhale.toFixed(3)})`);
  assert.ok(rtpBase > 0.55 && rtpBase < 1.05, `基准资产 RTP(${rtpBase.toFixed(3)}) 应落在合理区间`);
  assert.ok(rtpWhale < 0.72, `大户 RTP(${rtpWhale.toFixed(3)}) 应受到有效压制`);
});

test('makePinballMachine 3D assembly smoke test (headless)', () => {
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement() {
      const ctx = new Proxy({}, { get: () => () => ({ addColorStop() {} }) });
      return { width: 512, height: 512, getContext: () => ctx };
    },
  };
  try {
    const room = new T.Group();
    const obstacles = [];
    const machine = makePinballMachine(room, obstacles, SERVICE.pinball, false);
    assert.equal(machine.viewerLayer, 4);
    assert.ok(obstacles.length >= 1);
    const cam = machine.frameCamera(16 / 9);
    assert.ok(cam.isPerspectiveCamera);
    machine.update({
      bet: 10,
      mult: 5,
      lights: 2,
      litSlots: [3, 10],
      phase: 'armed',
      pullPower: 0.6,
      ballX: 280,
      ballY: 120,
      ballVisible: true,
      winningSlot: -1,
      lastWin: 0,
      nowMs: 12345,
    });
  } finally {
    globalThis.document = prevDoc;
  }
});

test('CloudArcade WebSocket pinball_start -> pinball_launch -> pinball_result end-to-end', async () => {
  const app = createCloudServer({ host: '127.0.0.1', port: 0, requireLogin: false });
  await app.ready;
  await new Promise((res) => app.server.listen(0, '127.0.0.1', res));
  const { port } = app.server.address();
  const ws = await connectWS(`ws://127.0.0.1:${port}/ws`);

  try {
    ws.send(JSON.stringify({ type: 'join', instance: 'pinball-e2e' }));
    const welcome = await ws.nextMsg((m) => m.type === 'welcome');
    assert.ok('pinball' in welcome);

    // 远离弹珠机时投币应被拒
    ws.send(JSON.stringify({ type: 'pinball_start', bet: 5 }));
    const farErr = await ws.nextMsg((m) => m.type === 'pinball_error');
    assert.match(farErr.text, /弹珠/);

    // 走到弹珠机旁并给随身 100 币
    const guest = [...app.arcade.guests.values()][0];
    guest.x = SERVICE.pinball.x - 420;
    guest.z = SERVICE.pinball.z;
    app.arcade.accounts.change(guest.accountId, 0, 100);

    // 非法档位应被拒
    ws.send(JSON.stringify({ type: 'pinball_start', bet: 7 }));
    const badBet = await ws.nextMsg((m) => m.type === 'pinball_error');
    assert.match(badBet.text, /挡位/);

    // 正常投 10 币摇倍率
    const bet = PINBALL_BETS[3]; // 10
    ws.send(JSON.stringify({ type: 'pinball_start', bet }));
    const armed = await ws.nextMsg((m) => m.type === 'pinball_armed');
    assert.equal(armed.round.bet, 10);
    assert.equal(armed.round.litSlots.length, armed.round.lights);
    assert.equal(app.arcade.accounts.state(guest.accountId).carried, 90);

    // 拉杆发射
    ws.send(JSON.stringify({ type: 'pinball_launch', power: 0.65 }));
    const launched = await ws.nextMsg((m) => m.type === 'pinball_launched');
    assert.ok(launched.launch.durationMs > 1000);
    assert.ok(Number.isInteger(launched.launch.seed));

    // 快进权威引擎到落地结算
    app.arcade.pinball.tick(Date.now() + launched.launch.durationMs + 500);
    const result = await ws.nextMsg((m) => m.type === 'pinball_result');
    assert.equal(result.bet, 10);
    assert.equal(result.mult, armed.round.mult);
    assert.equal(result.payout, result.hitRed ? 10 * armed.round.mult : 0);
    assert.equal(app.arcade.accounts.state(guest.accountId).carried, 90 + result.payout);
  } finally {
    ws.close();
    await app.close();
  }
});
