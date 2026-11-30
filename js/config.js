// 8 种经典图案配置（严格按参考图一从左到右顺序与配色）
export const SYMBOLS = [
  { id: 'fan',      name: '扇子',   color: '#ff9f43', initPool: 32, weight: 15 },
  { id: 'hat',      name: '魔术帽', color: '#3b82f6', initPool: 38, weight: 15 },
  { id: 'box',      name: '魔术盒', color: '#38bdf8', initPool: 28, weight: 15 },
  { id: 'orb',      name: '水晶球', color: '#84cc16', initPool: 35, weight: 14 },
  { id: 'crystal',  name: '水晶',   color: '#d946ef', initPool: 30, weight: 14 },
  { id: 'umbrella', name: '伞',     color: '#a855f7', initPool: 26, weight: 15 },
  { id: 'ring',     name: '戒指',   color: '#22d3ee', initPool: 34, weight: 14 },
  { id: 'cup',      name: '杯子',   color: '#facc15', initPool: 24, weight: 16 },
];

// 魔术师只出现在滚轮上，八个计分洞仍对应上方八种普通图案。
export const MAGICIAN_INDEX = SYMBOLS.length;
export const REEL_SYMBOLS = [...SYMBOLS, { id: 'magician', name: '魔术师', weight: 10 }];
const magicianImage = new Image();
magicianImage.src = new URL('../assets/magician.png', import.meta.url).href;

export const POOL_MAX = 100;

// 叠叠乐 1~6 层对应倍率
export const STACKER_MULTIPLIERS = [1, 3, 5, 10, 20, 30];

// 九宫格 5 条中奖线（横向 ×1，斜线 ×2；多条连线各自独立算倍率后直接相加）
export const PAYLINES = [
  { id: 'row-top', indices: [0, 1, 2], type: 'horizontal', mult: 1, jp: 'JP2', label: '上横线' },
  { id: 'row-mid', indices: [3, 4, 5], type: 'horizontal', mult: 1, jp: 'JP1', label: '中横线' },
  { id: 'row-bot', indices: [6, 7, 8], type: 'horizontal', mult: 1, jp: 'JP3', label: '下横线' },
  { id: 'diag-lr', indices: [0, 4, 8], type: 'diagonal',   mult: 2, miniGame: 'mary',    label: '左上→右下斜线' },
  { id: 'diag-rl', indices: [2, 4, 6], type: 'diagonal',   mult: 2, miniGame: 'stacker', label: '右上→左下斜线' },
];

// 小玛丽跑灯盘（12 格：8 种图案 + 4 个 OUT）
export const MARY_RING = [
  { type: 'symbol', idx: 0 },
  { type: 'symbol', idx: 1 },
  { type: 'out' },
  { type: 'symbol', idx: 2 },
  { type: 'symbol', idx: 3 },
  { type: 'out' },
  { type: 'symbol', idx: 4 },
  { type: 'symbol', idx: 5 },
  { type: 'out' },
  { type: 'symbol', idx: 6 },
  { type: 'symbol', idx: 7 },
  { type: 'out' },
];

