import * as T from '../vendor/three-0.180.0/three.module.min.js';

const MESSAGE_LIMIT = 60;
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
    this.selected = '';
    this.channels = new Map();
    this.players = new Map();
    this.request = 0;
    this.ray = new T.Raycaster();
    this.pointer = new T.Vector2();
    this.canvas = network.hall.game.canvas;

    this.setOpen(!matchMedia('(pointer: coarse), (max-width: 640px)').matches);
    this.toggle.onclick = () => this.setOpen(this.panel.hidden, this.panel.hidden);
    this.channel.onchange = () => this.selectChannel(this.channel.value);
    this.canvas.addEventListener('contextmenu', event => this.pickPlayer(event));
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

  connect({ token, self, chat }) {
    if (token !== this.session) {
      this.session = token;
      this.channels.clear();
      this.players.clear();
      this.rosterKey = '';
      this.selected = '';
      this.input.value = '';
    }
    this.selfId = self.id;
    this.root.hidden = !Array.isArray(chat);
    if (this.root.hidden) return;
    for (const message of chat) this.receive(message, false);
    this.selectChannel(this.selected);
  }

  disconnect() {
    this.root.hidden = true;
    this.finishSend();
  }

  setOpen(open, focus = false) {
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
    this.input.placeholder = key ? `私聊 ${chat.name}…` : '发给大厅…';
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
    this.pointer.set(2 * (event.clientX - rect.left) / rect.width - 1, 1 - 2 * (event.clientY - rect.top) / rect.height);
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

  receive(message, notify = true) {
    const mine = message.from.id === this.selfId;
    const peer = message.to && (mine ? message.to : message.from);
    const key = peer ? String(peer.id) : '';
    const chat = this.conversation(key, peer?.name);
    if (chat.messages.at(-1)?.id >= message.id) return;
    chat.messages.push(message);
    if (chat.messages.length > MESSAGE_LIMIT) chat.messages.shift();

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
    header.append(name, time);
    row.append(header, body);
    return row;
  }

  send() {
    const text = this.input.value.trim();
    if (!text || this.pending) return;
    const request = ++this.request;
    const to = this.selected ? Number(this.selected) : null;
    if (!this.network.send({ type: 'chat_send', text, to, request })) {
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
