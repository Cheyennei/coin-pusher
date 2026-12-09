import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Accounts, LOGIN_IDLE_MS } from '../server/accounts.mjs';
import { PlayLedger } from '../server/play-ledger.mjs';
import { PUSHER_LAYOUT, SERVICE } from '../js/service-layout.js';
import { createCloudServer } from '../server/cloud-arcade.mjs';
import { createAdminServer } from '../server/admin.mjs';
import { VOICE_RATE, VOICE_SAMPLES, VOICE_FRAME_BYTES, encodeVoice, decodeVoice } from '../js/voice-codec.js';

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
    ws.nextMsg = (predicate, timeoutMs = 5000) => new Promise((res, rej) => {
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

test('private admin manages player accounts, revokes sessions, and preserves deletion on restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arcade-admin-'));
  const stateFile = join(dir, 'accounts.json');
  const app = createCloudServer({ port: 0, stateFile, requireLogin: true });
  const admin = createAdminServer(app.arcade);
  await app.ready;
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  await new Promise(resolve => admin.listen(0, '127.0.0.1', resolve));
  const game = `127.0.0.1:${app.server.address().port}`;
  const api = `http://127.0.0.1:${admin.address().port}/api/accounts`;
  const headers = { 'X-Arcade-Admin': '1' };
  const manage = (action, fields = {}) => fetch(api, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, name: 'new-player', ...fields }),
  });
  const verify = async (action, fields) => {
    const response = await manage(action, fields);
    assert.equal(response.status, 200, await response.text());
  };
  try {
    assert.equal((await fetch('http://' + game + '/api/accounts', { headers })).status, 403);
    assert.equal((await fetch(api)).status, 403);
    assert.equal((await fetch(api, { headers: { ...headers, Origin: 'https://elsewhere.invalid' } })).status, 403);
    await verify('create', { password: 'first-password', label: '柜台登记' });
    assert.equal((await manage('create', { password: 'duplicate-password' })).status, 400);
    const player = await connectWS('ws://' + game + '/ws');
    player.send(JSON.stringify({ type: 'join', login: { name: 'new-player', code: 'first-password' }, remember: true }));
    const { loginSession } = await player.nextMsg(m => m.type === 'welcome');
    await verify('profile', { label: '已核对' });
    await verify('balance', { delta: 40, reason: '柜台补发' });
    assert.equal((await player.nextMsg(m => m.type === 'wallet')).wallet.balance, 240);
    assert.equal((await manage('balance', { delta: -241, reason: '超出余额' })).status, 400);
    const entry = (await (await fetch(api, { headers })).json()).accounts[0];
    assert.equal(entry.label, '已核对');
    assert.equal(entry.online, 1);
    assert.equal(entry.activity[0].reason, '柜台补发');
    assert.ok(!('credential' in entry) && !('sessions' in entry));
    await verify('password', { password: 'second-password' });
    await player.nextMsg(m => m.type === 'logged_out');
    assert.equal(app.arcade.accounts.resumeLogin(loginSession), null);
    assert.equal(await app.arcade.accounts.authenticate('new-player', 'first-password'), null);
    await verify('disable');
    assert.equal(await app.arcade.accounts.authenticate('new-player', 'second-password'), null);
    await verify('enable');
    assert.equal(await app.arcade.accounts.authenticate('new-player', 'second-password'), 'login:new-player');
    assert.equal((await manage('delete', { confirm: '' })).status, 400);
    await verify('delete', { confirm: 'new-player' });
    const reopened = new Accounts(stateFile);
    reopened.register('new-player', createHash('sha256').update('legacy-seed').digest('hex'));
    assert.equal(await reopened.authenticate('new-player', 'second-password'), null);
    assert.equal(reopened.adminAccounts()[0].status, 'deleted');
    await verify('enable');
    assert.equal(app.arcade.accounts.adminAccounts()[0].balance, 240);
  } finally {
    await new Promise(resolve => admin.close(resolve));
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('multi-core cloud arcade streams binary delta frames, blocks unauthorized cmds, and broadcasts jackpots', async () => {
  const app = createCloudServer({ host: '127.0.0.1', port: 0, allowDebug: true });
  await app.ready;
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
    assert.equal(w1.machines.length, 5);
    assert.ok(w1.machines.every(m => m.meta.st[9] === 0));
    const trayInit = await ws1.nextMsg((m) => m._bin && m.view.getUint8(0) === 0x02 && m.view.getUint8(1) === 0);
    assert.equal(trayInit.view.getUint16(6, true), 0);
    assert.deepEqual(w1.wallet, { balance: 200, carried: 0 });

    ws2.send(JSON.stringify({ type: 'join', token: '', instance: 'p2' }));
    const w2 = await ws2.nextMsg((m) => !m._bin && m.type === 'welcome');
    assert.equal(w2.cloud, true);
    assert.notEqual(w1.self.id, w2.self.id);

    // 游客 1 移动到 1 号机附近并入座
    const g1 = app.arcade.guests.get(w1.token);
    ws1.send(JSON.stringify({ type: 'withdraw', amount: 50 }));
    assert.equal((await ws1.nextMsg(m => m.type === 'service_error')).type, 'service_error');
    g1.x = SERVICE.counter.x - 460;
    g1.z = SERVICE.counter.z;
    ws1.send(JSON.stringify({ type: 'withdraw', amount: 201 }));
    await ws1.nextMsg(m => m.type === 'service_error');
    ws1.send(JSON.stringify({ type: 'withdraw', amount: 50 }));
    assert.deepEqual((await ws1.nextMsg(m => m.type === 'wallet')).wallet,
      { balance: 150, carried: 50 });
    await ws1.nextMsg(m => m.type === 'withdrawn');
    g1.x = -1000; g1.z = PUSHER_LAYOUT.seatZ + 190;
    ws1.send(JSON.stringify({ type: 'sit', seat: 0 }));
    const seat1 = await ws1.nextMsg((m) => !m._bin && m.type === 'seat');
    assert.equal(seat1.seat, 0);

    // 游客 2 正在围观隔壁，仍须收到 1 号机的实时硬币，且不能替别人操作。
    ws2.send(JSON.stringify({ type: 'watch', unit: 1 }));
    ws2.send(JSON.stringify({ type: 'cmd', unit: 0, action: 'drop' }));
    await new Promise((r) => setTimeout(r, 140));
    assert.equal(app.arcade.unitCache[0].totalInserted, 0, 'spectator must not operate occupied machine');
    assert.equal(app.arcade.unitCache[0].meta.st[9], 0, 'an occupied seat alone does not start the machine');

    // 游客 1 投币 + 锁雨刷，游客 2 实时同步
    ws1.send(JSON.stringify({ type: 'cmd', unit: 0, action: 'drop' }));
    ws1.send(JSON.stringify({ type: 'cmd', unit: 0, action: 'wiper' }));

    let seenDropOnP2 = false;
    let seenWiperLockOnP2 = false;
    let deltaBytes = Infinity;
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && (!seenDropOnP2 || !seenWiperLockOnP2)) {
      const msg = await ws2.nextMsg(null, 1200);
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
    assert.equal(app.arcade.wallet(g1).carried, 49);
    assert.equal(app.arcade.wallet(app.arcade.guests.get(w2.token)).balance, 200);

    // 触发大奖并通过 Worker 并行快进验证全厅播报
    ws1.send(JSON.stringify({ type: 'cmd', unit: 0, action: 'debug', payload: { act: 'jp1' } }));
    await new Promise((r) => setTimeout(r, 120));
    await app.arcade.fastStepUnit(0, 240, 1 / 40);
    const annTick = await ws2.nextMsg((m) => !m._bin && m.type === 'cloud_tick' && Array.isArray(m.ann) && m.ann.length > 0, 2500);
    assert.match(annTick.ann[0].text, /1 号机/);
    app.arcade.workers[0].postMessage({ type: 'restore_coins', count: 3 });
    ws1.send(JSON.stringify({ type: 'cmd', unit: 0, action: 'collect', payload: { count: 3 } }));
    const received = await ws1.nextMsg(m => m.type === 'wallet' && m.wallet.carried === 52);
    assert.deepEqual(received.wallet, { balance: 150, carried: 52 });
    assert.equal(app.arcade.wallet(app.arcade.guests.get(w2.token)).carried, 0);

    // 离座后状态完整保留，存币机直接从随身全部存入账户
    ws1.send(JSON.stringify({ type: 'stand' }));
    const stood = await ws1.nextMsg((m) => !m._bin && m.type === 'seat');
    assert.equal(stood.seat, null);
    ws1.send(JSON.stringify({ type: 'deposit_carried' }));
    await ws1.nextMsg(m => m.type === 'service_error');
    g1.x = SERVICE.deposit.x - 460;
    g1.z = SERVICE.deposit.z;
    ws1.send(JSON.stringify({ type: 'deposit_carried' }));
    assert.deepEqual((await ws1.nextMsg(m => m.type === 'wallet')).wallet,
      { balance: 202, carried: 0 });
    assert.equal((await ws1.nextMsg(m => m.type === 'deposited')).amount, 52);
    g1.x = PUSHER_LAYOUT.x[3];
    g1.z = PUSHER_LAYOUT.seatZ + 190;
    ws1.send(JSON.stringify({ type:'sit',seat:3 }));
    assert.equal((await ws1.nextMsg(m=>m.type==='seat')).seat,3);
    const fourth=await ws1.nextMsg(m=>m._bin && m.view.getUint8(0)===0x02 && m.view.getUint8(1)===3);
    assert.ok(fourth._bin);
    ws1.send(JSON.stringify({type:'stand'}));
    assert.equal((await ws1.nextMsg(m=>m.type==='seat')).seat,null);
    g1.x=PUSHER_LAYOUT.x[4];g1.z=PUSHER_LAYOUT.seatZ+190;
    ws1.send(JSON.stringify({type:'sit',seat:4}));
    assert.equal((await ws1.nextMsg(m=>m.type==='seat')).seat,4);
    const fifth=await ws1.nextMsg(m=>m._bin && m.view.getUint8(0)===0x02 && m.view.getUint8(1)===4);
    assert.ok(fifth._bin);
    app.arcade.accounts.change(g1.accountId,0,5);
    ws1.send(JSON.stringify({type:'cmd',unit:4,action:'drop'}));
    await ws1.nextMsg(m=>m.type==='cloud_tick' && m.u?.some(u=>u.i===4 && u.meta?.food?.balls===1));
    await app.arcade.fastStepUnit(4,240,1/40);
    const result=await ws1.nextMsg(m=>m.type==='cloud_tick' && m.u?.some(u=>u.i===4 && u.meta?.food?.last));
    const meta=result.u.find(u=>u.i===4).meta;
    assert.equal(meta.st[4],0,'food balls never queue a legacy spin');
    assert.equal(meta.food.last.id,1);
    assert.ok(app.arcade.unitCache[0].totalInserted >= 1);
  } finally {
    ws1?.close();
    ws2?.close();
    await app.close();
  }
});

