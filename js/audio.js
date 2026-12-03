// 高频清脆金属硬币碰撞声（Crisp Metallic Coin Clink）与街机音效合成引擎
class ArcadeAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.quiet = false; // 非当前座位的机台在后台运行时静音
    this.noiseBuf = null;
    this.lastPegTime = 0;
    this.lastClinkTime = 0;
  }

  ensure() {
    if (!this.enabled || this.quiet) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (this.ctx && !this.noiseBuf) {
      // 12ms 极短促高频脆响瞬态脉冲 Buffer（模拟硬币边缘清脆磕碰头）
      const len = Math.floor(this.ctx.sampleRate * 0.012);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        const env = Math.pow(1 - i / len, 3.2);
        data[i] = (Math.random() * 2 - 1) * env;
      }
      this.noiseBuf = buf;
    }
    return this.ctx;
  }

  toggle() {
    this.enabled = !this.enabled;
    return this.enabled;
  }

  /**
   * 清脆银亮硬币碰撞合成器：
   * 切除低频闷音，聚焦 2200Hz ~ 7800Hz 非谐波金属亮泛音簇 + 5200Hz 脆响瞬态脉冲
   */
  crispCoinClink({
    baseFreq = 2420,
    ratios = [1, 1.51, 2.19, 2.86],
    gains = [0.075, 0.085, 0.06, 0.035],
    decays = [0.095, 0.115, 0.075, 0.05],
    pingFreq = 5400,
    pingVol = 0.09,
    delay = 0,
  } = {}) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;

    // 高通总线滤除浑浊低频，保证声音干净清脆透亮
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(1650, t0);
    hp.connect(ctx.destination);

    // 1. 瞬态高频脆响敲击头（“叮！”的第一声脆口）
    if (this.noiseBuf && pingVol > 0) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(pingFreq, t0);
      bp.Q.setValueAtTime(4.8, t0);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(pingVol, t0);
      ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.012);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(hp);
      src.start(t0);
    }

    // 2. 清亮高频纯正弦金属泛音列（无浑浊锯齿/低频波，纯正银亮金属余韵）
    for (let i = 0; i < ratios.length; i++) {
      const freq = baseFreq * ratios[i];
      if (freq > 9600) continue;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);

      const dur = decays[i];
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(gains[i], t0 + 0.0012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

      osc.connect(g);
      g.connect(hp);
      osc.start(t0);
      osc.stop(t0 + dur + 0.01);
    }
  }

  tone(freq, dur, type = 'sine', vol = 0.11, delay = 0, slideTo = null) {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  /**
   * 投币上轨的清脆“叮！”声
   */
  playDrop() {
    const pitch = 2380 + Math.random() * 240;
    this.crispCoinClink({
      baseFreq: pitch,
      ratios: [1, 1.54, 2.24],
      gains: [0.065, 0.075, 0.045],
      decays: [0.08, 0.095, 0.06],
      pingFreq: 5200,
      pingVol: 0.075,
    });
  }

  /**
   * 硬币撞击金属圆钉：清脆透亮的“叮！锵！”金属声
   */
  playPegHit() {
    const now = performance.now();
    if (now - this.lastPegTime < 34) return;
    this.lastPegTime = now;
    const pitch = 2480 + (Math.random() - 0.5) * 420;
    this.crispCoinClink({
      baseFreq: pitch,
      ratios: [1, 1.49, 2.16, 2.88],
      gains: [0.075, 0.088, 0.058, 0.032],
      decays: [0.085, 0.105, 0.07, 0.045],
      pingFreq: 5600 + Math.random() * 800,
      pingVol: 0.09,
    });
  }

  /**
   * 硬币与硬币相碰：银亮高频“叮铃”脆响
   */
  playCoinClink() {
    const now = performance.now();
    if (now - this.lastClinkTime < 48) return;
    this.lastClinkTime = now;
    const pitch = 2760 + (Math.random() - 0.5) * 380;
    this.crispCoinClink({
      baseFreq: pitch,
      ratios: [1, 1.56, 2.31],
      gains: [0.058, 0.068, 0.042],
      decays: [0.075, 0.09, 0.055],
      pingFreq: 6100,
      pingVol: 0.07,
    });
  }

  /**
   * 右上角出币口连续吐出奖励币的清脆连贯“叮、叮、叮”声
   */
  playPayoutEject() {
    const pitch = 2620 + (Math.random() - 0.5) * 220;
    this.crispCoinClink({
      baseFreq: pitch,
      ratios: [1, 1.52, 2.22],
      gains: [0.052, 0.062, 0.036],
      decays: [0.065, 0.08, 0.045],
      pingFreq: 5500,
      pingVol: 0.065,
    });
  }

  /**
   * 硬币掉入底部不锈钢硬币槽：清脆响亮的“叮啷！”双连金属脆响
   */
  playCoinCollected() {
    const p1 = 2260 + (Math.random() - 0.5) * 260;
    this.crispCoinClink({
      baseFreq: p1,
      ratios: [1, 1.48, 2.15, 2.82],
      gains: [0.09, 0.105, 0.07, 0.04],
      decays: [0.12, 0.145, 0.095, 0.06],
      pingFreq: 5300,
      pingVol: 0.105,
      delay: 0,
    });
    this.crispCoinClink({
      baseFreq: p1 * 1.24,
      ratios: [1, 1.58, 2.28],
      gains: [0.065, 0.075, 0.045],
      decays: [0.09, 0.11, 0.065],
      pingFreq: 6400,
      pingVol: 0.075,
      delay: 0.038,
    });
  }

  playBonusSpin() {
    const notes = [659, 880, 1046, 1318];
    notes.forEach((n, i) => this.tone(n, 0.1, 'triangle', 0.085, i * 0.05));
  }

  playHoleScore() {
    this.tone(1174, 0.08, 'sine', 0.095, 0, 1760);
  }

  playReelTick() {
    this.tone(480 + Math.random() * 90, 0.025, 'triangle', 0.035);
  }

  playReelStop(col) {
    this.tone(320 + col * 80, 0.08, 'triangle', 0.11, 0, 210);
  }

  playWin() {
    const notes = [523, 659, 784, 1046, 784, 1046, 1318];
    notes.forEach((n, i) => this.tone(n, 0.14, 'triangle', 0.12, i * 0.08));
  }

  playJackpot() {
    const notes = [523, 659, 784, 1046, 1318, 1568, 1046, 1318, 1568, 2093];
    notes.forEach((n, i) => {
      this.tone(n, 0.18, 'sawtooth', 0.08, i * 0.09);
      this.tone(n * 0.5, 0.18, 'triangle', 0.09, i * 0.09);
    });
  }

  playMaryTick() {
    this.tone(1046, 0.03, 'triangle', 0.065);
  }

  playMaryOut() {
    this.tone(420, 0.16, 'sawtooth', 0.09, 0, 260);
    this.tone(260, 0.25, 'sawtooth', 0.09, 0.16, 140);
  }

  /** 赛马开闸皇家小号吹响（经典街机马场 First Call 号角） */
  playRaceHorn() {
    const notes = [
      [392, 0.11, 0],
      [523, 0.11, 0.11],
      [659, 0.11, 0.22],
      [784, 0.26, 0.33],
      [659, 0.10, 0.61],
      [784, 0.36, 0.72],
    ];
    for (const [freq, dur, delay] of notes) {
      this.tone(freq, dur, 'sawtooth', 0.065, delay);
      this.tone(freq * 0.5, dur, 'triangle', 0.075, delay);
    }
  }

  /** 赛马押注清脆筹码落台声 */
  playBetChip() {
    this.tone(1320, 0.045, 'triangle', 0.085, 0, 1760);
  }

  /** 超级落球机机械爪电磁阀开爪声 */
  playBallRelease() {
    this.tone(920, 0.045, 'triangle', 0.09, 0, 520);
    this.tone(1680, 0.03, 'sine', 0.06, 0.015, 1240);
  }

  /** 高弹橡胶大球撞击旋转转盘胶圈“咚！”声 */
  playBallBounce(step = 0) {
    const base = step === 0 ? 210 : 285;
    this.tone(base, 0.095, 'sine', 0.13, 0, base * 0.52);
    this.tone(base * 2.1, 0.045, 'triangle', 0.065, 0, base * 1.2);
  }

  /** 触发 MONSTER DROP 20球瀑布或超级彩金狂欢警报 */
  playMonsterSiren() {
    const notes = [440, 554, 659, 880, 1108, 1318, 1760];
    notes.forEach((n, i) => {
      this.tone(n, 0.14, 'sawtooth', 0.075, i * 0.065, n * 1.12);
      this.tone(n * 0.5, 0.14, 'triangle', 0.085, i * 0.065);
    });
  }

  /** 球擦边弹进 0币 吞球黑洞的低沉失落闷响 */
  playMissThud() {
    this.tone(175, 0.14, 'triangle', 0.11, 0, 82);
  }

  /** 打弹珠机弹簧拉杆弹射钢珠声 */
  playPlungerShoot(power = 0.65) {
    const startF = 160 + power * 140;
    this.tone(startF, 0.11, 'sawtooth', 0.08, 0, startF * 2.4);
    this.tone(920, 0.04, 'triangle', 0.06, 0.02, 1480);
  }

  /** 钢珠撞击钉板金属圆钉清脆“叮！”声 */
  playPinballPeg() {
    const f = 2200 + Math.random() * 680;
    this.tone(f, 0.036, 'sine', 0.055, 0, f * 1.15);
  }

  playStackAdd(level) {
    const base = 523 * Math.pow(1.14, level);
    this.tone(base, 0.11, 'triangle', 0.11, 0, base * 1.15);
  }
}

export const audio = new ArcadeAudio();
