import { FOOD_HOLE_COUNT, FOOD_REWARDS, FOOD_TURN_MS, foodRewardAt } from './food-wheel.js';
import { canvasTexture } from './cabinet-textures.js';
import { paintBurger } from './burger-art.js';

function candy(ctx,x,y,size,angle=0) {
  ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(size/64,size/64);
  ctx.fillStyle='#9573dc';
  ctx.beginPath();ctx.moveTo(-14,0);ctx.lineTo(-32,-13);ctx.lineTo(-32,13);ctx.closePath();ctx.fill();
  ctx.beginPath();ctx.moveTo(14,0);ctx.lineTo(32,-13);ctx.lineTo(32,13);ctx.closePath();ctx.fill();
  ctx.beginPath();ctx.arc(0,0,17,0,Math.PI*2);ctx.fillStyle='#f797ad';ctx.fill();
  ctx.strokeStyle='#fff2d4';ctx.lineWidth=4;ctx.beginPath();ctx.arc(0,0,9,.4,4.9);ctx.stroke();
  ctx.restore();
}

function glazedRing(ctx,x,y,r) {
  ctx.save();ctx.translate(x,y);
  ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);ctx.arc(0,0,r*.42,0,Math.PI*2,true);
  ctx.fillStyle='#f2be64';ctx.fill('evenodd');
  ctx.strokeStyle='#e56a96';ctx.lineWidth=r*.42;ctx.beginPath();ctx.arc(0,0,r*.75,0,Math.PI*2);ctx.stroke();
  for(let i=0;i<9;i++) {
    const a=i*Math.PI*2/9;
    ctx.strokeStyle=['#60dacf','#fff2ac','#f7ccec'][i%3];ctx.lineWidth=3.5;
    ctx.beginPath();ctx.moveTo(Math.cos(a)*r*.66,Math.sin(a)*r*.66);
    ctx.lineTo(Math.cos(a+.18)*r*.84,Math.sin(a+.18)*r*.84);ctx.stroke();
  }
  ctx.restore();
}

let art;
export function foodCabinetArt() {
  if(art) return art;
  const surface=canvasTexture(512,512,(c,w,h)=>{
    const fill=c.createLinearGradient(0,0,w,h);
    fill.addColorStop(0,'#fda0b4');fill.addColorStop(.5,'#fc7d9a');fill.addColorStop(1,'#ffbe96');
    c.fillStyle=fill;c.fillRect(0,0,w,h);
    c.lineWidth=24;c.strokeStyle='#ffe0d38c';
    for(let x=-h;x<w;x+=64) {c.beginPath();c.moveTo(x,0);c.lineTo(x+h,h);c.stroke();}
    for(let i=0;i<14;i++) {
      c.beginPath();c.arc(14+i*36,17+i%3*11,11+i%3*3,0,Math.PI*2);
      c.fillStyle='#f382ab';c.fill();
    }
    candy(c,w*.2,h*.49,w*.32,-.3);
    glazedRing(c,w*.79,h*.39,w*.105);
    paintBurger(c,w*.52,h*.73,w*.26,h*.18);
  }).texture;
  const marquee=canvasTexture(1000,438,(c,w,h)=>{
    c.beginPath();c.moveTo(24,385);c.bezierCurveTo(60,106,160,20,360,41);
    c.quadraticCurveTo(500,-3,646,41);c.bezierCurveTo(840,18,944,110,976,385);
    c.quadraticCurveTo(970,418,926,418);c.lineTo(74,418);c.quadraticCurveTo(31,417,24,385);c.closePath();
    c.save();c.clip();
    const bg=c.createLinearGradient(0,22,0,h);bg.addColorStop(0,'#54316e');bg.addColorStop(.62,'#b34382');bg.addColorStop(1,'#ff8e80');
    c.fillStyle=bg;c.fillRect(0,0,w,h);
    const arcs=['#ffc0a8','#ffdc94','#f7ec95','#8fe5c5','#9cd8f1','#c7a6ed'];
    arcs.forEach((color,i)=>{
      c.beginPath();c.ellipse(w/2,405,431-i*21,309-i*18,0,Math.PI,2*Math.PI);
      c.lineWidth=15;c.strokeStyle=color;c.stroke();
    });
    c.restore();c.strokeStyle='#ffd1a2';c.lineWidth=9;c.stroke();
    candy(c,133,314,160,-.43);glazedRing(c,858,290,71);
    paintBurger(c,510,99,164,115);
    c.textAlign='center';c.lineJoin='round';c.font='900 118px "Microsoft YaHei",sans-serif';
    c.strokeStyle='#371731';c.lineWidth=16;c.strokeText('美食嘉年华',500,274,689);
    c.fillStyle='#fff3af';c.fillText('美食嘉年华',500,274,689);
    c.fillStyle='#451e4b';c.beginPath();c.roundRect(309,315,382,69,24);c.fill();
    c.fillStyle='#ffe0b6';c.font='750 35px "Microsoft YaHei",sans-serif';c.fillText('双工位 · 04 / 05',500,364);
  }).texture;
  art={surface,marquee};
  return art;
}