test('multi-core workers execute 3 machines in parallel without blocking main event loop', async () => {
  const app = createCloudServer({ host: '127.0.0.1', port: 0 });
  await app.ready;
  try {
    for (let i = 0; i < 3; i++) {
      for (let k = 0; k < 5; k++) {
        app.arcade.workers[i].postMessage({ type: 'coin_action', action: 'drop', reserved: 1 });
      }
    }
    await new Promise((r) => setTimeout(r, 60));

    // 在主线程监测事件循环阻塞延迟，同时 3 个 Worker 满载并行跑 40Hz (1s)
    let maxLoopLag = 0;
    let lastTick = performance.now();
    const monitor = setInterval(() => {
      const now = performance.now();
      const lag = Math.max(0, now - lastTick - 10);
      if (lag > maxLoopLag) maxLoopLag = lag;
      lastTick = now;
    }, 10);

    const wallStart = performance.now();
    const workerTimes = await Promise.all([0, 1, 2].map((i) => app.arcade.fastStepUnit(i, 40, 1 / 40)));
    const wallMs = performance.now() - wallStart;
    clearInterval(monitor);

    const sumCpuMs = workerTimes.reduce((a, b) => a + b, 0);
    console.log(`[Multi-Core Parallel Benchmark] wall=${wallMs.toFixed(1)}ms, sumWorkerCPU=${sumCpuMs.toFixed(1)}ms, speedup=${(sumCpuMs / Math.max(1, wallMs)).toFixed(2)}x, mainLoopMaxLag=${maxLoopLag.toFixed(1)}ms`);
    assert.ok(wallMs < 350, `3 parallel workers 1s sim wall clock should be < 350ms, got ${wallMs.toFixed(1)}ms`);
    assert.ok(maxLoopLag < 60, `main thread event loop must remain unblocked, got ${maxLoopLag.toFixed(1)}ms lag`);
  } finally {
    await app.close();
  }
});


