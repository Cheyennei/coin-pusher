import { PUSHER_LAYOUT } from './service-layout.js';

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
magicianImage.src = new URL('../assets/magician-reel.webp', import.meta.url).href;

// Prepare the illuminated reel print once, including a soft lift in its darker tones.
const magicianPrint = document.createElement('canvas');
magicianPrint.width = 0;
export const magicianIconReady = magicianImage.decode().then(() => {
  magicianPrint.width = magicianImage.naturalWidth;
  magicianPrint.height = magicianImage.naturalHeight;
  const ctx = magicianPrint.getContext('2d');
  ctx.drawImage(magicianImage, 0, 0);
  const pixels = ctx.getImageData(0, 0, magicianPrint.width, magicianPrint.height);
  const tone = Uint8ClampedArray.from({length: 256}, (_, value) => 255 * (value / 255) ** .71);
  for (let i = 0; i < pixels.data.length; i += 4) {
    for (let channel = i; channel < i + 3; channel++) pixels.data[channel] = tone[pixels.data[channel]];
  }
  ctx.putImageData(pixels, 0, 0);
}).catch(() => { magicianPrint.width = 0; });

const originalDeckDepth = 270;
const LENGTH_SCALE = 1.15; // 游戏机整体长度与雨刷长度统一加长 15%
const deckFront = Math.round(originalDeckDepth * 1.4 * LENGTH_SCALE);
export const CABINET = {
  halfWidth: 401,
  boardTop: Math.round(648 * LENGTH_SCALE) + 28, // 773（为硬币直径 90% 厚度的上层推盘预留充足落币净空与铭牌高度）
  deckFront,
  glassFoot: deckFront + 56, // 491
  intakeSensorHeight: -42,
  outletHeight: -60,
  outletDepth: deckFront + 64, // 499
  trayFront: deckFront + 279,  // 714（硬币槽前后宽度在 86 基础上加宽 150% -> 215！）
  trayHalfWidth: 252,          // 252（硬币槽左右长度在 336 基础上加长 50% -> 504！）
  trayFloor: -176,             // 从操控台顶面(-56)向下深达 120 单位的深邃硬币槽！
  pedestalBottom: -846,        // 下半部总高约 856，与上半舱精确达成真机 1 : 1.04 黄金比例
  seatDepth: 360,              // 座位到机器底座前缘的水平距离
  seatGap: 134,                // 座位碰撞半径（防止人物与凳子重叠）
  // 机台左前方地面上的收币筐：币槽堵住出币口后，把币槽里的币收进这只筐里
  basketHalfW: 140,
  basketOffsetX: -255,
  basketBackZ: 800,
  basketFrontZ: 1130,
  basketFloor: -840,
  basketWall: -710,
};

// 游戏厅房间尺寸：地面、侧墙、后墙、吊顶横幅与漫游可行走范围都由这些值推导
export const HALL = {
  halfWidth: 3450,             // 左右侧墙半宽
  backWallZ: -1150,            // 后墙位置（三连机背后）
  frontWallZ: 5100,            // 前墙位置（漫游区最远端）
  machineZ: PUSHER_LAYOUT.machineZ, // 三连机机柜原点 z
  seatZ: PUSHER_LAYOUT.seatZ,
  ceilingY: 2720,              // 吊顶高度（相对地面）
};
export const POOL_MAX = 100;

// 游戏厅三连机：三台机器左右并排，每台机器正前方各配一个座位
export const MACHINE_COUNT = PUSHER_LAYOUT.count;
export const machineX = index => PUSHER_LAYOUT.x[index];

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

