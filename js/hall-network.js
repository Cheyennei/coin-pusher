import { prepareDeckPhysics } from './rigid-deck.js';
import { makeAvatar } from './hall-world.js';
import { PlayHistory } from './play-history.js';
import { HallChat } from './hall-chat.js';
import { HallVoice } from './hall-voice.js';

const colors = [0xb64c39, 0x3e86a1, 0x5c9475, 0x9263a2, 0xbe8536, 0x4671bb];
const jacket = id => colors[(id - 1) % colors.length];
const storageKey = 'magic-circus-guest-v1';
const accountStorageKey = 'magic-circus-account-v1';
const loginStorageKey = 'magic-circus-login-v1';

function endpoint() {
  const configured = document.querySelector('meta[name="hall-server"]').content.trim();
  if (configured) return configured;
  if (location.hostname.endsWith('.github.io')) return 'wss://121.41.208.184/ws';
  return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
}

export class HallNetwork {
  constructor(hall) {
    this.hall = hall;
    this.playHistory = new PlayHistory(this);
    this.remotes = new Map();
    this.chat = new HallChat(this);
    this.voice = new HallVoice(this);
    this.status = document.getElementById('hall-network');
    this.soloButton = document.getElementById('hall-solo');
    this.soloButton.onclick = () => this.enterSolo();
    this.ready = false;
    this.cloud = false;
    this.pending = false;
    this.delay = 500;
    this.nextMove = 0;
    this.token = '';
    this.instance = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    try { this.token = sessionStorage.getItem(storageKey) || ''; } catch {}
    this.wallet = null;
    this.login = null;
    this.loginDialog = document.getElementById('login-dialog');
    this.loginForm = document.getElementById('login-form');
    this.loginStatus = document.getElementById('login-status');
    this.loginButton = document.getElementById('btn-login');
    this.legacyButton = document.getElementById('btn-legacy-login');
    this.logoutButton = document.getElementById('hall-logout');
    this.logoutButton.onclick = () => this.send({ type: 'logout' });
    this.latencyLabels = document.querySelectorAll('[data-latency]');
    this.seq = 0;
    try { this.accountKey = localStorage.getItem(accountStorageKey) || ''; } catch {}
    this.legacyButton.hidden = !/^[0-9a-f]{64}$/.test(this.accountKey);
    this.loginForm.addEventListener('submit', event => {
      event.preventDefault();
      const input = this.loginForm.elements;
      this.login = { name: input.namedItem('name').value.trim(), code: input.namedItem('code').value.trim() };
      this.connect();
    });
    this.legacyButton.onclick = () => {
      this.login = { accountKey: this.accountKey };
      this.connect();
    };
    window.addEventListener('pagehide', () => this.stop());
    window.addEventListener('pageshow', event => {
      if (event.persisted && this.login && !this.solo) this.connect();
    });
    if (new URLSearchParams(location.search).has('solo')) this.enterSolo();
    else {
      let loginSession;
      try { loginSession = localStorage.getItem(loginStorageKey); } catch {}
      if (loginSession) {
        this.login = { loginSession };
        this.connect();
      } else this.showLogin();
    }
  }

  showLogin(error = '') {
    this.status.textContent = '请登录';
    this.loginStatus.textContent = error;
    this.loginButton.disabled = this.legacyButton.disabled = false;
    if (!this.loginDialog.open) this.loginDialog.showModal();
  }

  setLatency(value) {
    for (const label of this.latencyLabels) {
      label.textContent = value === null ? '延时 —' : `延时 ${value} ms`;
    }
  }

  ping() {
    if (this.pingSentAt && performance.now() - this.pingSentAt > 3000) this.setLatency(null);
    if (this.send({ type: 'ping', seq: ++this.seq })) this.pingSentAt = performance.now();
  }

