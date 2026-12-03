export class ShavingsSystem {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.particles = [];      // 正在飞溅/被风吹走的动态碎屑
    this.settledCrumbs = [];  // 真实停留在票面上的卷曲胶屑颗粒
    this.running = false;
    this.palette = ["#e5e7eb", "#cbd5e1", "#94a3b8", "#ffffff"];
  }

  resize(width, height, dpr = 1) {
    this.canvas.width = Math.floor(width * dpr);
    this.canvas.height = Math.floor(height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._renderStaticIfIdle();
  }

  setFoilPalette(colors) {
    if (Array.isArray(colors) && colors.length) {
      this.palette = colors;
    }
  }

  clear() {
    this.particles.length = 0;
    this.settledCrumbs.length = 0;
    const w = this.canvas.clientWidth || this.canvas.width;
    const h = this.canvas.clientHeight || this.canvas.height;
    this.ctx.clearRect(0, 0, w, h);
  }

  hasCrumbs() {
    return this.settledCrumbs.length > 0 || this.particles.length > 0;
  }

  _makeShape(size, curled = false) {
    const points = [];
    if (curled) {
      // 模拟刮刮乐特有的细长卷条胶屑
      const len = size * (1.5 + Math.random() * 1.4);
      const thick = Math.max(1.2, size * 0.42);
      points.push(
        { x: -len * 0.5, y: -thick * 0.5 },
        { x: 0, y: -thick * 0.9 },
        { x: len * 0.5, y: -thick * 0.3 },
        { x: len * 0.45, y: thick * 0.6 },
        { x: -0.1 * len, y: thick * 0.2 },
        { x: -len * 0.52, y: thick * 0.5 }
      );
      return points;
    }
    const sides = 4 + Math.floor(Math.random() * 3);
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const r = size * (0.55 + Math.random() * 0.65);
      points.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
    }
    return points;
  }

  /**
   * 硬币滑过时轻微推开停留在路径上的胶屑
   */
  nudgeCrumbs(cx, cy, radius, vx, vy) {
    if (!this.settledCrumbs.length) return;
    let moved = false;
    const rSq = (radius + 6) * (radius + 6);
    for (const c of this.settledCrumbs) {
      const dx = c.x - cx;
      const dy = c.y - cy;
      const dSq = dx * dx + dy * dy;
      if (dSq < rSq && dSq > 0.01) {
        const d = Math.sqrt(dSq);
        const push = ((radius + 6 - d) / (radius + 6)) * 5.5;
        c.x += (dx / d) * push + vx * 0.22;
        c.y += (dy / d) * push + vy * 0.22;
        c.rot += (Math.random() - 0.5) * 0.4;
        moved = true;
      }
    }
    if (moved && !this.running) {
      this._renderStaticIfIdle();
    }
  }

  /**
   * 吹一口气！把所有残留在票面上的刮刮乐胶屑瞬间吹散飞出画面
   */
  blowAway() {
    if (!this.settledCrumbs.length && !this.particles.length) return 0;
    const count = this.settledCrumbs.length;
    while (this.settledCrumbs.length > 0) {
      const c = this.settledCrumbs.pop();
      const gustAngle = -0.35 + (Math.random() - 0.5) * 0.65;
      const gustSpeed = 9 + Math.random() * 14;
      this.particles.push({
        x: c.x,
        y: c.y,
        vx: Math.cos(gustAngle) * gustSpeed,
        vy: Math.sin(gustAngle) * gustSpeed - 1.5,
        gravity: 0.06,
        drag: 0.96,
        rot: c.rot,
        vRot: (Math.random() - 0.5) * 0.5,
        flip: 0,
        vFlip: 0.28,
        life: 1,
        decay: 0.022 + Math.random() * 0.015,
        canSettle: false,
        color: c.color,
        points: c.points
      });
    }
    if (!this.running) {
      this.running = true;
      requestAnimationFrame(() => this._loop());
    }
    return count;
  }

  /**
   * 在刮擦坐标处喷射仿真银粉/金粉胶屑
   */
  emit(x, y, vx, vy, count = 8, allowSettle = true) {
    const maxParticles = 240;
    if (this.particles.length > maxParticles) {
      this.particles.splice(0, count);
    }

    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spread = 0.9 + Math.random() * 2.8;
      const pxVx = vx * (0.2 + Math.random() * 0.28) + Math.cos(angle) * spread;
      const pxVy = vy * (0.2 + Math.random() * 0.28) + Math.sin(angle) * spread - Math.random() * 1.2;

      const isCurled = Math.random() > 0.45;
      const size = 1.6 + Math.random() * 2.8;
      const willSettle = allowSettle && Math.random() < 0.32;

      this.particles.push({
        x: x + (Math.random() - 0.5) * 12,
        y: y + (Math.random() - 0.5) * 12,
        vx: pxVx,
        vy: pxVy,
        gravity: willSettle ? 0.08 : 0.16 + Math.random() * 0.1,
        drag: willSettle ? 0.84 : 0.91,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.35,
        flip: Math.random() * Math.PI,
        vFlip: 0.12 + Math.random() * 0.22,
        life: 1,
        decay: willSettle ? 0.055 : 0.018 + Math.random() * 0.02,
        canSettle: willSettle,
        color: this.palette[Math.floor(Math.random() * this.palette.length)],
        points: this._makeShape(size, isCurled)
      });
    }

    if (!this.running) {
      this.running = true;
      requestAnimationFrame(() => this._loop());
    }
  }

  _drawCrumbList(w, h) {
    for (let i = this.settledCrumbs.length - 1; i >= 0; i--) {
      const c = this.settledCrumbs[i];
      if (c.x < -10 || c.x > w + 10 || c.y < -10 || c.y > h + 10) {
        this.settledCrumbs.splice(i, 1);
        continue;
      }
      this.ctx.save();
      this.ctx.translate(c.x, c.y);
      this.ctx.rotate(c.rot);
      this.ctx.globalAlpha = 0.88;
      this.ctx.shadowColor = "rgba(0,0,0,0.35)";
      this.ctx.shadowBlur = 1.5;
      this.ctx.shadowOffsetY = 1;
      this.ctx.fillStyle = c.color;
      this.ctx.beginPath();
      c.points.forEach((pt, idx) => {
        if (idx === 0) this.ctx.moveTo(pt.x, pt.y);
        else this.ctx.lineTo(pt.x, pt.y);
      });
      this.ctx.closePath();
      this.ctx.fill();
      this.ctx.restore();
    }
  }

  _renderStaticIfIdle() {
    if (this.running) return;
    const w = this.canvas.clientWidth || this.canvas.width;
    const h = this.canvas.clientHeight || this.canvas.height;
    this.ctx.clearRect(0, 0, w, h);
    this._drawCrumbList(w, h);
  }

  _loop() {
    const w = this.canvas.clientWidth || this.canvas.width;
    const h = this.canvas.clientHeight || this.canvas.height;
    this.ctx.clearRect(0, 0, w, h);

    // 先画停留在票面上的静态胶屑
    this._drawCrumbList(w, h);

    // 再画动态飞溅碎屑
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.vx *= p.drag;
      p.vy = p.vy * p.drag + p.gravity;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vRot;
      p.flip += p.vFlip;
      p.life -= p.decay;

      if (p.life <= 0) {
        if (p.canSettle && p.x > 6 && p.x < w - 6 && p.y > 6 && p.y < h - 6) {
          if (this.settledCrumbs.length >= 150) {
            this.settledCrumbs.shift();
          }
          this.settledCrumbs.push({
            x: p.x,
            y: p.y,
            rot: p.rot,
            color: p.color,
            points: p.points
          });
        }
        this.particles.splice(i, 1);
        continue;
      }

      this.ctx.save();
      this.ctx.translate(p.x, p.y);
      this.ctx.rotate(p.rot);
      this.ctx.scale(1, Math.max(0.25, Math.abs(Math.cos(p.flip))));
      this.ctx.globalAlpha = Math.min(1, p.life * 1.3);

      this.ctx.shadowColor = "rgba(0,0,0,0.32)";
      this.ctx.shadowBlur = 2;
      this.ctx.shadowOffsetY = 1.5;

      this.ctx.fillStyle = p.color;
      this.ctx.beginPath();
      p.points.forEach((pt, idx) => {
        if (idx === 0) this.ctx.moveTo(pt.x, pt.y);
        else this.ctx.lineTo(pt.x, pt.y);
      });
      this.ctx.closePath();
      this.ctx.fill();
      this.ctx.restore();
    }

    if (this.particles.length > 0) {
      requestAnimationFrame(() => this._loop());
    } else {
      this.running = false;
    }
  }
}