test('account balance persists across server instances and is private', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'coin-accounts-'));
  try {
    const file = join(dir, 'accounts.json');
    const key = randomBytes(32).toString('hex');
    let store = new Accounts(file);
    const first = store.open(key);
    assert.deepEqual(store.state(first), { balance: 200, carried: 0 });
    store.change(first, -25, 25);
    store.change(first, 0, 2);
    store = new Accounts(file);
    assert.equal(store.open(key), first);
    assert.deepEqual(store.state(first), { balance: 175, carried: 27 });
    const other = store.open(randomBytes(32).toString('hex'));
    assert.deepEqual(store.state(other), { balance: 200, carried: 0 });

    // 验证旧版 accounts.json 中残留的 basket 自动无损并入 carried
    const legacyFile = join(dir, 'legacy-accounts.json');
    await writeFile(legacyFile, JSON.stringify({ [first]: { balance: 120, carried: 10, basket: 15 } }));
    const migrated = new Accounts(legacyFile);
    assert.deepEqual(migrated.state(first), { balance: 120, carried: 25 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});


test('login gates the lobby and echoes latency probes for authenticated accounts', async () => {
  const code = randomBytes(18).toString('base64url');
  const invites = { 'test-player': createHash('sha256').update(code).digest('hex') };
  const app = createCloudServer({ requireLogin: true, invites });
  await app.ready;
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const url = `ws://127.0.0.1:${app.server.address().port}/ws`;
  const clients = [];
  async function join(payload) {
    const ws = await connectWS(url);
    clients.push(ws);
    ws.send(JSON.stringify({ type: 'join', ...payload }));
    return ws;
  }
  try {
    const denied = await join({ accountKey: randomBytes(32).toString('hex') });
    await denied.nextMsg(m => m.type === 'login_error');
    const accepted = await join({ login: { name: 'test-player', code } });
    const welcome = await accepted.nextMsg(m => m.type === 'welcome');
    assert.equal(welcome.account, 'test-player');
    assert.deepEqual(welcome.wallet, { balance: 200, carried: 0 });
    accepted.send(JSON.stringify({ type: 'ping', seq: 37 }));
    assert.deepEqual(await accepted.nextMsg(m => m.type === 'pong'), { type: 'pong', seq: 37 });
    const forged = await join({ token: welcome.token, login: { name: 'test-player', code: 'wrong' } });
    await forged.nextMsg(m => m.type === 'login_error');
    assert.equal(app.arcade.guests.size, 1);

    const legacyKey = randomBytes(32).toString('hex');
    app.arcade.accounts.change(app.arcade.accounts.open(legacyKey), -17, 17);
    const legacy = await join({ accountKey: legacyKey });
    assert.deepEqual((await legacy.nextMsg(m => m.type === 'welcome')).wallet,
      { balance: 183, carried: 17 });
  } finally {
    for (const ws of clients) ws.close();
    await app.close();
  }
});


test('tray coins can be replayed with no carried coins, and take priority during a burst', async () => {
  const app = createCloudServer({ traySeeds: [2] });
  await app.ready;
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const ws = await connectWS(`ws://127.0.0.1:${app.server.address().port}/ws`);
  const send = msg => ws.send(JSON.stringify(msg));
  const drop = () => send({ type: 'cmd', unit: 0, action: 'drop' });
  try {
    send({ type: 'join' });
    const welcome = await ws.nextMsg(m => m.type === 'welcome');
    const guest = app.arcade.guests.get(welcome.token);
    const machine = app.arcade.unitCache[0];
    assert.equal(machine.trayCount, 2);
    guest.x = -1000;
    guest.z = PUSHER_LAYOUT.seatZ + 190;
    send({ type: 'sit', seat: 0 });
    assert.equal((await ws.nextMsg(m => m.type === 'seat')).seat, 0);

    drop();
    await ws.nextMsg(m => m.type === 'cloud_tick' && m.u.some(u => u.i === 0 && u.meta?.st[0] === 1));
    assert.equal(machine.trayCount, 1);
    assert.deepEqual(app.arcade.wallet(guest), { balance: 200, carried: 0 });

    app.arcade.accounts.change(guest.accountId, -1, 1);
    drop();
    drop();
    await ws.nextMsg(m => m.type === 'cloud_tick' && m.u.some(u => u.i === 0 && u.meta?.st[0] === 3));
    assert.equal(machine.trayCount, 0);
    assert.deepEqual(app.arcade.wallet(guest), { balance: 199, carried: 0 });

    drop();
    assert.equal((await ws.nextMsg(m => m.type === 'drop_unfunded')).unit, 0);
    assert.equal(machine.totalInserted, 3);
  } finally {
    ws.close();
    await app.close();
  }
});


test('three workers claim a common jackpot, reset only the winner, and persist its logs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arcade-ledger-'));
  const ledgerFile = join(dir, 'plays.jsonl');
  const app = createCloudServer({ ledgerFile, allowDebug: true });
  let ws1, ws2;
  try {
    await app.ready;
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const url = `ws://127.0.0.1:${app.server.address().port}/ws`;
    ws1 = await connectWS(url);
    ws2 = await connectWS(url);
    const send = (ws, msg) => ws.send(JSON.stringify(msg));
    async function seat(ws, seat, x) {
      send(ws, { type: 'join' });
      const welcome = await ws.nextMsg(m => m.type === 'welcome');
      const g = app.arcade.guests.get(welcome.token);
      g.x = x;
      g.z = PUSHER_LAYOUT.seatZ + 190;
      send(ws, { type: 'sit', seat });
      assert.equal((await ws.nextMsg(m => m.type === 'seat')).seat, seat);
      return g;
    }
    const a = await seat(ws1, 0, -1000);
    const b = await seat(ws2, 1, 0);
    const playA = a.playId;
    const playB = b.playId;
    app.arcade.jackpots.add(0, 7500);
    app.arcade.jackpots.add(1, 9900);
    app.arcade.jackpots.add(3, 2300);
    send(ws1, { type: 'cmd', unit: 0, action: 'debug', payload: { act: 'jp1' } });
    send(ws2, { type: 'cmd', unit: 1, action: 'debug', payload: { act: 'jp1' } });
    // A delayed prize must still belong to the session that spun the reels.
    send(ws1, { type: 'stand' });
    await ws1.nextMsg(m => m.type === 'seat' && m.seat === null);
    await ws2.nextMsg(m => m.type === 'cloud_tick' && m.u?.some(u => u.i === 1 && u.meta?.sc.sp));
    await Promise.all([0, 1].map(i => app.arcade.fastStepUnit(i, 230, 1 / 40)));
    assert.deepEqual(app.arcade.jackpots.display(), [500, 1099, 3000, 3523]);
    const left = app.arcade.ledger.rewards(a.accountId, playA).rewards;
    const right = app.arcade.ledger.rewards(b.accountId, playB).rewards;
    assert.deepEqual([...left, ...right].map(r => r.amount).sort(), [500, 575]);

    app.arcade.workers[2].postMessage({ type: 'cmd', action: 'debug', payload: { act: 'all' } });
    await app.arcade.fastStepUnit(2, 230, 1 / 40);
    assert.deepEqual(app.arcade.jackpots.display(), [500, 1099, 3000, 3500]);
    const reopened = new PlayLedger(ledgerFile, 3);
    assert.deepEqual(reopened.jackpots, [50000, 109900, 300000, 350000]);
    assert.equal(reopened.history(a.accountId).sessions[0].counts.awarded, left[0].amount);
    assert.ok(reopened.history(a.accountId).sessions[0].endedAt);
    assert.ok(reopened.totals[2].awarded > 3523);

    send(ws2, { type: 'play_rewards', id: playA });
    assert.equal((await ws2.nextMsg(m => m.type === 'play_rewards')).data, null);
    send(ws1, { type: 'play_history' });
    const history = (await ws1.nextMsg(m => m.type === 'play_history')).data;
    assert.equal(history.sessions[0].id, playA);
    assert.equal(history.totals.length, 5);
  } finally {
    ws1?.close();
    ws2?.close();
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});