// 小玛丽跑灯盘（严格按参考图三排布：7 列 × 5 行外圈共 20 格，四角为 OUT）
// 顶行(左→右): OUT, 扇子(0), 魔术帽(1), 魔术盒(2), 水晶球(3), 水晶(4), OUT
// 右列(上→下): 伞(5), 戒指(6), 杯子(7)
// 底行(右→左): OUT, 扇子(0), 魔术帽(1), 魔术盒(2), 水晶球(3), 水晶(4), OUT
// 左列(下→上): 伞(5), 戒指(6), 杯子(7)
export const MARY_COLS = 7;
export const MARY_ROWS = 5;
export const MARY_RING = [
  { col: 0, row: 0, type: 'out' },
  { col: 1, row: 0, type: 'symbol', idx: 0 }, // 扇子
  { col: 2, row: 0, type: 'symbol', idx: 1 }, // 魔术帽
  { col: 3, row: 0, type: 'symbol', idx: 2 }, // 魔术盒
  { col: 4, row: 0, type: 'symbol', idx: 3 }, // 水晶球
  { col: 5, row: 0, type: 'symbol', idx: 4 }, // 水晶
  { col: 6, row: 0, type: 'out' },
  { col: 6, row: 1, type: 'symbol', idx: 5 }, // 伞
  { col: 6, row: 2, type: 'symbol', idx: 6 }, // 戒指
  { col: 6, row: 3, type: 'symbol', idx: 7 }, // 杯子
  { col: 6, row: 4, type: 'out' },
  { col: 5, row: 4, type: 'symbol', idx: 0 }, // 扇子
  { col: 4, row: 4, type: 'symbol', idx: 1 }, // 魔术帽
  { col: 3, row: 4, type: 'symbol', idx: 2 }, // 魔术盒
  { col: 2, row: 4, type: 'symbol', idx: 3 }, // 水晶球
  { col: 1, row: 4, type: 'symbol', idx: 4 }, // 水晶
  { col: 0, row: 4, type: 'out' },
  { col: 0, row: 3, type: 'symbol', idx: 5 }, // 伞
  { col: 0, row: 2, type: 'symbol', idx: 6 }, // 戒指
  { col: 0, row: 1, type: 'symbol', idx: 7 }, // 杯子
];

// 竖直钉板坐标：原点在板面左上，整体纵向长度与雨刷长度同步加长 15%
export const LAYOUT = {
  W: 600,

  // 背板与 8 个图案区有效左右边界（总宽 472px，与下方推动盘宽度 100% 一致）
  BOARD_LEFT: 64,
  BOARD_RIGHT: 536,

  // 右上角出币口 + 左右对称漏斗斜轨 → 中央开口下方双摆臂雨刷
  COIN_EXIT_X: 530,
  LEFT_RAMP_OUT_X: 66,
  LEFT_RAMP_OUT_Y: 20,
  LEFT_RAMP_IN_X: 256,
  LEFT_RAMP_IN_Y: 69,
  RIGHT_RAMP_OUT_X: 534,
  RIGHT_RAMP_OUT_Y: 41,
  RIGHT_RAMP_IN_X: 344,
  RIGHT_RAMP_IN_Y: 69,

  // 轨道正下方的双摆臂雨刷（长度加长 15%：42 -> 48.3）
  WIPER_PIVOT_Y: 76,
  WIPER_LEN: 48.3,

  // 雨刷下面一排 8 个钉子
  TOP_8_PEGS_Y: 173,

  // 中央屏幕区（内部完全无钉子！）
  SCREEN_X: 108,
  SCREEN_Y: 198,
  SCREEN_W: 384,
  SCREEN_H: 316,

  // SPIN 上方一排 7 个钉子 Y
  ABOVE_SPIN_7_PEGS_Y: 536,

  // 横向移动的 BONUS-SPIN（外观保持经典蓝紫发光盾牌，内部物理逻辑为过币洞）
  SPIN_Y: 570,
  SPIN_W: 88,
  SPIN_H: 49,

  // 最后一排 8 个钉子 Y（精准对准下方每个图案的正上方中间）
  BELOW_SPIN_8_PEGS_Y: 607,

  // 最下方一排 8 个图案框灯洞
  HOLE_Y: 632,
  HOLE_H: 54,
};

export const FOOD_BOARD_BARS = [144, 248, 352, 456].map(x => ({
  x, top: 329, bottom: 390, radius: 6.5,
}));
export const FOOD_HOLE_DIVIDER_TOP = LAYOUT.HOLE_Y + 10;

