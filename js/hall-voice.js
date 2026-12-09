import { VOICE_RATE, VOICE_SAMPLES, VOICE_FRAME_BYTES, encodeVoice, decodeVoice } from './voice-codec.js';

const PLAYOUT_LEAD = .075;
const TICKET_RETRY_MS = 1300;

export class HallVoice {
  constructor(network) {
    this.network = network;
    this.root = document.getElementById('hall-voice');
    this.speakerButton = document.getElementById('voice-speaker');
    this.micButton = document.getElementById('voice-mic');
    this.status = document.getElementById('voice-status');
    this.speakerOn = true;
    this.micOn = false;
    this.members = new Set();
    this.playback = new Map();
    this.request = 0;
    this.nextTicketAt = 0;
    this.speakerButton.onclick = () => this.toggleSpeaker();
    this.micButton.onclick = () => this.toggleMic();
    this.root.addEventListener('focusin', () => network.hall.clearInput());
    this.root.addEventListener('keydown', event => {
      if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
    });
    const resumeAfterInteraction = event => {
      if (!event.target?.closest?.('#hall-voice')) this.resumeAudio();
    };
    window.addEventListener('pointerup', resumeAfterInteraction, true);
    window.addEventListener('keydown', resumeAfterInteraction, true);
  }

  setAvailable(available) {
    this.root.hidden = !available;
    if (available) this.syncConnection();
    else this.stop();
  }

  get joined() { return this.members.has(this.network.id); }

  render() {
    const audioReady = this.joined && this.context?.state === 'running';
    const setButton = (button, wanted, active, label) => {
      button.dataset.state = wanted ? active ? 'on' : 'pending' : 'off';
      button.setAttribute('aria-pressed', String(active));
      button.title = active ? `关闭${label}` : `开启${label}`;
    };
    setButton(this.speakerButton, this.speakerOn, this.speakerOn && audioReady, '喇叭');
    setButton(this.micButton, this.micOn, this.micOn && audioReady && Boolean(this.mic), '麦克风');
    const message = this.notice || this.micNotice || (this.micPending ? '等待麦克风权限…' : '') ||
      (this.joined && !audioReady && (this.speakerOn || this.micOn) ? '轻点画面以启用语音' : '') ||
      ((this.speakerOn || this.micOn) && !this.joined ? '正在连接大厅语音…' : '');
    if (message !== this.status.textContent) this.status.textContent = message;
    this.status.hidden = !message;
  }

  resumeAudio() {
    const context = this.context;
    if (context && context.state !== 'running') context.resume().catch(() => {});
  }

  toggleSpeaker() {
    if (this.speakerOn && (!this.context || (this.joined && this.context.state !== 'running'))) {
      this.syncConnection();
      this.resumeAudio();
      return;
    }
    this.speakerOn = !this.speakerOn;
    if (!this.speakerOn) for (const id of this.playback.keys()) this.clearPlayback(id);
    this.syncConnection();
    this.resumeAudio();
  }

  toggleMic() {
    if (!this.micOn || this.context) this.micOn = !this.micOn;
    this.micNotice = '';
    if (this.micOn) this.openMic();
    else this.closeMic();
    this.syncConnection();
    this.resumeAudio();
  }

