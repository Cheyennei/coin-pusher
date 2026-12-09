import { ShavingsSystem } from './lottery-shavings.js';
import { audio } from './audio.js';

/**
 * 高仿真局部金属涂层刮擦引擎 (ScratchEngine)
 * - 还原线下实体刮刮乐“纸面留白 + 局部独立加厚银膜块 (Spot Foil Islands)”印刷工艺
 * - 独立格位揭晓追踪：单格刮开（及前置中奖号刮开/三同集齐）即时亮起金边并响起清脆“叮”声
 * - 硬币齿边不规则刮痕、推开票面残留胶屑、一键吹散胶屑
 */
export class ScratchEngine {
  constructor({ foilCanvas, shavingsCanvas, container, coinCursor, onProgress, onComplete }) {
    this.canvas = foilCanvas;
    this.ctx = foilCanvas.getContext("2d", { willReadFrequently: true });
    this.container = container;
    this.coinCursor = coinCursor;
    this.shavings = new ShavingsSystem(shavingsCanvas);
    this.onProgress = onProgress || (() => {});
    this.onComplete = onComplete || (() => {});

    this.width = 0;
    this.height = 0;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.active = false;
    this.completed = false;
    this.isDrawing = false;
    this.lastPt = null;
    this.lastTime = 0;

    this.tools = {
      coin: { radius: 22, label: "¥1" },
      goldcoin: { radius: 34, label: "🏅" },
      nail: { radius: 11, label: "💅" }
    };
    this.currentTool = "coin";

    // 高分辨率网格用于精确判定局部银膜擦除与单格揭晓比例
    this.gridCols = 112;
    this.gridRows = 80;
    this.gridMask = new Uint8Array(this.gridCols * this.gridRows);
    this.cellToSpot = new Int16Array(this.gridCols * this.gridRows);
    this.spots = [];
    this.clearedCells = 0;
    this.totalFoilCells = 1;

    this.currentFoilTheme = null;
    this._bindEvents();
  }

  setTool(toolKey) {
    if (!this.tools[toolKey]) return;
    this.currentTool = toolKey;
    if (this.coinCursor) {
      this.coinCursor.classList.remove("tool-coin", "tool-goldcoin", "tool-nail");
      this.coinCursor.classList.add(`tool-${toolKey}`);
      const inner = this.coinCursor.querySelector(".coin-inner");
      if (inner) inner.textContent = this.tools[toolKey].label;
    }
  }

  blowShavings() {
    return this.shavings.blowAway();
  }

  resetFoil(foilTheme, isPlayable = false) {
    this._updateCoinCursor(0,0,false);
    this.currentFoilTheme = foilTheme;
    this.active = isPlayable;
    this.completed = false;
    this.isDrawing = false;
    this.lastPt = null;
    this.canvas.classList.remove("revealed-done");
    this.canvas.style.opacity = "1";
    this.canvas.style.transition = "none";

    if (foilTheme && foilTheme.shavingColors) {
      this.shavings.setFoilPalette(foilTheme.shavingColors);
    }
    this.shavings.clear();

    this._syncSize();
    this._collectSpotsAndInitGrid();
    this._drawSpotMetallicFoil(foilTheme);
    this.onProgress(0);
  }

  /**
   * 展示一张已经刮完的彩票（不重盖银膜，方便玩家在票夹中来回查看）
   */
  showRevealedState() {
    this.active = false;
    this.completed = true;
    this.isDrawing = false;
    this.lastPt = null;
    this.shavings.clear();
    this._syncSize();
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.canvas.classList.add("revealed-done");
    this.canvas.style.opacity = "0";
    this.onProgress(100);
  }

  setPlayable(playable) {
    this.active = playable;
    if (!playable) this._updateCoinCursor(0,0,false);
  }

  showCursorAt(clientX, clientY) {
    if (!this.active || this.completed || !(clientX > 0 && clientY > 0)) return;
    const rect = this.canvas.getBoundingClientRect();
    if (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    ) {
      this._updateCoinCursor(clientX, clientY, true);
    }
  }

