import * as T from '../vendor/three-0.180.0/three.module.min.js';

const MESSAGE_LIMIT = 60;
const DANMAKU_LANES = 6;
const DANMAKU_MAX_ACTIVE = 24;
const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

export class HallChat {
  constructor(network) {
    this.network = network;
    this.root = document.getElementById('arcade-chat');
    this.toggle = document.getElementById('chat-toggle');
    this.panel = document.getElementById('chat-panel');
    this.channel = document.getElementById('chat-channel');
    this.log = document.getElementById('chat-log');
    this.input = document.getElementById('chat-message');
    this.sendButton = document.getElementById('chat-send');
    this.status = document.getElementById('chat-status');
    this.badge = document.getElementById('chat-unread');
    this.danmakuModeButton = document.getElementById('chat-danmaku-mode');
    this.danmakuVisButton = document.getElementById('chat-danmaku-vis');
    this.danmakuLayer = document.getElementById('danmaku-layer');
    this.selected = '';
    this.danmakuMode = false;
    this.danmakuVisible = true;
    this.lanes = new Array(DANMAKU_LANES).fill(0);
    this.channels = new Map();
    this.players = new Map();
    this.request = 0;
    this.ray = new T.Raycaster();
    this.pointer = new T.Vector2();
    this.canvas = network.hall.game.canvas;

    this.setOpen(false);
    this.toggle.onclick = () => this.setOpen(this.panel.hidden, this.panel.hidden);
    this.channel.onchange = () => this.selectChannel(this.channel.value);
    if (this.danmakuModeButton) {
      this.danmakuModeButton.onclick = () => this.setDanmakuMode(!this.danmakuMode);
    }
    if (this.danmakuVisButton) {
      this.danmakuVisButton.onclick = () => this.setDanmakuVisible(!this.danmakuVisible);
    }
    let lockedRightClick=false;
    this.canvas.addEventListener('pointerdown', event => {
      lockedRightClick=event.button===2 && this.network.hall.mouseLocked;
      if (lockedRightClick) this.pickPlayer(event);
    });
    this.canvas.addEventListener('contextmenu', event => {
      if (lockedRightClick || this.network.hall.mouseLocked) event.preventDefault();
      else this.pickPlayer(event);
      lockedRightClick=false;
    });
    this.root.addEventListener('focusin', () => this.network.hall.clearInput());
    this.root.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Escape' && !event.isComposing) {
        event.preventDefault();
        this.setOpen(false);
        this.toggle.focus();
      }
    });
    this.input.addEventListener('compositionstart', () => { this.composing = true; });
    this.input.addEventListener('compositionend', () => { this.composing = false; });
    document.getElementById('chat-form').addEventListener('submit', event => {
      event.preventDefault();
      if (!this.composing) this.send();
    });
    window.addEventListener('keydown', event => {
      if (this.root.hidden || event.key !== 'Enter' || event.isComposing || event.repeat ||
          event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (event.target.closest?.('input,select,textarea,button,a,[contenteditable]') ||
          document.querySelector('dialog[open], #rules-modal:not(.hidden)')) return;
      event.preventDefault();
      this.setOpen(true, true);
    });
  }

  setDanmakuMode(enabled) {
    this.danmakuMode = Boolean(enabled);
    if (this.danmakuModeButton) {
      this.danmakuModeButton.classList.toggle('active', this.danmakuMode);
      this.danmakuModeButton.setAttribute('aria-pressed', String(this.danmakuMode));
    }
    this.updatePlaceholder();
  }

  setDanmakuVisible(visible) {
    this.danmakuVisible = Boolean(visible);
    if (this.danmakuVisButton) {
      this.danmakuVisButton.textContent = this.danmakuVisible ? '弹幕 开' : '弹幕 关';
      this.danmakuVisButton.classList.toggle('muted', !this.danmakuVisible);
      this.danmakuVisButton.setAttribute('aria-pressed', String(this.danmakuVisible));
    }
    if (!this.danmakuVisible && this.danmakuLayer) {
      this.danmakuLayer.replaceChildren();
    }
  }

  updatePlaceholder() {
    const chat = this.channels.get(this.selected);
    const peerName = chat?.name || this.players.get(this.selected) || '';
    if (this.danmakuMode) {
      this.input.placeholder = this.selected ? `发私聊弹幕给 ${peerName}…` : '发飘屏弹幕给大厅…';
    } else {
      this.input.placeholder = this.selected ? `私聊 ${peerName}…` : '发给大厅…';
    }
  }

  connect({ token, self, chat }) {
    if (token !== this.session) {
      this.session = token;
      this.setOpen(false);
      this.channels.clear();
      this.players.clear();
      this.rosterKey = '';
      this.selected = '';
      this.input.value = '';
      this.danmakuLayer?.replaceChildren();
    }
    this.selfId = self.id;
    this.root.hidden = !Array.isArray(chat);
    if (this.root.hidden) return;
    for (const message of chat) this.receive(message, false);
    this.selectChannel(this.selected);
  }

  disconnect() {
    this.root.hidden = true;
    this.danmakuLayer?.replaceChildren();
    this.finishSend();
  }

  setOpen(open, focus = false) {
    if (open && focus) this.network.hall.releaseMouseLook();
    this.panel.hidden = !open;
    this.toggle.setAttribute('aria-expanded', String(open));
    if (open) {
      this.markRead();
      this.log.scrollTop = this.log.scrollHeight;
      if (focus) this.input.focus();
    }
  }

  conversation(key, name = '') {
    if (!this.channels.has(key)) this.channels.set(key, { messages: [], unread: 0, name, draft: '' });
    const chat = this.channels.get(key);
    if (name) chat.name = name;
    return chat;
  }

  updatePlayers(players) {
    if (this.root.hidden) return;
    const online = players.filter(player => player.online && player.id !== this.selfId);
    const key = JSON.stringify(online.map(player => [player.id, player.name]));
    if (key === this.rosterKey) return;
    this.rosterKey = key;
    this.players = new Map(online.map(player => [String(player.id), player.name || `游客 ${player.id}`]));
    this.renderChannels();
  }

  renderChannels() {
    const options = new Map([['', '大厅']]);
    for (const [key, name] of this.players) options.set(key, `私聊 · ${name}`);
    for (const [key, chat] of this.channels) {
      if (key && !options.has(key)) options.set(key, `私聊 · ${chat.name}（离线）`);
    }
    this.channel.replaceChildren(...Array.from(options, ([key, label]) => {
      const unread = this.channels.get(key)?.unread ?? 0;
      return new Option(unread ? `${label} · ${unread} 未读` : label, key);
    }));
    this.channel.value = this.selected;
    const unread = [...this.channels.values()].reduce((sum, chat) => sum + chat.unread, 0);
    this.badge.hidden = unread === 0;
    this.badge.textContent = unread > 99 ? '99+' : String(unread);
  }

  selectChannel(key) {
    const chat = this.conversation(key, this.players.get(key));
    if (key !== this.selected) {
      this.conversation(this.selected).draft = this.input.value;
      this.input.value = chat.draft;
      this.selected = key;
    }
    this.updatePlaceholder();
    this.setStatus('');
    if (!this.panel.hidden) chat.unread = 0;
    this.renderChannels();
    this.log.replaceChildren(...chat.messages.map(message => this.renderMessage(message)));
    this.log.scrollTop = this.log.scrollHeight;
  }

  markRead() {
    const chat = this.channels.get(this.selected);
    if (!chat?.unread) return;
    chat.unread = 0;
    this.renderChannels();
  }

  pickPlayer(event) {
    const { hall, remotes } = this.network;
    if (this.root.hidden || hall.mode !== 'walking') return;
    const bodies = new Map([[hall.world.avatar.pickRoot, null]]);
    for (const { avatar, state } of remotes.values()) {
      if (state.online) bodies.set(avatar.pickRoot, state);
    }
    if (bodies.size <= 1) return;
    const rect = this.canvas.getBoundingClientRect();
    if (hall.mouseLocked) this.pointer.set(0,0);
    else this.pointer.set(2 * (event.clientX - rect.left) / rect.width - 1, 1 - 2 * (event.clientY - rect.top) / rect.height);
    hall.camera.updateMatrixWorld();
    for (const object of bodies.keys()) object.updateWorldMatrix(true, true);
    this.ray.setFromCamera(this.pointer, hall.camera);
    let object = this.ray.intersectObjects([...bodies.keys()], true)[0]?.object;
    while (object && !bodies.has(object)) object = object.parent;
    const player = bodies.get(object);
    if (!player) return;
    event.preventDefault();
    const key = String(player.id);
    this.conversation(key, player.name || `游客 ${player.id}`);
    this.selectChannel(key);
    this.setOpen(true, true);
  }

  /** 在游戏屏幕上方发射一条从右向左匀速飘过的实时弹幕（智能 6 泳道防重叠） */
  spawnDanmaku(message) {
    const layer = this.danmakuLayer;
    if (!layer || !this.danmakuVisible) return;
    while (layer.children.length >= DANMAKU_MAX_ACTIVE) {
      layer.firstElementChild?.remove();
    }

    const now = performance.now();
    let bestLane = 0;
    for (let i = 0; i < this.lanes.length; i++) {
      if (this.lanes[i] <= now) {
        bestLane = i;
        break;
      }
      if (this.lanes[i] < this.lanes[bestLane]) bestLane = i;
    }

    const mine = message.from.id === this.selfId;
    const isPrivate = Boolean(message.to);
    const el = document.createElement('div');
    const colorClass = `dm-c${Math.abs(message.from.id || 0) % 4}`;
    el.className = `danmaku-item ${colorClass}${mine ? ' dm-mine' : ''}${isPrivate ? ' dm-private' : ''}`;

    const sender = mine ? '我' : (message.from.name || `游客 ${message.from.id}`);
    if (isPrivate) {
      const tag = document.createElement('span');
      tag.className = 'dm-tag';
      tag.textContent = mine ? `💌 私聊→${message.to.name}` : '💌 私聊';
      el.append(tag);
    }
    const author = document.createElement('span');
    author.className = 'dm-author';
    author.textContent = `${sender}：`;
    const body = document.createElement('span');
    body.className = 'dm-text';
    body.textContent = message.text;
    el.append(author, body);

    const stageW = Math.max(320, layer.clientWidth || window.innerWidth || 800);
    const duration = Math.min(12, Math.max(6.2, 6.2 + message.text.length * 0.075));
    const laneTopPct = 10 + bestLane * 9.5;
    el.style.top = `${laneTopPct}%`;
    el.style.setProperty('--stage-w', `${stageW}px`);
    el.style.animationDuration = `${duration.toFixed(2)}s`;

    // 预留该泳道防追尾间隔
    const holdMs = Math.min(4200, Math.max(1800, 1600 + message.text.length * 55));
    this.lanes[bestLane] = Math.max(now, this.lanes[bestLane]) + holdMs;

    const cleanup = () => el.remove();
    el.addEventListener('animationend', cleanup, { once: true });
    setTimeout(cleanup, Math.ceil(duration * 1000) + 400);
    layer.append(el);
  }

  receive(message, notify = true) {
    const mine = message.from.id === this.selfId;
    const peer = message.to && (mine ? message.to : message.from);
    const key = peer ? String(peer.id) : '';
    const chat = this.conversation(key, peer?.name);
    if (chat.messages.at(-1)?.id >= message.id) return;
    chat.messages.push(message);
    if (chat.messages.length > MESSAGE_LIMIT) chat.messages.shift();

    if (notify && message.danmaku) {
      this.spawnDanmaku(message);
    }

    if (key === this.selected && notify) {
      const nearBottom = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 24;
      this.log.append(this.renderMessage(message));
      if (this.log.children.length > MESSAGE_LIMIT) this.log.firstElementChild.remove();
      if (nearBottom || mine) this.log.scrollTop = this.log.scrollHeight;
    }
    if (notify && !mine && (this.panel.hidden || key !== this.selected)) {
      chat.unread++;
      this.renderChannels();
    }
  }

  renderMessage(message) {
    const row = document.createElement('li');
    const header = document.createElement('div');
    const name = document.createElement('strong');
    const time = document.createElement('time');
    const body = document.createElement('p');
    name.textContent = message.from.id === this.selfId ? '我' : message.from.name;
    time.textContent = clock.format(message.at);
    body.textContent = message.text;
    header.append(name);
    if (message.danmaku) {
      const badge = document.createElement('span');
      badge.className = 'chat-tag-dm';
      badge.textContent = '弹幕';
      header.append(badge);
    }
    header.append(time);
    row.append(header, body);
    return row;
  }

  send() {
    const text = this.input.value.trim();
    if (!text || this.pending) return;
    const request = ++this.request;
    const to = this.selected ? Number(this.selected) : null;
    const danmaku = this.danmakuMode;
    if (!this.network.send({ type: 'chat_send', text, to, request, danmaku })) {
      this.setStatus('连接未就绪，请稍后重试');
      return;
    }
    this.pending = { request, text, key: this.selected };
    this.sendButton.disabled = true;
    this.setStatus('');
    this.sendTimer = setTimeout(() => {
      this.finishSend();
      this.setStatus('未收到发送确认');
    }, 5000);
  }

  finishSend() {
    clearTimeout(this.sendTimer);
    this.pending = null;
    this.sendButton.disabled = false;
  }

  onResult(message) {
    const pending = this.pending;
    if (pending?.request !== message.request) return;
    if (message.type === 'chat_error') this.setStatus(message.text);
    else {
      const sentChat = this.channels.get(pending.key);
      if (pending.key === this.selected && this.input.value.trim() === pending.text) this.input.value = '';
      if (sentChat?.draft.trim() === pending.text) sentChat.draft = '';
    }
    this.finishSend();
  }

  setStatus(text) {
    this.status.textContent = text;
    this.status.hidden = !text;
  }
}
