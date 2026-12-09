/**
 * 《大魔术师 / Magic Circus》多核纯云端权威三连机服务端（零外部依赖原生 Node.js ESM）
 *
 * 架构：
 * - 主线程（本文件）：纯网络与大厅调度（HTTP / RFC6455 WebSocket / 座位鉴权 / 按需二进制转发），0 物理计算、0 阻塞
 * - 3 个独立机台 Worker 线程（server/machine-worker.mjs）：每台推币机独享 1 个 Worker 线程并行运行 40Hz 权威物理 + 15Hz 二进制增量编码
 * - 操作系统自动将 3 个 Worker 调度到多核 CPU（2 核 / 4 核自动吃满，互相隔离绝不互相拖慢）
 *
 * 运行方式：node server/cloud-arcade.mjs --host 127.0.0.1 --port 8766
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { PlayLedger } from './play-ledger.mjs';
import { JackpotBank } from './jackpot-bank.mjs';
import { Accounts } from './accounts.mjs';
import { PUSHER_LAYOUT, nearbyService, nearbyScratchTable } from '../js/service-layout.js';
import { HorseDerbyEngine, DERBY_MAX_BET, QUINELLA_PAIRS } from '../js/horse-derby.js';
import { MonsterDropEngine, DROP_MULTIPLIERS } from '../js/monster-drop.js';
import { PinballArcadeEngine, PINBALL_BETS } from '../js/pinball-game.js';
import { lotteryAction } from '../js/lottery.js';
import { stackAction } from '../js/stack-game.js';
import { trackArcadeActivity } from './machine-analysis.mjs';
import { AttemptGate, requestClient } from './auth-security.mjs';
import { jackpotContribution } from '../js/jackpots.js';
import { upgradeWebSocket } from './ws-lite.mjs';
import { VoiceRelay } from './voice-relay.mjs';
import { createAdminServer } from './admin.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const WORKER_URL = new URL('./machine-worker.mjs', import.meta.url);

const { count: MACHINE_COUNT, x: SEAT_X, seatZ: SEAT_Z } = PUSHER_LAYOUT;
const GRACE_MS = 15000;
const CAPACITY = 48;
const CHAT_MAX_LENGTH = 240;
const CHAT_COOLDOWN = 500;
const CHAT_HISTORY_LIMIT = 40;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

class Guest {
  constructor(number) {
    this.token = crypto.randomBytes(24).toString('base64url');
    this.id = number;
    this.x = -545 + ((number - 1) % 4) * 340;
    this.z = 1690 + (Math.floor((number - 1) / 4) % 3) * 290;
    this.yaw = 0;
    this.seat = null;
    this.playId = null;
    this.watching = null;
    this.atDerby = false;
    this.accountId = null;
    this.ws = null;
    this.instance = null;
    this.expires = 0;
    this.lastMove = Date.now();
    this.lastChat = 0;
    this.travelBudget = 180;
    this.syncedUnits = new Set();
    this.pendingFull = new Set();
  }

  get displayName() {
    return this.accountId?.startsWith('login:') ? this.accountId.slice(6) : `游客 ${this.id}`;
  }

  publicState() {
    return {
      id: this.id,
      name: this.displayName,
      x: Math.round(this.x),
      z: Math.round(this.z),
      yaw: Math.round(this.yaw * 1000) / 1000,
      seat: this.seat,
      watching: this.watching,
      online: this.ws !== null,
    };
  }
}

export class CloudArcade {
  constructor({ stateFile, allowDebug = false, invites = {}, traySeeds = [], spinSeeds = [], reelSeeds = [], legacySeeds = [], ledgerFile, machineStateDir } = {}) {
    this.accounts = new Accounts(stateFile);
    this.stackDeadlines=new Map();
    for (const [id,{stackRound}] of this.accounts.records) {
      if (stackRound && !stackRound.finished) this.stackDeadlines.set(id,stackRound.deadlineAt);
    }
    this.traySeeds = traySeeds;
    this.spinSeeds = spinSeeds;
    this.reelSeeds = reelSeeds;
    this.legacySeeds = legacySeeds;
    this.machineStateDir = machineStateDir;
    this.shuttingDown = false;
    this.ledger = new PlayLedger(ledgerFile, MACHINE_COUNT);
    this.ledger.closeInterrupted();
    this.jackpots = new JackpotBank({ cents: this.ledger.jackpots });
    for (const [name, verifier] of Object.entries(invites)) this.accounts.register(name, verifier);
    this.allowDebug = allowDebug;
    this.guests = new Map();
    this.sequence = 0;
    this.chatSequence = 0;
    this.hallChat = [];
    this.hallDirty = false;
    this.derbyPoolDirty = false;
    this.reqSeq = 1;
    this.pendingCoinActions = new Map();
    this.pendingFastSteps = new Map();

    // 3 台机的轻量主线程元数据代理 + 独立 Worker 实例
    this.workers = [];
    this.unitCache = Array.from({ length: MACHINE_COUNT }, (_, i) => ({
      index: i,
      meta: null,
      trayCount: 0,
      totalInserted: 0,
      coinCount: 165,
      occupantId: null,
      ready: false,
    }));

    // 全厅共享《黄金皇家赛马机》权威引擎（0 物理阻塞，多玩家同场买马、动态概率调控、30期走势图落盘持久化）
    this.derbyHistoryFile = machineStateDir ? path.join(machineStateDir, 'derby-history.json') : null;
    let savedDerbyHistory = null;
    if (this.derbyHistoryFile && fs.existsSync(this.derbyHistoryFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.derbyHistoryFile, 'utf8'));
        if (Array.isArray(parsed) && parsed.length > 0) savedDerbyHistory = parsed;
      } catch (err) {
        console.error('Unable to read saved derby history:', err);
      }
    }
    this.derby = new HorseDerbyEngine({
      getPlayerAssets: (accountId) => this._accountTotalAssets(accountId),
      onRoundChange: () => this.broadcastDerbyState(),
      onSettle: (settlement) => this._handleDerbySettle(settlement),
      initialHistory: savedDerbyHistory,
      seedHistoryCount: this.derbyHistoryFile && !savedDerbyHistory ? 16 : 0,
    });
    if (this.derbyHistoryFile && !savedDerbyHistory && this.derby.history.length > 0) {
      this._saveDerbyHistory();
    }

    // 全厅共享《超级落球大转盘》权威引擎（同步旋转相位、彩金池、D-R-O-P 四灯与 20 球黄金瀑布）
    this.monsterDrop = new MonsterDropEngine({
      onRelay:(run,owner)=>{
        for (const guest of this.guests.values()) {
          if (guest.ws?.readyState===1) guest.ws.send(JSON.stringify({
            type:'drop_relay',run:{...run,mine:guest.accountId===owner},
          }));
        }
      },
      getPlayerAssets: (accountId) => this._accountTotalAssets(accountId),
      onBallSpawn: (ball, eng) => {
        const packet = JSON.stringify({
          type: 'drop_spawn',
          serverNow: Date.now(),
          jackpot: eng.jackpotDisplay,
          ball,
        });
        for (const g of this.guests.values()) {
          if (g.ws?.readyState === 1) g.ws.send(packet);
        }
      },
      onBallSettle: (res) => this._handleMonsterDropSettle(res),
    });

    // 《弹珠欢乐园 / 经典红灯打弹珠机》权威引擎（选币投币→随机倍率亮红灯→弹簧蓄力弹射）
    this.pinball = new PinballArcadeEngine({
      getPlayerAssets: (accountId) => this._accountTotalAssets(accountId),
      onSettle: (res) => this._handlePinballSettle(res),
    });

    this.ready = Promise.all(
      Array.from({ length: MACHINE_COUNT }, (_, i) => this._spawnWorker(i))
    );
  }

  _spawnWorker(index) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(WORKER_URL, { workerData: {
        index, trayCoins: this.traySeeds[index], jackpots: this.jackpots.buffer, totals: this.ledger.totals[index],
        spins: this.spinSeeds[index], reel: this.reelSeeds[index], legacy: this.legacySeeds[index],
        stateFile: this.machineStateDir && path.join(this.machineStateDir, `machine-${index + 1}.json`),
      } });
      this.workers[index] = worker;
      let resolved = false;

      worker.on('message', (msg) => {
        if (!msg || typeof msg !== 'object') return;
        const cache = this.unitCache[index];

        if (msg.type === 'full') {
          msg.meta.jp = this.jackpots.display();
          cache.meta = msg.meta;
          cache.trayCount = msg.trayCount;
          cache.totalInserted = msg.totalInserted;
          cache.coinCount = msg.coinCount;
          if (!resolved) {
            cache.ready = true;
            resolved = true;
            resolve();
          }
          if (msg.targetToken) {
            const g = this.guests.get(msg.targetToken);
            if (g && g.ws && g.ws.readyState === 1) {
              g.ws.sendBinary(Buffer.from(msg.dynAb));
              g.ws.sendBinary(Buffer.from(msg.trayAb));
              g.ws.send(JSON.stringify({ type: 'cloud_tick', u: [{ i: index, meta: msg.meta }] }));
              g.syncedUnits.add(index);
              g.pendingFull.delete(index);
            }
          }
          return;
        }

        if (msg.type === 'delta') {
          if (msg.meta) {
            msg.meta.jp = this.jackpots.display();
            cache.meta = msg.meta;
          }
          if (msg.records) this.recordPlay(index, msg.records);
          if (typeof msg.trayCount === 'number') cache.trayCount = msg.trayCount;
          if (typeof msg.totalInserted === 'number') cache.totalInserted = msg.totalInserted;
          if (typeof msg.coinCount === 'number') cache.coinCount = msg.coinCount;
          this._routeWorkerDelta(index, msg);
          return;
        }

        if (msg.type === 'coin_action') {
          const pending = this.pendingCoinActions.get(msg.reqId);
          if (!pending) return;
          this.pendingCoinActions.delete(msg.reqId);
          const { guest, action, reserved, playId } = pending;
          try {
            if (msg.needsCarried) {
              if (this.shuttingDown || guest.seat !== index || guest.playId !== playId) return;
              if (this.wallet(guest).carried <= 0) {
                if (guest.ws?.readyState === 1) guest.ws.send(JSON.stringify({ type: 'drop_unfunded', unit: index }));
                return;
              }
              this.accounts.change(guest.accountId, 0, -1);
              pending.reserved = 1;
              this.pendingCoinActions.set(msg.reqId, pending);
              worker.postMessage({ type: 'coin_action', reqId: msg.reqId, action, reserved: 1, playId });
              return;
            }
            if (action === 'collect') {
              if (msg.amount > 0) {
                this.accounts.change(guest.accountId, 0, msg.amount);
                this.recordPlay(index, [{ type: 'collected', id: playId, amount: msg.amount }]);
              }
            } else if (reserved && !msg.spentCarried) {
              this.accounts.change(guest.accountId, 0, 1);
            }
            if (reserved) this.sendWallet(guest.accountId);
          } catch (err) {
            // Preserve physical coins if a collection cannot be recorded.
            if (msg.amount > 0) worker.postMessage({ type: 'restore_coins', count: msg.amount });
            console.error('Unable to save coin action:', err);
          }
          return;
        }

        if (msg.type === 'step_fast_done') {
          const fn = this.pendingFastSteps.get(msg.reqId);
          if (fn) {
            this.pendingFastSteps.delete(msg.reqId);
            fn(msg.ms);
          }
        }
      });

      worker.on('error', (err) => {
        console.error(`[Worker ${index}] error:`, err);
        if (!resolved) reject(err);
      });
    });
  }

  recordPlay(index, events) {
    try {
      this.ledger.record(index, events, this.jackpots.snapshot());
    } catch (err) {
      console.error('Unable to save play record:', err);
    }
  }

  finishPlay(guest) {
    if (!guest.playId) return;
    this.recordPlay(guest.seat, [{ type: 'end', id: guest.playId }]);
    guest.playId = null;
  }

  _routeWorkerDelta(index, msg) {
    const online = [];
    for (const g of this.guests.values()) {
      if (g.ws && g.ws.readyState === 1) online.push(g);
    }
    if (!online.length) return;

    // 1. 轻量 JSON（meta / 特效 / 音效 / 全厅播报）广播给所有在线客户端
    if (msg.meta || msg.ev || msg.ann) {
      const uItem = { i: index };
      if (msg.meta) uItem.meta = msg.meta;
      if (msg.ev) uItem.ev = msg.ev;
      const packet = { type: 'cloud_tick', u: [uItem] };
      if (msg.ann) packet.ann = msg.ann;
      const payload = JSON.stringify(packet);
      for (const g of online) g.ws.send(payload);
    }

    // 2. 大厅与坐姿共用场景，所有机台都继续接收二进制实时帧。
    const dynBuf = msg.dynAb ? Buffer.from(msg.dynAb) : null;
    const trayBuf = msg.trayAb ? Buffer.from(msg.trayAb) : null;
    if (!dynBuf && !trayBuf) return;

    for (const g of online) {
      if (!g.syncedUnits.has(index)) {
        this.requestFullForGuest(g, index);
        continue;
      }
      if (dynBuf) g.ws.sendBinary(dynBuf);
      if (trayBuf) g.ws.sendBinary(trayBuf);
    }
  }

  requestFullForGuest(g, unitIndex) {
    if (!g.ws || g.ws.readyState !== 1) return;
    if (g.pendingFull.has(unitIndex)) return;
    g.pendingFull.add(unitIndex);
    this.workers[unitIndex]?.postMessage({ type: 'full_request', targetToken: g.token });
  }

  _accountWalletAssets(accountId) {
    if (!accountId) return null;
    const { balance, carried } = this.accounts.state(accountId);
    return balance + carried;
  }

  _accountTotalAssets(accountId) {
    const walletAssets = this._accountWalletAssets(accountId);
    if (walletAssets === null) return null;
    let tray = 0;
    for (const guest of this.guests.values()) {
      if (guest.accountId === accountId && guest.seat !== null) {
        tray += this.unitCache[guest.seat]?.trayCount ?? 0;
      }
    }
    return walletAssets + tray;
  }

  broadcastDerbyState(nowMs = Date.now()) {
    this.derbyPoolDirty = false;
    for (const g of this.guests.values()) {
      if (g.ws?.readyState === 1) {
        g.ws.send(JSON.stringify({
          type: 'derby_state',
          derby: this.derby.publicState(nowMs, g.accountId),
        }));
      }
    }
  }

  _syncDerbyOccupancy(nowMs = Date.now()) {
    let count = 0;
    for (const g of this.guests.values()) {
      if (g.ws?.readyState === 1 && g.atDerby) count++;
    }
    this.derby.setActiveViewers(count, nowMs);
  }

  _saveDerbyHistory() {
    if (!this.derbyHistoryFile) return;
    try {
      fs.mkdirSync(path.dirname(this.derbyHistoryFile), { recursive: true });
      const tmp = `${this.derbyHistoryFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.derby.history), 'utf8');
      fs.renameSync(tmp, this.derbyHistoryFile);
    } catch (err) {
      console.error('Unable to persist derby history:', err);
    }
  }

  _handleDerbySettle({ roundId, winner, payouts }) {
    this._saveDerbyHistory();
    const ann = [];
    for (const p of payouts) {
      if (p.totalPayout > 0) {
        try {
          this.accounts.change(p.playerId, 0, p.totalPayout, { game:'derby', payout:p.totalPayout });
          this.sendWallet(p.playerId);
        } catch (err) {
          console.error('Unable to credit derby payout:', err);
        }
      }
      const msgPayload = JSON.stringify({
        type: 'derby_result',
        roundId,
        winner,
        totalBet: p.totalBet,
        totalPayout: p.totalPayout,
        hits: p.hits,
      });
      for (const g of this.guests.values()) {
        if (g.accountId === p.playerId && g.ws?.readyState === 1) {
          g.ws.send(msgPayload);
        }
      }
      const maxOdds = p.hits.reduce((m, h) => Math.max(m, h.odds || 0), 0);
      if (p.totalPayout >= 60 || (p.totalPayout > 0 && maxOdds >= 15)) {
        ann.push({
          text: `🐎 黄金赛马开出 #${winner.first}冠·[${winner.quinella}]！${p.name || '玩家'} 赢得 +${p.totalPayout} 币！`,
          unit: 'derby',
        });
      }
    }
    if (ann.length > 0) {
      const packet = JSON.stringify({ type: 'cloud_tick', u: [], ann });
      for (const g of this.guests.values()) {
        if (g.ws?.readyState === 1) g.ws.send(packet);
      }
    }
  }

  _handleMonsterDropSettle(res) {
    if (res.coinsWon > 0) {
      try {
        this.accounts.change(res.playerId, 0, res.coinsWon, { game:'drop', payout:res.coinsWon });
        this.sendWallet(res.playerId);
      } catch (err) {
        console.error('Unable to credit monster drop payout:', err);
      }
    }

    const personalPacket = JSON.stringify({ type: 'drop_settle', ...res });
    const metaPacket = JSON.stringify({
      type: 'drop_meta',
      jackpot: res.jackpot,
      litLetters: res.litLetters,
      pendingFrenzy: this.monsterDrop.pendingSpawns.length,
      recentWins: this.monsterDrop.recentWins,
    });

    for (const g of this.guests.values()) {
      if (g.ws?.readyState !== 1) continue;
      g.ws.send(metaPacket);
      if (g.accountId === res.playerId) g.ws.send(personalPacket);
    }

    if (res.kind === 'jackpot' || res.frenzyTriggered > 0 || res.coinsWon >= 50) {
      const text = res.frenzyTriggered > 0
        ? `🌋 ${res.name || '玩家'} 在超级落球王触发「${res.title}」！`
        : `🔴 ${res.name || '玩家'} 在超级落球王命中「${res.title}」（+${res.coinsWon} 币）！`;
      const annPacket = JSON.stringify({ type: 'cloud_tick', u: [], ann: [{ text, unit: 'drop' }] });
      for (const g of this.guests.values()) {
        if (g.ws?.readyState === 1) g.ws.send(annPacket);
      }
    }
  }

  _handlePinballSettle(res) {
    if (res.payout > 0) {
      try {
        this.accounts.change(res.playerId, 0, res.payout, { game: 'pinball', payout: res.payout });
        this.sendWallet(res.playerId);
      } catch (err) {
        console.error('Unable to credit pinball payout:', err);
      }
    }

    const personalPacket = JSON.stringify({ type: 'pinball_result', ...res });
    for (const g of this.guests.values()) {
      if (g.accountId === res.playerId && g.ws?.readyState === 1) {
        g.ws.send(personalPacket);
      }
    }

    if (res.hitRed && (res.payout >= 50 || res.mult >= 8)) {
      const text = `🎯 ${res.name || '玩家'} 在弹珠欢乐园命中 ${res.mult}× 红灯槽，赢得 +${res.payout} 币！`;
      const annPacket = JSON.stringify({ type: 'cloud_tick', u: [], ann: [{ text, unit: 'pinball' }] });
      for (const g of this.guests.values()) {
        if (g.ws?.readyState === 1) g.ws.send(annPacket);
      }
    }
  }

  _syncAccountAssets(accountId) {
    const walletAssets = this._accountWalletAssets(accountId);
    for (const guest of this.guests.values()) {
      if (guest.accountId === accountId && guest.seat !== null) {
        this.workers[guest.seat]?.postMessage({ type: 'occupant_assets', walletAssets });
      }
    }
  }

  _syncWorkerOccupant(index) {
    const occ = this.occupantOf(index);
    const id = occ ? occ.id : null;
    if (this.unitCache[index].occupantId !== id) {
      this.unitCache[index].occupantId = id;
      const walletAssets = occ ? this._accountWalletAssets(occ.accountId) : null;
      this.workers[index]?.postMessage({ type: 'occupant', id, playId: occ?.playId ?? null, walletAssets });
    }
  }

  occupantOf(seatIndex) {
    for (const g of this.guests.values()) {
      if (g.seat === seatIndex) return g;
    }
    return null;
  }

  expire(nowMs = Date.now()) {
    for (const [token, g] of this.guests) {
      if (g.ws === null && g.expires <= nowMs) {
        const oldSeat = g.seat;
        this.finishPlay(g);
        this.guests.delete(token);
        if (oldSeat !== null) this._syncWorkerOccupant(oldSeat);
        this.hallDirty = true;
      }
    }
  }

  join(token, ws, instance, accountId, key) {
    const now = Date.now();
    this.expire(now);
    let guest = typeof token === 'string' ? this.guests.get(token) : null;
    if (accountId && guest?.accountId !== accountId) guest = null;
    const duplicateTab = guest && guest.ws !== null && (!instance || instance !== guest.instance);
    if (!guest || duplicateTab) {
      if (this.guests.size >= CAPACITY) return null;
      this.sequence++;
      guest = new Guest(this.sequence);
      guest.accountId = accountId ?? this.accounts.open(key || guest.token);
      this.guests.set(guest.token, guest);
    }
    guest.instance = instance;
    guest.ws = ws;
    guest.lastMove = now;
    guest.syncedUnits.clear();
    guest.pendingFull.clear();
    this.hallDirty = true;
    return guest;
  }

  hallSnapshot() {
    const list = [];
    for (const g of this.guests.values()) {
      if (g.ws !== null || g.seat !== null) list.push(g.publicState());
    }
    return list;
  }

  wallet(guest) {
    const { balance, carried } = this.accounts.state(guest.accountId);
    return { balance, carried };
  }

  sendWallet(id) {
    for (const guest of this.guests.values()) {
      if (guest.accountId === id && guest.ws?.readyState === 1) {
        guest.ws.send(JSON.stringify({ type: 'wallet', wallet: this.wallet(guest) }));
      }
    }
    this._syncAccountAssets(id);
  }

  revokeAccount(id) {
    const now = Date.now();
    for (const guest of this.guests.values()) {
      if (guest.accountId !== id) continue;
      const connection = guest.ws;
      guest.ws = null;
      guest.expires = now;
      connection?.send(JSON.stringify({ type: 'logged_out', text: '账户状态已更新，请重新登录。' }));
      connection?.close(1000, 'Account updated');
    }
    this.expire(now);
  }

  queueCoinAction(guest, worker, action, payload) {
    let reserved = 0;
    if (action === 'collect') {
      const requested = Number.isInteger(payload?.count) ? payload.count : 3;
      reserved = Math.max(1, Math.min(10, requested));
    }
    const reqId = this.reqSeq++;
    const playId = guest.playId;
    this.pendingCoinActions.set(reqId, { guest, action, reserved, playId });
    worker.postMessage({ type: 'coin_action', reqId, action, reserved, playId });
    return null;
  }

  /** 仅供测试用：并行快进指定机台 Worker */
  fastStepUnit(index, frames, dt = 1 / 40) {
    const reqId = this.reqSeq++;
    return new Promise((resolve) => {
      this.pendingFastSteps.set(reqId, resolve);
      this.workers[index].postMessage({ type: 'step_fast', reqId, frames, dt });
    });
  }

  sendChat(sender, message) {
    const request = Number.isSafeInteger(message.request) ? message.request : null;
    const fail = text => ({ type: 'chat_error', request, text });
    const text = typeof message.text === 'string' ? message.text.trim() : '';
    if (!text || text.length > CHAT_MAX_LENGTH) return fail('请输入 1–240 字的消息');
    const now = Date.now();
    if (now - sender.lastChat < CHAT_COOLDOWN) return fail('发送太快，请稍后再试');

    let target = null;
    if (message.to !== null && message.to !== undefined) {
      if (!Number.isSafeInteger(message.to) || message.to === sender.id) return fail('请选择其他在线玩家');
      target = [...this.guests.values()].find(guest => guest.id === message.to && guest.ws?.readyState === 1);
      if (!target) return fail('对方已离线');
    }

    sender.lastChat = now;
    const danmaku = message.danmaku === true;
    const chat = {
      type: 'chat_message',
      id: ++this.chatSequence,
      at: now,
      from: { id: sender.id, name: sender.displayName },
      to: target ? { id: target.id, name: target.displayName } : null,
      text,
      ...(danmaku ? { danmaku: true } : {}),
    };
    const packet = JSON.stringify(chat);
    if (target) {
      if (!target.ws.send(packet)) return fail('对方连接不稳定，请稍后再试');
      sender.ws.send(packet);
    } else {
      this.hallChat.push(chat);
      if (this.hallChat.length > CHAT_HISTORY_LIMIT) this.hallChat.shift();
      for (const guest of this.guests.values()) {
        if (guest.ws?.readyState === 1) guest.ws.send(packet);
      }
    }
    return { type: 'chat_sent', request };
  }

  applyStackAction(id,message,now=Date.now()) {
    const {next,reply,cost,payout}=stackAction(this.accounts.state(id),message,now);
    if (!next) return reply;
    const delta=cost ? {input:cost,entries:1} : {payout};
    this.accounts.write(id,cost || payout ? trackArcadeActivity(next,{game:'stack',at:now,...delta}) : next);
    const round=next.stackRound;
    if (round.finished) this.stackDeadlines.delete(id);
    else this.stackDeadlines.set(id,round.deadlineAt);
    if (cost || payout) this.sendWallet(id);
    return reply;
  }

  handleAction(g, msg) {
    const kind = msg.type;
    if (kind === 'chat_send') return this.sendChat(g, msg);
    if (kind === 'ping' && Number.isSafeInteger(msg.seq)) return { type: 'pong', seq: msg.seq };
    if (kind === 'play_history' || kind === 'play_rewards') {
      const offset = Number.isSafeInteger(msg.offset) && msg.offset >= 0 ? msg.offset : 0;
      const data = kind === 'play_history'
        ? this.ledger.history(g.accountId, offset)
        : this.ledger.rewards(g.accountId, msg.id, offset);
      return { type: kind, offset, data };
    }
    if (kind === 'move' && g.seat === null) {
      const { x, z, yaw } = msg;
      if (![x, z, yaw].every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 100000)) return null;
      const now = Date.now();
      g.travelBudget = Math.min(660, g.travelBudget + ((now - g.lastMove) / 1000) * 1350);
      g.lastMove = now;
      const dist = Math.hypot(x - g.x, z - g.z);
      if (dist > g.travelBudget || Math.abs(x) > 3290 || z < -890 || z > 4930) {
        return { type: 'correct', x: g.x, z: g.z };
      }
      g.travelBudget -= dist;
      g.x = x;
      g.z = z;
      g.yaw = yaw;
      if (g.atDerby && !nearbyService(g.x, g.z, 'derby')) {
        g.atDerby = false;
        this._syncDerbyOccupancy(now);
      }
      this.hallDirty = true;
      return null;
    }

    if (kind === 'sit') {
      const index = msg.seat;
      if (!Number.isInteger(index) || index < 0 || index >= SEAT_X.length) return null;
      const available = !this.occupantOf(index);
      const near = Math.hypot(g.x - SEAT_X[index], g.z - SEAT_Z) < 620 && g.z > SEAT_Z - 190;
      if (g.seat === null && near && available) {
        if (g.atDerby) {
          g.atDerby = false;
          this._syncDerbyOccupancy();
        }
        g.playId = this.ledger.begin(g.accountId, index, this.jackpots.snapshot());
        g.seat = index;
        g.watching = index;
        g.x = SEAT_X[index];
        g.z = SEAT_Z;
        g.yaw = 0;
        this._syncWorkerOccupant(index);
        this.requestFullForGuest(g, index);
        this.hallDirty = true;
      }
      return { type: 'seat', seat: g.seat };
    }

    if (kind === 'stand' && g.seat !== null) {
      const oldSeat = g.seat;
      this.finishPlay(g);
      g.seat = null;
      g.watching = null;
      g.z = SEAT_Z + 240;
      g.yaw = Math.PI;
      g.travelBudget = 180;
      this._syncWorkerOccupant(oldSeat);
      for (let i = 0; i < MACHINE_COUNT; i++) {
        if (!g.syncedUnits.has(i)) this.requestFullForGuest(g, i);
      }
      this.hallDirty = true;
      return { type: 'seat', seat: null };
    }

    if (kind === 'watch') {
      const unitIdx = msg.unit;
      if (unitIdx === null) {
        g.watching = g.seat;
        if (g.watching === null) {
          for (let i = 0; i < MACHINE_COUNT; i++) {
            if (!g.syncedUnits.has(i)) this.requestFullForGuest(g, i);
          }
        }
        this.hallDirty = true;
        return null;
      }
      if (Number.isInteger(unitIdx) && unitIdx >= 0 && unitIdx < MACHINE_COUNT) {
        if (g.atDerby) {
          g.atDerby = false;
          this._syncDerbyOccupancy();
        }
        g.watching = unitIdx;
        this.requestFullForGuest(g, unitIdx);
        this.hallDirty = true;
      }
      return null;
    }

    if (kind === 'derby_sit') {
      const seated = Boolean(msg.seated);
      if (seated) {
        if (g.seat === null && g.watching === null && nearbyService(g.x, g.z, 'derby')) {
          g.atDerby = true;
          this._syncDerbyOccupancy();
        }
      } else if (g.atDerby) {
        g.atDerby = false;
        this._syncDerbyOccupancy();
      }
      return null;
    }

    if (kind === 'cmd') {
      const unitIdx = msg.unit;
      if (g.seat === null || unitIdx !== g.seat) return null;
      const worker = this.workers[unitIdx];
      if (!worker) return null;
      if (msg.action === 'drop' || msg.action === 'collect') {
        return this.queueCoinAction(g, worker, msg.action, msg.payload);
      }
      if (msg.action === 'wiper' || (this.allowDebug && msg.action === 'debug')) {
        worker.postMessage({ type: 'cmd', action: msg.action, payload: msg.payload || {} });
      }
      return null;
    }

    if (kind === 'derby_bet') {
      if (g.seat !== null || g.watching !== null || !nearbyService(g.x, g.z, 'derby')) {
        return { type: 'derby_error', text: '请走到大厅中央赛马沙盘旁再下注' };
      }
      if (this.derby.phase !== 'betting') {
        return { type: 'derby_error', text: '本局已封盘开跑，请等待下一局下注' };
      }
      const list = Array.isArray(msg.bets) ? msg.bets : [];
      if (list.length < 1 || list.length > 21) {
        return { type: 'derby_error', text: '押注请求格式无效' };
      }
      let totalCost = 0;
      for (const item of list) {
        if (!item || typeof item !== 'object') return { type: 'derby_error', text: '押注项无效' };
        const amt = item.amount;
        if (!Number.isSafeInteger(amt) || amt <= 0 || amt > DERBY_MAX_BET) {
          return { type: 'derby_error', text: '押注代币数量无效' };
        }
        if (item.kind === 'win') {
          const h = Number(item.target);
          if (!Number.isInteger(h) || h < 1 || h > 6) return { type: 'derby_error', text: '请选择 1~6 号赛马' };
        } else if (item.kind === 'quinella') {
          if (typeof item.target !== 'string' || !QUINELLA_PAIRS.includes(item.target)) {
            return { type: 'derby_error', text: '连赢组合无效' };
          }
        } else {
          return { type: 'derby_error', text: '押注类型无效' };
        }
        totalCost += amt;
      }

      const curSlip = this.derby.playerSlip(g.accountId);
      if (curSlip.total + totalCost > DERBY_MAX_BET) {
        return { type: 'derby_error', text: `单局最多押注 ${DERBY_MAX_BET} 枚代币` };
      }
      const wallet = this.wallet(g);
      if (wallet.carried < totalCost) {
        return { type: 'derby_error', text: '随身代币不足，请先到右侧服务台取币' };
      }

      this.accounts.change(g.accountId, 0, -totalCost, { game:'derby', input:totalCost, entries:list.length });
      const jpCount = Math.floor(totalCost / 4);
      for (let k = 0; k < jpCount; k++) {
        const { index, cents } = jackpotContribution();
        this.jackpots.add(index, cents);
      }
      for (const item of list) {
        this.derby.placeBet(g.accountId, {
          kind: item.kind,
          target: item.target,
          amount: item.amount,
          name: g.displayName,
        });
      }
      this.sendWallet(g.accountId);
      this.derbyPoolDirty = true;
      return {
        type: 'derby_bet_ok',
        mySlip: this.derby.playerSlip(g.accountId),
        poolTotals: this.derby.poolTotals,
      };
    }

    if (kind === 'lottery_request') {
      const atMachine = nearbyService(g.x, g.z, 'lottery');
      const atTable = nearbyScratchTable(g.x, g.z);
      if (g.seat !== null || g.watching !== null || (!atMachine && !atTable) ||
          (['buy','vend','collect'].includes(msg.action) && !atMachine)) {
        return { type: 'lottery_error', text: msg.action === 'buy'
          ? '请走到彩票售卖机前购票。' : '请到彩票机前或刮奖桌旁操作。' };
      }
      const account = this.accounts.state(g.accountId);
      if (msg.action === 'redeem' && !atMachine && account.lottery?.tickets.some(t => t.id === msg.id && t.stage)) {
        return { type:'lottery_error', text:'请到彩票机的扫码窗验奖。' };
      }
      const { next, reply } = lotteryAction(account, msg);
      if (next) {
        const activity = reply.type === 'lottery_bought'
          ? { game:'lottery', input:reply.cost, entries:reply.quantity }
          : reply.type === 'lottery_redeemed' ? { game:'lottery', payout:reply.win, redeemed:1 } : null;
        this.accounts.write(g.accountId, activity ? trackArcadeActivity(next,activity) : next);
        if (activity) this.sendWallet(g.accountId);
      }
      return typeof msg.requestId === 'string' ? { ...reply, requestId:msg.requestId.slice(0,32) } : reply;
    }

    if (kind === 'stack_request') {
      if (msg.action!=='status' && (g.seat!==null || g.watching!==null || !nearbyService(g.x,g.z,'stack'))) {
        return {type:'stack_state',error:'请到汉堡叠叠乐机前操作。'};
      }
      return this.applyStackAction(g.accountId,msg);
    }
    if (kind === 'drop_control') {
      if (g.seat===null && g.watching===null && nearbyService(g.x,g.z,'drop') &&
          (msg.command==='release' || (msg.command==='steer' && [-1,0,1].includes(msg.lane)))) {
        this.monsterDrop.controlRelay(g.accountId,msg.id,msg.command,msg.lane);
      }
      return null;
    }
    if (kind === 'drop_ball') {
      if (g.seat !== null || g.watching !== null || !nearbyService(g.x, g.z, 'drop')) {
        return { type: 'drop_error', text: '请走到大厅右侧超级落球大转盘前再拍球发射' };
      }
      const mult = Number.isInteger(msg.mult) ? msg.mult : 1;
      if (!DROP_MULTIPLIERS.includes(mult)) {
        return { type: 'drop_error', text: '落球倍率无效' };
      }
      const now = Date.now();
      // 先探测是否可直接用免费球发射
      const probe = this.monsterDrop.requestDrop(g.accountId, {
        relay:msg.mode==='relay',
        mult,
        name: g.displayName,
        nowMs: now,
        funded: false,
      });
      if (probe.ok) {
        return { type: 'drop_ok', freeBalls: probe.freeBalls, cost: 0 };
      }
      if (!probe.needsCoins) {
        return { type: 'drop_error', text: probe.error || '当前无法发射' };
      }
      const cost = probe.needsCoins;
      const wallet = this.wallet(g);
      if (wallet.carried < cost) {
        return { type: 'drop_error', text: `随身代币不足（需 ${cost} 枚），请先去服务台取币` };
      }
      const before = this.accounts.state(g.accountId);
      this.accounts.change(g.accountId, 0, -cost, { game:'drop', input:cost, entries:1, at:now });
      const fired = this.monsterDrop.requestDrop(g.accountId, {
        relay:msg.mode==='relay',
        mult,
        name: g.displayName,
        nowMs: now,
        funded: true,
      });
      if (!fired.ok) {
        this.accounts.write(g.accountId, before);
        return { type: 'drop_error', text: fired.error || '发射失败，已退回代币' };
      }
      const jpCount = Math.max(1, Math.floor(cost / 4));
      for (let k = 0; k < jpCount; k++) {
        const { index, cents } = jackpotContribution();
        this.jackpots.add(index, cents);
      }
      this.sendWallet(g.accountId);
      return { type: 'drop_ok', freeBalls: fired.freeBalls, cost: fired.cost };
    }

    if (kind === 'pinball_start') {
      if (g.seat !== null || g.watching !== null || !nearbyService(g.x, g.z, 'pinball')) {
        return { type: 'pinball_error', text: '请走到大厅东南侧弹珠欢乐园机台前再投币' };
      }
      const bet = msg.bet;
      if (!Number.isSafeInteger(bet) || !PINBALL_BETS.includes(bet)) {
        return { type: 'pinball_error', text: '投币挡位无效' };
      }
      const wallet = this.wallet(g);
      if (wallet.carried < bet) {
        return { type: 'pinball_error', text: `随身代币不足（需 ${bet} 枚），请先去服务台取币` };
      }
      const now = Date.now();
      const before = this.accounts.state(g.accountId);
      this.accounts.change(g.accountId, 0, -bet, { game: 'pinball', input: bet, entries: 1, at: now });
      const started = this.pinball.startRound(g.accountId, { bet, name: g.displayName, nowMs: now });
      if (!started.ok) {
        this.accounts.write(g.accountId, before);
        return { type: 'pinball_error', text: started.error || '当前已有未完成的弹珠局' };
      }
      const jpCount = Math.max(1, Math.floor(bet / 4));
      for (let k = 0; k < jpCount; k++) {
        const { index, cents } = jackpotContribution();
        this.jackpots.add(index, cents);
      }
      this.sendWallet(g.accountId);
      return { type: 'pinball_armed', round: started.round };
    }

    if (kind === 'pinball_launch') {
      if (g.seat !== null || g.watching !== null || !nearbyService(g.x, g.z, 'pinball')) {
        return { type: 'pinball_error', text: '请留在弹珠机前完成发射' };
      }
      const power = typeof msg.power === 'number' && Number.isFinite(msg.power) ? msg.power : 0.65;
      const launched = this.pinball.launchBall(g.accountId, { power, nowMs: Date.now() });
      if (!launched.ok) {
        return { type: 'pinball_error', text: launched.error || '请先投币摇出红灯倍率再发射' };
      }
      return { type: 'pinball_launched', launch: launched.launch };
    }

    if (kind === 'withdraw' || kind === 'deposit_carried' || kind === 'drain_basket') {
      const wallet = this.wallet(g);
      const service = kind === 'withdraw' ? 'counter' : 'deposit';
      if (g.seat !== null || g.watching !== null || !nearbyService(g.x, g.z, service)) {
        return { type: 'service_error', text: '请走到服务台或存币机前再操作' };
      }
      if (kind === 'withdraw') {
        const amount = msg.amount;
        if (!Number.isSafeInteger(amount) || amount <= 0 || amount > wallet.balance) {
          return { type: 'service_error', text: '请填写账户余额范围内的取币数量' };
        }
        this.accounts.change(g.accountId, -amount, amount);
        this.sendWallet(g.accountId);
        return { type: 'withdrawn', amount };
      }
      const amount = wallet.carried;
      if (amount) {
        this.accounts.change(g.accountId, amount, -amount);
        this.sendWallet(g.accountId);
      }
      return { type: 'deposited', amount, cardCoins: this.wallet(g).balance };
    }

    return null;
  }

  flushHall() {
    const now = Date.now();
    this.derby.tick(now);
    this.monsterDrop.tick(now);
    this.pinball.tick(now);
    for (const [id,deadline] of this.stackDeadlines) {
      if (now<deadline) continue;
      try {
        const packet=JSON.stringify(this.applyStackAction(id,{action:'status'},now));
        for (const guest of this.guests.values()) {
          if (guest.accountId===id && guest.ws?.readyState===1) guest.ws.send(packet);
        }
      } catch (error) {
        console.error('Unable to settle timed-out stack round:',error);
        this.stackDeadlines.set(id,now+5000);
      }
    }
    if (this.derbyPoolDirty) {
      this.derbyPoolDirty = false;
      const poolPacket = JSON.stringify({
        type: 'derby_pool',
        roundId: this.derby.roundId,
        poolTotals: this.derby.poolTotals,
      });
      for (const g of this.guests.values()) {
        if (g.ws && g.ws.readyState === 1) g.ws.send(poolPacket);
      }
    }
    if (!this.hallDirty) return;
    this.hallDirty = false;
    const payload = JSON.stringify({ type: 'hall', players: this.hallSnapshot() });
    for (const g of this.guests.values()) {
      if (g.ws && g.ws.readyState === 1) g.ws.send(payload);
    }
  }

  async shutdown() {
    this.shuttingDown = true;
    await Promise.all(this.workers.map(worker => {
      if (!worker || worker.threadId < 0) return;
      return new Promise(resolve => {
        const timer = setTimeout(() => worker.terminate(), 5000);
        worker.once('exit', code => {
          clearTimeout(timer);
          if (code !== 0) console.error(`Machine worker stopped with code ${code}`);
          resolve();
        });
        worker.postMessage({ type: 'shutdown' });
      });
    }));
    for (const guest of this.guests.values()) this.finishPlay(guest);
  }
}

