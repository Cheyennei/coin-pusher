import * as T from '../vendor/three-0.180.0/three.module.min.js';
import { canvasTexture } from './cabinet-textures.js';
import { STACK_FALL_MS, STACK_RADII, stackX } from './stack-game.js';

import { paintBurger } from './burger-art.js';

export function paintStack(ctx,round,now) {
  const w=500, h=560, center=w/2, base=517, squeeze=.7;
  const gradient=ctx.createLinearGradient(0,0,0,h);
  gradient.addColorStop(0,'#0f2935'); gradient.addColorStop(1,'#101920');
  ctx.fillStyle=gradient;
  ctx.fillRect(0,0,w,h);
  ctx.strokeStyle='#32525a';
  ctx.lineWidth=1;
  for(let x=22;x<w;x+=28) {ctx.beginPath();ctx.moveTo(x,23);ctx.lineTo(x,520);ctx.stroke();}
  for(let y=23;y<520;y+=28) {ctx.beginPath();ctx.moveTo(22,y);ctx.lineTo(w-22,y);ctx.stroke();}
  ctx.fillStyle='#365856'; ctx.fillRect(center-75,base,150,13);
  ctx.fillStyle='#65d5bd'; ctx.fillRect(center-75,base,150,3);

  const burger=(x,y,r,index)=>paintBurger(ctx,center+x,y,2*r,2*r*squeeze,index);

  const fall=round?.lastDrop;
  const t=fall ? Math.max(0,(now-fall.at)/STACK_FALL_MS) : Infinity;
  const falling=t<1;
  const blocks=round?.blocks ?? [];
  let y=base;
  for(let i=0;i<blocks.length;i++) {
    if(falling && fall.landed && i===fall.level) break;
    const {x,r}=blocks[i];
    burger(x,y-r*squeeze,r,i);
    y-=2*r*squeeze;
  }
  const active=round && !round.finished;
  if(active || falling) {
    const r=falling ? fall.r : STACK_RADII[blocks.length];
    const x=falling ? fall.x : stackX(round,now);
    const start=Math.min(78,y-r*squeeze-27);
    const end=y-r*squeeze;
    if(!falling) {
      ctx.setLineDash([4,5]);ctx.strokeStyle='#a6e9e699';ctx.lineWidth=1;
      ctx.beginPath();ctx.moveTo(center+x,start+r*squeeze+4);ctx.lineTo(center+x,y);ctx.stroke();
      ctx.setLineDash([]);
    }
    burger(x,falling ? start+(end-start)*t*t : start,r,falling ? fall.level : blocks.length);
  } else if (fall && !fall.landed && t<1.65) {
    const drift=Math.sign(fall.x-(blocks.at(-1)?.x ?? 0)) || 1;
    const u=t-1;
    ctx.save();ctx.globalAlpha=Math.max(0,1-u/0.65);
    burger(fall.x+drift*u*120,y-fall.r*squeeze+120*u*u,fall.r,fall.level);
    ctx.restore();
  }
  if (!round) {
    ctx.font='900 34px "Microsoft YaHei",sans-serif';
    ctx.textAlign='center';ctx.fillStyle='#d1f6db';
    ctx.fillText('汉堡叠叠乐',center,142);
    burger(-91,295,44,0);burger(0,265,39,1);burger(91,309,31,2);
  }
}

export function makeStackMachine(room,obstacles,station) {
  const group=new T.Group();
  group.position.set(station.x,0,station.z);
  group.rotation.y=Math.PI/2;
  room.add(group);
  const cube=new T.BoxGeometry();
  const finish=color=>new T.MeshStandardMaterial({color,roughness:.45,metalness:.22});
  const dark=finish(0x3b2837), panel=finish(0xa34854), edge=finish(0xcdad73);
  const glass=new T.MeshBasicMaterial({color:0x091c23});
  const lamp=new T.MeshBasicMaterial({color:0xffb662});
  const block=(mat,x,y,z,w,h,d)=>{
    const m=new T.Mesh(cube,mat);m.position.set(x,y,z);m.scale.set(w,h,d);group.add(m);return m;
  };
  block(dark,0,865,0,780,1730,390);
  block(panel,0,386,205,789,620,63);
  block(edge,0,1140,205,661,844,30);
  block(glass,0,1140,223,637,824,11);
  for(const x of [-368,368]) block(lamp,x,1129,237,6,828,9);
  block(dark,0,683,298,730,94,224);
  block(edge,0,636,386,726,22,31);
  block(panel,0,1643,228,723,144,69);
  const art=canvasTexture(500,560,(c)=>paintStack(c,null,0)).texture;
  const face=new T.Mesh(new T.PlaneGeometry(618,790),new T.MeshBasicMaterial({map:art,toneMapped:false}));
  face.position.set(0,1140,230);group.add(face);
  const title=canvasTexture(1024,186,(c,w,h)=>{
    c.fillStyle='#164953';c.fillRect(0,0,w,h);
    c.fillStyle='#dcf4c8';c.font='900 91px "Microsoft YaHei",sans-serif';c.textAlign='center';
    c.fillText('汉堡叠叠乐',w/2,125);
  }).texture;
  const marquee=new T.Mesh(new T.PlaneGeometry(690,125),new T.MeshBasicMaterial({map:title,toneMapped:false}));
  marquee.position.set(0,1643,264);group.add(marquee);
  const button=new T.Mesh(new T.CylinderGeometry(45,49,18,24),finish(0xf2b931));
  button.position.set(104,738,330);group.add(button);
  obstacles.push({x:station.x+105,z:station.z,w:620,d:790});
  return group;
}
