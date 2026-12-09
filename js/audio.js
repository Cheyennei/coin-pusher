// Close-mic coin recordings (CC0), trimmed at their native pitch:
// https://freesound.org/people/Rickmk2/sounds/162195/
// https://freesound.org/people/ilyaShevelev/sounds/847340/
// Handfuls hitting a metal box (CC0): https://freesound.org/people/nicoproson/sounds/776506/
const coinSlotSeconds = .2;
const spillStart = 7 * coinSlotSeconds;
const spillSlotSeconds = .84;
const impactProfiles = {
  drop:  { slots: [0, 1],    gain: .20, spacing: .030 },
  eject: { slots: [0, 1],    gain: .13, spacing: .040 },
  peg:   { slots: [1, 3],    gain: .12, spacing: .047 },
  clink: { slots: [2, 3, 4], gain: .16, spacing: .055 },
  deck:  { slots: [2, 3, 4], gain: .42, spacing: .034 },
  tray:  { slots: [5, 6],    gain: .46, spacing: .056 },
};
class ArcadeAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.quiet = false; // 非当前座位的机台在后台运行时静音
    this.hitHistory = new Map();
    this.coinBuffer = null;
    this.spillVoice = null;
    this.lastFrontFall = -Infinity;
    this.lastBankRequest = -Infinity;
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
    return this.ctx;
  }

  toggle() {
    this.enabled = !this.enabled;
    return this.enabled;
  }

  async prepareCoinSamples(ctx = this.ensure()) {
    if (!ctx || this.coinBuffer || performance.now() - this.lastBankRequest < 10000) return;
    this.lastBankRequest = performance.now();
    try {
      const response = await fetch(new URL('../assets/pusher-coin-spills.wav', import.meta.url));
      if (response.ok) this.coinBuffer = await ctx.decodeAudioData(await response.arrayBuffer());
    } catch {
      // Retry on the next contact after the request cooldown.
    }
  }

  impactOutput(ctx) {
    if (this.impactLimiter?.context !== ctx) {
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 2;
      limiter.ratio.value = 16;
      limiter.attack.value = .002;
      limiter.release.value = .08;
      limiter.connect(ctx.destination);
      this.impactLimiter = limiter;
    }
    return this.impactLimiter;
  }

  recordedImpact(kind) {
    const ctx = this.ensure();
    if (!ctx) return;
    if (!this.coinBuffer) {
      this.prepareCoinSamples(ctx);
      return;
    }
    const profile = impactProfiles[kind];
    const previous = this.hitHistory.get(kind);
    const now = ctx.currentTime;
    if (previous && now < previous.time + profile.spacing) return;
    const slots = profile.slots;
    const last = slots.indexOf(previous?.slot);
    const index = last < 0 ? Math.floor(Math.random() * slots.length)
      : (last + 1 + Math.floor(Math.random() * (slots.length - 1))) % slots.length;
    const slot = slots[index];
    this.hitHistory.set(kind, { time: now, slot });
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = this.coinBuffer;
    gain.gain.value = profile.gain * (.90 + Math.random() * .10);
    source.connect(gain);
    gain.connect(this.impactOutput(ctx));
    source.start(now, slot * coinSlotSeconds, coinSlotSeconds);
  }

  playDeckLanding() {
    this.recordedImpact('deck');
  }

  playFrontFall(count) {
    const ctx = this.ensure();
    if (!ctx || !(count > 0)) return;
    if (!this.coinBuffer) {
      this.prepareCoinSamples(ctx);
      return;
    }
    const now = ctx.currentTime;
    const continuing = now - this.lastFrontFall < .25;
    this.lastFrontFall = now;
    const level = Math.min(.98, .68 + .037 * count);
    if (this.spillVoice && now < this.spillVoice.until) {
      if (level > this.spillVoice.level) {
        this.spillVoice.gain.gain.setTargetAtTime(level, now, .01);
        this.spillVoice.level = level;
      }
      return;
    }
    if (count === 1 && !continuing) {
      this.recordedImpact('tray');
      return;
    }
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    const slot = this.spillVoice ? (this.spillVoice.slot + 1) % 3 : 0;
    const duration = Math.min(spillSlotSeconds, .32 + count * .075);
    source.buffer = this.coinBuffer;
    gain.gain.setValueAtTime(level, now);
    gain.connect(this.impactOutput(ctx));
    // Fade the final milliseconds when using a shorter part of the recording.
    const envelope = ctx.createGain();
    source.connect(envelope);
    envelope.connect(gain);
    envelope.gain.setValueAtTime(1, now + duration - .025);
    envelope.gain.linearRampToValueAtTime(0, now + duration);
    source.start(now, spillStart + slot * spillSlotSeconds, duration);
    this.spillVoice = { gain, level, slot, until: now + duration };
    source.onended = () => { source.disconnect(); envelope.disconnect(); gain.disconnect(); };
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

  playDrop() {
    this.recordedImpact('drop');
  }

  playPegHit() {
    this.recordedImpact('peg');
  }

  playCoinClink() {
    this.recordedImpact('clink');
  }

  playPayoutEject() {
    this.recordedImpact('eject');
  }

  playCoinCollected(trayLanding = false) {
    this.recordedImpact(trayLanding ? 'tray' : 'clink');
  }

  playBonusSpin() {
    const notes = [659, 880, 1046, 1318];
    notes.forEach((n, i) => this.tone(n, 0.1, 'triangle', 0.085, i * 0.05));
  }

  playHoleScore() {
    this.recordedImpact('peg');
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

  playBallPocket() {
    this.tone(310, .064, 'triangle', .057, 0, 192);
    this.tone(148, .088, 'sine', .066, .035, 92);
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
  playPinballPeg(strength = .5) {
    const f = 1940 + 510 * strength + Math.random() * 420;
    const gain = .02 + .062 * strength;
    this.tone(f, .044, 'sine', gain, 0, f * .98);
    this.tone(f * 2.33, .019, 'sine', gain * .26);
  }

  playPinballSeat() {
    this.tone(560, .066, 'triangle', .078, 0, 310);
    this.tone(960, .027, 'sine', .053, .025, 730);
  }

  playStackAdd(level) {
    const base = 523 * Math.pow(1.14, level);
    this.tone(base, 0.11, 'triangle', 0.11, 0, base * 1.15);
  }
}

export const audio = new ArcadeAudio();