test('a server restart restores machine state, in-flight coins, minigames and the shared bank', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'arcade-machine-state-'));
  const options = { machineStateDir: dir, ledgerFile: join(dir, 'plays.jsonl'), allowDebug: true };
  let app = createCloudServer({ ...options, traySeeds: [5], spinSeeds: [0, 0, 7] });
  try {
    await app.ready;
    const workers = app.arcade.workers;
    app.arcade.jackpots.add(1, 2200);
    workers[0].postMessage({ type: 'cmd', action: 'debug', payload: { act: 'boost-pools' } });
    workers[0].postMessage({ type: 'cmd', action: 'wiper' });
    workers[0].postMessage({ type: 'cmd', action: 'debug', payload: { act: 'jp1' } });
    workers[1].postMessage({ type: 'cmd', action: 'debug', payload: { act: 'mary' } });
    await Promise.all([0, 1].map(i => app.arcade.fastStepUnit(i, 236, 1 / 40)));
    await app.close();
    app = null;

    const file = i => join(dir, `machine-${i}.json`);
    const previous = await Promise.all([1, 2, 3].map(async i => JSON.parse(await readFile(file(i), 'utf8'))));
    assert.ok(previous[0].pusher.trayCoins.length >= 5);
    assert.ok(previous[0].board.payoutQueue > 0);
    assert.ok(previous[0].board.coins.some(c => c.coin.isRewardCoin));
    assert.equal(previous[0].board.wiperLocked, true);
    assert.equal(previous[1].screen.mode, 'mary');
    assert.equal(previous[2].unit.queuedSpins.length, 7);

    app = createCloudServer(options);
    await app.ready;
    const [first, , third] = app.arcade.unitCache;
    assert.deepEqual(first.meta.pools, previous[0].unit.pools);
    assert.ok(first.trayCount >= previous[0].pusher.trayCoins.length);
    assert.ok(first.meta.st[5] > 0);
    assert.equal(third.meta.st[4], 7);
    assert.equal(third.meta.st[9], 0);
    assert.deepEqual(app.arcade.jackpots.display(), [500, 1022, 3000, 3500]);

    const reopened = await Promise.all([1, 2].map(async i => JSON.parse(await readFile(file(i), 'utf8'))));
    assert.deepEqual(reopened[0].pusher.trayCoins, previous[0].pusher.trayCoins);
    assert.equal(reopened[0].board.payoutQueue, previous[0].board.payoutQueue);
    assert.deepEqual(reopened[0].board.coins, previous[0].board.coins);
    assert.deepEqual(reopened[1].screen.mary, previous[1].screen.mary);
  } finally {
    if (app) await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('hall chat broadcasts, while direct messages are delivered only to their two players', async () => {
  const names = ['alice', 'bobby', 'visitor', 'later'];
  const code = randomBytes(18).toString('base64url');
  const verifier = createHash('sha256').update(code).digest('hex');
  const invites = Object.fromEntries(names.map(name => [name, verifier]));
  const app = createCloudServer({ requireLogin: true, invites });
  const clients = [];
  try {
    await app.ready;
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const url = `ws://127.0.0.1:${app.server.address().port}/ws`;
    const send = (ws, msg) => ws.send(JSON.stringify(msg));
    async function login(name) {
      const ws = await connectWS(url);
      clients.push(ws);
      send(ws, { type: 'join', login: { name, code } });
      return [ws, await ws.nextMsg(m => m.type === 'welcome')];
    }

    const [alice, aliceWelcome] = await login('alice');
    const [bobby, bobbyWelcome] = await login('bobby');
    const [visitor] = await login('visitor');
    const chat = ws => ws.nextMsg(m => m.type === 'chat_message');
    send(alice, { type: 'chat_send', text: '  大厅测试  ', request: 1, from: { name: 'bobby' } });
    const publicMessages = await Promise.all([alice, bobby, visitor].map(chat));
    assert.ok(publicMessages.every(m => m.text === '大厅测试' && m.from.name === 'alice' && m.to === null && !m.danmaku));
    assert.equal((await alice.nextMsg(m => m.type === 'chat_sent')).request, 1);

    send(alice, { type: 'chat_send', text: '发送太快', request: 2 });
    assert.equal((await alice.nextMsg(m => m.type === 'chat_error')).request, 2);

    const aliceGuest = app.arcade.guests.get(aliceWelcome.token);
    aliceGuest.lastChat = 0;
    send(alice, { type: 'chat_send', text: '全屏弹幕起飞', danmaku: true, request: 21 });
    const publicDanmaku = await Promise.all([alice, bobby, visitor].map(chat));
    assert.ok(publicDanmaku.every(m => m.text === '全屏弹幕起飞' && m.danmaku === true && m.to === null));
    assert.equal((await alice.nextMsg(m => m.type === 'chat_sent')).request, 21);

    aliceGuest.lastChat = 0;
    const seenByVisitor = [];
    visitor.addEventListener('message', event => {
      if (typeof event.data === 'string') seenByVisitor.push(JSON.parse(event.data));
    });
    send(alice, { type: 'chat_send', text: '<img src=x> 私聊', to: bobbyWelcome.self.id, danmaku: true, request: 3 });
    const direct = await Promise.all([alice, bobby].map(chat));
    assert.ok(direct.every(m => m.text === '<img src=x> 私聊' && m.from.name === 'alice' && m.to.name === 'bobby' && m.danmaku === true));
    assert.equal((await alice.nextMsg(m => m.type === 'chat_sent')).request, 3);
    send(visitor, { type: 'ping', seq: 8 });
    await visitor.nextMsg(m => m.type === 'pong' && m.seq === 8);
    assert.ok(seenByVisitor.every(m => m.type !== 'chat_message'));

    const [, welcome] = await login('later');
    assert.deepEqual(welcome.chat.map(m => m.text), ['大厅测试', '全屏弹幕起飞']);

    aliceGuest.lastChat = 0;
    send(alice, { type: 'chat_send', text: '对方不存在', to: 5000, request: 4 });
    assert.equal((await alice.nextMsg(m => m.type === 'chat_error')).text, '对方已离线');
    send(alice, { type: 'chat_send', text: 'x'.repeat(241), request: 5 });
    assert.equal((await alice.nextMsg(m => m.type === 'chat_error')).request, 5);
  } finally {
    for (const ws of clients) ws.close();
    await app.close();
  }
});

test('voice delivers independently decodable audio only to active members, with single-use tickets', async () => {
  const app = createCloudServer();
  const clients = [];
  const signal = Float32Array.from({ length: VOICE_SAMPLES }, (_, i) => .46 * Math.sin(i * 2 * Math.PI * 440 / VOICE_RATE));
  const audio = encodeVoice(signal);
  assert.equal(audio.byteLength, VOICE_FRAME_BYTES);
  const decoded = decodeVoice(audio);
  const rmsError = Math.sqrt(decoded.reduce((sum, sample, i) => sum + (sample - signal[i]) ** 2, 0) / VOICE_SAMPLES);
  assert.ok(rmsError < .052);
  assert.equal(decodeVoice(encodeVoice(Float32Array.from(signal, value => value - .5)))[0], -.5);

  try {
    await app.ready;
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    const gameURL = `ws://127.0.0.1:${app.server.address().port}/ws`;
    const open = async (suffix = '') => {
      const ws = await connectWS(gameURL + suffix);
      clients.push(ws);
      return ws;
    };
    const send = (ws, data) => ws.send(JSON.stringify(data));
    const waitForClose = ws => new Promise(resolve => ws.addEventListener('close', resolve, { once: true }));
    const guest = async () => {
      const ws = await open();
      send(ws, { type: 'join' });
      const welcome = await ws.nextMsg(msg => msg.type === 'welcome');
      assert.equal(welcome.voice, true);
      return { ws, id: welcome.self.id };
    };
    const ticket = async ({ ws, id }) => {
      send(ws, { type: 'voice_ticket', request: 1 });
      const response = await ws.nextMsg(msg => msg.type === 'voice_ticket');
      return { id, key: response.key };
    };
    const roster = (ws, size) => ws.nextMsg(msg => msg.type === 'voice_roster' && msg.ids.length === size);
    const alice = await guest();
    const bob = await guest();
    const spectator = await guest();
    const hello = await ticket(alice);
    const impostor = await open('?voice=1');
    const impostorClose = waitForClose(impostor);
    send(impostor, { ...hello, id: bob.id });
    assert.equal((await impostorClose).code, 1008);

    const mic = await open('?voice=1');
    send(mic, hello);
    assert.deepEqual((await roster(mic, 1)).ids, [alice.id]);
    const replay = await open('?voice=1');
    const replayClose = waitForClose(replay);
    send(replay, hello);
    assert.equal((await replayClose).code, 1008);

    const listener = await open('?voice=1');
    send(listener, await ticket(bob));
    assert.deepEqual((await roster(listener, 2)).ids, [alice.id, bob.id]);
    await roster(mic, 2);
    const rejectNormalChannel = ({ data }) => {
      assert.ok(!(data instanceof ArrayBuffer) || data.byteLength !== VOICE_FRAME_BYTES + 4);
    };
    spectator.ws.addEventListener('message', rejectNormalChannel);
    const ownAudio = [];
    mic.addEventListener('message', ({ data }) => { if (data instanceof ArrayBuffer) ownAudio.push(data); });
    mic.send(audio);
    const forwarded = await listener.nextMsg(msg => msg._bin);
    assert.equal(forwarded.view.getUint32(0), alice.id);
    assert.deepEqual(new Uint8Array(forwarded.buf, 4), audio);
    assert.equal(ownAudio.length, 0);
    const micClose = waitForClose(mic);
    send(alice.ws, { type: 'logout' });
    await micClose;
    assert.deepEqual((await roster(listener, 1)).ids, [bob.id]);
  } finally {
    for (const ws of clients) ws.close();
    await app.close();
  }
});

test('remembered browser login survives a restart, expires after 30 idle days, and can be revoked', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'coin-login-'));
  const file = join(dir, 'accounts.json');
  const code = randomBytes(18).toString('base64url');
  const verifier = createHash('sha256').update(code).digest('hex');
  const opts = { port: 0, stateFile: file, requireLogin: true, invites: { 'test-player': verifier } };
  const clients = [];
  let app;
  async function start() {
    app = createCloudServer(opts);
    await app.ready;
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  }
  async function login(auth) {
    const ws = await connectWS(`ws://127.0.0.1:${app.server.address().port}/ws`);
    clients.push(ws);
    ws.send(JSON.stringify({ type: 'join', ...auth }));
    return ws;
  }
  const welcome = ws => ws.nextMsg(m => m.type === 'welcome');
  try {
    await start();
    const credentials = { login: { name: 'test-player', code }, remember: true };
    const first = await welcome(await login(credentials));
    const other = await welcome(await login(credentials));
    assert.notEqual(first.loginSession, other.loginSession);
    const accounts = app.arcade.accounts;
    accounts.change('login:test-player', -25, 25);
    const persisted = await readFile(file, 'utf8');
    assert.ok(!persisted.includes(first.loginSession.split('.')[1]));
    await app.close();
    app = null;

    await start();
    const restored = await login({ loginSession: first.loginSession });
    const state = await welcome(restored);
    assert.equal(state.account, 'test-player');
    assert.equal(state.loginSession, first.loginSession);
    assert.deepEqual(state.wallet, { balance: 175, carried: 25 });
    restored.send(JSON.stringify({ type: 'logout' }));
    await restored.nextMsg(m => m.type === 'logged_out');
    const revoked = await login({ loginSession: first.loginSession });
    assert.match((await revoked.nextMsg(m => m.type === 'login_error')).text, /自动登录已失效/);
    await welcome(await login({ loginSession: other.loginSession }));

    const end = app.arcade.accounts;
    const now = 123456789;
    const expiring = end.remember('login:test-player', now);
    const renewalAt = now + LOGIN_IDLE_MS - 1;
    assert.equal(end.resumeLogin(expiring, renewalAt), 'login:test-player');
    assert.equal(end.resumeLogin(expiring, renewalAt + LOGIN_IDLE_MS), null);
    assert.equal(new Accounts(file).resumeLogin(expiring, renewalAt + LOGIN_IDLE_MS), null);
  } finally {
    for (const ws of clients) ws.close();
    await app?.close();
    await rm(dir, {recursive:true, force:true});
  }
});