  syncConnection() {
    clearTimeout(this.ticketTimer);
    if (this.root.hidden || (!this.speakerOn && !this.micOn)) {
      this.stop();
      return;
    }
    this.render();
    if (this.context) return;
    const delay = this.nextTicketAt - performance.now();
    if (delay > 0) {
      this.notice = '';
      this.ticketTimer = setTimeout(() => this.syncConnection(), delay);
      this.render();
      return;
    }

    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!window.isSecureContext || !Audio) {
      this.stop('请使用支持语音的浏览器，通过 HTTPS 进入。');
      return;
    }
    try {
      const context = new Audio({ latencyHint: 'interactive' });
      this.context = context;
      context.onstatechange = () => { if (this.context === context) this.render(); };
      this.output = context.createDynamicsCompressor();
      this.output.threshold.value = -9;
      this.output.ratio.value = 8;
      this.output.connect(context.destination);
      this.resumeAudio();
      this.notice = '';
      if (!this.network.send({ type: 'voice_ticket', request: ++this.request })) {
        this.stop('大厅正在重连…');
        return;
      }
      this.nextTicketAt = performance.now() + TICKET_RETRY_MS;
      this.joinTimer = setTimeout(() => this.stop('连接语音超时，请重试。'), 8000);
      this.render();
    } catch {
      this.stop('无法启动语音播放，请重试。');
    }
  }

  receiveTicket(message, hallEndpoint) {
    if (!this.context || this.socket || message.request !== this.request) return;
    if (message.type === 'voice_error') {
      this.stop(message.text);
      return;
    }
    const url = new URL(hallEndpoint);
    url.searchParams.set('voice', '1');
    let ws;
    try { ws = new WebSocket(url); } catch { this.stop('暂时无法连接语音。'); return; }
    this.socket = ws;
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(JSON.stringify({ id: this.network.id, key: message.key }));
    ws.onmessage = ({ data }) => {
      if (this.socket !== ws) return;
      if (data instanceof ArrayBuffer) {
        this.playFrame(data);
        return;
      }
      const event = JSON.parse(data);
      if (event.type === 'voice_roster') {
        clearTimeout(this.joinTimer);
        this.members = new Set(event.ids);
        for (const id of this.playback.keys()) if (!this.members.has(id)) this.clearPlayback(id);
        if (this.micOn) this.openMic();
        this.render();
      } else if (event.type === 'voice_error') this.stop(event.text);
    };
    ws.onclose = () => {
      if (this.socket === ws) this.stop('语音已断开，点图标重连。');
    };
  }

  async openMic() {
    if (!this.micOn || !this.joined || this.mic || this.micPending) return;
    const context = this.context;
    if (!navigator.mediaDevices?.getUserMedia || !context.audioWorklet) {
      this.failMic('当前浏览器无法使用麦克风。');
      return;
    }
    const attempt = {};
    this.micPending = attempt;
    this.micNotice = '';
    this.render();
    let stream;
    try {
      this.resumeAudio();
      stream = await navigator.mediaDevices.getUserMedia({ audio: {
        channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true,
      } });
      if (this.micPending !== attempt) return;
      const module = import.meta.resolve?.('./voice-capture.js') ?? new URL('./voice-capture.js', import.meta.url).href;
      this.captureModule ??= context.audioWorklet.addModule(module);
      await this.captureModule;
      if (this.micPending !== attempt) return;
      const capture = new AudioWorkletNode(context, 'arcade-voice-capture', {
        channelCount: 1, outputChannelCount: [1],
        processorOptions: { rate: VOICE_RATE, samples: VOICE_SAMPLES },
      });
      const source = context.createMediaStreamSource(stream);
      this.mic = { stream, source, capture };
      capture.port.onmessage = ({ data }) => {
        const ws = this.socket;
        if (this.mic?.capture === capture && this.members.size > 1 &&
            ws?.readyState === WebSocket.OPEN && ws.bufferedAmount < 2048) ws.send(encodeVoice(data));
      };
      source.connect(capture);
      // The worklet's output is silent. Connecting it keeps microphone processing scheduled.
      capture.connect(context.destination);
      for (const track of stream.getAudioTracks()) {
        track.onended = () => { if (this.mic?.stream === stream) this.failMic('麦克风已断开。'); };
      }
      this.resumeAudio();
    } catch (error) {
      if (this.micPending !== attempt) return;
      this.captureModule = null;
      this.failMic(error.name === 'NotAllowedError' ? '请在浏览器中允许麦克风，再点麦克风图标。' : '无法使用麦克风。');
    } finally {
      if (this.mic?.stream !== stream) stream?.getTracks().forEach(track => track.stop());
      if (this.micPending === attempt) {
        this.micPending = null;
        this.render();
      }
    }
  }

  failMic(message) {
    this.micOn = false;
    this.micNotice = message;
    this.closeMic();
    this.syncConnection();
  }

  closeMic() {
    const mic = this.mic;
    this.mic = null;
    this.micPending = null;
    if (mic) {
      mic.stream.getTracks().forEach(track => track.stop());
      mic.source.disconnect();
      mic.capture.disconnect();
      mic.capture.port.close();
    }
  }

  clearPlayback(id) {
    const queue = this.playback.get(id);
    this.playback.delete(id);
    for (const source of queue.nodes) {
      source.stop();
      source.disconnect();
    }
  }

  playFrame(packet) {
    if (!this.speakerOn || packet.byteLength !== VOICE_FRAME_BYTES + 4 || this.context?.state !== 'running') return;
    const id = new DataView(packet).getUint32(0);
    if (!this.members.has(id) || id === this.network.id) return;
    let queue = this.playback.get(id);
    if (!queue) this.playback.set(id, queue = { nodes: new Set(), next: 0 });
    const now = this.context.currentTime;
    if (queue.next > now + .2) return;
    const start = queue.next <= now + .004 ? now + PLAYOUT_LEAD : queue.next;
    const sound = this.context.createBuffer(1, VOICE_SAMPLES, VOICE_RATE);
    sound.copyToChannel(decodeVoice(new Uint8Array(packet, 4)), 0);
    const source = this.context.createBufferSource();
    source.buffer = sound;
    source.connect(this.output);
    source.onended = () => { queue.nodes.delete(source); source.disconnect(); };
    queue.nodes.add(source);
    source.start(start);
    queue.next = start + sound.duration;
  }

  stop(notice = '') {
    clearTimeout(this.joinTimer);
    clearTimeout(this.ticketTimer);
    const ws = this.socket;
    const context = this.context;
    this.socket = this.context = null;
    this.members.clear();
    this.captureModule = null;
    this.closeMic();
    for (const id of this.playback.keys()) this.clearPlayback(id);
    this.output = null;
    ws?.close();
    context?.close().catch(() => {});
    this.notice = notice;
    this.render();
  }
}
