import { LAYOUT, drawSymbolIcon } from './config.js';

// The die-cut backing and the screen print share the same normalized outline.
export function shieldOutline(path, width, height, up = 1) {
  const x = width / 2, y = up * height / 2;
  path.moveTo(0, -0.98*y);
  path.bezierCurveTo(0.43*x,-0.98*y,0.54*x,-0.78*y,0.73*x,-0.86*y);
  path.bezierCurveTo(1.04*x,-0.93*y,1.04*x,-0.49*y,0.92*x,-0.12*y);
  path.lineTo(0.74*x,0.52*y);
  path.quadraticCurveTo(0.69*x,0.68*y,0.49*x,0.67*y);
  path.quadraticCurveTo(0.20*x,0.93*y,0,0.99*y);
  path.quadraticCurveTo(-0.20*x,0.93*y,-0.49*x,0.67*y);
  path.quadraticCurveTo(-0.69*x,0.68*y,-0.74*x,0.52*y);
  path.lineTo(-0.92*x,-0.12*y);
  path.bezierCurveTo(-1.04*x,-0.49*y,-1.04*x,-0.93*y,-0.73*x,-0.86*y);
  path.bezierCurveTo(-0.54*x,-0.78*y,-0.43*x,-0.98*y,0,-0.98*y);
  path.closePath();
}

export function paintShield(ctx, board) {
  const w = LAYOUT.SPIN_W, h = LAYOUT.SPIN_H;
  ctx.save();
  ctx.translate(w/2 + 6, h/2 + 6);
  ctx.beginPath();
  shieldOutline(ctx, w, h);
  ctx.fillStyle = '#f8c446';
  ctx.fill();
  ctx.strokeStyle = '#255185';
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.save();
  ctx.clip();
  for (let i = 0; i < 20; i++) {
    const a = i * Math.PI / 10;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, w, a, a + Math.PI / 20);
    ctx.fillStyle = '#e97937';
    ctx.fill();
  }
  ctx.restore();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.font = '1000 14px "Arial Black", sans-serif';
  for (const [word, y] of [['BONUS', -7], ['SPIN', 7]]) {
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = '#3b2c51';
    ctx.strokeText(word, 0, y + 0.7);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#fff3cf';
    ctx.strokeText(word, 0, y);
    ctx.fillStyle = '#224483';
    ctx.fillText(word, 0, y);
  }
  const sockets = [[0,-0.83],[.30,-.81],[.59,-.73],[.82,-.7],[.90,-.37],
    [.84,0],[.73,.35],[.58,.53],[.35,.66],[.16,.80]];
  const glow = board.spinFlash > 0 || Math.sin(board.ledPhase * 8) > -.45;
  for (const sign of [-1,1]) {
    for (const [x,y] of sockets) {
      if (x === 0 && sign < 0) continue;
      ctx.beginPath();
      ctx.shadowColor = '#008cff';
      ctx.shadowBlur = glow ? 5 : 0;
      ctx.fillStyle = glow ? '#e5ffff' : '#376aa3';
      ctx.arc(sign*x*w/2,y*h/2,2.05,0,Math.PI*2);
      ctx.fill();
    }
  }
  ctx.restore();
}

export function paintLanes(ctx, board, drawIcon=drawSymbolIcon) {
  const boardW = LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT;
  const holeW = boardW / 8;

  ctx.fillStyle = '#3d353b';
  ctx.fillRect(LAYOUT.BOARD_LEFT, LAYOUT.HOLE_Y - 4, boardW, LAYOUT.HOLE_H + 8);

  for (let i = 0; i < 8; i++) {
    const tx = LAYOUT.BOARD_LEFT + i * holeW + 1.8;
    const ty = LAYOUT.HOLE_Y - 1;
    const tw = holeW - 3.6;
    const th = LAYOUT.HOLE_H + 2;
    const cx = tx + tw / 2;
    const cy = ty + th / 2;
    const isLit = board.allHolesActive || board.litHoles.has(i);
    const isOutDanger = board.outPhase !== 'paused' && !board.allHolesActive && isLit && board.outDangerHoles?.has(i);
    const isDoubleSame = !board.allHolesActive && board.litSlots?.[0] === i && board.litSlots?.[1] === i;
    const hf = board.holeFlash[i];

    ctx.save();
    const r = Math.min(tw, th) * 0.46;
    const lens = ctx.createRadialGradient(cx - r * .28, cy - r * .32, 0, cx, cy, r);
    if (isOutDanger) {
      lens.addColorStop(0, '#ffe4e6');
      lens.addColorStop(0.65, board.outPhase === 'warning' ? '#ffd32a' : '#fb7185');
      lens.addColorStop(1, board.outPhase === 'warning' ? '#a35c00' : '#be123c');
    } else {
      lens.addColorStop(0, isLit ? '#fff9ce' : '#767580');
      lens.addColorStop(.72, isLit ? (isDoubleSame ? '#fef08a' : '#ffdf81') : '#54515c');
      lens.addColorStop(1, isLit ? '#e4633e' : '#5d3239');
    }
    ctx.fillStyle = lens;
    ctx.shadowColor = isOutDanger ? '#f43f5e' : '#ffb84e';
    ctx.shadowBlur = isLit ? (isDoubleSame ? 9 : 6) + hf * 5 : 0;
    ctx.lineWidth = isOutDanger ? 3.2 : (isDoubleSame ? 3.2 : 2.6);
    ctx.strokeStyle = isOutDanger ? '#fef08a' : (isDoubleSame ? '#fffbeb' : '#65303a');
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.globalAlpha = isLit ? 1 : .65;
    drawIcon(ctx, i, cx, cy + 1, Math.min(tw, th) * 0.72);

    ctx.restore();
  }
}
