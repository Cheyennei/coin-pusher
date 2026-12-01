import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloudServer } from '../server/cloud-arcade.mjs';

function connectWS(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const queue = [];
    const waiters = [];
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data);
      if (waiters.length) waiters.shift()(msg);
      else queue.push(msg);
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

test('cloud authoritative arcade syncs real-time play, blocks unauthorized cmds, and broadcasts jackpots', async () => {
  const app = createCloudServer({ host: '127.0.0.1', port: 0 });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  const wsUrl = `ws://127.0.0.1:${port}/ws`;

  let ws1, ws2;
  try {
    ws1 = await connectWS(wsUrl);
    ws2 = await connectWS(wsUrl);

    ws1.send(JSON.stringify({ type: 'join', token: '', instance: 'p1' }));
    const w1 = await ws1.nextMsg((m) => m.type === 'welcome');
    assert.equal(w1.cloud, true);
    assert.equal(w1.machines.length, 3);
    assert.equal(w1.machines[0].tray.d.length / 5, 200);

    ws2.send(JSON.stringify({ type: 'join', token: '', instance: 'p2' }));
    const w2 = await ws2.nextMsg((m) => m.type === 'welcome');
    assert.equal(w2.cloud, true);
    assert.notEqual(w1.self.id, w2.self.id);

    // 游客 1 移动到 1 号机附近并入座
    const g1 = app.arcade.guests.get(w1.token);
    g1.x = -1000; g1.z = 900;
    ws1.send(JSON.stringify({ type: 'sit', seat: 0 }));
    const seat1 = await ws1.nextMsg((m) => m.type === 'seat');
    assert.equal(seat1.seat, 0);

    // 游客 2 未坐 1 号机，越权发送投币指令应被服务端拒绝
    ws2.send(JSON.stringify({ type: 'cmd', unit: 0, action: 'drop' }));
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(app.arcade.units[0].totalInserted, 0, 'spectator must not operate occupied machine');

    // 游客 1 投币 + 锁雨刷，验证游客 2 实时收到同步状态（币槽 199、投币数 1、雨刷锁定、钉板有币）
    ws1.send(JSON.stringify({ type: 'cmd', unit: 0, action: 'drop' }));
    ws1.send(JSON.stringify({ type: 'cmd', unit: 0, action: 'wiper' }));

    let seenDropOnP2 = false;
    let seenWiperLockOnP2 = false;
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline && (!seenDropOnP2 || !seenWiperLockOnP2)) {
      const tick = await ws2.nextMsg((m) => m.type === 'cloud_tick', 1000);
      const u0 = tick.u?.find((x) => x.i === 0);
      if (!u0) continue;
      if (u0.meta && u0.meta.st[0] === 1) seenDropOnP2 = true;
      if (u0.dyn && u0.dyn.s[1] === 1) seenWiperLockOnP2 = true;
    }
    assert.equal(seenDropOnP2, true, 'spectator should see player 1 coin drop in real time');
    assert.equal(seenWiperLockOnP2, true, 'spectator should see player 1 wiper lock in real time');
    assert.equal(app.arcade.units[0].pusher.trayCount, 199);

    // 触发大奖并校验全厅播报机制（快速模拟推进至奖励结算）
    ws1.send(JSON.stringify({ type: 'cmd', unit: 0, action: 'debug', payload: { act: 'jp1' } }));
    await new Promise((r) => setTimeout(r, 100));
    // 直接步进云端机台 6 秒模拟转轮停稳 + 1.5s 连线展示 -> 触发 JP1 派奖与全厅播报
    for (let i = 0; i < 360; i++) app.arcade.units[0].step(1 / 60);
    app.arcade.broadcastAll();
    const annTick = await ws2.nextMsg((m) => m.type === 'cloud_tick' && Array.isArray(m.ann) && m.ann.length > 0, 2000);
    assert.match(annTick.ann[0].text, /1 号机/);

    // 验证游客 1 离座后状态保留（游客 2 可以接着玩）
    ws1.send(JSON.stringify({ type: 'stand' }));
    const stood = await ws1.nextMsg((m) => m.type === 'seat');
    assert.equal(stood.seat, null);
    assert.ok(app.arcade.units[0].totalInserted >= 1);
  } finally {
    ws1?.close();
    ws2?.close();
    await app.close();
  }
});

test('cloud server 3-machine physics CPU budget stays lightweight under load', () => {
  const app = createCloudServer({ host: '127.0.0.1', port: 0 });
  try {
    // 唤醒 3 台机并各投入 5 枚币模拟满载运行 1 秒（60 帧）
    for (const u of app.arcade.units) {
      for (let k = 0; k < 5; k++) u.handleCommand('drop');
    }
    const t0 = performance.now();
    for (let f = 0; f < 60; f++) {
      for (const u of app.arcade.units) u.step(1 / 60);
    }
    const elapsedMs = performance.now() - t0;
    console.log(`[Cloud CPU Benchmark] 3 active machines x 60Hz (1s sim) took ${elapsedMs.toFixed(1)} ms (${(elapsedMs / 10).toFixed(1)}% of 1 core)`);
    assert.ok(elapsedMs < 700, `Expected 1s sim of 3 machines to stay well under 700ms, got ${elapsedMs.toFixed(1)}ms`);
  } finally {
    app.close();
  }
});