export function paintFoodSymbol(ctx,index,x,y,size) {
  if(index===7) { paintBurger(ctx,x,y,size*.95,size*.7); return; }
  if(index===6) { glazedRing(ctx,x,y,size*.39); return; }
  if(index===3) { candy(ctx,x,y,size*.98,-.24); return; }
  ctx.save();ctx.translate(x,y);ctx.scale(size/64,size/64);
  ctx.lineWidth=2.6;ctx.strokeStyle='#552b43';ctx.lineJoin='round';
  const shape=(points,color)=>{
    ctx.beginPath();points.forEach(([a,b],i)=>i ? ctx.lineTo(a,b) : ctx.moveTo(a,b));ctx.closePath();
    ctx.fillStyle=color;ctx.fill();ctx.stroke();
  };
  const rounded=(a,b,w,h,r,color)=>{
    ctx.beginPath();ctx.roundRect(a,b,w,h,r);ctx.fillStyle=color;ctx.fill();ctx.stroke();
  };
  switch(index) {
    case 0:
      for(let i=0;i<5;i++) rounded(-15+i*6,-25+(i%2)*4,6,34,2,'#ffda69');
      shape([[-20,-3],[20,-3],[15,22],[-14,22]],'#ed697d');
      break;
    case 1:
      shape([[-21,-6],[21,-6],[14,23],[-14,23]],'#91e1cb');
      for(const [a,b] of [[-11,-9],[0,-20],[12,-9]]) rounded(a-9,b-7,18,14,7,'#ffdd95');
      break;
    case 2:
      rounded(-14,-17,28,42,7,'#7ecfe3');
      rounded(-7,-25,14,11,2,'#f0e4a8');
      rounded(-14,0,28,13,3,'#fa9cc1');
      break;
    case 4:
      shape([[-18,-5],[18,-5],[11,23],[-10,23]],'#ef8355');
      rounded(-22,-14,44,13,5,'#ffc3a7');
      rounded(-14,-22,28,10,6,'#ffc3a7');
      rounded(-5,-27,10,10,5,'#ef666e');
      break;
    case 5:
      shape([[-17,-15],[17,-15],[10,25],[-10,25]],'#ffe2a0');
      rounded(-19,-19,38,9,4,'#bda0dd');
      rounded(2,-29,6,19,2,'#ed7da9');
      break;
    default:
      rounded(-25,14,50,9,4,'#ffe9a3');
      ctx.beginPath();ctx.arc(0,13,23,Math.PI,0);ctx.closePath();ctx.fillStyle='#ffd36e';ctx.fill();ctx.stroke();
      rounded(-5,-17,10,8,3,'#ffe8a7');
  }
  ctx.restore();
}

export function foodBayLabels() {
  const guide=canvasTexture(512,160,(c,w,h)=>{
    c.fillStyle='#fff3c6';c.fillRect(0,0,w,h);
    c.fillStyle='#62354b';c.font='800 22px "Microsoft YaHei",sans-serif';c.textAlign='center';
    c.fillText('落球兑奖 · 以当前洞口为准',w/2,32);
    for(let i=0;i<8;i++) paintFoodSymbol(c,i,42+i*61,86,47);
    c.fillText('30 星发 30 币 · 10 头像开小游戏',w/2,145);
  }).texture;
  const counter=canvasTexture(720,135,(c,w,h)=>{
    const fill=c.createLinearGradient(0,0,w,h);
    fill.addColorStop(0,'#f79e80');fill.addColorStop(.55,'#ef7378');fill.addColorStop(1,'#a5457d');
    c.fillStyle=fill;c.fillRect(0,0,w,h);
    c.strokeStyle='#ffefbf';c.lineWidth=6;c.strokeRect(8,8,w-16,h-16);
    c.fillStyle='#451c40';c.font='900 44px "Microsoft YaHei",sans-serif';
    c.textAlign='center';c.fillText('美食嘉年华',w/2,85);
    paintBurger(c,88,68,82,55);glazedRing(c,w-85,68,36);
  }).texture;
  return {guide,counter};
}