// 每列图案中心也是末排钉心。硬币尺寸调小 10%，能动的推盘厚度约为硬币直径的 90%！
const lanePitch = (LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT) / SYMBOLS.length;
export const BOARD_COIN_RADIUS = (lanePitch * 0.8 / 2) * 0.9;
export const COIN_THICKNESS = 4.5;
export const PUSHER_THICKNESS = BOARD_COIN_RADIUS * 2 * 0.9;
export const SPIN_OPENING_RADIUS = LAYOUT.SPIN_W / 2 - BOARD_COIN_RADIUS;
export const WIPER_ARM_WIDTH = 7;
export const WIPER_PIVOT_OFFSET = BOARD_COIN_RADIUS * 2 + WIPER_ARM_WIDTH / 2;
export const WIPER_RADIUS = (WIPER_ARM_WIDTH + 1.5) / 2;
export const WIPER_HUB_RADIUS = 7.8;
export const RAIL_RADIUS = 3.2;
export const GUIDE_RAILS = [
  [LAYOUT.LEFT_RAMP_OUT_X, LAYOUT.LEFT_RAMP_OUT_Y, LAYOUT.LEFT_RAMP_IN_X, LAYOUT.LEFT_RAMP_IN_Y],
  [LAYOUT.RIGHT_RAMP_OUT_X, LAYOUT.RIGHT_RAMP_OUT_Y, LAYOUT.RIGHT_RAMP_IN_X, LAYOUT.RIGHT_RAMP_IN_Y],
];


/**
 * 1:1 还原参考图一的 8 种立体高光图案绘制
 */
