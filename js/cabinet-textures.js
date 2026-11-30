import * as T from '../vendor/three-0.180.0/three.module.min.js';

export function canvasTexture(width, height, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (paint) paint(ctx, width, height);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return { ctx, texture };
}

export function backPrint() {
  return canvasTexture(512, 720, (ctx, w, h) => {
    const bg = ctx.createRadialGradient(w / 2, 260, 30, w / 2, 320, 520);
    bg.addColorStop(0, '#f2d86c');
    bg.addColorStop(0.55, '#a9a946');
    bg.addColorStop(1, '#555728');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 鲜亮黄绿放射光束
    for (let i = 0; i < 32; i += 2) {
      ctx.fillStyle = 'rgba(217, 249, 157, 0.24)';
      ctx.beginPath();
      ctx.moveTo(w / 2, 260);
      ctx.arc(w / 2, 260, 720, (i * Math.PI) / 16, ((i + 1) * Math.PI) / 16);
      ctx.closePath();
      ctx.fill();
    }

    // 左右上角紫红色天鹅绒舞台帷幕（还原图一内部左上/右上紫红窗帘）
    for (const sign of [-1, 1]) {
      const x0 = sign < 0 ? 0 : w;
      const velvet = ctx.createLinearGradient(x0, 0, x0 - sign * 112, 0);
      for (const [offset, tone] of [[0,'#321527'],[.14,'#793145'],[.23,'#b46873'],
        [.36,'#69263b'],[.49,'#431a32'],[.66,'#a85465'],[.79,'#592338'],[1,'#412033']]) {
        velvet.addColorStop(offset, tone);
      }
      ctx.fillStyle = velvet;
      ctx.beginPath();
      ctx.moveTo(x0, 0);
      ctx.lineTo(x0 - sign * 115, 0);
      ctx.quadraticCurveTo(x0 - sign * 62, 130, x0 - sign * 38, 250);
      ctx.lineTo(x0, 275);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    for (const sign of [-1, 1]) {
      ctx.save();
      ctx.translate(w/2, 194);
      ctx.scale(sign, 1);
      ctx.strokeStyle = '#e7b94c';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(22,-10);
      ctx.bezierCurveTo(72,-34,181,-70,139,-127);
      ctx.bezierCurveTo(110,-160,80,-123,105,-109);
      ctx.bezierCurveTo(123,-101,131,-123,113,-123);
      ctx.stroke();
      ctx.restore();
    }
    const steel = ctx.createLinearGradient(0, 515, 0, h);
    steel.addColorStop(0, '#414344');
    steel.addColorStop(.38, '#666458');
    steel.addColorStop(.59, '#323036');
    steel.addColorStop(1, '#45383a');
    ctx.fillStyle = steel;
    ctx.fillRect(3,515,w-6,h-518);
    // 金色双线装饰框
    ctx.strokeStyle = 'rgba(254, 240, 138, 0.72)';
    ctx.lineWidth = 3;
    ctx.strokeRect(8, 8, w - 16, h - 16);
  }).texture;
}

/**
 * 机顶拱形大皇冠招贴灯箱贴图（1:1 还原图一顶部：拱形绿底 + 中央黄框大屏 + 左紫帽魔术师 + 右兔耳少女）
 */
export const TOPPER = {
  width: 1024, height: 460,
  screenWidth: 500, screenHeight: 500 * 941 / 1672, screenCenterY: 254,
};

export function topperArtTexture() {
  return canvasTexture(TOPPER.width, TOPPER.height, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);

    // 1. 波浪拱形大背板轮廓裁剪
    const traceArch = () => {
      ctx.beginPath();
      ctx.moveTo(88, h - 18);
      ctx.quadraticCurveTo(36, h * 0.58, 92, 135);
      ctx.quadraticCurveTo(185, 72, 315, 74);
      ctx.quadraticCurveTo(w / 2, -12, w - 315, 74);
      ctx.quadraticCurveTo(w - 185, 72, w - 92, 135);
      ctx.quadraticCurveTo(w - 36, h * 0.58, w - 88, h - 18);
      ctx.closePath();
    };

    ctx.save();
    traceArch();

    const bg = ctx.createRadialGradient(w / 2, h * 0.55, 30, w / 2, h * 0.55, 520);
    bg.addColorStop(0, '#6ed348');
    bg.addColorStop(0.55, '#2ea029');
    bg.addColorStop(1, '#16651a');
    ctx.fillStyle = bg;
    ctx.fill();

    ctx.save();
    ctx.clip();
    for (let i = 0; i < 36; i += 2) {
      ctx.fillStyle = 'rgba(236, 252, 203, 0.25)';
      ctx.beginPath();
      ctx.moveTo(w / 2, h * 0.55);
      ctx.arc(w / 2, h * 0.55, 620, (i * Math.PI) / 18, ((i + 1) * Math.PI) / 18);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    traceArch();
    ctx.strokeStyle = '#bbf7d0';
    ctx.lineWidth = 6;
    ctx.stroke();

    // 2. 顶部皇冠处「大魔术师」立体徽标
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 44px "Microsoft YaHei", sans-serif';
    ctx.strokeStyle = '#78350f';
    ctx.lineWidth = 9;
    ctx.strokeText('★ 大魔术师 ★', w / 2, 54);
    ctx.fillStyle = '#fde047';
    ctx.fillText('★ 大魔术师 ★', w / 2, 54);

    // 3. 中央醒目的金黄色灯泡宽边大相框（还原图一顶部中央金黄大框）
    const fw = TOPPER.screenWidth + 40, fh = TOPPER.screenHeight + 44;
    const fx = (w-fw)/2, fy = TOPPER.screenCenterY - fh/2;
    const frameG = ctx.createLinearGradient(fx, fy, fx, fy + fh);
    frameG.addColorStop(0, '#fef08a');
    frameG.addColorStop(0.5, '#facc15');
    frameG.addColorStop(1, '#eab308');
    ctx.fillStyle = frameG;
    ctx.strokeStyle = '#a16207';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(fx, fy, fw, fh, 26);
    ctx.fill();
    ctx.stroke();

    // 黄框一圈灯泡白点
    ctx.fillStyle = '#ffffff';
    for (let x = fx + 22; x <= fx + fw - 22; x += 32) {
      ctx.beginPath();
      ctx.arc(x, fy + 12, 4.5, 0, Math.PI * 2);
      ctx.arc(x, fy + fh - 12, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#34202a';
    ctx.fillRect((w - TOPPER.screenWidth)/2 - 3,
      TOPPER.screenCenterY - TOPPER.screenHeight/2 - 3, TOPPER.screenWidth+6, TOPPER.screenHeight+6);

    ctx.restore();
  }).texture;
}

/**
 * 操控台顶面贴图（还原实拍图：金黄色铆钉细框 + 鲜绿黄绿放射星光控制面板）
 */
export function consoleTopTexture() {
  return canvasTexture(1024, 256, (ctx, w, h) => {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#3ca935');
    bg.addColorStop(0.5, '#4bc240');
    bg.addColorStop(1, '#2b8a26');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 放射黄绿光芒条纹与五角星
    const cx = w * 0.52, cy = h * 0.55;
    for (let i = 0; i < 28; i += 2) {
      ctx.fillStyle = 'rgba(217, 249, 157, 0.28)';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, w * 0.75, (i * Math.PI) / 14, ((i + 1) * Math.PI) / 14);
      ctx.closePath();
      ctx.fill();
    }

    ctx.fillStyle = 'rgba(253, 224, 71, 0.45)';
    ctx.font = 'bold 28px sans-serif';
    for (const [sx, sy] of [[120, 68], [235, 178], [785, 64], [910, 172], [655, 195]]) {
      ctx.fillText('★', sx, sy);
    }

    // 外圈金色双线铆钉装饰框（还原实拍图台面金棕镶边）
    ctx.strokeStyle = '#ca8a04';
    ctx.lineWidth = 10;
    ctx.strokeRect(14, 14, w - 28, h - 28);
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 3;
    ctx.strokeRect(20, 20, w - 40, h - 40);
  }).texture;
}

/**
 * 左上角不锈钢冲压弧盾投币/退币面板贴图（1:1 还原实拍图左上银色金属牌）
 */
export function coinMechTexture() {
  return canvasTexture(256, 300, (ctx, w, h) => {
    // 拉丝银白不锈钢底板
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#f1f5f9');
    g.addColorStop(0.35, '#cbd5e1');
    g.addColorStop(0.65, '#94a3b8');
    g.addColorStop(1, '#cbd5e1');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 5;
    ctx.strokeRect(4, 4, w - 8, h - 8);

    // 四角固定圆头铆钉
    for (const [rx, ry] of [[24, 24], [w - 24, 24], [24, h - 24], [w - 24, h - 24]]) {
      ctx.fillStyle = '#64748b';
      ctx.beginPath();
      ctx.arc(rx, ry, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(rx - 2, ry - 2, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // 实拍图标志性的冲压盾形弧线凹槽
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(w * 0.24, h * 0.26);
    ctx.quadraticCurveTo(w * 0.5, h * 0.12, w * 0.76, h * 0.26);
    ctx.quadraticCurveTo(w * 0.82, h * 0.68, w * 0.5, h * 0.88);
    ctx.quadraticCurveTo(w * 0.18, h * 0.68, w * 0.24, h * 0.26);
    ctx.stroke();

    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // 上部方形检视标与竖向投币口
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(w * 0.43, h * 0.28, w * 0.14, h * 0.08);
    ctx.fillRect(w * 0.48, h * 0.42, w * 0.04, h * 0.14);

    // 下部退币弯月凹坑
    ctx.fillStyle = '#475569';
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.68, w * 0.16, h * 0.1, 0, 0, Math.PI);
    ctx.fill();
  }).texture;
}

/**
 * 黑色圆形扬声器金属蜂窝网罩贴图（还原实拍图银色投币牌正下方的黑圆网孔）
 */
export function speakerGrilleTexture() {
  return canvasTexture(256, 256, (ctx, w) => {
    const r = w / 2;
    ctx.clearRect(0, 0, w, w);
    ctx.fillStyle = '#090c10';
    ctx.beginPath();
    ctx.arc(r, r, r - 4, 0, Math.PI * 2);
    ctx.fill();

    // 细密金属网眼
    ctx.save();
    ctx.beginPath();
    ctx.arc(r, r, r - 18, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#1e242c';
    for (let y = 16; y < w - 16; y += 11) {
      const off = ((y / 11) % 2) * 5.5;
      for (let x = 16; x < w - 16; x += 11) {
        ctx.beginPath();
        ctx.arc(x + off, y, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    ctx.strokeStyle = '#141920';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(r, r, r - 10, 0, Math.PI * 2);
    ctx.stroke();
  }).texture;
}

/**
 * 立式下机柜内嵌大柜门贴图（1:1 还原实拍图下半身：鲜绿烤漆门板 + 横贯双排圆点绿彩带 + 波浪云朵橙金底座 + 5星紫礼帽 + 左右双魔术棒）
 */
export function lowerDoorTexture() {
  return canvasTexture(768, 720, (ctx, w, h) => {
    // 1. 真机同款苹果绿烤漆门板底色（带柔和顶光渐变）
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#3ca834');
    g.addColorStop(0.12, '#47b83d');
    g.addColorStop(0.75, '#3aa432');
    g.addColorStop(1, '#2d8b27');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // 顶部操控台投射在柜门上沿的自然柔和阴影
    const topShade = ctx.createLinearGradient(0, 0, 0, 56);
    topShade.addColorStop(0, 'rgba(0, 28, 6, 0.46)');
    topShade.addColorStop(1, 'rgba(0, 28, 6, 0)');
    ctx.fillStyle = topShade;
    ctx.fillRect(0, 0, w, 56);

    // 2. 底部横贯全门宽度的青绿色双排圆点装饰横带（1:1 还原实拍图底部横条纹！）
    const bandY = h - 148;
    const bandH = 68;
    const bandG = ctx.createLinearGradient(0, bandY, 0, bandY + bandH);
    bandG.addColorStop(0, '#86efac');
    bandG.addColorStop(0.1, '#15803d');
    bandG.addColorStop(0.5, '#166534');
    bandG.addColorStop(0.9, '#15803d');
    bandG.addColorStop(1, '#86efac');
    ctx.fillStyle = bandG;
    ctx.fillRect(0, bandY, w, bandH);

    // 横带中央浅绿分隔细线 + 上下两排均匀嫩绿圆点
    ctx.fillStyle = 'rgba(187, 247, 208, 0.45)';
    ctx.fillRect(0, bandY + bandH / 2 - 2, w, 4);
    ctx.fillStyle = '#86efac';
    for (let dx = 18; dx < w; dx += 24) {
      ctx.beginPath();
      ctx.arc(dx, bandY + 18, 4.5, 0, Math.PI * 2);
      ctx.arc(dx, bandY + bandH - 18, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. 中央波浪云朵形冰蓝白描边 + 橙黄星芒舞台底座（1:1 还原实拍图贴画底座！）
    const cx = w / 2;
    const cy = bandY + 26;

    const traceCloudPlaque = (scaleX, scaleY) => {
      ctx.beginPath();
      const lobes = [
        [0, -68, 86, 32],
        [-115, -46, 78, 30],
        [115, -46, 78, 30],
        [-188, -6, 68, 30],
        [188, -6, 68, 30],
        [-136, 36, 84, 30],
        [136, 36, 84, 30],
        [0, 50, 96, 30],
      ];
      // 先用平滑多瓣闭合曲线勾勒云朵轮廓
      ctx.moveTo(cx - 242 * scaleX, cy);
      ctx.bezierCurveTo(cx - 252 * scaleX, cy - 36 * scaleY, cx - 195 * scaleX, cy - 62 * scaleY, cx - 140 * scaleX, cy - 58 * scaleY);
      ctx.bezierCurveTo(cx - 95 * scaleX, cy - 86 * scaleY, cx + 95 * scaleX, cy - 86 * scaleY, cx + 140 * scaleX, cy - 58 * scaleY);
      ctx.bezierCurveTo(cx + 195 * scaleX, cy - 62 * scaleY, cx + 252 * scaleX, cy - 36 * scaleY, cx + 242 * scaleX, cy);
      ctx.bezierCurveTo(cx + 252 * scaleX, cy + 38 * scaleY, cx + 188 * scaleX, cy + 68 * scaleY, cx + 122 * scaleX, cy + 62 * scaleY);
      ctx.bezierCurveTo(cx + 68 * scaleX, cy + 84 * scaleY, cx - 68 * scaleX, cy + 84 * scaleY, cx - 122 * scaleX, cy + 62 * scaleY);
      ctx.bezierCurveTo(cx - 188 * scaleX, cy + 68 * scaleY, cx - 252 * scaleX, cy + 38 * scaleY, cx - 242 * scaleX, cy);
      ctx.closePath();
      void lobes;
    };

    // 外层淡青白贴纸宽边 + 深红棕内描边
    traceCloudPlaque(1.05, 1.08);
    ctx.fillStyle = '#e0f2fe';
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3.5;
    ctx.stroke();

    traceCloudPlaque(0.98, 0.98);
    const stageG = ctx.createRadialGradient(cx, cy, 15, cx, cy, 235);
    stageG.addColorStop(0, '#fef08a');
    stageG.addColorStop(0.55, '#f97316');
    stageG.addColorStop(1, '#c2410c');
    ctx.fillStyle = stageG;
    ctx.fill();

    // 橙黄舞台底座内的放射光芒与小星星
    ctx.save();
    ctx.clip();
    for (let i = 0; i < 24; i += 2) {
      ctx.fillStyle = 'rgba(254, 240, 138, 0.34)';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, 260, (i * Math.PI) / 12, ((i + 1) * Math.PI) / 12);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
    traceCloudPlaque(0.98, 0.98);
    ctx.strokeStyle = '#7c2d12';
    ctx.lineWidth = 4;
    ctx.stroke();

    // 底座两侧小金星点缀
    const drawStickerStar = (sx, sy, r, col = '#fef08a') => {
      ctx.save();
      ctx.translate(sx, sy);
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const rr = i % 2 === 0 ? r : r * 0.44;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
      ctx.strokeStyle = '#92400e';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    };
    drawStickerStar(cx - 142, cy - 22, 13);
    drawStickerStar(cx + 145, cy - 18, 13);
    drawStickerStar(cx - 98, cy + 28, 10);
    drawStickerStar(cx + 102, cy + 24, 10);

    // 4. 左右两侧斜放的黑杆金头魔术棒（1:1 还原实拍图左下与右下两根魔术棒！）
    const drawMagicWand = (wx, wy, angle, len) => {
      ctx.save();
      ctx.translate(wx, wy);
      ctx.rotate(angle);
      // 投影
      ctx.fillStyle = 'rgba(0,0,0,0.32)';
      ctx.beginPath();
      ctx.roundRect(-len / 2 + 3, -5 + 4, len, 11, 5);
      ctx.fill();
      // 黑色棒身
      const wg = ctx.createLinearGradient(0, -6, 0, 6);
      wg.addColorStop(0, '#475569');
      wg.addColorStop(0.4, '#0f172a');
      wg.addColorStop(1, '#020617');
      ctx.fillStyle = wg;
      ctx.beginPath();
      ctx.roundRect(-len / 2, -5.5, len, 11, 5);
      ctx.fill();
      // 两端金色金属包头
      const tipG = ctx.createLinearGradient(0, -6, 0, 6);
      tipG.addColorStop(0, '#fef08a');
      tipG.addColorStop(0.5, '#eab308');
      tipG.addColorStop(1, '#a16207');
      ctx.fillStyle = tipG;
      ctx.fillRect(-len / 2, -5.5, 24, 11);
      ctx.fillRect(len / 2 - 24, -5.5, 24, 11);
      ctx.restore();
    };
    drawMagicWand(cx - 168, cy + 16, 0.24, 148);
    drawMagicWand(cx + 166, cy + 28, -0.16, 148);

    // 5. 舞台正中央：立体微倾紫罗兰色高顶魔术礼帽 + 多颗金星（1:1 还原实拍图紫礼帽！）
    ctx.save();
    ctx.translate(cx - 6, cy - 18);
    ctx.rotate(0.05);

    // 礼帽投在橙色底座上的阴影
    ctx.fillStyle = 'rgba(69, 10, 10, 0.42)';
    ctx.beginPath();
    ctx.ellipse(4, 38, 92, 24, 0, 0, Math.PI * 2);
    ctx.fill();

    // 深紫立体宽帽檐
    const brimG = ctx.createLinearGradient(-92, 16, 92, 42);
    brimG.addColorStop(0, '#9333ea');
    brimG.addColorStop(0.5, '#6b21a8');
    brimG.addColorStop(1, '#3b0764');
    ctx.fillStyle = brimG;
    ctx.strokeStyle = '#2e1065';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.ellipse(0, 28, 90, 24, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 上大下窄高顶紫帽筒
    const crownG = ctx.createLinearGradient(-68, -75, 68, 25);
    crownG.addColorStop(0, '#c084fc');
    crownG.addColorStop(0.35, '#9333ea');
    crownG.addColorStop(0.8, '#6b21a8');
    crownG.addColorStop(1, '#4c1d95');
    ctx.fillStyle = crownG;
    ctx.beginPath();
    ctx.moveTo(-54, 24);
    ctx.lineTo(-70, -68);
    ctx.quadraticCurveTo(0, -82, 70, -68);
    ctx.lineTo(54, 24);
    ctx.quadraticCurveTo(0, 38, -54, 24);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 帽顶椭圆暗紫面
    ctx.fillStyle = '#7e22ce';
    ctx.beginPath();
    ctx.ellipse(0, -68, 70, 14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 帽根深紫缎带
    ctx.fillStyle = '#4c1d95';
    ctx.beginPath();
    ctx.moveTo(-56, 8);
    ctx.quadraticCurveTo(0, 22, 56, 8);
    ctx.lineTo(54, 24);
    ctx.quadraticCurveTo(0, 38, -54, 24);
    ctx.closePath();
    ctx.fill();

    // 帽身上的金色大小五角星（还原实拍图帽筒金星排布）
    drawStickerStar(-26, -26, 17, '#facc15');
    drawStickerStar(22, -12, 15, '#facc15');
    drawStickerStar(34, -44, 10, '#fde08a');
    drawStickerStar(-44, -4, 9, '#fde08a');

    ctx.restore();
  }).texture;
}

export function studioReflections(renderer) {
  const { texture } = canvasTexture(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#2d3a36';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, 0, w, h / 2);
    for (const [x, width] of [[18, 84], [148, 42], [268, 128], [436, 44]]) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x, 18, width, 96);
    }
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 185, w, 71);
  });
  texture.mapping = T.EquirectangularReflectionMapping;
  const generator = new T.PMREMGenerator(renderer);
  const env = generator.fromEquirectangular(texture);
  generator.dispose();
  texture.dispose();
  return env;
}