function foodStamp(ctx,kind,x,y,size) {
  if(kind==='burger' || kind==='meal') { paintFoodSymbol(ctx,kind==='burger'?7:4,x,y,size);return; }
  ctx.save();ctx.translate(x,y);ctx.scale(size/52,size/52);
  const oval=(a,b,rx,ry,fill)=>{
    ctx.beginPath();ctx.ellipse(a,b,rx,ry,0,0,Math.PI*2);ctx.fillStyle=fill;ctx.fill();
  };
  if(kind==='star') {
    ctx.beginPath();
    for(let i=0;i<10;i++) {
      const a=-Math.PI/2+i*Math.PI/5,r=i%2?10:23;
      const x=Math.cos(a)*r,y=Math.sin(a)*r;
      if(i) ctx.lineTo(x,y);else ctx.moveTo(x,y);
    }
    ctx.closePath();ctx.fillStyle='#ffe69a';ctx.fill();
    ctx.strokeStyle='#ca853f';ctx.lineWidth=2;ctx.stroke();
  } else if(kind==='face') {
    oval(0,5,17,18,'#f8aa72');
    oval(-12,-12,10,8,'#ecf8e9');oval(0,-18,11,9,'#f8fff6');oval(12,-12,10,8,'#ecf8e9');
    ctx.fillStyle='#e9fbf0';ctx.fillRect(-14,-12,28,10);
    oval(-6,5,2.5,3.5,'#453048');oval(6,5,2.5,3.5,'#453048');
    ctx.beginPath();ctx.arc(0,10,6,.1,Math.PI-.1);ctx.strokeStyle='#9e4d54';ctx.lineWidth=2;ctx.stroke();
  } else if(kind==='ice') {
    ctx.beginPath();ctx.moveTo(-12,2);ctx.lineTo(13,2);ctx.lineTo(0,24);ctx.closePath();ctx.fillStyle='#e3b066';ctx.fill();
    oval(-6,-2,12,9,'#ffc4d2');oval(6,-2,12,9,'#fff2d8');oval(0,-11,13,10,'#98dddc');
  } else {
    oval(0,0,18,18,'#ce8043');oval(0,-2,16,16,'#f6c96b');
    ctx.font='900 22px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle='#93572f';ctx.fillText('¢',0,-1);
  }
  ctx.restore();
}

export function paintFoodHoles(ctx,width,height,food,physical=false) {
  ctx.fillStyle='#392941';ctx.fillRect(0,0,width,height);
  const gap=width/FOOD_HOLE_COUNT,mini=food.free>0||food.inMini>0;
  const iconY=height*(physical ? .32 : .5);
  for(let i=0;i<FOOD_HOLE_COUNT;i++) {
    const x=i*gap,reward=foodRewardAt(food.clock,i,mini);
    ctx.fillStyle=['#856b93','#775471','#758596','#627f8a'][i%4];
    ctx.beginPath();ctx.roundRect(x+2,2,gap-4,height-4,5);ctx.fill();
    foodStamp(ctx,reward.kind,x+gap*(reward.value ? .36 : .5),iconY,height*(physical ? .55 : .76));
    if(reward.value) {
      ctx.fillStyle='#fffce3';ctx.font=`900 ${Math.min(height*.53,22)}px sans-serif`;ctx.textAlign='center';
      ctx.textBaseline='middle';ctx.fillText(reward.value,x+gap*.72,iconY);
    }
    if(physical) {
      ctx.beginPath();ctx.roundRect(x+gap*.12,height*.66,gap*.76,height*.26,5);
      ctx.fillStyle='#11131a';ctx.fill();
      ctx.strokeStyle='#c6ad93';ctx.lineWidth=2;ctx.stroke();
    }
  }
}

const belt={left:50,top:100,width:380,height:279,bend:28};
const beltRight=belt.left+belt.width;
const beltBottom=belt.top+belt.height;
const beltRuns=[
  [belt.left+belt.bend,belt.top,1,0,belt.width-2*belt.bend],
  [beltRight,belt.top+belt.bend,0,1,belt.height-2*belt.bend],
  [beltRight-belt.bend,beltBottom,-1,0,belt.width-2*belt.bend],
  [belt.left,beltBottom-belt.bend,0,-1,belt.height-2*belt.bend],
];
const beltBendLength=belt.bend*Math.PI/2;
const beltLength=beltRuns.reduce((total,run)=>total+run[4]+beltBendLength,0);

function beltPoint(distance) {
  let remaining=((distance%beltLength)+beltLength)%beltLength;
  for(const [x,y,dx,dy,length] of beltRuns) {
    if(remaining<length) return {x:x+dx*remaining,y:y+dy*remaining,nx:-dy,ny:dx};
    remaining-=length;
    if(remaining<beltBendLength) {
      const angle=remaining/belt.bend;
      const sin=Math.sin(angle),cos=Math.cos(angle);
      const along=length+belt.bend*sin;
      const inward=belt.bend*(1-cos);
      return {x:x+dx*along-dy*inward,y:y+dy*along+dx*inward,nx:-dy*cos-dx*sin,ny:dx*cos-dy*sin};
    }
    remaining-=beltBendLength;
  }
  return {x:belt.left+belt.bend,y:belt.top,nx:0,ny:1};
}