export function drawSymbolIcon(ctx, symIdx, cx, cy, size) {
  if (symIdx === MAGICIAN_INDEX) {
    if (magicianPrint.width) {
      const h = size * magicianPrint.height / magicianPrint.width;
      ctx.drawImage(magicianPrint, cx - size/2, cy - h/2, size, h);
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
      // 参考图二：左蓝、后黄、右绿三只竖立条纹魔术杯（干净清晰深色外轮廓）
      const drawCup = (x, y, scale, c1, c2, stripeCol) => {
        ctx.save();
        ctx.translate(x, y);
        const w = r * 0.62 * scale;
        const h = r * 0.84 * scale;
        ctx.beginPath();
        ctx.moveTo(-w * 0.36, -h * 0.48);
        ctx.lineTo(w * 0.36, -h * 0.48);
        ctx.lineTo(w * 0.5, h * 0.46);
        ctx.quadraticCurveTo(0, h * 0.58, -w * 0.5, h * 0.46);
        ctx.closePath();
        const g = ctx.createLinearGradient(-w * 0.5, 0, w * 0.5, 0);
        g.addColorStop(0, c1);
        g.addColorStop(0.45, '#ffffff66');
        g.addColorStop(0.55, c1);
        g.addColorStop(1, c2);
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = '#14181f';
        ctx.lineWidth = Math.max(1.3, size * 0.036);
        ctx.stroke();

        // 杯顶椭圆亮面
        ctx.fillStyle = c1;
        ctx.beginPath();
        ctx.ellipse(0, -h * 0.48, w * 0.36, h * 0.09, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // 斜条纹装饰
        ctx.strokeStyle = stripeCol;
        ctx.lineWidth = Math.max(1, size * 0.024);
        ctx.beginPath();
        ctx.moveTo(-w * 0.24, -h * 0.22);
        ctx.lineTo(w * 0.1, h * 0.36);
        ctx.moveTo(w * 0.02, -h * 0.34);
        ctx.lineTo(w * 0.32, h * 0.22);
        ctx.stroke();
        ctx.restore();
      };

      // 后方黄杯
      drawCup(r * 0.06, -r * 0.16, 0.92, '#fde047', '#ca8a04', 'rgba(255,255,255,0.45)');
      ctx.shadowColor = 'transparent';
      // 左侧天蓝杯
      drawCup(-r * 0.42, r * 0.12, 1.0, '#38bdf8', '#0284c7', 'rgba(255,255,255,0.42)');
      // 右侧翠绿杯
      drawCup(r * 0.4, r * 0.2, 1.04, '#4ade80', '#15803d', 'rgba(255,255,255,0.42)');
      break;
    }
  }

  ctx.restore();
}

/**
 * 构造参考图二同款「四角圆弧内凹切口」古典门票路径（Scalloped / Notched-Corner Ticket）
 */
export function traceNotchedTicketPath(ctx, x, y, w, h, notchR) {
  const r = Math.min(notchR, w * 0.26, h * 0.26);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arc(x + w, y, r, Math.PI, Math.PI * 0.5, true);
  ctx.lineTo(x + w, y + h - r);
  ctx.arc(x + w, y + h, r, -Math.PI * 0.5, Math.PI, true);
  ctx.lineTo(x + r, y + h);
  ctx.arc(x, y + h, r, 0, -Math.PI * 0.5, true);
  ctx.lineTo(x, y + r);
  ctx.arc(x, y, r, Math.PI * 0.5, 0, true);
  ctx.closePath();
}

/**
 * 1:1 还原参考图二的图案外轮廓样式：
 * 四角圆弧内凹切口亮金宽边框 + 棕色凹线 + 一整圈金黄色圆珠点阵内边 + 琥珀棕(或发光)内底
 */
export function drawNotchedTicketPlaque(ctx, x, y, w, h, opts = {}) {
  const {
    lit = false,
    flash = 0,
    allActive = false,
    notchR = Math.min(w, h) * 0.16,
  } = opts;

  ctx.save();

  // 1. 亮灯时的外发光光晕
  if (lit) {
    ctx.shadowColor = allActive ? '#4ade80' : '#fde047';
    ctx.shadowBlur = 10 + flash * 8;
  }

  // 2. 最外层亮黄金立体宽边框（四角圆弧内凹切口）
  const outerG = ctx.createLinearGradient(x, y, x, y + h);
  outerG.addColorStop(0, '#fef08a');
  outerG.addColorStop(0.35, '#facc15');
  outerG.addColorStop(0.75, '#eab308');
  outerG.addColorStop(1, '#a16207');
  traceNotchedTicketPath(ctx, x, y, w, h, notchR);
  ctx.fillStyle = outerG;
  ctx.fill();
  ctx.shadowBlur = 0;

  ctx.strokeStyle = '#713f12';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // 3. 内缩一层暖棕琥珀底心（亮灯时切换为璀璨高亮金/冰蓝背光底）
  const pad = Math.max(3.2, Math.min(w, h) * 0.085);
  const ix = x + pad;
  const iy = y + pad;
  const iw = w - pad * 2;
  const ih = h - pad * 2;
  const inR = Math.max(2, notchR * 0.85);

  const innerG = ctx.createLinearGradient(ix, iy, ix, iy + ih);
  if (lit) {
    innerG.addColorStop(0, '#fffbeb');
    innerG.addColorStop(0.45, flash > 0.1 ? '#fef08a' : (allActive ? '#bbf7d0' : '#bae6fd'));
    innerG.addColorStop(1, allActive ? '#16a34a' : '#0284c7');
  } else {
    innerG.addColorStop(0, '#b46914');
    innerG.addColorStop(0.5, '#9a540e');
    innerG.addColorStop(1, '#783c08');
  }
  traceNotchedTicketPath(ctx, ix, iy, iw, ih, inR);
  ctx.fillStyle = innerG;
  ctx.fill();

  ctx.strokeStyle = '#5c2d06';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 4. 图二标志性细节：沿着内凹切角边框内侧排列一整圈金黄色小圆珠点阵！
  ctx.save();
  ctx.strokeStyle = lit ? '#fef9c3' : '#fde047';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.setLineDash([0.6, 3.3]);
  traceNotchedTicketPath(ctx, ix + 1.6, iy + 1.6, iw - 3.2, ih - 3.2, Math.max(1.5, inR - 1));
  ctx.stroke();
  ctx.restore();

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

export function machineShouldRun(hasPendingPlay, occupied, lastDropAt, now) {
  return hasPendingPlay || (occupied && now - lastDropAt < 60_000);
}