  connect() {
    if (this.socket || !this.login) return;
    this.status.textContent = '正在连接云端游戏厅…';
    this.loginStatus.textContent = this.login.loginSession ? '正在自动登录…' : '正在连接…';
    this.loginButton.disabled = this.legacyButton.disabled = true;
    let ws;
    try { ws = new WebSocket(endpoint()); } catch { this.showLogin('暂时连不上游戏厅，请重试'); return; }
    ws.binaryType = 'arraybuffer';
    this.socket = ws;
    const timeout = setTimeout(() => ws.close(), 7000);
    ws.onopen = () => {
      const auth = Object.hasOwn(this.login, 'name') ? { login: this.login, remember: true } : this.login;
      ws.send(JSON.stringify({ type: 'join', token: this.token, instance: this.instance, ...auth }));
    };
    ws.onmessage = event => {
      if (ws !== this.socket) return;
      if (event.data instanceof ArrayBuffer) {
        this.hall.game.applyCloudBinary?.(event.data);
        return;
      }
      const msg = JSON.parse(event.data);
      const h = this.hall;
      const game = h.game;
      if (msg.type === 'login_error' || msg.type === 'logged_out') {
        try {
          if (this.login?.loginSession && localStorage.getItem(loginStorageKey) === this.login.loginSession) {
            localStorage.removeItem(loginStorageKey);
          }
          if (msg.type === 'logged_out') sessionStorage.removeItem(storageKey);
        } catch {}
        if (msg.type === 'logged_out') this.token = '';
        this.login = null;
        this.stop();
        this.showLogin(msg.text || '已退出登录');
      } else if (msg.type === 'pong') {
        if (msg.seq === this.seq && this.pingSentAt) {
          this.setLatency(Math.round(performance.now() - this.pingSentAt));
          this.pingSentAt = null;
        }
      } else if (msg.type === 'welcome') {
        clearTimeout(timeout);
        this.ready = true;
        this.reconnecting = false;
        this.accountName = msg.account;
        this.logoutButton.hidden = false;
        if (msg.loginSession) {
          this.login = { loginSession: msg.loginSession };
          try { localStorage.setItem(loginStorageKey, msg.loginSession); } catch {}
        } else if (!msg.account && this.login.accountKey) {
          try { localStorage.removeItem(loginStorageKey); } catch {}
        }
        this.loginForm.elements.code.value = '';
        this.loginDialog.close();
        this.ping();
        this.pingTimer = setInterval(() => this.ping(), 3200);
        this.cloud = Boolean(msg.cloud);
        this.playHistory.setAvailable(this.cloud);
        this.allowDebug = Boolean(msg.allowDebug);
        this.wallet = msg.wallet ?? null;
        this.pending = false;
        this.delay = 500;
        this.id = msg.self.id;
        this.token = msg.token;
        try { sessionStorage.setItem(storageKey, this.token); } catch {}
        this.soloButton.hidden = true;
        h.player.position.set(msg.self.x, 0, msg.self.z);
        h.player.rotation.y = msg.self.yaw;
        h.world.avatar.setJacket(jacket(this.id));
        h.hand.setJacket(jacket(this.id));
        h.lottery.resetConnection();
        if (this.wallet) h.cardCoins = this.wallet.balance;
        else if (typeof msg.cardCoins === 'number') h.cardCoins = msg.cardCoins;
        h.updateWallet();
        this.lastPose = null;
        if (this.cloud && Array.isArray(msg.machines)) {
          game.applyCloudMachines(msg.machines, true);
        }
        if (msg.derby) h.derby?.receiveServerState(msg.derby);
        if (msg.monsterDrop) h.dropGame?.receiveWelcomeState(msg.monsterDrop);
        if (msg.pinball) h.pinballGame?.receiveWelcomeState(msg.pinball);
        if (msg.stack) h.stackGame.receive(msg.stack);
        this.chat.connect(msg);
        this.voice.setAvailable(msg.voice === true);
        this.snapshot(msg.players);
        if (msg.self.seat !== null) h.sit(msg.self.seat);
        game.updateCloudUI?.();
      } else if (msg.type === 'hall') {
        this.snapshot(msg.players);
        game.updateCloudUI?.();
      } else if (msg.type === 'cloud_tick') {
        if (Array.isArray(msg.u)) game.applyCloudMachines(msg.u, false);
        if (Array.isArray(msg.ann)) {
          for (const item of msg.ann) game.showAnnouncement?.(item.text, item.unit);
        }
      } else if (msg.type === 'seat') {
        this.pending = false;
        if (msg.seat !== null && h.mode === 'walking') h.sit(msg.seat);
      } else if (msg.type === 'wallet') {
        this.wallet = msg.wallet;
        h.cardCoins = this.wallet.balance;
        h.updateWallet();
      } else if (msg.type === 'chat_message') {
        this.chat.receive(msg);
      } else if (msg.type === 'chat_sent' || msg.type === 'chat_error') {
        this.chat.onResult(msg);
      } else if (msg.type === 'voice_ticket' || msg.type === 'voice_error') {
        this.voice.receiveTicket(msg, ws.url);
      } else if (msg.type === 'play_history' || msg.type === 'play_rewards') {
        this.playHistory.receive(msg);
      } else if (msg.type === 'drop_unfunded') {
        game.onUnfundedDrop(msg.unit);
      } else if (msg.type === 'withdrawn') {
        h.onWithdrawal(msg.amount);
      } else if (msg.type === 'service_error') {
        h.showCounterStatus(msg.text);
        h.refreshDepositButton();
      } else if (msg.type === 'deposited' || msg.type === 'basket_drained') {
        h.onCloudDeposited?.(msg.amount, msg.cardCoins);
      } else if (msg.type === 'derby_state') {
        h.derby?.receiveServerState(msg.derby);
      } else if (msg.type === 'derby_bet_ok') {
        h.derby?.receiveBetAck(msg);
      } else if (msg.type === 'derby_error') {
        h.derby?.receiveBetError(msg.text);
      } else if (msg.type === 'derby_pool') {
        if (h.derby?.state && h.derby.state.roundId === msg.roundId) {
          h.derby.state.poolTotals = msg.poolTotals;
          if (h.derby.open) h.derby.renderHUD();
        }
      } else if (msg.type === 'derby_result') {
        h.derby?.onPersonalResult(msg);
      } else if (msg.type === 'drop_relay') {
        h.dropGame?.receiveRelay(msg.run);
      } else if (msg.type === 'drop_spawn') {
        h.dropGame?.receiveBallSpawn(msg);
      } else if (msg.type === 'drop_meta') {
        h.dropGame?.receiveMeta(msg);
      } else if (msg.type === 'drop_settle') {
        h.dropGame?.onPersonalSettle(msg);
      } else if (msg.type === 'drop_ok') {
        if (h.dropGame) {
          h.dropGame.freeBalls = msg.freeBalls ?? h.dropGame.freeBalls;
          if (h.dropGame.open) h.dropGame.renderHUD();
        }
      } else if (msg.type === 'drop_error') {
        h.dropGame?.receiveError(msg.text);
      } else if (msg.type === 'pinball_armed') {
        h.pinballGame?.receiveArmedRound(msg.round);
      } else if (msg.type === 'pinball_launched') {
        h.pinballGame?.receiveLaunch(msg.launch);
      } else if (msg.type === 'pinball_result') {
        h.pinballGame?.onRoundResult(msg);
      } else if (msg.type === 'pinball_error') {
        h.pinballGame?.receiveError(msg.text);
      } else if (msg.type === 'stack_state') {
        h.stackGame.receive(msg);
      } else if (msg.type.startsWith('lottery_')) {
        h.lottery?.receive(msg);
      } else if (msg.type === 'correct') {
        h.player.position.set(msg.x, 0, msg.z);
        this.lastPose = null;
      }
    };
    ws.onclose = () => {
      clearTimeout(timeout);
      if (this.socket !== ws) return;
      const reconnecting = this.ready || this.reconnecting;
      this.stop();
      if (reconnecting) this.retry();
      else this.showLogin('暂时连不上游戏厅，请重试');
    };
  }