// 画布分区布局常量（600 x 995，上方 8 图案总宽与下方推动盘 1:1 等宽对齐 + 真机隐藏式镀铬侧翼护台）
export const LAYOUT = {
  W: 600,
  H: 995,

  // 背板与 8 个图案区有效左右边界（总宽 472px，与下方推动盘宽度 100% 一致）
  BOARD_LEFT: 64,
  BOARD_RIGHT: 536,
  BOARD_TOP: 10,
  BOARD_BOTTOM: 618,

  // 右上角出币口 + 左右对称漏斗斜轨 → 中央开口下方双摆臂雨刷
  COIN_EXIT_X: 530,
  COIN_EXIT_Y: 28,
  LEFT_RAMP_OUT_X: 66,
  LEFT_RAMP_OUT_Y: 18,
  LEFT_RAMP_IN_X: 256,
  LEFT_RAMP_IN_Y: 60,
  RIGHT_RAMP_OUT_X: 534,
  RIGHT_RAMP_OUT_Y: 36,
  RIGHT_RAMP_IN_X: 344,
  RIGHT_RAMP_IN_Y: 60,

  // 轨道正下方的双摆臂雨刷（间距 76px，居中于画布 X=300）
  WIPER_LEFT_PIVOT_X: 262,
  WIPER_RIGHT_PIVOT_X: 338,
  WIPER_PIVOT_Y: 66,
  WIPER_LEN: 42, // 刷子末端约在 y = 108

  // 雨刷下面一排 8 个钉子
  TOP_8_PEGS_Y: 150,

  // 中央屏幕区（内部完全无钉子！）
  SCREEN_X: 108,
  SCREEN_Y: 170,
  SCREEN_W: 384,
  SCREEN_H: 282,

  // SPIN 上方一排 7 个钉子 Y
  ABOVE_SPIN_7_PEGS_Y: 466,

  // 横向移动的 BONUS-SPIN（外观保持经典蓝紫发光盾牌，内部物理逻辑为过币洞）
  SPIN_Y: 496,
  SPIN_W: 88,
  SPIN_H: 34,

  // 最后一排 8 个钉子 Y（精准对准下方每个图案的正上方中间）
  BELOW_SPIN_8_PEGS_Y: 528,

  // 最下方一排 8 个圆形图案灯洞
  HOLE_Y: 550,
  HOLE_H: 46,

  // HAPPINESS & FUNNY 金属铭牌条
  PLAQUE_Y: 598,
  PLAQUE_H: 24,

  // 下方 3D 推币台画布起止 Y
  BED_TOP_Y: 626,
  BED_BOTTOM_Y: 882,

  // 最底部真实 3D 不锈钢硬币槽（接币盘 Coin Tray）
  TRAY_TOP_Y: 896,
  TRAY_BOTTOM_Y: 986,
  TRAY_LEFT: 42,
  TRAY_RIGHT: 558,
};

// 每列图案中心也是末排钉心。硬币和 SPIN 净开口共用同一尺度。
const lanePitch = (LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT) / SYMBOLS.length;
export const BOARD_COIN_RADIUS = lanePitch * 0.8 / 2;
export const SPIN_OPENING_RADIUS = lanePitch * 0.55;

/**
 * 1:1 还原参考图一的 8 种立体高光图案绘制
 */