export function createCloudServer({ host = '127.0.0.1', port = 8766, stateFile, allowDebug = false, requireLogin = false, invites, traySeeds, spinSeeds, reelSeeds, legacySeeds, ledgerFile, machineStateDir, publicOrigin } = {}) {
  const arcade = new CloudArcade({ stateFile, allowDebug, invites, traySeeds, spinSeeds, reelSeeds, legacySeeds, ledgerFile, machineStateDir });
  const extraOrigins = new Set((process.env.HALL_ORIGINS || '').split(',').filter(Boolean));
  const loginAttempts = new AttemptGate(10 * 60_000);

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        cloud: true,
        binary: true,
        multicore: true,
        workers: MACHINE_COUNT,
        cpuCores: os.cpus().length,
        online: [...arcade.guests.values()].filter((g) => g.ws !== null).length,
      }));
      return;
    }

    const requested = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const safePath = path.resolve(ROOT, requested);
    const rel = path.relative(ROOT, safePath).split(path.sep).join('/');
    if (rel !== 'index.html' && rel !== 'style.css' && !/^(assets|vendor|js)\//.test(rel)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.stat(safePath, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(safePath).toLowerCase();
      const headers = { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' };
      if (rel.startsWith('assets/') || rel.startsWith('vendor/') || rel.startsWith('js/') || rel === 'style.css') {
        headers['Cache-Control'] = 'public, max-age=604800';
      } else if (rel === 'index.html') {
        headers['Cache-Control'] = 'no-cache';
      }
      res.writeHead(200, headers);
      fs.createReadStream(safePath).pipe(res);
    });
  });

  const activeSockets = new Set();
  const voice = new VoiceRelay();

  server.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const origin = req.headers.origin;
    const reqHost = req.headers.host || '';
    const sameSiteOrigins = publicOrigin ? [publicOrigin] : [`http://${reqHost}`, `https://${reqHost}`];
    const allowed = new Set(['https://cheyennei.github.io', ...sameSiteOrigins, ...extraOrigins]);
    if (origin && !allowed.has(origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const voiceSocket = new URLSearchParams(req.url.split('?')[1]).get('voice') === '1';
    const ws = upgradeWebSocket(req, socket, head, { maxMsgSize: voiceSocket ? 256 : 8192 });
    if (!ws) return;
    activeSockets.add(ws);
    ws.once('close', () => activeSockets.delete(ws));
    if (voiceSocket) {
      voice.bind(ws);
      return;
    }
    const clientIp = requestClient(req,Boolean(publicOrigin));

    let guest = null;
    let joined = false;
    let joining = false;
    let rateStart = Date.now();
    let rateCount = 0;

    const joinTimeout = setTimeout(() => {
      if (!joined) ws.close(1008, 'Join timeout');
    }, 5000);

    ws.on('message', async (raw) => {
      if (typeof raw !== 'string') return;
      const now = Date.now();
      if (now - rateStart >= 1000) {
        rateStart = now;
        rateCount = 0;
      }
      if (++rateCount > 90) {
        ws.close(1008, 'Rate limit');
        return;
      }
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!msg || typeof msg !== 'object') return;

      if (!joined) {
        if (joining) return;
        if (msg.type !== 'join') {
          ws.close(1008, 'Expected join');
          return;
        }
        joining = true;
        const token = typeof msg.token === 'string' ? msg.token : null;
        const instance = typeof msg.instance === 'string' && msg.instance.length <= 80 ? msg.instance : null;
        const prev = token ? arcade.guests.get(token) : null;
        const prevWs = prev ? prev.ws : null;
        const key = typeof msg.accountKey === 'string' && /^[0-9a-f]{64}$/.test(msg.accountKey) ? msg.accountKey : null;
        try {
          const loginName = typeof msg.login?.name === 'string' ? msg.login.name.trim().toLowerCase().slice(0,64) : '';
          const loginKey = clientIp + '/' + loginName;
          if (msg.login && (!loginAttempts.check(clientIp,16,now) || !loginAttempts.check(loginKey,6,now))) {
            ws.send(JSON.stringify({ type:'login_error', text:'登录尝试过于频繁，请十分钟后重试。' }));
            ws.close(1008,'Login throttled');
            return;
          }
          const restoring = !msg.login && Object.hasOwn(msg, 'loginSession');
          const accountId = msg.login
            ? await arcade.accounts.authenticate(msg.login.name, msg.login.code)
            : restoring ? arcade.accounts.resumeLogin(msg.loginSession, now) : arcade.accounts.resume(key);
          if (ws.readyState !== 1) return;
          if (!accountId && (requireLogin || msg.login || restoring)) {
            ws.send(JSON.stringify({ type: 'login_error',
              text: restoring ? '自动登录已失效，请重新输入账号和口令' : '账号或游戏口令不正确' }));
            ws.close(1008, 'Login required');
            return;
          }
          if (msg.login && accountId) loginAttempts.clear(loginKey);
          const loginSession = restoring ? msg.loginSession
            : msg.login && msg.remember === true ? arcade.accounts.remember(accountId, now) : null;
          guest = arcade.join(token, ws, instance, accountId, key);
          if (guest) guest.loginSession = loginSession;
        } catch (err) {
          console.error('Unable to open account:', err);
          ws.close(1011, 'Account storage unavailable');
          return;
        }
        if (!guest) {
          ws.close(1013, 'Hall full');
          return;
        }
        if (guest === prev && prevWs && prevWs !== ws) {
          voice.disconnect(guest, prevWs);
          prevWs.close(1001, 'Reconnected');
        }
        joined = true;
        clearTimeout(joinTimeout);
        ws.send(JSON.stringify({
          type: 'welcome',
          cloud: true,
          token: guest.token,
          loginSession: guest.loginSession,
          self: guest.publicState(),
          wallet: arcade.wallet(guest),
          account: guest.accountId.startsWith('login:') ? guest.accountId.slice(6) : null,
          allowDebug: arcade.allowDebug,
          players: arcade.hallSnapshot(),
          chat: arcade.hallChat,
          voice: true,
          derby: arcade.derby.publicState(now, guest.accountId),
          monsterDrop: arcade.monsterDrop.publicState(now, guest.accountId),
          pinball: arcade.pinball.playerState(guest.accountId),
          stack:{round:arcade.accounts.state(guest.accountId).stackRound ?? null,serverNow:now},
          machines: arcade.unitCache.map(c => ({ i: c.index, meta: { ...c.meta, jp: arcade.jackpots.display() } })),
        }));
        for (let i = 0; i < MACHINE_COUNT; i++) {
          arcade.requestFullForGuest(guest, i);
        }
        return;
      }

      if (!guest || guest.ws !== ws) return;
      try {
        if (msg.type === 'logout') {
          const loginSession = guest.loginSession;
          if (loginSession) arcade.accounts.forgetLogin(loginSession);
          for (const online of arcade.guests.values()) {
            if (online !== guest && (!loginSession || online.loginSession !== loginSession)) continue;
            online.loginSession = null;
            const connection = online.ws;
            online.ws = null;
            online.expires = now;
            voice.disconnect(online, connection);
            connection?.send(JSON.stringify({ type: 'logged_out' }));
            connection?.close(1000, 'Logged out');
          }
          arcade.expire(now);
          return;
        }
        if (msg.type === 'voice_ticket' && Number.isSafeInteger(msg.request)) {
          ws.send(JSON.stringify(voice.issue(guest, msg.request)));
          return;
        }
        const reply = arcade.handleAction(guest, msg);
        if (reply) ws.send(JSON.stringify(reply));
      } catch (err) {
        console.error('Unable to process coin request:', err);
        ws.send(JSON.stringify({ type: 'service_error', text: '账户暂时无法保存，请稍后重试' }));
      }
    });

    ws.on('close', () => {
      clearTimeout(joinTimeout);
      if (guest) voice.disconnect(guest, ws);
      if (guest && guest.ws === ws) {
        guest.ws = null;
        if (guest.atDerby) {
          guest.atDerby = false;
          arcade._syncDerbyOccupancy();
        }
        guest.expires = Date.now() + GRACE_MS;
        arcade.hallDirty = true;
      }
    });
  });

  // 大厅人员位置与保座过期广播（10Hz，极轻）
  const hallTimer = setInterval(() => {
    arcade.expire();
    arcade.flushHall();
  }, 100);

  // 10 秒心跳检测清理僵尸连接
  const heartbeatTimer = setInterval(() => {
    for (const ws of activeSockets) {
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
    }
  }, 10000);

  const close = async () => {
    clearInterval(hallTimer);
    clearInterval(heartbeatTimer);
    for (const ws of activeSockets) ws.terminate();
    await arcade.shutdown();
    await new Promise((resolve) => server.close(() => resolve()));
  };

  return { server, arcade, host, port, ready: arcade.ready, close };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  let host = '127.0.0.1';
  let port = 8766;
  for (let i = 2; i < process.argv.length; i++) {
    if (process.argv[i] === '--host' && process.argv[i + 1]) host = process.argv[++i];
    else if (process.argv[i] === '--port' && process.argv[i + 1]) port = Number(process.argv[++i]);
  }
  const dataDir = process.env.STATE_DIRECTORY || path.join(ROOT, '.arcade-state');
  const invitesFile = process.env.ARCADE_INVITES_FILE || path.join(dataDir, 'account-invites.json');
  const invites = fs.existsSync(invitesFile) ? JSON.parse(fs.readFileSync(invitesFile, 'utf8')) : {};
  const traySeedFile = path.join(dataDir, 'tray-seed.json');
  const hasSeed = fs.existsSync(traySeedFile);
  const seed = hasSeed ? JSON.parse(fs.readFileSync(traySeedFile, 'utf8')) : [];
  const { trays: traySeeds = [], spins: spinSeeds = [], reels: reelSeeds = [], legacy: legacySeeds = [] } =
    Array.isArray(seed) ? { trays: seed } : seed;
  const validList = (values, validate) => Array.isArray(values) &&
    values.length <= MACHINE_COUNT && values.every(validate);
  const count = max => value => Number.isInteger(value) && value >= 0 && value <= max;
  if (!validList(traySeeds, count(1500)) || !validList(spinSeeds, count(100_000)) ||
      !validList(reelSeeds, grid => grid === null ||
        (Array.isArray(grid) && grid.length === 9 && grid.every(count(8)))) ||
      !validList(legacySeeds, unit => unit && Array.isArray(unit.pools) && unit.pools.length === 8 &&
        Array.isArray(unit.deck) && Array.isArray(unit.tray))) {
    throw new Error('Invalid machine seed');
  }
  const app = createCloudServer({
    host, port, stateFile: path.join(dataDir, 'accounts.json'), requireLogin: true, invites, traySeeds, spinSeeds, reelSeeds, legacySeeds, machineStateDir: dataDir,
    ledgerFile: path.join(dataDir, 'play-ledger.jsonl'),
    allowDebug: process.env.ARCADE_ALLOW_DEBUG === '1',
    publicOrigin: process.env.ARCADE_PUBLIC_ORIGIN,
  });
  await app.ready;
  const adminSocket = process.env.ARCADE_ADMIN_SOCKET;
  const admin = adminSocket ? createAdminServer(app.arcade) : null;
  if (admin) {
    try {
      const stale = fs.lstatSync(adminSocket);
      if (!stale.isSocket()) throw new Error('Admin socket path is occupied');
      fs.unlinkSync(adminSocket);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await new Promise((resolve, reject) => {
      admin.once('error', reject);
      admin.listen(adminSocket, resolve);
    });
    fs.chmodSync(adminSocket, 0o600);
  }
  const adminOrigin = process.env.ARCADE_PUBLIC_ORIGIN;
  let webAdmin;
  if (adminOrigin && process.env.ARCADE_ADMIN_PORT) {
    const credentials = path.join(process.env.CREDENTIALS_DIRECTORY, 'arcade-admin.json');
    const { user, credential } = JSON.parse(fs.readFileSync(credentials,'utf8'));
    webAdmin = createAdminServer(app.arcade, { publicOrigin:adminOrigin, user, credential });
    await new Promise((resolve,reject) => {
      webAdmin.once('error',reject);
      webAdmin.listen(Number(process.env.ARCADE_ADMIN_PORT),'127.0.0.1',resolve);
    });
  }
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    admin?.close();
    webAdmin?.close();
    app.close().catch(error => {
      process.exitCode = 1;
      console.error(error);
    });
  };
  process.on('SIGTERM', close);
  process.on('SIGINT', close);
  if (hasSeed) fs.unlinkSync(traySeedFile);
  app.server.listen(port, host, () => {
    console.log(`======== Multi-Core Cloud Arcade (${MACHINE_COUNT} Workers / ${os.cpus().length} Cores) running on http://${host}:${port} ========`);
  });
}