  retry() {
    this.reconnecting = true;
    this.status.textContent = '云端未连接 · 正在重试';
    this.soloButton.hidden = false;
    this.retryTimer = setTimeout(() => this.connect(), this.delay);
    this.delay = Math.min(4000, this.delay * 2);
  }

  stop() {
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    this.reconnecting = false;
    this.pingSentAt = null;
    this.setLatency(null);
    const ws = this.socket;
    this.socket = null;
    this.ready = this.pending = this.cloud = false;
    this.logoutButton.hidden = true;
    this.playHistory.setAvailable(false);
    this.chat.disconnect();
    this.voice.setAvailable(false);
    this.wallet = null;
    this.hall.closeServiceDialogs?.();
    ws?.close();
    if (!this.solo && (this.hall.playing || this.hall.mode === 'sitting')) this.hall.standUp(false);
    for (const remote of this.remotes.values()) remote.avatar.root.removeFromParent();
    this.remotes.clear();
    this.hall.game.updateCloudUI?.();
  }

  async enterSolo() {
    this.soloButton.disabled = true;
    try {
      await prepareDeckPhysics();
    } catch {
      this.status.textContent = '推盘物理加载失败，请重试';
      this.soloButton.hidden = false;
      return;
    } finally {
      this.soloButton.disabled = false;
    }
    this.stop();
    this.solo = true;
    this.login = null;
    this.loginDialog.close();
    this.soloButton.hidden = true;
    this.status.textContent = '单人游戏（本地物理）';
    this.hall.game.updateCloudUI?.();
  }

