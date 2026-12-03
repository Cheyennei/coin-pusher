// Ratios are framebuffer pixels per CSS pixel. The HUD stays at native resolution.
export function clarityLimit(width, height, dpr, compact, maxDimension) {
  const budget = compact ? 2_800_000 : 10_000_000;
  const desired = Math.max(compact ? 1 : 1.25, Math.min(dpr, compact ? 2.5 : 3));
  return Math.min(desired, Math.sqrt(budget / (width * height)), maxDimension / Math.max(width, height));
}

export class FrameBudget {
  constructor() {
    this.ratio = 1;
    this.limit = 1;
    this.resetSample();
  }

  resetSample() {
    this.start = null;
    this.frames = 0;
    this.slow = 0;
    this.fast = 0;
  }

  resize(limit) {
    this.ratio = Math.min(limit, this.ratio * limit / this.limit);
    this.limit = limit;
    this.resetSample();
  }

  sample(now) {
    if (this.start === null || now - this.previous > 1000) {
      this.resetSample();
      this.start = this.previous = now;
      return null;
    }
    this.previous = now;
    this.frames++;
    const elapsed = now - this.start;
    if (elapsed < 1000) return null;
    const fps = this.frames * 1000 / elapsed;
    this.start = now;
    this.frames = 0;
    this.slow = fps < 59 ? this.slow + 1 : 0;
    this.fast = fps >= 59.5 ? this.fast + 1 : 0;
    if (this.slow >= 2) {
      this.ratio = Math.max(Math.min(.75, this.limit), this.ratio * (fps < 45 ? .78 : .9));
      this.slow = 0;
    } else if (this.fast >= 12) {
      this.ratio = Math.min(this.limit, this.ratio * 1.08);
      this.fast = 0;
    }
    return Math.round(fps);
  }
}