test('admin API reports totalAssets (balance + carried + seated tray) and dynamic wealth oddsMultiplier', async () => {
  const code = randomBytes(18).toString('base64url');
  const verifier = createHash('sha256').update(code).digest('hex');
  const app = createCloudServer({ requireLogin: true, invites: { 'whale': verifier }, traySeeds: [100] });
  const { createAdminServer } = await import('../server/admin.mjs');
  const admin = createAdminServer(app.arcade);
  let ws;
  try {
    await app.ready;
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
    await new Promise(resolve => admin.listen(0, '127.0.0.1', resolve));
    const adminPort = admin.address().port;
    const fetchAdmin = async () => {
      const res = await fetch(`http://127.0.0.1:${adminPort}/api/accounts`, {
        headers: { 'X-Arcade-Admin': '1' },
      });
      assert.equal(res.status, 200);
      return res.json();
    };

    ws = await connectWS(`ws://127.0.0.1:${app.server.address().port}/ws`);
    ws.send(JSON.stringify({ type: 'join', login: { name: 'whale', code } }));
    const welcome = await ws.nextMsg(m => m.type === 'welcome');
    const guest = app.arcade.guests.get(welcome.token);
    guest.x = -1000;
    guest.z = PUSHER_LAYOUT.seatZ + 190;
    ws.send(JSON.stringify({ type: 'sit', seat: 0 }));
    assert.equal((await ws.nextMsg(m => m.type === 'seat')).seat, 0);

    // 初始 200 余额 + 0 随身 + 100 槽币 = 300 总资产 -> 1 + 0.3 * (4700/5000) = 1.282
    let data = await fetchAdmin();
    let acc = data.accounts.find(a => a.name === 'whale');
    assert.equal(acc.seatTray, 100);
    assert.equal(acc.totalAssets, 300);
    assert.equal(acc.oddsMultiplier, 1.282);
    assert.equal(data.machines[0].totalAssets, 300);
    assert.equal(data.machines[0].oddsMultiplier, 1.282);

    // 后台给玩家加 9700 币 -> 总资产 10000 -> 倍率精确 0.675
    app.arcade.accounts.change('login:whale', 9700, 0);
    app.arcade.sendWallet('login:whale');
    data = await fetchAdmin();
    acc = data.accounts.find(a => a.name === 'whale');
    assert.equal(acc.totalAssets, 10000);
    assert.equal(acc.oddsMultiplier, 0.675);
    assert.equal(data.machines[0].totalAssets, 10000);
    assert.equal(data.machines[0].oddsMultiplier, 0.675);
  } finally {
    ws?.close();
    await new Promise(resolve => admin.close(resolve));
    await app.close();
  }
});