  snapshot(players) {
    const ids = new Set();
    for (const player of players) {
      if (player.id === this.id) continue;
      ids.add(player.id);
      let remote = this.remotes.get(player.id);
      if (!remote) {
        const avatar = makeAvatar(this.hall.world.room, jacket(player.id));
        avatar.root.position.set(player.x, 0, player.z);
        avatar.root.rotation.y = player.yaw;
        remote = { avatar, phase: 0, sit: player.seat === null ? 0 : 1 };
        this.remotes.set(player.id, remote);
      }
      remote.state = player;
    }
    for (const [id, remote] of this.remotes) {
      if (!ids.has(id)) {
        remote.avatar.root.removeFromParent();
        this.remotes.delete(id);
      }
    }
    this.chat.updatePlayers(players);
    const onlineCount = players.filter(p => p.online).length;
    const prefix = this.cloud ? '☁️ 云端实况 · ' : '';
    const status = `${prefix}${this.accountName || `游客 ${this.id}`} · ${onlineCount} 人在线`;
    if (status !== this.status.textContent) this.status.textContent = status;
  }

  occupant(index) {
    for (const { state } of this.remotes.values()) if (state.seat === index) return state;
    return null;
  }

  send(msg) {
    if (!this.ready || this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(msg));
    return true;
  }

  sendCmd(unit, action, payload = null) {
    if (!this.cloud) return false;
    const msg = payload ? { type: 'cmd', unit, action, payload } : { type: 'cmd', unit, action };
    return this.send(msg);
  }

  sendWatch(unit) {
    if (!this.cloud) return false;
    return this.send({ type: 'watch', unit });
  }

  sendDepositCarried() {
    if (!this.cloud) return false;
    this.move();
    return this.send({ type: 'deposit_carried' });
  }

  move() {
    const { position: { x, z }, rotation: { y: yaw } } = this.hall.player;
    if (this.lastPose && this.lastPose.x === x && this.lastPose.z === z && this.lastPose.yaw === yaw) return;
    const pose = { type: 'move', x, z, yaw };
    if (this.send(pose)) this.lastPose = pose;
  }

  requestSeat(index) {
    if (this.solo) { this.hall.sit(index); return; }
    if (this.pending || !this.ready || this.occupant(index)) return;
    this.move();
    this.pending = this.send({ type: 'sit', seat: index });
  }

  update(dt) {
    this.nextMove -= dt;
    if (this.ready && this.hall.mode === 'walking' && !this.pending && this.nextMove <= 0) {
      this.nextMove = 0.1;
      this.move();
    }
    for (const remote of this.remotes.values()) {
      const target = remote.state;
      const root = remote.avatar.root;
      const dx = target.x - root.position.x, dz = target.z - root.position.z;
      const moved = Math.hypot(dx, dz);
      const blend = 1 - Math.exp(-dt * 12);
      root.position.x += dx * blend;
      root.position.z += dz * blend;
      let turn = target.yaw - root.rotation.y;
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      root.rotation.y += turn * blend;
      remote.sit += ((target.seat === null ? 0 : 1) - remote.sit) * blend;
      if (moved > 3 && target.seat === null) remote.phase += dt * 10;
      const stride = moved > 3 && target.seat === null ? Math.sin(remote.phase) : 0;
      remote.avatar.pose(stride, remote.sit);
    }
  }
}
