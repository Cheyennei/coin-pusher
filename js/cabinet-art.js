import { LAYOUT, drawSymbolIcon } from './config.js';

export function paintShield(ctx, board) {
  ctx.save();
  ctx.translate(LAYOUT.SPIN_W / 2 + 6, LAYOUT.SPIN_H / 2 + 6);
  const sw = LAYOUT.SPIN_W;
  const sh = LAYOUT.SPIN_H;
  const flash = board.spinFlash;

  // 盾牌底部投射阴影
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.beginPath();
  ctx.roundRect(-sw / 2 + 4, -sh / 2 + 5, sw, sh, 16);
  ctx.fill();

  // 经典蓝紫色发光波浪圆角盾牌主体
  ctx.shadowColor = flash > 0.1 ? '#facc15' : '#3b82f6';
  ctx.shadowBlur = 14 + flash * 16;

  const g = ctx.createLinearGradient(0, -sh / 2, 0, sh / 2);
  g.addColorStop(0, flash > 0.1 ? '#fef08a' : '#93c5fd');
  g.addColorStop(0.35, flash > 0.1 ? '#f59e0b' : '#2563eb');
  g.addColorStop(0.75, '#1d4ed8');
  g.addColorStop(1, '#1e1b4b');
  ctx.fillStyle = g;
  ctx.strokeStyle = flash > 0.1 ? '#fef9c3' : '#e0f2fe';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.roundRect(-sw / 2, -sh / 2, sw, sh, 16);
  ctx.fill();
  ctx.stroke();
  ctx.shadowBlur = 0;

  // 盾牌内圈深蓝凹面装饰框
  const innerG = ctx.createLinearGradient(0, -sh / 2 + 4, 0, sh / 2 - 4);
  innerG.addColorStop(0, '#1e3a8a');
  innerG.addColorStop(0.5, '#172554');
  innerG.addColorStop(1, '#0f172a');
  ctx.fillStyle = innerG;
  ctx.strokeStyle = 'rgba(147, 197, 253, 0.55)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.roundRect(-sw / 2 + 6, -sh / 2 + 4.5, sw - 12, sh - 9, 12);
  ctx.fill();
  ctx.stroke();

  // 外圈一圈 12 颗闪烁白/冰蓝 LED 灯珠
  const ledCount = 12;
  for (let i = 0; i < ledCount; i++) {
    const a = (i / ledCount) * Math.PI * 2;
    const lx = Math.cos(a) * (sw * 0.43);
    const ly = Math.sin(a) * (sh * 0.39);
    const on = (Math.floor(board.ledPhase * 8) + i) % 2 === 0;
    ctx.fillStyle = on ? '#ffffff' : '#38bdf8';
    ctx.beginPath();
    ctx.arc(lx, ly, on ? 2.0 : 1.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // 中央金色立体双行字 BONUS / SPIN（与以前样式完全一致）
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = '#090d16';
  ctx.lineWidth = 2.8;

  ctx.font = '900 9.5px "Arial Black", sans-serif';
  ctx.strokeText('BONUS', 0, -5.2);
  ctx.fillStyle = '#fde047';
  ctx.fillText('BONUS', 0, -5.2);

  ctx.font = '900 10.5px "Arial Black", sans-serif';
  ctx.strokeText('SPIN', 0, 6.2);
  ctx.fillStyle = flash > 0.1 ? '#ffffff' : '#fef08a';
  ctx.fillText('SPIN', 0, 6.2);

  ctx.restore();
}

export function paintLanes(ctx, board, pools, stackerCounts) {
  const boardW = LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT;
  const holeW = boardW / 8;

  ctx.fillStyle = 'rgba(10, 36, 24, 0.78)';
  ctx.strokeStyle = '#ca8a04';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(LAYOUT.BOARD_LEFT + 6, LAYOUT.HOLE_Y - 4, boardW - 12, LAYOUT.HOLE_H + 8, 10);
  ctx.fill();
  ctx.stroke();

  for (let i = 0; i < 8; i++) {
    const cx = LAYOUT.BOARD_LEFT + (i + 0.5) * holeW;
    const cy = LAYOUT.HOLE_Y + LAYOUT.HOLE_H / 2;
    const rad = 22;
    const isLit = board.allHolesActive || board.litHoles.has(i);
    const hf = board.holeFlash[i];

    ctx.save();
    if (isLit) {
      const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad * 1.55);
      glow.addColorStop(0, '#ffffff');
      glow.addColorStop(0.45, board.allHolesActive ? 'rgba(74, 222, 128, 0.9)' : 'rgba(96, 165, 250, 0.95)');
      glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, rad * 1.55, 0, Math.PI * 2);
      ctx.fill();
    }

    const bowlG = ctx.createRadialGradient(cx, cy - 3, 2, cx, cy, rad);
    if (isLit) {
      bowlG.addColorStop(0, '#ffffff');
      bowlG.addColorStop(0.65, hf > 0.1 ? '#fef08a' : '#bae6fd');
      bowlG.addColorStop(1, '#2563eb');
    } else {
      bowlG.addColorStop(0, '#1e3a2f');
      bowlG.addColorStop(0.7, '#0f241c');
      bowlG.addColorStop(1, '#06110d');
    }
    ctx.fillStyle = bowlG;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = isLit ? '#e0f2fe' : '#64748b';
    ctx.lineWidth = isLit ? 2.4 : 1.5;
    ctx.stroke();

    ctx.globalAlpha = isLit ? 1.0 : 0.48;
    drawSymbolIcon(ctx, i, cx, cy - 2, 30);
    ctx.globalAlpha = 1.0;

    const badgeText = (board.allHolesActive && stackerCounts)
      ? `${stackerCounts[i]}/6`
      : String(pools[i]);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.beginPath();
    ctx.roundRect(cx - 14, cy + 10.5, 28, 12, 4);
    ctx.fill();
    ctx.fillStyle = isLit ? '#fef08a' : '#94a3b8';
    ctx.font = '800 9.5px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, cx, cy + 17);

    ctx.restore();
  }
}