function paintConveyor(ctx,food,mini) {
  const travel=food.clock/FOOD_TURN_MS*beltLength/FOOD_REWARDS.length;
  ctx.beginPath();
  ctx.roundRect(belt.left,belt.top,belt.width,belt.height,belt.bend);
  ctx.strokeStyle='#56787d';ctx.lineWidth=53;ctx.stroke();
  ctx.strokeStyle='#080a0d';ctx.lineWidth=48;ctx.stroke();
  ctx.strokeStyle='#1a1c22';ctx.lineWidth=40;ctx.stroke();

  ctx.beginPath();
  for(let i=0;i<120;i++) {
    const {x,y,nx,ny}=beltPoint(i*beltLength/120-travel);
    ctx.moveTo(x-nx*20,y-ny*20);
    ctx.lineTo(x+nx*20,y+ny*20);
  }
  ctx.strokeStyle='#303139';ctx.lineWidth=1;ctx.stroke();

  for(let i=0;i<FOOD_REWARDS.length;i++) {
    const {x,y}=beltPoint(i*beltLength/FOOD_REWARDS.length-travel);
    const reward=foodRewardAt(0,i,mini);
    ctx.beginPath();ctx.arc(x,y+2,22,0,Math.PI*2);ctx.fillStyle='#080a0d';ctx.fill();
    ctx.beginPath();ctx.arc(x,y,21,0,Math.PI*2);ctx.fillStyle='#fbfdfa';ctx.fill();
    ctx.beginPath();ctx.arc(x,y,16,0,Math.PI*2);ctx.fillStyle='#e6ebee';ctx.fill();
    ctx.strokeStyle='#cbd5d9';ctx.lineWidth=1;ctx.stroke();
    foodStamp(ctx,reward.kind,x,y-(reward.value?3:0),33);
    if(reward.value) {
      ctx.fillStyle='#342638';ctx.font='900 12px sans-serif';ctx.textAlign='center';ctx.fillText(reward.value,x,y+12);
    }
  }
}

export function paintFoodWheel(ctx,w,h,food,flash) {
  ctx.save();
  const designHeight=434;
  ctx.scale(w/480,h/designHeight);
  const mini=food.free>0||food.inMini>0;
  const bg=ctx.createLinearGradient(0,0,480,designHeight);
  bg.addColorStop(0,mini?'#663e73':'#183b4e');bg.addColorStop(1,mini?'#ab5074':'#493058');
  ctx.fillStyle=bg;ctx.fillRect(0,0,480,designHeight);
  ctx.strokeStyle='#f0bc7c';ctx.lineWidth=3;
  ctx.beginPath();ctx.roundRect(7,7,466,designHeight-14,13);ctx.stroke();
  ctx.fillStyle='#3b2946';ctx.beginPath();ctx.roundRect(21,16,438,39,7);ctx.fill();
  ctx.font='800 15px "Microsoft YaHei",sans-serif';ctx.textBaseline='middle';ctx.fillStyle='#ffe8bd';
  ctx.textAlign='left';ctx.fillText(`已发球 ${food.balls}`,33,36);
  ctx.textAlign='right';ctx.fillText(`待出 ${food.pending} 币`,445,36);
  ctx.textAlign='center';ctx.font='900 21px "Microsoft YaHei",sans-serif';
  ctx.fillText(mini?'欢乐小厨房':'美食转盘',240,36);

  paintConveyor(ctx,food,mini);
  ctx.save();
  ctx.translate(0,72);
  const pill=(x,w,kind,text)=>{
    ctx.beginPath();ctx.roundRect(x,126,w,29,8);
    ctx.fillStyle='#1f2a3f';ctx.fill();
    foodStamp(ctx,kind,x+19,141,24);
    ctx.fillStyle='#fff1d0';ctx.textAlign='left';ctx.font='900 15px "Microsoft YaHei",sans-serif';ctx.fillText(text,x+37,141);
  };
  pill(131,101,'star',`${food.stars}/30`);
  pill(242,101,'face',`${food.faces}/10`);
  ctx.fillStyle='#fff3d8';ctx.textAlign='center';ctx.font='750 17px "Microsoft YaHei",sans-serif';
  if(mini) ctx.fillText(`免费球 ${food.free} · 美食翻倍`,240,179);
  else if(food.last && flash>0) {
    const hit=food.last;
    ctx.fillText(hit.started?'欢乐小厨房开启':hit.amount?`第 ${hit.hole+1} 洞 · +${hit.amount} 币`:`第 ${hit.hole+1} 洞 · ${hit.kind==='star'?'幸运星':'头像'} +1`,240,179);
  } else ctx.fillText('球进洞即领奖',240,179);
  ctx.restore();
  ctx.restore();
}