export function drawSymbolIcon(ctx, symIdx, cx, cy, size) {
  if (symIdx === MAGICIAN_INDEX) {
    if (magicianImage.complete && magicianImage.naturalWidth) {
      ctx.save();
      const scale = size / 94;
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      ctx.translate(-61, -55);
      // 沿参考照片中礼帽和脸的外沿裁切，透出滚轮本身的底色。
      ctx.beginPath();
      ctx.moveTo(16, 48);
      ctx.quadraticCurveTo(19, 44, 34, 45);
      ctx.lineTo(31, 26);
      ctx.quadraticCurveTo(42, 14, 76, 15);
      ctx.quadraticCurveTo(84, 14, 83, 24);
      ctx.lineTo(83, 46);
      ctx.quadraticCurveTo(108, 46, 101, 55);
      ctx.lineTo(86, 59);
      ctx.bezierCurveTo(88, 95, 34, 105, 32, 63);
      ctx.lineTo(33, 59);
      ctx.quadraticCurveTo(17, 58, 16, 48);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(magicianImage, 0, 0);
      ctx.restore();
    }
    return;
  }
  const sym = SYMBOLS[symIdx];
  if (!sym) return;
  const r = size * 0.45;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // 统一柔和立体投影
  ctx.shadowColor = 'rgba(0, 0, 0, 0.32)';
  ctx.shadowBlur = size * 0.06;
  ctx.shadowOffsetY = size * 0.04;

  switch (sym.id) {
    case 'fan': {
      // 参考图一：开口朝左上的五彩折扇 + 右下银白扇骨
      const ox = r * 0.46;
      const oy = r * 0.56;
      const startA = Math.PI;          // 180° (向左)
      const endA = Math.PI * 1.48;     // ~266° (向上偏右)
      const colors = ['#ef4444', '#f97316', '#facc15', '#22c55e', '#38bdf8'];
      const step = (endA - startA) / colors.length;
      const rad = r * 1.48;

      // 扇底白骨外框阴影
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.arc(ox, oy, rad, startA, endA + 0.08);
      ctx.closePath();
      ctx.fillStyle = '#e2e8f0';
      ctx.fill();
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = Math.max(1.2, size * 0.035);
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      // 五色扇面（外圈）
      colors.forEach((col, i) => {
        ctx.beginPath();
        ctx.arc(ox, oy, rad * 0.97, startA + i * step, startA + (i + 1) * step);
        ctx.arc(ox, oy, rad * 0.42, startA + (i + 1) * step, startA + i * step, true);
        ctx.closePath();
        ctx.fillStyle = col;
        ctx.fill();
      });

      // 内圈白色扇骨与黑缝线
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.arc(ox, oy, rad * 0.43, startA, endA + 0.06);
      ctx.closePath();
      ctx.fillStyle = '#f8fafc';
      ctx.fill();

      ctx.strokeStyle = '#334155';
      ctx.lineWidth = Math.max(1, size * 0.025);
      for (let i = 1; i <= colors.length; i++) {
        const a = startA + i * step;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(ox + Math.cos(a) * rad * 0.42, oy + Math.sin(a) * rad * 0.42);
        ctx.stroke();
      }
      // 右侧收边白骨条
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(ox + Math.cos(endA + 0.06) * rad, oy + Math.sin(endA + 0.06) * rad);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = Math.max(2, size * 0.055);
      ctx.stroke();
      break;
    }

    case 'hat': {
      // 参考图一：深蓝高礼帽（帽口朝上）+ 红色腰带 + 四根星星头彩棒
      // 帽身下半圆筒
      const bodyGrad = ctx.createLinearGradient(-r * 0.56, 0, r * 0.56, 0);
      bodyGrad.addColorStop(0, '#1e3a8a');
      bodyGrad.addColorStop(0.45, '#2563eb');
      bodyGrad.addColorStop(1, '#172554');
      ctx.fillStyle = bodyGrad;
      ctx.beginPath();
      ctx.moveTo(-r * 0.52, -r * 0.05);
      ctx.lineTo(-r * 0.44, r * 0.62);
      ctx.quadraticCurveTo(0, r * 0.84, r * 0.44, r * 0.62);
      ctx.lineTo(r * 0.52, -r * 0.05);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#1e40af';
      ctx.lineWidth = Math.max(1, size * 0.03);
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      // 红色缎带
      const ribGrad = ctx.createLinearGradient(-r * 0.5, 0, r * 0.5, 0);
      ribGrad.addColorStop(0, '#991b1b');
      ribGrad.addColorStop(0.5, '#ef4444');
      ribGrad.addColorStop(1, '#7f1d1d');
      ctx.fillStyle = ribGrad;
      ctx.beginPath();
      ctx.moveTo(-r * 0.5, r * 0.14);
      ctx.quadraticCurveTo(0, r * 0.3, r * 0.5, r * 0.14);
      ctx.lineTo(r * 0.48, r * 0.32);
      ctx.quadraticCurveTo(0, r * 0.48, -r * 0.48, r * 0.32);
      ctx.closePath();
      ctx.fill();

      // 帽檐（上方宽椭圆）
      const brimGrad = ctx.createLinearGradient(-r * 0.85, -r * 0.25, r * 0.85, r * 0.15);
      brimGrad.addColorStop(0, '#3b82f6');
      brimGrad.addColorStop(0.5, '#60a5fa');
      brimGrad.addColorStop(1, '#1d4ed8');
      ctx.fillStyle = brimGrad;
      ctx.beginPath();
      ctx.ellipse(0, -r * 0.06, r * 0.84, r * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#1e3a8a';
      ctx.lineWidth = Math.max(1.2, size * 0.03);
      ctx.stroke();

      // 帽口深坑
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.ellipse(0, -r * 0.08, r * 0.48, r * 0.14, 0, 0, Math.PI * 2);
      ctx.fill();

      // 帽口冒出的 4 根星星彩棒（黄、绿、青、粉）
      const wands = [
        { x: -r * 0.26, y: -r * 0.68, ang: -0.32, c: '#facc15' },
        { x: -r * 0.04, y: -r * 0.64, ang: -0.08, c: '#4ade80' },
        { x:  r * 0.14, y: -r * 0.52, ang:  0.14, c: '#38bdf8' },
        { x:  r * 0.32, y: -r * 0.66, ang:  0.32, c: '#f472b6' },
      ];
      wands.forEach(w => {
        ctx.strokeStyle = w.c;
        ctx.lineWidth = Math.max(2.2, size * 0.075);
        ctx.beginPath();
        ctx.moveTo(w.x * 0.45, -r * 0.08);
        ctx.lineTo(w.x, w.y);
        ctx.stroke();
        drawStar(ctx, w.x, w.y, r * 0.22, w.c, '#ffffff');
      });
      break;
    }

    case 'box': {
      // 参考图一：等轴立体天蓝魔术方盒 + 金黄盒盖 + 侧面金星
      // 左前面
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(-r * 0.72, -r * 0.14);
      ctx.lineTo(0, r * 0.18);
      ctx.lineTo(0, r * 0.84);
      ctx.lineTo(-r * 0.64, r * 0.48);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#0284c7';
      ctx.lineWidth = Math.max(1, size * 0.028);
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      // 右前面
      ctx.fillStyle = '#0ea5e9';
      ctx.beginPath();
      ctx.moveTo(r * 0.72, -r * 0.14);
      ctx.lineTo(0, r * 0.18);
      ctx.lineTo(0, r * 0.84);
      ctx.lineTo(r * 0.64, r * 0.48);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 盒身金色星星
      drawStar(ctx, -r * 0.34, r * 0.36, r * 0.2, '#facc15', '#ca8a04');
      drawStar(ctx,  r * 0.34, r * 0.36, r * 0.2, '#facc15', '#ca8a04');

      // 金黄色立体盒盖顶面
      const lidG = ctx.createLinearGradient(-r * 0.75, -r * 0.5, r * 0.75, r * 0.1);
      lidG.addColorStop(0, '#fef08a');
      lidG.addColorStop(0.5, '#facc15');
      lidG.addColorStop(1, '#eab308');
      ctx.fillStyle = lidG;
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.66);
      ctx.lineTo(r * 0.78, -r * 0.28);
      ctx.lineTo(0, r * 0.08);
      ctx.lineTo(-r * 0.78, -r * 0.28);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#ca8a04';
      ctx.stroke();

      // 盒盖折边厚度
      ctx.fillStyle = '#eab308';
      ctx.beginPath();
      ctx.moveTo(-r * 0.78, -r * 0.28);
      ctx.lineTo(0, r * 0.08);
      ctx.lineTo(r * 0.78, -r * 0.28);
      ctx.lineTo(r * 0.78, -r * 0.12);
      ctx.lineTo(0, r * 0.24);
      ctx.lineTo(-r * 0.78, -r * 0.12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // 盒盖顶青色星纹
      drawStar(ctx, 0, -r * 0.29, r * 0.24, '#38bdf8', '#bae6fd');
      break;
    }

    case 'orb': {
      // 参考图一：橙金星纹圆底座 + 亮黄绿色圆润高光水晶球
      // 底座
      const baseG = ctx.createLinearGradient(-r * 0.5, r * 0.35, r * 0.5, r * 0.8);
      baseG.addColorStop(0, '#fb923c');
      baseG.addColorStop(0.5, '#f59e0b');
      baseG.addColorStop(1, '#b45309');
      ctx.fillStyle = baseG;
      ctx.beginPath();
      ctx.ellipse(0, r * 0.66, r * 0.52, r * 0.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = Math.max(1, size * 0.028);
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      ctx.fillStyle = '#ea580c';
      ctx.beginPath();
      ctx.ellipse(0, r * 0.52, r * 0.44, r * 0.16, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // 球体
      const orbG = ctx.createRadialGradient(-r * 0.24, -r * 0.28, r * 0.06, 0, -r * 0.06, r * 0.72);
      orbG.addColorStop(0, '#f7fee7');
      orbG.addColorStop(0.3, '#bef264');
      orbG.addColorStop(0.75, '#65a30d');
      orbG.addColorStop(1, '#365314');
      ctx.fillStyle = orbG;
      ctx.beginPath();
      ctx.arc(0, -r * 0.08, r * 0.68, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#3f6212';
      ctx.lineWidth = Math.max(1.2, size * 0.03);
      ctx.stroke();

      // 水晶球柔和高光
      ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.beginPath();
      ctx.ellipse(-r * 0.24, -r * 0.34, r * 0.2, r * 0.12, -0.55, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'crystal': {
      // 参考图一：微微倾斜的翠绿金纹方垫 + 紫粉多切面八角大宝石
      ctx.save();
      ctx.rotate(0.14);
      const matG = ctx.createLinearGradient(-r * 0.7, -r * 0.7, r * 0.7, r * 0.7);
      matG.addColorStop(0, '#4ade80');
      matG.addColorStop(1, '#10b981');
      ctx.fillStyle = matG;
      ctx.beginPath();
      ctx.roundRect(-r * 0.74, -r * 0.68, r * 1.48, r * 1.36, r * 0.1);
      ctx.fill();
      ctx.strokeStyle = '#065f46';
      ctx.lineWidth = Math.max(1.2, size * 0.032);
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      // 垫子内框细纹
      ctx.strokeStyle = 'rgba(254, 240, 138, 0.65)';
      ctx.lineWidth = Math.max(1, size * 0.022);
      ctx.strokeRect(-r * 0.6, -r * 0.54, r * 1.2, r * 1.08);
      ctx.restore();

      ctx.shadowColor = 'transparent';
      // 八角切面枚红紫宝石
      const pts = [];
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4 + 0.2;
        pts.push([Math.cos(a) * r * 0.58, Math.sin(a) * r * 0.58]);
      }
      ctx.beginPath();
      pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
      ctx.closePath();
      const gemG = ctx.createLinearGradient(-r * 0.5, -r * 0.5, r * 0.5, r * 0.5);
      gemG.addColorStop(0, '#f5d0fe');
      gemG.addColorStop(0.45, '#d946ef');
      gemG.addColorStop(1, '#86198f');
      ctx.fillStyle = gemG;
      ctx.fill();
      ctx.strokeStyle = '#701a75';
      ctx.lineWidth = Math.max(1.2, size * 0.03);
      ctx.stroke();

      // 顶部内五边形台面与切面棱线
      const inPts = [];
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 5;
        inPts.push([Math.cos(a) * r * 0.3, Math.sin(a) * r * 0.3]);
      }
      ctx.beginPath();
      inPts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
      ctx.closePath();
      ctx.fillStyle = '#e879f9';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.8)';
      ctx.lineWidth = Math.max(1, size * 0.025);
      ctx.stroke();

      inPts.forEach(([px, py], i) => {
        const [ox, oy] = pts[(i * 2) % 8];
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(ox, oy);
        ctx.stroke();
      });
      break;
    }

    case 'umbrella': {
      // 参考图一：向右上倾斜的紫粉青条纹魔术伞 + 左下粉紫弯钩手柄
      ctx.rotate(0.58);
      // 伞柄与弯钩
      ctx.strokeStyle = '#ec4899';
      ctx.lineWidth = Math.max(2.4, size * 0.075);
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.85);
      ctx.lineTo(0, r * 0.58);
      ctx.arc(-r * 0.16, r * 0.58, r * 0.16, 0, Math.PI, false);
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      // 伞顶圆盖（紫+青交替瓣）
      const ribs = 5;
      for (let i = 0; i < ribs; i++) {
        const x1 = -r * 0.82 + (i * r * 1.64) / ribs;
        const x2 = -r * 0.82 + ((i + 1) * r * 1.64) / ribs;
        ctx.beginPath();
        ctx.moveTo(0, -r * 0.72);
        ctx.quadraticCurveTo(x1 * 0.7, -r * 0.35, x1, r * 0.08);
        ctx.quadraticCurveTo((x1 + x2) / 2, -r * 0.02, x2, r * 0.08);
        ctx.quadraticCurveTo(x2 * 0.7, -r * 0.35, 0, -r * 0.72);
        ctx.closePath();
        ctx.fillStyle = i % 2 === 0 ? '#c026d3' : '#22d3ee';
        ctx.fill();
        ctx.strokeStyle = '#581c87';
        ctx.lineWidth = Math.max(1, size * 0.024);
        ctx.stroke();
      }
      // 伞尖金珠
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(0, -r * 0.8, r * 0.09, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'ring': {
      // 参考图一：立体斜放宽银蓝戒圈 + 左上闪亮天蓝切面大钻石
      ctx.rotate(-0.32);
      // 外椭圆戒圈（带宽壁厚感）
      const bandG = ctx.createLinearGradient(-r * 0.7, -r * 0.4, r * 0.7, r * 0.6);
      bandG.addColorStop(0, '#e0f2fe');
      bandG.addColorStop(0.5, '#7dd3fc');
      bandG.addColorStop(1, '#0284c7');
      ctx.fillStyle = bandG;
      ctx.beginPath();
      ctx.ellipse(0, r * 0.14, r * 0.66, r * 0.56, 0, 0, Math.PI * 2);
      ctx.ellipse(-r * 0.05, r * 0.18, r * 0.38, r * 0.32, 0, 0, Math.PI * 2, true);
      ctx.fill('evenodd');
      ctx.strokeStyle = '#0369a1';
      ctx.lineWidth = Math.max(1.2, size * 0.03);
      ctx.stroke();

      ctx.shadowColor = 'transparent';
      // 顶部大蓝钻
      ctx.beginPath();
      ctx.moveTo(-r * 0.34, -r * 0.52);
      ctx.lineTo(r * 0.34, -r * 0.52);
      ctx.lineTo(r * 0.46, -r * 0.3);
      ctx.lineTo(0, -r * 0.1);
      ctx.lineTo(-r * 0.46, -r * 0.3);
      ctx.closePath();
      const diaG = ctx.createLinearGradient(-r * 0.3, -r * 0.55, r * 0.3, -r * 0.15);
      diaG.addColorStop(0, '#ffffff');
      diaG.addColorStop(0.45, '#38bdf8');
      diaG.addColorStop(1, '#0284c7');
      ctx.fillStyle = diaG;
      ctx.fill();
      ctx.strokeStyle = '#075985';
      ctx.stroke();

      // 钻石切面高光
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = Math.max(1, size * 0.022);
      ctx.beginPath();
      ctx.moveTo(-r * 0.44, -r * 0.3);
      ctx.lineTo(r * 0.44, -r * 0.3);
      ctx.stroke();
      break;
    }

    case 'cup': {
      // 参考图一：蓝、黄、绿三只斜纹魔术杯 + 绿杯下方红色魔术小球
      const drawCup = (x, y, rot, c1, c2, stripeCol) => {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot);
        const w = r * 0.66;
        const h = r * 0.78;
        ctx.beginPath();
        ctx.moveTo(-w * 0.36, -h * 0.48);
        ctx.lineTo(w * 0.36, -h * 0.48);
        ctx.lineTo(w * 0.5, h * 0.48);
        ctx.quadraticCurveTo(0, h * 0.58, -w * 0.5, h * 0.48);
        ctx.closePath();
        const g = ctx.createLinearGradient(-w * 0.5, 0, w * 0.5, 0);
        g.addColorStop(0, c1);
        g.addColorStop(1, c2);
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
        ctx.lineWidth = Math.max(1, size * 0.025);
        ctx.stroke();

        // 斜条纹装饰
        ctx.strokeStyle = stripeCol;
        ctx.lineWidth = Math.max(1, size * 0.024);
        ctx.beginPath();
        ctx.moveTo(-w * 0.24, -h * 0.2);
        ctx.lineTo(w * 0.12, h * 0.36);
        ctx.moveTo(w * 0.02, -h * 0.32);
        ctx.lineTo(w * 0.34, h * 0.22);
        ctx.stroke();
        ctx.restore();
      };

      // 后方黄杯
      drawCup(-r * 0.02, -r * 0.18, 0.02, '#fef08a', '#eab308', 'rgba(255,255,255,0.5)');
      ctx.shadowColor = 'transparent';
      // 左侧天蓝杯
      drawCup(-r * 0.42, r * 0.14, 0.08, '#7dd3fc', '#0284c7', 'rgba(255,255,255,0.45)');
      // 右侧翠绿倾倒杯 + 底部小红球
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(r * 0.14, r * 0.64, r * 0.15, 0, Math.PI * 2);
      ctx.fill();
      drawCup(r * 0.36, r * 0.18, 0.34, '#86efac', '#16a34a', 'rgba(255,255,255,0.45)');
      break;
    }
  }

  ctx.restore();
}

function drawStar(ctx, x, y, rad, fill, stroke) {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 === 0 ? rad : rad * 0.45;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const px = x + Math.cos(a) * rr;
    const py = y + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = Math.max(0.8, rad * 0.14);
    ctx.stroke();
  }
  ctx.restore();
}
