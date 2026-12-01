import { drawSymbolIcon, magicianIconReady, MAGICIAN_INDEX, PAYLINES, SYMBOLS } from './config.js?v=ledger1';
import { canvasTexture } from './cabinet-textures.js?v=3d34';

// 3:5 竖版图牌，与机柜左右立柱内宽比例一致
const WIDTH = 420, HEIGHT = 700;
const ink = '#153b59', plum = '#9a304e', gold = '#c59943';

function label(ctx, text, x, y, size, color = ink, align = 'center', weight = 700) {
  ctx.font = `${weight} ${size}px "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function frame(ctx) {
  const paper = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
  paper.addColorStop(0, '#fff8dc');
  paper.addColorStop(.34, '#fffffa');
  paper.addColorStop(1, '#ecf3df');
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  for (const [inset, width, color] of [[2,4,'#40523c'],[8,8,'#ebcc69'],[15,3,'#263d44'],[22,1,gold]]) {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.strokeRect(inset,inset,WIDTH-2*inset,HEIGHT-2*inset);
  }
}

function section(ctx, title, y) {
  ctx.strokeStyle = gold;
  ctx.lineWidth = 1.6;
  for (const [from,to] of [[32,142],[278,388]]) {
    ctx.beginPath();
    ctx.moveTo(from,y);
    ctx.lineTo(to,y);
    ctx.stroke();
  }
  label(ctx,title,210,y,23,plum);
}

const instructions = [
  ['投入代币', '投币后，代币沿上方轨道', '滑入雨刷，再落向钉板。'],
  ['穿过 SPIN', '普通币穿过灯牌启动九宫格，', '三个相同图案连线即中奖。'],
  ['点亮图案', '穿过下方亮灯的通道，', '对应图案的奖池加 1 分。'],
  ['领取代币', '奖励币落到推盘。正面掉币', '经机内计数，从槽上方返还。'],
];

function playPlate(ctx) {
  label(ctx,'玩法说明',210,72,42,plum);
  instructions.forEach(([title,first,second],i) => {
    const y = 138 + 144*i;
    ctx.fillStyle = plum;
    ctx.beginPath();
    ctx.arc(58,y,18,0,Math.PI*2);
    ctx.fill();
    label(ctx,String(i+1),58,y,25,'#fff9de');
    label(ctx,title,90,y,27,ink,'left');
    label(ctx,first,45,y+43,22,ink,'left',550);
    label(ctx,second,45,y+77,22,ink,'left',550);
    if (i < 3) {
      ctx.fillStyle = '#d5cba7';
      ctx.fillRect(44,y+110,332,1.5);
    }
  });
}

function payline(ctx, line, name, x, y, cell) {
  label(ctx,name,x,y,23,line.jp ? '#23609b' : plum);
  for (let i = 0; i < 9; i++) {
    const left = x + ((i%3)-1.5)*cell, top = y+17+Math.floor(i/3)*cell;
    ctx.fillStyle = '#c5ac65';
    ctx.fillRect(left,top,cell,cell);
    ctx.fillStyle = line.indices.includes(i) ? '#f9e6ab' : '#28383b';
    ctx.fillRect(left+1,top+1,cell-2,cell-2);
    if (line.indices.includes(i)) drawSymbolIcon(ctx,MAGICIAN_INDEX,left+cell/2,top+cell/2,cell-.8);
  }
}

function rewardPlate(ctx) {
  label(ctx,'奖励图解',210,54,32,plum);
  section(ctx,'连线奖',101);
  SYMBOLS.forEach((_,i) => {
    const x = 68+(i%4)*94, y = 140+Math.floor(i/4)*35;
    for (let j = -1; j <= 1; j++) drawSymbolIcon(ctx,i,x+j*20,y,24);
  });
  label(ctx,'同图案三连　横线 ×1　斜线 ×2',210,211,19);
  section(ctx,'魔术师斜线',251);
  for (const line of PAYLINES.filter(line => line.miniGame)) {
    const mary = line.miniGame === 'mary';
    payline(ctx,line,mary ? '小玛丽' : '叠叠乐',mary ? 119 : 301,286,27);
  }
  section(ctx,'魔术师横线',413);
  const jackpots = PAYLINES.filter(line => line.jp).sort((a,b) => a.jp.localeCompare(b.jp));
  jackpots.forEach((line,i) => payline(ctx,line,line.jp,88+i*122,449,25));
  section(ctx,'全盘奖',568);
  SYMBOLS.forEach((_,i) => {
    const x = 55+(i%4)*94, y = 602+Math.floor(i/4)*29;
    label(ctx,'ALL',x,y,14,plum);
    drawSymbolIcon(ctx,i,x+32,y,24);
  });
  label(ctx,'九格同图案，另获 ALL 奖池',210,662,19);
}

export function rulePlate(isReward) {
  const { ctx, texture } = canvasTexture(WIDTH*2, HEIGHT*2);
  ctx.scale(2,2);
  function paint() {
    frame(ctx);
    if (isReward) rewardPlate(ctx);
    else playPlate(ctx);
    texture.needsUpdate = true;
  }
  paint();
  if (isReward) magicianIconReady.then(paint);
  texture.anisotropy = 4;
  return texture;
}
