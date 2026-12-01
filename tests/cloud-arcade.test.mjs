import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloudServer } from '../server/cloud-arcade.mjs';

function connectWS(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    const queue = [];
    const waiters = [];
    ws.addEventListener('message', (ev) => {
      const item = ev.data instanceof ArrayBuffer
        ? { _bin: true, buf: ev.data, view: new DataView(ev.data) }
        : JSON.parse(ev.data);
      if (waiters.length) waiters.shift()(item);
      else queue.push(item);
    });
    ws.nextMsg = (predicate, timeoutMs = 4000) => new Promise((res, rej) => {
      const timer = setTimeout(() => rej(new Error('WS message timeout')), timeoutMs);
      const check = () => {
        while (queue.length) {
          const item = queue.shift();
          if (!predicate || predicate(item)) {
            clearTimeout(timer);
            res(item);
            return;
          }
        }
        waiters.push((item) => {
          if (!predicate || predicate(item)) {
            clearTimeout(timer);
            res(item);
          } else {
            check();
          }
        });
      };
      check();
    });
    ws.addEventListener('open', () => resolve(ws));
    ws.addEventListener('error', (err) => reject(err));
  });
}

test('cloud authoritative arcade streams compact binary delta frames, blocks unauthorized cmds, and broadcasts jackpots', async () => {
  const app = createCloudServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  let ws1, ws2;
  try {
    ws1 = await connectWS(wsUrl);
    ws2 = await connectWS(wsUrl);

    ws1.send(JSON.stringify({ type: 'join', token: '', instance: 'p1' }));
    const w1 = await ws1.nextMsg((m) => !m._bin && m.type === 'welcome');
    assert.equal(w1.cloud, true);
    assert.equal(w1.machines.length, 3);
    // 紧随 welcome 后会收到 1 号机静态币槽二进制帧 (0x02)，含 200 枚实体币
    const trayInit = await ws1.nextMsg((m) => m._bin && m.view.getUint8(0) === 0x02 && m.view.getUint8(1) === 0);
    assert.equal(trayInit.view.getUint16(6, true), 200);

    ws2.send(JSON.stringify({ type: 'join', token: '', instance: 'p2' }));
    const w2 = await ws2.nextMsg((m) => !m._bin && m.type === 'welcome');
    assert.equal(w2.cloud, true);
    assert.notEqual(w1.self.id, w2.self.id);

    // 游客 1 移动到 1 号机附近并入座
    const g1 = app.arcade.guests.get(w1.token);
    g1.x = -1000; g1.z = 900;
    ws1.send(JSON.stringify({ type: 'sit', seat: 0 }));
    const seat1 = await ws1.nextMsg((m) => !m._bin && m.type === 'seat');
    assert.equal(seat1.seat, 0);

    // 游客 2 未坐 1 号机，越权发送投币指令应被服务端拒绝
    ws2.send(JSON.stringify({ type: 'cmd', unit: 0, action: 'drop' }));
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(app.arcade.units[0].totalInserted, 0, 'spectator must not operate occupied machine');

    // 游客 1 投币 + 锁雨刷，验证游客 2 实时收到同步状态（JSON meta 投币=1 + 二进制帧雨刷锁定且增量体积极小）
    ws1.send(JSON.stringify({ type: 'cmd', unit: 0, action: 'drop' }));
    ws1.send(JSON.stringify({ type: 'cmd', unit: 0, action: 'wiper' }));

    let seenDropOnP2 = false;
    let seenWiperLockOnP2 = false;
    let deltaBytes = Infinity;
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline && (!seenDropOnP2 || !seenWiperLockOnP2)) {
      const msg = await ws2.nextMsg(null, 1000);
      if (msg._bin && msg.view.getUint8(0) === 0x01 && msg.view.getUint8(1) === 0) {
        if (msg.view.getUint8(3) === 1) seenWiperLockOnP2 = true;
        if (msg.view.getUint8(2) === 0) deltaBytes = Math.min(deltaBytes, msg.buf.byteLength);
      } else if (!msg._bin && msg.type === 'cloud_tick') {
        const u0 = msg.u?.find((x) => x.i === 0);
        if (u0?.meta && u0.meta.st[0] === 1) seenDropOnP2 = true;
      }
    }
    assert.equal(seenDropOnP2, true, 'spectator should see player 1 coin drop in real time');
    assert.equal(seenWiperLockOnP2, true, 'spectator should see player 1 wiper lock in binary frame');
    assert.ok(deltaBytes < 3000, `binary delta frame should stay compact (<3KB), got ${deltaBytes}B`);
    assert.equal(app.arcade.units[0].pusher.trayCount, 199);

    // 触发大奖并校验全厅播报机制
    ws1.send(JSON.stringify({ type: 'cmd', unit: 0, action: 'debug', payload: { act: 'jp1' } }));
    await new Promise((r) => setTimeout(r, 100));
    for (let i = 0; i < 240; i++) app.arcade.units[0].step(1 / 40);
    app.arcade.broadcastAll();
    const annTick = await ws2.nextMsg((m) => !m._bin && m.type === 'cloud_tick' && Array.isArray(m.ann) && m.ann.length > 0, 2000);
    assert.match(annTick.ann[0].text, /1 号机/);

    // 游客 1 离座后状态保留
    ws1.send(JSON.stringify({ type: 'stand' }));
    const stood = await ws1.nextMsg((m) => !m._bin && m.type === 'seat');
    assert.equal(stood.seat, null);
    assert.ok(app.arcade.units[0].totalInserted >= 1);
  } finally {
    ws1?.close();
    ws2?.close();
    await app.close();
  }
});

test('cloud server 3-machine 40Hz physics CPU budget stays lightweight under load', () => {
  const app = createCloudServer({ host: '127.0.0.1', port: 0 });
  try {
    for (const u of app.arcade.units) {
      for (let k = 0; k < 5; k++) u.handleCommand('drop');
    }
    const t0 = performance.now();
    for (let f = 0; f < 40; f++) {
      for (const u of app.arcade.units) u.step(1 / 40);
    }
    const elapsedMs = performance.now() - t0;
    console.log(`[Cloud CPU Benchmark] 3 active machines x 40Hz (1s sim) took ${elapsedMs.toFixed(1)} ms (${(elapsedMs / 10).toFixed(1)}% of 1 core)`);
    assert.ok(elapsedMs < 500, `Expected 1s sim of 3 machines to stay under 500ms, got ${elapsedMs.toFixed(1)}ms`);
  } finally {
    app.close();
  }
});
