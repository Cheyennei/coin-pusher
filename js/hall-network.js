import { makeAvatar } from './hall-world.js?v=lobby1';

const colors = [0xb64c39, 0x3e86a1, 0x5c9475, 0x9263a2, 0xbe8536, 0x4671bb];
const jacket = id => colors[(id - 1) % colors.length];
const storageKey = 'magic-circus-guest-v1';

function endpoint() {
  const configured = document.querySelector('meta[name="hall-server"]').content.trim();
  if (configured) return configured;
  if (location.hostname.endsWith('.github.io')) return 'wss://121.41.208.184/ws';
  return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
}

export class HallNetwork {
  constructor(hall) {
    this.hall = hall;
    this.remotes = new Map();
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
    window.addEventListener('pagehide', () => this.stop());
    window.addEventListener('pageshow', event => {
      if (event.persisted && !this.solo) this.connect();
    });
    if (new URLSearchParams(location.search).has('solo')) this.enterSolo();
    else this.connect();
  }

  connect() {
    this.status.textContent = '正在连接云端游戏厅…';
    let ws;
    try { ws = new WebSocket(endpoint()); } catch { this.retry(); return; }
    ws.binaryType = 'arraybuffer';
    this.socket = ws;
    const timeout = setTimeout(() => ws.close(), 7000);
    ws.onopen = () => ws.send(JSON.stringify({ type: 'join', token: this.token, instance: this.instance }));
    ws.onmessage = event => {
      if (ws !== this.socket) return;
      if (event.data instanceof ArrayBuffer) {
        this.hall.game.applyCloudBinary?.(event.data);
        return;
      }
      const msg = JSON.parse(event.data);
      const h = this.hall;
      const game = h.game;
      if (msg.type === 'welcome') {
        clearTimeout(timeout);
        this.ready = true;
        this.cloud = Boolean(msg.cloud);
        this.pending = false;
        this.delay = 500;
        this.id = msg.self.id;
        this.token = msg.token;
        try { sessionStorage.setItem(storageKey, this.token); } catch {}
        this.soloButton.hidden = true;
        h.player.position.set(msg.self.x, 0, msg.self.z);
        h.player.rotation.y = msg.self.yaw;
        h.world.avatar.setJacket(jacket(this.id));
        if (typeof msg.cardCoins === 'number') {
          h.cardCoins = msg.cardCoins;
          h.updateWallet();
        }
        this.lastPose = null;
        if (this.cloud && Array.isArray(msg.machines)) {
          game.applyCloudMachines(msg.machines, true);
        }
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
      } else if (msg.type === 'basket_drained') {
        h.onCloudBasketDrained?.(msg.amount, msg.cardCoins);
      } else if (msg.type === 'correct') {
        h.player.position.set(msg.x, 0, msg.z);
        this.lastPose = null;
      }
    };
    ws.onclose = () => {
      clearTimeout(timeout);
      if (this.socket !== ws) return;
      this.stop();
      this.retry();
    };
  }

  retry() {
    this.status.textContent = '云端未连接 · 正在重试';
    this.soloButton.hidden = false;
    this.retryTimer = setTimeout(() => this.connect(), this.delay);
    this.delay = Math.min(4000, this.delay * 2);
  }

  stop() {
    clearTimeout(this.retryTimer);
    const ws = this.socket;
    this.socket = null;
    this.ready = this.pending = this.cloud = false;
    ws?.close();
    if (!this.solo && (this.hall.playing || this.hall.mode === 'sitting')) this.hall.standUp(false);
    for (const remote of this.remotes.values()) remote.avatar.root.removeFromParent();
    this.remotes.clear();
    this.hall.game.updateCloudUI?.();
  }

  enterSolo() {
    this.stop();
    this.solo = true;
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
    const onlineCount = players.filter(p => p.online).length;
    const prefix = this.cloud ? '☁️ 云端实况 · ' : '';
    const status = `${prefix}游客 ${this.id} · ${onlineCount} 人在线`;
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

  sendDrainBasket() {
    if (!this.cloud) return false;
    return this.send({ type: 'drain_basket' });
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