  _syncSize() {
    const rect = this.container.getBoundingClientRect();
    this.width = Math.max(260, Math.round(rect.width));
    this.height = Math.max(240, Math.round(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    this.shavings.resize(this.width, this.height, this.dpr);
  }

  /**
   * 扫描底层所有标记了 data-foil-spot="1" 的真实开奖区域，建立局部银膜块与单格进度映射
   */
  _collectSpotsAndInitGrid() {
    this.gridMask.fill(0);
    this.cellToSpot.fill(-1);
    this.spots = [];
    this.clearedCells = 0;
    this.totalFoilCells = 0;

    const cRect = this.container.getBoundingClientRect();
    if (!cRect.width || !cRect.height) return;

    const spotNodes = this.container.querySelectorAll('[data-foil-spot="1"]');
    const pad = 2.5;

    spotNodes.forEach((node) => {
      const r = node.getBoundingClientRect();
      const x = r.left - cRect.left - pad;
      const y = r.top - cRect.top - pad;
      const w = r.width + pad * 2;
      const h = r.height + pad * 2;
      const isCircle = node.classList.contains("win-num-badge") || node.dataset.cellKind === "frost";
      const isPill = node.classList.contains("win-num-pill");

      this.spots.push({
        node,
        x,
        y,
        w,
        h,
        cx: x + w / 2,
        cy: y + h / 2,
        isCircle,
        isPill,
        totalGrid: 0,
        clearedGrid: 0,
        revealed: false,
        lit: false
      });
    });

    const cellW = this.width / this.gridCols;
    const cellH = this.height / this.gridRows;

    for (let row = 0; row < this.gridRows; row++) {
      const gy = (row + 0.5) * cellH;
      for (let col = 0; col < this.gridCols; col++) {
        const gx = (col + 0.5) * cellW;
        const gIdx = row * this.gridCols + col;

        for (let sIdx = 0; sIdx < this.spots.length; sIdx++) {
          const sp = this.spots[sIdx];
          if (gx < sp.x || gx > sp.x + sp.w || gy < sp.y || gy > sp.y + sp.h) continue;

          if (sp.isCircle) {
            const rad = Math.min(sp.w, sp.h) / 2;
            const dx = gx - sp.cx;
            const dy = gy - sp.cy;
            if (dx * dx + dy * dy > rad * rad) continue;
          }

          this.gridMask[gIdx] = 1;
          this.cellToSpot[gIdx] = sIdx;
          sp.totalGrid++;
          this.totalFoilCells++;
          break;
        }
      }
    }

    if (this.totalFoilCells === 0) {
      this.totalFoilCells = 1;
    }
  }

  _roundedRectPath(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    if (typeof ctx.roundRect === "function") {
      ctx.roundRect(x, y, w, h, rad);
    } else {
      ctx.rect(x, y, w, h);
    }
  }

  _addSpotSubPath(ctx, sp) {
    if (sp.isCircle) {
      const rad = Math.min(sp.w, sp.h) / 2;
      ctx.moveTo(sp.cx + rad, sp.cy);
      ctx.arc(sp.cx, sp.cy, rad, 0, Math.PI * 2);
    } else {
      const r = sp.isPill ? sp.h / 2 : 9;
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(sp.x, sp.y, sp.w, sp.h, Math.min(r, sp.w / 2, sp.h / 2));
      } else {
        ctx.rect(sp.x, sp.y, sp.w, sp.h);
      }
    }
  }

  /**
   * 仅在各个独立开奖格位上绘制加厚金属刮刮膜与丝印文字，保留四周精美票纸标题与底纹
   */
  _drawSpotMetallicFoil(theme) {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    ctx.clearRect(0, 0, w, h);
    if (!this.spots.length) return;

    const stops = (theme && theme.baseStops) || [
      "#dfe4ea",
      "#b8c0ca",
      "#f1f5f9",
      "#9aa3af",
      "#cfd6df"
    ];
    const isDark = Boolean(theme && theme.isDarkFoil);

    ctx.save();
    ctx.globalCompositeOperation = "source-over";

    // 建立所有局部银膜块的复合裁剪路径
    ctx.beginPath();
    this.spots.forEach((sp) => this._addSpotSubPath(ctx, sp));
    ctx.clip();

    // 1. 多段金属光泽底漆
    const grad = ctx.createLinearGradient(0, 0, w, h);
    stops.forEach((color, idx) => {
      grad.addColorStop(idx / (stops.length - 1), color);
    });
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // 2. 镜面斜向高光带
    const sheen = ctx.createLinearGradient(0, h, w * 0.85, 0);
    sheen.addColorStop(0, "rgba(255,255,255,0)");
    sheen.addColorStop(0.45, "rgba(255,255,255,0.32)");
    sheen.addColorStop(0.52, "rgba(255,255,255,0.05)");
    sheen.addColorStop(0.85, "rgba(0,0,0,0.09)");
    sheen.addColorStop(1, "rgba(255,255,255,0.2)");
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, w, h);

    // 3. 金属拉丝细横纹
    ctx.lineWidth = 1;
    for (let y = 0; y < h; y += 2) {
      ctx.strokeStyle =
        y % 4 === 0 ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.055)";
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
      ctx.stroke();
    }

    // 4. 铝粉颗粒质感噪点
    const speckleCount = Math.floor((w * h) / 70);
    for (let i = 0; i < speckleCount; i++) {
      const sx = Math.random() * w;
      const sy = Math.random() * h;
      ctx.fillStyle =
        Math.random() > 0.5 ? "rgba(255,255,255,0.26)" : "rgba(30,41,59,0.12)";
      ctx.fillRect(sx, sy, 1.3, 1.3);
    }

    // 5. 防伪细斜线底纹
    ctx.strokeStyle = isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.055)";
    ctx.lineWidth = 1;
    for (let x = -h; x < w + h; x += 28) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x + h, h);
      ctx.stroke();
    }

    // 6. 在每一块独立银膜表面丝印专属格位标识
    this._drawPerSpotSilkScreen(ctx, theme);

    ctx.restore();
  }

  _drawPerSpotSilkScreen(ctx, theme) {
    const ink = (theme && theme.guideInk) || "#1e293b";
    const subInk = (theme && theme.guideSubInk) || "rgba(30, 41, 59, 0.72)";
    const borderCol = (theme && theme.guideBorder) || "rgba(30, 41, 59, 0.42)";
    const isDark = Boolean(theme && theme.isDarkFoil);
    const cRect = this.container.getBoundingClientRect();

    const relEl = (el) => {
      const r = el.getBoundingClientRect();
      return {
        x: r.left - cRect.left,
        y: r.top - cRect.top,
        w: r.width,
        h: r.height,
        cx: r.left - cRect.left + r.width / 2,
        cy: r.top - cRect.top + r.height / 2
      };
    };

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    let winBadgeSeq = 0;
    let winPillSeq = 0;
    let cellSeq = 0;
    let pkSeq = 0;

    this.spots.forEach((sp) => {
      const node = sp.node;

      if (node.dataset.cellKind === "frost") {
        const r=Math.min(sp.w,sp.h)/2;
        const metal=ctx.createRadialGradient(sp.cx-r*.23,sp.cy-r*.53,0,sp.cx,sp.cy,r*1.22);
        metal.addColorStop(0,"#8babb7");
        metal.addColorStop(.40,"#4b626d");
        metal.addColorStop(.67,"#26343d");
        metal.addColorStop(1,"#10191f");
        ctx.beginPath();
        ctx.arc(sp.cx,sp.cy,r,0,Math.PI*2);
        ctx.fillStyle=metal;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(sp.cx,sp.cy,r-2,0,Math.PI*2);
        ctx.strokeStyle="#a7c5ce";
        ctx.lineWidth=1;
        ctx.stroke();
        ctx.fillStyle="#dbeef2";
        ctx.font=`700 ${Math.floor(r*1.07)}px sans-serif`;
        ctx.fillText("❄",sp.cx,sp.cy);
        return;
      }

      // 银膜块边缘内侧高光与丝印细线，增强油墨块立体感
      ctx.save();
      ctx.beginPath();
      if (sp.isCircle) {
        const rad = Math.min(sp.w, sp.h) / 2 - 2;
        ctx.arc(sp.cx, sp.cy, Math.max(4, rad), 0, Math.PI * 2);
      } else {
        const rad = sp.isPill ? (sp.h - 4) / 2 : 7;
        this._roundedRectPath(ctx, sp.x + 2, sp.y + 2, sp.w - 4, sp.h - 4, rad);
      }
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();

      // A. 圆形中奖号码块
      if (sp.isCircle) {
        winBadgeSeq++;
        ctx.font = "800 10px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = subInk;
        ctx.fillText(`中奖号${winBadgeSeq}`, sp.cx, sp.cy - 7);
        ctx.font = "900 14px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = ink;
        ctx.fillText("🎯 刮开", sp.cx, sp.cy + 8);
        return;
      }

      // B. 胶囊中奖号码块
      if (sp.isPill) {
        winPillSeq++;
        ctx.font = "800 11px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = ink;
        ctx.fillText(`👑 中奖号${winPillSeq}`, sp.cx, sp.cy + 0.5);
        return;
      }

      // C. 点数 PK 对战横条
      if (node.classList.contains("pk-row")) {
        pkSeq++;
        const spans = node.querySelectorAll(":scope > span");
        if (spans.length >= 4) {
          const s0 = relEl(spans[0]);
          const s1 = relEl(spans[1]);
          const s2 = relEl(spans[2]);
          const s3 = relEl(spans[3]);

          ctx.font = "800 11px 'Microsoft YaHei', sans-serif";
          ctx.fillStyle = ink;
          ctx.fillText("我方 ?", s0.cx, sp.cy);
          ctx.fillStyle = subInk;
          ctx.fillText("VS", s1.cx, sp.cy);
          ctx.fillStyle = ink;
          ctx.fillText("庄家 ?", s2.cx, sp.cy);
          ctx.fillText("奖金 ?", s3.cx, sp.cy);

          ctx.save();
          ctx.strokeStyle = borderCol;
          ctx.setLineDash([3, 2]);
          const divX = (s2.x + s2.w + s3.x) / 2;
          ctx.beginPath();
          ctx.moveTo(divX, sp.y + 6);
          ctx.lineTo(divX, sp.y + sp.h - 6);
          ctx.stroke();
          ctx.restore();
        } else {
          ctx.font = "800 12px 'Microsoft YaHei', sans-serif";
          ctx.fillStyle = ink;
          ctx.fillText(`第${pkSeq}局 · 刮开比大小`, sp.cx, sp.cy);
        }
        return;
      }

      // D. 独立大型附加奖框
      if (node.classList.contains("bonus-big-spot")) {
        const icon = node.getAttribute("data-bonus-icon") || "🎁";
        const title = node.getAttribute("data-bonus-title") || "幸运附加奖";
        ctx.save();
        this._roundedRectPath(ctx, sp.x + 5, sp.y + 5, sp.w - 10, sp.h - 10, 7);
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.restore();

        ctx.font = "24px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = ink;
        ctx.fillText(icon, sp.cx, sp.cy - 18);
        ctx.font = "900 13px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = ink;
        ctx.fillText(title, sp.cx, sp.cy + 7);
        ctx.font = "700 10.5px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = subInk;
        ctx.fillText("刮出金额即得", sp.cx, sp.cy + 24);
        return;
      }

      // E. 常规格位
      cellSeq++;
      const numLabel = String(cellSeq).padStart(2, "0");
      const kind = node.getAttribute("data-cell-kind") || "generic";

      if (kind === "num-match") {
        const splitY = sp.y + sp.h * 0.54;
        ctx.save();
        ctx.strokeStyle = borderCol;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(sp.x + 7, splitY);
        ctx.lineTo(sp.x + sp.w - 7, splitY);
        ctx.stroke();
        ctx.restore();

        ctx.font = "800 11px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = ink;
        ctx.fillText(`#${numLabel} 号码?`, sp.cx, sp.y + sp.h * 0.29);
        ctx.font = "700 10px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = subInk;
        ctx.fillText("💰 奖金?", sp.cx, sp.y + sp.h * 0.77);
      } else if (kind === "mine") {
        const splitY = sp.y + sp.h * 0.53;
        ctx.save();
        ctx.strokeStyle = borderCol;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(sp.x + 6, splitY);
        ctx.lineTo(sp.x + sp.w - 6, splitY);
        ctx.stroke();
        ctx.restore();

        ctx.font = "800 10.5px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = ink;
        ctx.fillText(`⛏️ 矿点${numLabel}`, sp.cx, sp.y + sp.h * 0.29);
        ctx.font = "700 10px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = subInk;
        ctx.fillText("💎 / 奖金?", sp.cx, sp.y + sp.h * 0.77);
      } else if (kind === "joy") {
        const splitY = sp.y + sp.h * 0.54;
        ctx.save();
        ctx.strokeStyle = borderCol;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(sp.x + 6, splitY);
        ctx.lineTo(sp.x + sp.w - 6, splitY);
        ctx.stroke();
        ctx.restore();

        ctx.font = "900 12px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = ink;
        ctx.fillText("囍 刮喜字", sp.cx, sp.y + sp.h * 0.29);
        ctx.font = "700 10px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = subInk;
        ctx.fillText("奖金区", sp.cx, sp.y + sp.h * 0.77);
      } else if (kind === "ttt") {
        const sealR = Math.min(sp.w, sp.h) * 0.34;
        ctx.beginPath();
        ctx.arc(sp.cx, sp.cy, sealR, 0, Math.PI * 2);
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.font = "900 13px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = ink;
        ctx.fillText("招财", sp.cx, sp.cy - 4);
        ctx.font = "700 9.5px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = subInk;
        ctx.fillText(`格${cellSeq}`, sp.cx, sp.cy + 9);
      } else {
        ctx.font = "900 12px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = isDark ? "#fef3c7" : ink;
        ctx.fillText(`★ 刮奖格 ${cellSeq}`, sp.cx, sp.cy - 7);
        ctx.font = "700 10px 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = subInk;
        ctx.fillText("刮出金额", sp.cx, sp.cy + 10);
      }
    });
  }

  _bindEvents() {
    const getPos = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        clientX: e.clientX,
        clientY: e.clientY
      };
    };

    this.canvas.addEventListener("pointerenter", (e) => {
      if (this.active && !this.completed && e.pointerType !== "touch") {
        this._updateCoinCursor(e.clientX, e.clientY, true);
      }
    });

    this.canvas.addEventListener("pointerleave", () => {
      if (!this.isDrawing) {
        this._updateCoinCursor(-999, -999, false);
      }
    });

    this.canvas.addEventListener("pointerdown", (e) => {
      if (!this.active || this.completed) return;
      this.canvas.setPointerCapture(e.pointerId);
      this.isDrawing = true;
      const pt = getPos(e);
      this.lastPt = pt;
      this.lastTime = performance.now();

      if (this.coinCursor) {
        this.coinCursor.classList.add("scratching");
        this._updateCoinCursor(pt.clientX, pt.clientY, true);
      }

      this._scratchLine(pt, pt, 10);
    });

    this.canvas.addEventListener("pointermove", (e) => {
      const pt = getPos(e);
      if (this.active && !this.completed && (this.isDrawing || e.pointerType !== "touch")) {
        this._updateCoinCursor(pt.clientX, pt.clientY, true);
      }
      if (!this.isDrawing || !this.active || this.completed) return;

      const now = performance.now();
      const dt = Math.max(8, now - this.lastTime);
      const dx = pt.x - this.lastPt.x;
      const dy = pt.y - this.lastPt.y;
      const dist = Math.hypot(dx, dy);
      const speed = (dist / dt) * 16;

      if (dist >= 1.5) {
        this._scratchLine(this.lastPt, pt, speed);
        this.lastPt = pt;
        this.lastTime = now;
      }
    });

    const endStroke = (e) => {
      if (!this.isDrawing) return;
      this.isDrawing = false;
      this.lastPt = null;
      if (this.coinCursor) this.coinCursor.classList.remove("scratching");
      if (e && typeof e.clientX === "number") {
        const rect = this.canvas.getBoundingClientRect();
        const inside =
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom;
        if (!inside || e.pointerType === "touch") {
          this._updateCoinCursor(-999, -999, false);
        }
      }
    };

    this.canvas.addEventListener("pointerup", endStroke);
    this.canvas.addEventListener("pointercancel", endStroke);

    window.addEventListener("resize", () => {
      if (this.active && !this.completed && this.container.clientWidth && this.currentFoilTheme) {
        this.resetFoil(this.currentFoilTheme, this.active);
      }
    });
  }

  _updateCoinCursor(clientX, clientY, visible) {
    if (!this.coinCursor) return;
    if (!visible) {
      this.coinCursor.classList.remove("visible", "scratching");
      return;
    }
    this.coinCursor.classList.add("visible");
    const rect=this.container.getBoundingClientRect();
    this.coinCursor.style.transform = `translate3d(${clientX-rect.left}px,${clientY-rect.top}px,0) rotate(${this.isDrawing ? -6 : -18}deg)`;
  }

  _scratchLine(p0, p1, speed) {
    const tool = this.tools[this.currentTool] || this.tools.coin;
    const r = tool.radius;
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const dist = Math.hypot(dx, dy);
    const step = Math.max(2.2, r * 0.22);
    const steps = Math.max(1, Math.ceil(dist / step));

    let newlyScratchedCells = 0;
    let newlyRevealedSpot = false;

    this.ctx.save();
    this.ctx.globalCompositeOperation = "destination-out";

    for (let i = 0; i <= steps; i++) {
      const t = steps === 0 ? 0 : i / steps;
      const cx = p0.x + dx * t;
      const cy = p0.y + dy * t;

      // 硬币边缘齿纹刻痕
      this.ctx.beginPath();
      const teeth = 10;
      for (let k = 0; k < teeth; k++) {
        const ang = (k / teeth) * Math.PI * 2 + (cx + cy) * 0.05;
        const jitter = r * (0.84 + Math.sin(k * 3.7 + cx * 0.15) * 0.18);
        const px = cx + Math.cos(ang) * jitter;
        const py = cy + Math.sin(ang) * jitter;
        if (k === 0) this.ctx.moveTo(px, py);
        else this.ctx.lineTo(px, py);
      }
      this.ctx.closePath();
      this.ctx.fill();

      for (let s = 0; s < 2; s++) {
        const offAng = Math.random() * Math.PI * 2;
        const offR = r * (0.75 + Math.random() * 0.3);
        this.ctx.beginPath();
        this.ctx.arc(
          cx + Math.cos(offAng) * offR,
          cy + Math.sin(offAng) * offR,
          Math.max(1.6, r * 0.15),
          0,
          Math.PI * 2
        );
        this.ctx.fill();
      }

      const res = this._markGridCircle(cx, cy, r * 0.88);
      newlyScratchedCells += res.cleared;
      if (res.spotRevealed) newlyRevealedSpot = true;
    }

    this.ctx.restore();

    const vx = dist > 0 ? (dx / dist) * Math.min(speed * 0.45, 9) : 0;
    const vy = dist > 0 ? (dy / dist) * Math.min(speed * 0.45, 9) : 0;

    // 推开路径上已残留在票面的胶屑
    this.shavings.nudgeCrumbs(p1.x, p1.y, r, vx, vy);

    const hitFoil = newlyScratchedCells > 0;

    if (hitFoil) {
      const count = Math.min(9, Math.max(2, Math.ceil(newlyScratchedCells * 0.6)));
      this.shavings.emit(p1.x, p1.y, vx, vy, count, true);
    }

    if (newlyRevealedSpot) {
      this._evaluateLiveSpotHits();
    }

    const totalCells = Math.max(1, this.totalFoilCells);
    const pct = Math.min(100, Math.round((this.clearedCells / totalCells) * 100));
    this.onProgress(pct);

    // 所有独立银膜总刮开面积达到 82% 自动平滑揭开残余边角并结算
    if (pct >= 82 && !this.completed) {
      this.revealAll(true);
    }
  }

  _markGridCircle(cx, cy, radius) {
    const cellW = this.width / this.gridCols;
    const cellH = this.height / this.gridRows;
    const minCol = Math.max(0, Math.floor((cx - radius) / cellW));
    const maxCol = Math.min(this.gridCols - 1, Math.floor((cx + radius) / cellW));
    const minRow = Math.max(0, Math.floor((cy - radius) / cellH));
    const maxRow = Math.min(this.gridRows - 1, Math.floor((cy + radius) / cellH));
    const rSq = radius * radius;

    let cleared = 0;
    let spotRevealed = false;

    for (let row = minRow; row <= maxRow; row++) {
      const gy = (row + 0.5) * cellH;
      const dy = gy - cy;
      for (let col = minCol; col <= maxCol; col++) {
        const idx = row * this.gridCols + col;
        if (this.gridMask[idx] === 0) continue;
        const gx = (col + 0.5) * cellW;
        const dx = gx - cx;
        if (dx * dx + dy * dy <= rSq) {
          this.gridMask[idx] = 0;
          this.clearedCells++;
          cleared++;

          const sIdx = this.cellToSpot[idx];
          if (sIdx >= 0) {
            const sp = this.spots[sIdx];
            sp.clearedGrid++;
            if (!sp.revealed && sp.totalGrid > 0 && sp.clearedGrid / sp.totalGrid >= 0.74) {
              sp.revealed = true;
              spotRevealed = true;
            }
          }
        }
      }
    }
    return { cleared, spotRevealed };
  }

  /**
   * 实时判定已完整刮开的单格是否达成中奖条件（不提前剧透未刮开的格子）
   */
  _evaluateLiveSpotHits() {
    if (this.completed) return;
    let ding = false;

    // 建立已刮开的参考中奖号索引集合
    const revealedRefs = new Set();
    this.spots.forEach((sp) => {
      if (sp.revealed) {
        const refId = sp.node.getAttribute("data-ref-id");
        if (refId) revealedRefs.add(refId);
      }
    });

    // 统计各连线/三同分组是否全部刮开
    const groupMap = new Map();
    this.spots.forEach((sp) => {
      const grp = sp.node.getAttribute("data-win-group");
      if (grp) {
        if (!groupMap.has(grp)) groupMap.set(grp, []);
        groupMap.get(grp).push(sp);
      }
    });

    this.spots.forEach((sp) => {
      if (!sp.revealed || sp.lit) return;
      const node = sp.node;
      if (node.getAttribute("data-win") !== "1") return;

      // 1. 独立即中型（喜、囍、💎、🔟、👑20X、PK胜局、附加奖）
      if (node.getAttribute("data-instant-win") === "1") {
        sp.lit = true;
        node.classList.add("live-hit");
        ding = true;
        return;
      }

      // 2. 号码比对型（需对应中奖号也已刮开，无论正刮还是倒着先刮号码再刮中奖号都能触发！）
      const needRef = node.getAttribute("data-need-ref");
      if (needRef && revealedRefs.has(needRef)) {
        sp.lit = true;
        node.classList.add("live-hit");
        const refNode = this.container.querySelector(`[data-ref-id="${needRef}"]`);
        if (refNode) refNode.classList.add("live-hit");
        ding = true;
      }
    });

    // 3. 组合集齐型（三同金额、井字三连线、3把金镐）全部刮出瞬间一齐亮起！
    groupMap.forEach((list, grpName) => {
      if (grpName === "star") return;
      const allOpen = list.length > 0 && list.every((item) => item.revealed);
      if (allOpen) {
        list.forEach((item) => {
          if (!item.lit) {
            item.lit = true;
            item.node.classList.add("live-hit");
            ding = true;
          }
        });
        // 若幸运三连星主奖已凑齐，且双倍星也已刮开，同步点亮双倍星
        if (grpName === "lucky3-main" && groupMap.has("star")) {
          groupMap.get("star").forEach((starSp) => {
            if (starSp.revealed && !starSp.lit) {
              starSp.lit = true;
              starSp.node.classList.add("live-hit");
              ding = true;
            }
          });
        }
      }
    });

    // 若玩家先刮出了三同主奖、最后才刮开双倍星，也实时点亮双倍星
    if (groupMap.has("star") && groupMap.has("lucky3-main")) {
      const mainDone = groupMap.get("lucky3-main").every((item) => item.revealed);
      if (mainDone) {
        groupMap.get("star").forEach((starSp) => {
          if (starSp.revealed && !starSp.lit) {
            starSp.lit = true;
            starSp.node.classList.add("live-hit");
            ding = true;
          }
        });
      }
    }

    if (ding) {
      audio.playCoinClink();
    }
  }

  revealAll(fromAuto = false) {
    if (this.completed || !this.active) return;
    this.completed = true;
    this.isDrawing = false;
    this._updateCoinCursor(-999, -999, false);

    if (!fromAuto) {
      for (let i = 0; i < 6; i++) {
        const rx = this.width * (0.2 + Math.random() * 0.6);
        const ry = this.height * (0.25 + Math.random() * 0.5);
        this.shavings.emit(rx, ry, (Math.random() - 0.5) * 8, -3, 10, false);
      }
    }

    this.gridMask.fill(0);
    this.clearedCells = this.totalFoilCells;
    this.onProgress(100);

    this.canvas.classList.add("revealed-done");
    this.canvas.style.transition = "opacity 0.32s ease";
    this.canvas.style.opacity = "0";

    this.onComplete();
  }
}
