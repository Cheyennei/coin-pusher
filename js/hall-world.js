import { batchDecorations } from './mesh-batching.js';
import * as T from '../vendor/three-0.180.0/three.module.min.js';
import { SERVICE, SCRATCH_TABLES } from './service-layout.js';
import { CABINET, MACHINE_COUNT, machineX, HALL } from './config.js';
import { makeHorseDerbyTable } from './derby-world.js';
import { makeMonsterDropMachine } from './drop-world.js';
import { makePinballMachine } from './pinball-world.js';
import { makeLotteryMachine } from './lottery-world.js';

const MACHINE_XS = Array.from({ length: MACHINE_COUNT }, (_, i) => machineX(i));

const cube = new T.BoxGeometry(1, 1, 1);
const round = new T.CylinderGeometry(1, 1, 1, 16);
const oval = new T.SphereGeometry(.5, 16, 10);
const capsule = new T.CapsuleGeometry(.5, 1, 4, 10);
const mobileOval = new T.SphereGeometry(.5, 10, 7);
const mobileCapsule = new T.CapsuleGeometry(.5, 1, 3, 8);
const materials = new Map();
const lightMaterials = new Map();

function part(parent, geo, color, x,y,z, w,h,d) {
  if (!materials.has(color)) materials.set(color, new T.MeshStandardMaterial({ color, roughness: .65 }));
  const mesh = new T.Mesh(geo, materials.get(color));
  mesh.position.set(x,y,z);
  mesh.scale.set(w,h,d);
  parent.add(mesh);
  return mesh;
}
const box = (parent,...args) => part(parent,cube,...args);
const cylinder = (parent,...args) => part(parent,round,...args);
const ellipsoid = (parent,...args) => part(parent,oval,...args);

function lightStrip(parent, color, x, y, z, w, h, d) {
  const mesh = box(parent, color, x,y,z,w,h,d);
  if (!lightMaterials.has(color)) lightMaterials.set(color, new T.MeshBasicMaterial({color, toneMapped:false}));
  mesh.material = lightMaterials.get(color);
  return mesh;
}

function print(width,height,paint,scale = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  paint(ctx,width,height);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.userData = { canvas };
  return texture;
}

function panel(parent,map,x,y,z,width,height) {
  const mesh = new T.Mesh(new T.PlaneGeometry(width,height), new T.MeshBasicMaterial({map,toneMapped:false}));
  mesh.position.set(x,y,z);
  parent.add(mesh);
  return mesh;
}

function floorTiles() {
  return print(512,512,(c,w,h) => {
    const glaze = c.createLinearGradient(0,0,w,h);
    glaze.addColorStop(0,'#323a46');
    glaze.addColorStop(.48,'#252d39');
    glaze.addColorStop(1,'#252936');
    c.fillStyle=glaze;
    c.fillRect(0,0,w,h);
    let seed=227;
    function random() { seed=(Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; }
    for (let i=0;i<4300;i++) {
      c.fillStyle=i%3 ? '#9daabc13' : '#d0b69c1c';
      const size=.7+random()*2.5;
      c.fillRect(random()*w,random()*h,size,size*.7);
    }
    for (let i=0;i<7;i++) {
      const x=random()*w,y=random()*h;
      c.beginPath();
      c.moveTo(x-82,y+48);
      c.bezierCurveTo(x-40,y-12,x+26,y+27,x+79,y-72);
      c.strokeStyle=i%2===0?'#9da5b931':'#b6acb016';
      c.lineWidth=i%2===0?1.2:3;
      c.stroke();
    }
    c.strokeStyle='#0d101b'; c.lineWidth=5;
    c.strokeRect(0,0,w,h);
    c.strokeStyle='#34364b'; c.lineWidth=1.5;
    c.strokeRect(5,5,w-10,h-10);
  });
}

function runner() {
  return print(512,256,(c,w,h) => {
    const fabric=c.createLinearGradient(0,0,w,0);
    fabric.addColorStop(0,'#261325');
    fabric.addColorStop(.5,'#42213b');
    fabric.addColorStop(1,'#261325');
    c.fillStyle=fabric; c.fillRect(0,0,w,h);
    for(const x of [14,24,w-24,w-14]){
      c.fillStyle=x===14||x===w-14?'#b48358':'#785071';
      c.fillRect(x,0,2,h);
    }
    c.strokeStyle='#9b699044'; c.lineWidth=1.6;
    for(let x=56;x<w-40;x+=50){
      c.beginPath(); c.moveTo(x,0);c.lineTo(x+20,h/2);c.lineTo(x,h);c.lineTo(x-20,h/2);c.closePath();c.stroke();
      c.fillStyle='#d7ac794f'; c.fillRect(x-2,h/2-2,4,4);
    }
  });
}

export function makeAvatar(parent, jacket = 0xb64c39) {
  const bodyPart = (group,...args) => part(group,parent.userData.compact ? mobileOval : oval,...args);
  const padded = (group,...args) => part(group,parent.userData.compact ? mobileCapsule : capsule,...args);
  const root = new T.Group(), hips = new T.Group(), chest = new T.Group(), head = new T.Group();
  parent.add(root);
  root.add(hips);
  hips.add(chest);
  chest.add(head);
  head.position.set(0,382,-9);
  const ivory=0xd9d9cb, ribbing=0x212a38, denim=0x263247, seam=0x40526b;
  const hair=0x261c21, hairGloss=0x3b2930, skin=0xbf8769;
  const jacketParts=[];
  function cloth(group,x,y,z,w,h,d) {
    jacketParts.push(bodyPart(group,jacket,x,y,z,w,h,d));
  }
  bodyPart(hips,denim,0,0,0,219,122,133);
  cloth(chest,0,161,0,278,287,153);
  cloth(chest,0,75,0,231,128,140);
  bodyPart(chest,ribbing,0,36,0,231,37,137);
  bodyPart(chest,ribbing,0,274,-2,135,67,112);
  bodyPart(chest,ivory,0,238,-68,78,84,18);
  bodyPart(chest,skin,0,301,-2,82,112,85);
  box(chest,0x827c6d,0,134,-76,5,144,4);
  box(chest,0xe3c498,4,197,-78,9,21,6);
  for(const sign of [-1,1]){
    const pocket=box(chest,ribbing,sign*66,113,-66,6,52,6);
    pocket.rotation.z=sign*.43;
  }
  bodyPart(chest,ivory,0,188,76,87,13,3);
  bodyPart(chest,ivory,0,168,72,53,8,3);
  bodyPart(head,skin,0,0,-4,154,185,143);
  bodyPart(head,skin,0,-28,-24,132,115,124);
  bodyPart(head,hair,0,26,26,161,143,105);
  const sweep=bodyPart(head,hair,-4,64,-8,168,78,142);
  sweep.rotation.z=-.19;
  bodyPart(head,hairGloss,-22,75,-16,109,38,124).rotation.z=-.22;
  bodyPart(head,hair,49,40,-47,66,71,73).rotation.z=.55;
  for(const sign of [-1,1]){
    bodyPart(head,skin,sign*76,-3,-1,27,46,33);
    bodyPart(head,0xa96557,sign*79,-6,-9,13,25,20);
    bodyPart(head,ivory,sign*34,4,-66,24,13,10);
    bodyPart(head,0x302931,sign*34,4,-71,10,11,6);
    bodyPart(head,hair,sign*33,22,-64,23,6,7).rotation.z=sign*-.1;
  }
  bodyPart(head,skin,0,-16,-72,24,33,22);
  bodyPart(head,0x8f5152,0,-43,-69,34,7,5);
  bodyPart(head,0xe7bd83,81,-19,-10,12,15,13);
  const legs=[], knees=[], arms=[], elbows=[];
  for (const sign of [-1,1]) {
    const leg=new T.Group(), knee=new T.Group(), arm=new T.Group(), elbow=new T.Group();
    hips.add(leg); chest.add(arm); leg.add(knee); arm.add(elbow);
    leg.position.set(sign*56,-15,0);
    knee.position.y=-216;
    arm.position.set(sign*122,252,0);
    elbow.position.y=-116;
    arm.rotation.z=sign*.13;
    padded(leg,denim,0,-105,0,104,113,111);
    padded(knee,denim,0,-99,0,83,109,88);
    bodyPart(knee,seam,0,-54,-38,40,74,11);
    bodyPart(knee,ivory,0,-210,-20,99,38,147);
    bodyPart(knee,0x343c46,0,-194,-22,95,55,147);
    bodyPart(knee,ribbing,0,-222,-20,101,13,145);
    for(let lace=0;lace<3;lace++) box(knee,ivory,0,-174+lace*3,-44+lace*9,38,3,5);
    cloth(arm,0,-52,0,99,155,108);
    cloth(elbow,0,-49,-3,79,124,86);
    bodyPart(elbow,ribbing,0,-105,-4,65,29,71);
    bodyPart(elbow,skin,0,-134,-7,57,60,63);
    bodyPart(elbow,skin,-sign*19,-126,-21,25,37,28);
    legs.push(leg); knees.push(knee); arms.push(arm); elbows.push(elbow);
  }
  const shadow = new T.Mesh(new T.CircleGeometry(145, 20), new T.MeshBasicMaterial({
    color:0x0a0a12, transparent:true, opacity:.35, depthWrite:false,
  }));
  shadow.rotation.x=-Math.PI/2;
  shadow.position.y=9;
  shadow.scale.y=.66;
  root.add(shadow);
  return { root, pickRoot: hips, setJacket(color) {
    if(!materials.has(color)) materials.set(color,new T.MeshStandardMaterial({color,roughness:.65}));
    for(const mesh of jacketParts) mesh.material=materials.get(color);
  }, pose(stride, sit) {
    const step=Math.abs(stride);
    hips.position.y=463-19*sit+step*13;
    chest.rotation.set(.06*step+.17*sit,stride*.07, -.045*stride);
    head.rotation.y=-.09*stride;
    shadow.material.opacity=.34-.16*sit;
    for(let i=0;i<2;i++){
      const swing=(i ? -stride : stride)*(1-sit);
      legs[i].rotation.x=.52*swing+1.48*sit;
      knees[i].rotation.x=-.68*Math.max(0,-swing)-1.48*sit;
      arms[i].rotation.x=-.48*swing+.51*sit;
      elbows[i].rotation.x=.20+.24*step+.72*sit;
    }
  }};
}

function makeStool(parent,x,z) {
  const stool=new T.Group();
  stool.position.set(x,0,z);
  parent.add(stool);
  cylinder(stool,0x272630,0,15,0,128,30,128);
  cylinder(stool,0x96734e,0,32,0,116,9,116);
  cylinder(stool,0x9b9c90,0,196,0,31,340,31);
  const ring=new T.Mesh(new T.TorusGeometry(87,9,8,32),materials.get(0x9b9c90));
  ring.position.y=174;
  ring.rotation.x=Math.PI/2;
  stool.add(ring);
  cylinder(stool,0xc59c57,0,361,0,131,18,131);
  cylinder(stool,0x692b48,0,388,0,134,48,134);
  ellipsoid(stool,0x87445b,0,404,0,267,26,267);
  return stool;
}

/** The bowl, counting head and token animation share the cabinet transform. */
function makeDepositKiosk(parent, station) {
  const group = new T.Group();
  group.position.set(station.x, 0, station.z);
  group.rotation.y = station.yaw;
  group.scale.y = station.heightScale;
  parent.add(group);
  const fixed = new T.Group();
  group.add(fixed);
  const finish = (color, metalness, roughness) => new T.MeshStandardMaterial({color, metalness, roughness});
  const enamel = finish(0x336068, .35, .36);
  const porcelain = finish(0xe0e1d5, .22, .38);
  const steel = finish(0xb6c7c8, .57, .32);
  const rubber = finish(0x253034, .05, .74);
  const darkSteel = finish(0x495659, .34, .45);
  function mesh(parent, geometry, material, x, y, z) {
    const m = new T.Mesh(geometry, material);
    m.position.set(x, y, z);
    parent.add(m);
    return m;
  }
  function block(material, x, y, z, w, h, d) {
    const m = mesh(fixed, cube, material, x, y, z);
    m.scale.set(w, h, d);
    return m;
  }
  // Extruded rounded faces give the folded cabinet edges a highlight in raking light.
  function casing(material, x, y, z, width, height, depth, radius) {
    const s = new T.Shape(), l=-width/2, r=width/2, b=-height/2, t=height/2;
    s.moveTo(l+radius,b); s.lineTo(r-radius,b); s.quadraticCurveTo(r,b,r,b+radius);
    s.lineTo(r,t-radius); s.quadraticCurveTo(r,t,r-radius,t); s.lineTo(l+radius,t);
    s.quadraticCurveTo(l,t,l,t-radius); s.lineTo(l,b+radius); s.quadraticCurveTo(l,b,l+radius,b);
    return mesh(fixed,new T.ExtrudeGeometry(s,{depth, bevelEnabled:true,bevelSize:3,bevelThickness:3,bevelSegments:2,curveSegments:5}),material,x,y,z);
  }

  block(rubber,0,20,0,456,36,267);
  const contact = mesh(fixed,new T.PlaneGeometry(620,440),new T.MeshBasicMaterial({
    map:glowMap(),color:0x08090b,transparent:true,opacity:.55,depthWrite:false,
  }),0,5,0);
  contact.rotation.x=-Math.PI/2;
  casing(enamel,0,267,-145,494,464,291,22);
  casing(rubber,0,252,150,426,377,3,10);
  casing(enamel,0,252,156,417,369,4,8);
  for (const y of [137,155,173,191,209]) {
    block(darkSteel,-92,y,165,115,6,5).rotation.x=-.24;
  }
  for (const y of [116,366]) block(steel,-198,y,166,8,27,8);
  const lock = mesh(fixed,round,steel,164,368,168);
  lock.scale.set(10,4,10); lock.rotation.x=Math.PI/2;
  block(rubber,164,368,171,3,9,2);
  block(rubber,106,317,165,114,34,6);
  block(steel,106,328,174,111,8,18);
  const servicePlate = print(320,120,(c,w,h)=>{
    c.fillStyle='#cdd5d0';c.fillRect(0,0,w,h);
    c.fillStyle='#26373b';c.font='bold 33px "Microsoft YaHei",sans-serif';
    c.fillText('代币清点设备',14,42);
    c.fillRect(14,55,w-28,2);
    c.font='24px monospace';c.fillText('TC / 01',14,94);
    for(let x=164;x<300;x+=6)c.fillRect(x,72,1+(x%5),27);
  });
  panel(fixed,servicePlate,112,124,165,85,32);

  // Elliptical spun steel, folded over the lip. The center stays open down to the rotor.
  const profile = [[109,505],[112,506],[148,525],[183,552],[202,576],[208,582],
    [216,583],[220,578],[217,571],[206,554],[187,527],[165,504],[158,497]];
  const bowlMaterial = steel.clone();
  bowlMaterial.side = T.DoubleSide;
  const bowl = mesh(fixed,new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)),64),bowlMaterial,-30,0,22);
  bowl.scale.z=.64;
  casing(porcelain,0,495,-152,514,32,310,14);
  const drum = new T.Group();
  drum.position.set(-30,512,22);
  drum.scale.z=.64;
  group.add(drum);
  const turntable = new T.Group();
  drum.add(turntable);
  const disc = mesh(turntable,new T.CylinderGeometry(117,117,7,48),darkSteel,0,0,0);
  const rotorFace = print(256,256,(c,w,h)=>{
    c.fillStyle='#667474'; c.fillRect(0,0,w,h);
    c.translate(w/2,h/2);
    for(let i=0;i<12;i++){
      c.rotate(Math.PI/6);
      c.beginPath();c.moveTo(34,-6);c.quadraticCurveTo(75,-21,111,-11);
      c.lineWidth=5;c.strokeStyle='#354244';c.stroke();
    }
    c.fillStyle='#9eacaa';c.beginPath();c.arc(0,0,19,0,Math.PI*2);c.fill();
  });
  const rotor = mesh(disc,new T.CircleGeometry(115,48),new T.MeshStandardMaterial({map:rotorFace,roughness:.52}),0,3.8,0);
  rotor.rotation.x=-Math.PI/2;

  // The short hood covers the sensor and the feed throat at the back of the bowl.
  casing(darkSteel,-29,543,-91,153,63,56,9);
  block(rubber,-29,525,-31,119,21,3);
  block(steel,-29,543,-26,145,7,18);
  casing(porcelain,0,666,-153,492,323,68,29);
  const consoleFace = casing(darkSteel,0,719,-83,451,176,21,16);
  consoleFace.rotation.x=-.09;
  const screen = print(512,320,()=>{});
  const lcd = panel(fixed,screen,-69,718,-52,248,146);
  lcd.rotation.x=-.09;
  const reader = casing(rubber,147,718,-54,99,106,8,12);
  reader.rotation.x=-.09;
  const nfc = print(180,170,(c,w,h)=>{
    c.fillStyle='#263435';c.fillRect(0,0,w,h);
    c.strokeStyle='#c8d7cc';c.lineWidth=5;c.lineCap='round';
    for(const r of [14,27,40]){c.beginPath();c.arc(66,66,r,-.68,.68);c.stroke();}
    c.font='bold 27px "Microsoft YaHei",sans-serif';c.fillStyle='#d9e6de';c.textAlign='center';c.fillText('会员卡',w/2,135);
  });
  panel(fixed,nfc,147,719,-38,88,85).rotation.x=-.09;
  lightStrip(fixed,0x97e9c6,147,765,-42,36,4,3);
  const nameplate = print(640,80,(c,w,h)=>{
    c.fillStyle='#336068';c.fillRect(0,0,w,h);
    c.fillStyle='#f4f0dd';c.font='bold 54px "Microsoft YaHei",sans-serif';c.fillText('自助存币机',22,59);
    c.font='bold 21px sans-serif';c.fillText('TOKEN COUNTER',422,49);
  }, 2);
  panel(fixed,nameplate,0,602,-77,408,50);

  // A small, bounded sample of tokens travels from the lip to the separator.
  const coins = new T.InstancedMesh(new T.CylinderGeometry(8,8,2.2,16),finish(0xd4ae63,.55,.32),24);
  coins.instanceMatrix.setUsage(T.DynamicDrawUsage);
  coins.frustumCulled=false;
  coins.count=0; group.add(coins);
  const pose = new T.Object3D();
  function feed(counted, remaining, fraction) {
    coins.count=Math.min(remaining,coins.instanceMatrix.count);
    for(let i=0;i<coins.count;i++){
      const serial=counted+i;
      const ticksToIntake=i+1-fraction;
      const radius=94+ticksToIntake*(3.8+.3*Math.sin(serial));
      const angle=-Math.PI/2-ticksToIntake*(.36+.08*Math.cos(serial));
      const slope=T.MathUtils.clamp((radius-108)/50,0,1);
      const height=518+Math.max(0,radius-116)*.53+Math.max(0,radius-167)*.32;
      pose.position.set(-30+Math.cos(angle)*radius,height,22+Math.sin(angle)*radius*.64);
      pose.rotation.set(-Math.sin(angle)*.68*slope,0,Math.cos(angle)*.5*slope,'ZXY');
      pose.updateMatrix();coins.setMatrixAt(i,pose.matrix);
    }
    if(coins.count) coins.instanceMatrix.needsUpdate=true;
  }
  batchDecorations(fixed);
  return {group,turntable,screenTex:screen,feed};
}

function arcadeProp(parent,x,z,color,screen,title) {
  const cabinet=new T.Group();
  cabinet.position.set(x,0,z);
  parent.add(cabinet);
  box(cabinet,0x182a34,0,360,40,520,720,490);
  box(cabinet,color,0,750,40,534,70,520);
  box(cabinet,0x242637,0,1024,-25,524,508,343);
  box(cabinet,color,0,1320,-27,546,120,386);
  box(cabinet,0x101927,0,1320,169,474,82,8);
  const marquee=print(320,72,(c,w,h)=>{
    const tint=color.toString(16).padStart(6,'0');
    const gradient=c.createLinearGradient(0,0,w,0);
    gradient.addColorStop(0,'#'+tint); gradient.addColorStop(.5,'#163743');
    gradient.addColorStop(1,'#'+tint);
    c.fillStyle=gradient; c.fillRect(0,0,w,h);
    c.strokeStyle='#fee0a0'; c.lineWidth=2; c.strokeRect(5,5,w-10,h-10);
    c.font='700 34px "Microsoft YaHei",sans-serif';
    c.textAlign='center';c.textBaseline='middle';c.fillStyle='#fff0c5';
    c.fillText(title,w/2,h/2+1);
  }, 2);
  panel(cabinet,marquee,0,1320,174,446,72);
  for (const x of [-233,233]) lightStrip(cabinet,x<0?0x6ab9c5:0xe091ad,x,1009,152,7,301,6);
  box(cabinet,0x111920,0,702,300,408,45,9);
  box(cabinet,0x0d131e,105,431,291,104,138,10);
  box(cabinet,0x77675a,105,452,298,45,10,4);
  box(cabinet,0x71523c,105,405,298,41,20,4);
  for (let i=0;i<5;i++) box(cabinet,0x28353d,-110,469-i*16,291,111,6,5);
  box(cabinet,0x161d28,0,38,40,526,76,478);
  panel(cabinet,screen,0,1040,148,423,335);
  cylinder(cabinet,0xd84e4d,-151,801,208,22,60,22);
  for (const k of [0,1]) cylinder(cabinet,0xffbf59,82+52*k,792,212,18,20,18);
}

function backWallTexture() {
  return print(1536,576,(c,w,h) => {
    const tone=c.createLinearGradient(0,0,0,h);
    tone.addColorStop(0,'#282136');
    tone.addColorStop(.5,'#201a2b');
    tone.addColorStop(1,'#141b29');
    c.fillStyle=tone;c.fillRect(0,0,w,h);
    const bayWidth=250, bayHeight=383;
    for(const [index,x] of [546,768,990].entries()) {
      const glow=c.createRadialGradient(x,412,38,x,414,236);
      glow.addColorStop(0,index===1?'#3f857eaa':'#5c4b7d99');
      glow.addColorStop(1,'#19253a00');
      c.fillStyle=glow;c.fillRect(x-195,175,390,401);
      const y=194;
      for(const margin of [0,8]){
        c.beginPath(); c.roundRect(x-bayWidth/2+margin,y+margin,bayWidth-2*margin,bayHeight-margin, [108,108,0,0]);
        c.strokeStyle=margin?'#655371':'#b08c6499';c.lineWidth=margin?1.3:2.3;c.stroke();
      }
    }
    for(const x of [210,1326]){
      c.save();c.translate(x,310);
      for(let i=0;i<4;i++){
        c.strokeStyle=i===0?'#bd957499':'#75618588';c.lineWidth=1.5;
        c.beginPath();c.moveTo(0,-130+i*24);c.lineTo(118-i*20,0);c.lineTo(0,130-i*24);
        c.lineTo(-118+i*20,0);c.closePath();c.stroke();
      }
      c.fillStyle='#cfac87';c.fillRect(-3,-30,6,60);c.fillRect(-29,-3,58,6);
      c.restore();
    }
    const wan=c.createLinearGradient(0,0,0,162);
    wan.addColorStop(0,'#332538');wan.addColorStop(1,'#190f23');
    c.fillStyle=wan;c.fillRect(0,0,w,162);
    for (let i=0;i<4200;i++) {
      const x=(i*227)%w,y=(i*113)%h;
      c.fillStyle=i%2 ? '#b58aa612' : '#00000021';
      c.fillRect(x,y,1+i%3,1.2);
    }
    for(const y of [14,152,160]){
      c.fillStyle=y===160?'#6c4d55':'#b18b6680';c.fillRect(0,y,w,y===160?4:2);
    }
  });
}

function hallSign() {
  return print(1024,245,(c,w,h) => {
    const fill=c.createLinearGradient(0,0,0,h);
    fill.addColorStop(0,'#20182a');fill.addColorStop(1,'#111624');
    c.fillStyle=fill;c.fillRect(0,0,w,h);
    c.strokeStyle='#92664f';c.lineWidth=3;c.strokeRect(5,5,w-10,h-10);
    c.strokeStyle='#e6ba8250';c.lineWidth=1;c.strokeRect(14,14,w-28,h-28);
    c.textAlign='center';c.textBaseline='middle';
    c.fillStyle='#f4d39b';c.shadowColor='#de954e';c.shadowBlur=17;
    c.font='700 91px "Microsoft YaHei", "Noto Sans CJK SC", sans-serif';
    c.fillText('星光游戏厅',w/2,103);
    c.shadowBlur=0;c.fillStyle='#d1af91';c.font='24px Georgia,serif';
    c.letterSpacing='8px';c.fillText('STARLIGHT ARCADE',w/2,179);
    for(const x of [141,883]){
      c.strokeStyle='#ffd9a5';c.lineWidth=2;
      c.beginPath(); c.moveTo(x,72);c.quadraticCurveTo(x+4,101,x+31,103);
      c.quadraticCurveTo(x+4,108,x,135);c.quadraticCurveTo(x-4,108,x-31,103);
      c.quadraticCurveTo(x-4,101,x,72);c.stroke();
    }
  }, 2);
}

function glowMap() {
  return print(128,128,(ctx,w,h) => {
    const gradient=ctx.createRadialGradient(w/2,h/2,0,w/2,h/2,w/2);
    for (const [at,alpha] of [[0,'bf'],[.28,'80'],[.58,'28'],[1,'00']]) {
      gradient.addColorStop(at,'#ffffff'+alpha);
    }
    ctx.fillStyle=gradient;
    ctx.fillRect(0,0,w,h);
  });
}

function glow(parent, map, color, x, y, z, width, height, opacity, onFloor = false) {
  const mesh=new T.Mesh(new T.PlaneGeometry(width,height),new T.MeshBasicMaterial({
    map,color,opacity,transparent:true,depthWrite:false,blending:T.AdditiveBlending,toneMapped:false,
  }));
  mesh.position.set(x,y,z);
  if (onFloor) mesh.rotation.x=-Math.PI/2;
  parent.add(mesh);
}

function buildScratchCafe(room, obstacles) {
  const brass=0xae825b, frame=0x282d30, upholstery=0x774359;
  const scratchMat=print(640,360,(c,w,h)=>{
    c.fillStyle='#285449';c.fillRect(0,0,w,h);
    c.strokeStyle='#d5b57c';c.lineWidth=5;c.strokeRect(8,8,w-16,h-16);
    c.fillStyle='#f5e4bc';c.textAlign='center';c.font='bold 55px "Microsoft YaHei",sans-serif';
    c.fillText('刮奖区',w/2,83);
    c.strokeStyle='#acc4b1';c.lineWidth=3;c.setLineDash([12,9]);
    c.strokeRect(146,119,348,195);
    c.setLineDash([]);c.font='22px sans-serif';c.fillText('SCRATCH HERE',w/2,345);
  },2);
  for (const station of SCRATCH_TABLES) {
    const table=new T.Group();
    table.position.set(station.x,0,station.z);
    room.add(table);
    cylinder(table,frame,0,22,0,220,38,220);
    cylinder(table,brass,0,41,0,208,9,208);
    cylinder(table,frame,0,375,0,38,665,38);
    cylinder(table,brass,0,719,0,269,20,269);
    cylinder(table,brass,0,738,0,320,24,320);
    cylinder(table,0xddd0bb,0,752,0,314,20,314);
    const mat=panel(table,scratchMat,0,763,0,430,242);
    mat.rotation.x=-Math.PI/2;
    // The chairs face one another across the table, leaving both aisle ends open.
    for (const side of [-1,1]) {
      const chair=new T.Group();
      chair.position.x=side*430;
      chair.rotation.y=-side*Math.PI/2;
      table.add(chair);
      for (const x of [-83,83]) for (const z of [-81,81]) {
        box(chair,frame,x,213,z,18,414,18);
        box(chair,brass,x,11,z,22,16,22);
      }
      box(chair,frame,0,423,0,218,28,214);
      box(chair,upholstery,0,448,0,225,30,218);
      for (const x of [-91,91]) box(chair,frame,x,585,-92,18,312,20);
      box(chair,upholstery,0,628,-99,218,209,33);
      obstacles.push({x:station.x+side*430,z:station.z,w:232,d:225});
    }
    obstacles.push({x:station.x,z:station.z,w:640,d:640});
    batchDecorations(table);
  }
  // A wall-mounted sign identifies the café from the lottery cabinet and central aisle.
  const sign=print(768,192,(c,w,h)=>{
    c.fillStyle='#253e39';c.fillRect(0,0,w,h);
    c.strokeStyle='#be9b68';c.lineWidth=5;c.strokeRect(9,9,w-18,h-18);
    c.fillStyle='#f4dfb4';c.textAlign='center';c.font='bold 76px "Microsoft YaHei",sans-serif';
    c.fillText('彩票刮奖 · 咖啡区',w/2,121);
  },2);
  const centerZ=(SCRATCH_TABLES[0].z+SCRATCH_TABLES[SCRATCH_TABLES.length-1].z)/2;
  panel(room,sign,-HALL.halfWidth+117,1440,centerZ,720,180).rotation.y=Math.PI/2;
}

function buildHallLighting(room, machines, wall, ceiling, floorZ) {
  const decor=new T.Group();
  room.add(decor);
  const brass=0x99765a, dark=0x292333, glass=0xffdeb5, teal=0x76d2c4;
  const glowTexture=glowMap();
  const canopyFront=1130;
  const canopyDepth=canopyFront-wall;
  box(decor,0x2e2637,0,ceiling+30,(wall+canopyFront)/2,HALL.halfWidth*2,58,canopyDepth);
  for (const z of [wall+322,canopyFront-110]) {
    box(decor,0x352839,0,ceiling-55,z,HALL.halfWidth*2,105,128);
    box(decor,brass,0,ceiling-106,z+35,HALL.halfWidth*2-130,8,39);
  }
  for (const x of [-1820,-500,500,1820]) {
    box(decor,0x312638,x,ceiling-49,(wall+canopyFront)/2,52,92,canopyDepth);
  }
  for (const [i,x] of machines.entries()) {
    const accent=i===1 ? 0xc78858 : 0x627ebd;
    glow(room,glowTexture,accent,x,1330,wall+116,1570,2260,.32);
    glow(room,glowTexture,accent,x,9,floorZ,1050,1500,.28,true);
    const bayHalf=470;
    const curve=new T.CatmullRomCurve3([
      new T.Vector3(x-bayHalf,420,wall+126),
      new T.Vector3(x-bayHalf,1740,wall+126),
      new T.Vector3(x-bayHalf*.76,1935,wall+126),
      new T.Vector3(x,2025,wall+126),
      new T.Vector3(x+bayHalf*.76,1935,wall+126),
      new T.Vector3(x+bayHalf,1740,wall+126),
      new T.Vector3(x+bayHalf,420,wall+126),
    ],false,'centripetal');
    const frame=new T.Mesh(new T.TubeGeometry(curve,48,12,6,false),new T.MeshStandardMaterial({
      color:brass,metalness:.65,roughness:.32,
    }));
    room.add(frame);
    const z=310;
    box(decor,dark,x,ceiling-28,z,617,54,90);
    box(decor,dark,x,ceiling-57,z,665,48,156);
    box(decor,brass,x,ceiling-86,z,633,14,132);
    lightStrip(decor,glass,x,ceiling-96,z,553,11,78);
    for (const side of [-1,1]) {
      cylinder(decor,brass,x+side*246,ceiling-130,z,25,86,25);
      cylinder(decor,dark,x+side*246,ceiling-172,z,110,50,110);
      cylinder(decor,glass,x+side*246,ceiling-200,z,75,12,75);
    }
  }
  // Wall sconces frame the cabinets and illuminate the timber panels.
  for (const x of [-3220,-1850,1850,3220]) {
    box(decor,dark,x,1480,wall+125,104,358,35);
    box(decor,brass,x,1480,wall+151,70,274,38);
    lightStrip(decor,glass,x,1480,wall+175,42,208,13);
    for (const offset of [-34,34]) box(decor,brass,x+offset,1480,wall+184,9,224,22);
    glow(room,glowTexture,0xefab64,x,1480,wall+112,750,1080,.23);
  }
  const {counter,deposit,derby,drop,pinball}=SERVICE;
  glow(room,glowTexture,teal,deposit.x+deposit.frontX*194,8,deposit.z+deposit.frontZ*194,1120,1260,.22,true);
  glow(room,glowTexture,0xeeb46d,counter.x+counter.frontX*197,8,counter.z+counter.frontZ*197,1150,1220,.26,true);
  glow(room,glowTexture,0xf5c469,derby.x,8,derby.z,2280,1680,.26,true);
  glow(room,glowTexture,0xff5ca8,drop.x-120,8,drop.z,1380,1380,.25,true);
  glow(room,glowTexture,0xfbbf24,pinball.x-140,8,pinball.z-220,1320,1380,.24,true);
  glow(room,glowTexture,0xbe6489,-2465,8,1720,2170,1730,.13,true);
  batchDecorations(decor);
}

function floorLight() {
  return print(128,128,(c,w,h) => {
    const light=c.createRadialGradient(w/2,h/2,0,w/2,h/2,w/2);
    light.addColorStop(0,'#f6b66d56');light.addColorStop(.36,'#f6b66d23');light.addColorStop(1,'#f6b66d00');
    c.fillStyle=light;c.fillRect(0,0,w,h);
  });
}

function makeServiceCounter(room, station) {
  const desk = new T.Group();
  desk.position.set(station.x, 0, station.z);
  desk.rotation.y = station.yaw;
  desk.scale.y = station.heightScale;
  room.add(desk);
  const walnut=0x674432, darkWood=0x382c29, brass=0xb69a6a, charcoal=0x292f31;
  const metal = (color, metalness, roughness) => new T.MeshStandardMaterial({color,metalness,roughness});
  const graphite=metal(charcoal,.28,.44), steel=metal(0xaab6b6,.57,.32);
  const warmMetal=metal(brass,.44,.38);
  const wood = print(256,256,(c,w,h)=>{
    c.fillStyle='#77523f';c.fillRect(0,0,w,h);
    for(let i=0;i<144;i++){
      const x=(i*67)%w;
      c.beginPath();c.moveTo(x,0);c.bezierCurveTo(x+5,65,x-6,185,x+2,h);
      c.strokeStyle=i%3?'#452f241e':'#c99c7329';c.lineWidth=1+i%3;c.stroke();
    }
  });
  const timber = new T.MeshStandardMaterial({map:wood,roughness:.45});
  const stone = print(384,256,(c,w,h)=>{
    c.fillStyle='#d9cdbb';c.fillRect(0,0,w,h);
    for(let i=1;i<2800;i++){
      const x=(i*173+i%7*43)%w,y=(i*89+Math.floor(i/19)*73)%h;
      c.fillStyle=['#a5907938','#faf5e681','#8a847d43'][i%3];
      c.beginPath();c.moveTo(x,y);c.lineTo(x+1+i%3,y-1);c.lineTo(x+2,y+1+i%2);c.fill();
    }
  });
  const stoneFinish=new T.MeshStandardMaterial({map:stone,roughness:.38});
  function slab(material,x,y,z,w,h,d){
    const part=new T.Mesh(cube,material);part.position.set(x,y,z);part.scale.set(w,h,d);desk.add(part);
    return part;
  }
  // Raised plinth and real opening through the front fascia for the payout module.
  box(desk,darkWood,0,25,-2,603,46,295);
  slab(timber,-148,246,0,337,400,318);
  slab(timber,296,246,0,38,400,318);
  slab(timber,151,88,0,260,87,318);
  slab(timber,151,419,0,260,60,318);
  slab(timber,149,251,-103,261,248,100);
  for(let i=0;i<24;i++){
    const x=-305+i*13.5;
    box(desk,i%3===0?0x946c50:walnut,x,242,161,8,367,10);
  }
  box(desk,brass,0,438,4,639,6,336);
  lightStrip(desk,0xffdb9f,0,447,167,631,4,6);
  slab(stoneFinish,0,464,0,655,29,354);

  const fascia = print(576,160,(c,w,h)=>{
    c.fillStyle='#303f40';c.fillRect(0,0,w,h);c.fillStyle='#f0dab1';
    c.textAlign='center';c.font='bold 74px "Microsoft YaHei",sans-serif';c.fillText('会员服务台',w/2,89);
    c.font='21px sans-serif';c.fillText('M E M B E R   S E R V I C E S',w/2,132);
  }, 2);
  slab(warmMetal,-148,296,170,265,85,8);
  panel(desk,fascia,-148,296,175,258,78);

  // Countertop POS, receipt printer and a frosted brass desk lamp.
  slab(graphite,-132,484,-46,122,8,78);
  slab(steel,-132,529,-57,27,87,24).rotation.x=-.12;
  const terminal=new T.Group();
  terminal.position.set(-132,608,-53);terminal.rotation.x=-.14;desk.add(terminal);
  box(terminal,charcoal,0,0,0,226,136,15);
  const pos = print(480,260,(c,w,h)=>{
    c.fillStyle='#173538';c.fillRect(0,0,w,h);c.fillStyle='#8ac4ab';
    c.fillRect(0,0,9,h);c.font='23px sans-serif';c.fillText('MEMBER SERVICES',29,48);
    c.fillStyle='#fff3d8';c.font='bold 52px "Microsoft YaHei",sans-serif';c.fillText('会员取币',28,132);
    c.strokeStyle='#568781';c.beginPath();c.moveTo(30,160);c.lineTo(448,160);c.stroke();
    c.fillStyle='#c1dccf';c.font='27px "Microsoft YaHei",sans-serif';c.fillText('确认数量后请在下方取币',30,213);
  });
  panel(terminal,pos,0,0,8.4,211,119);
  slab(graphite,76,505,-40,91,51,85);
  slab(steel,76,531,-37,78,3,61);
  box(desk,0x161c1d,76,534,-28,64,3,7);
  box(desk,0xeae4d8,76,545,-30,53,26,2).rotation.x=-.2;
  cylinder(desk,brass,-271,484,-103,25,8,25);
  cylinder(desk,brass,-271,562,-103,4,155,4);
  const shade=ellipsoid(desk,0xffdfae,-271,640,-103,75,68,75);
  shade.material=new T.MeshStandardMaterial({color:0xffe1bb,emissive:0xf3ac6a,emissiveIntensity:.43,roughness:.53});

  // A recessed chute behind the bezel, a sloping slide, and an open catch tray.
  slab(graphite,148,264,78,236,248,13);
  for(const x of [34,262]) slab(steel,x,261,124,12,251,100);
  slab(graphite,148,383,132,235,18,87);
  const label=print(384,80,(c,w,h)=>{
    c.fillStyle='#303b3c';c.fillRect(0,0,w,h);c.fillStyle='#f1dec0';c.textAlign='center';
    c.font='bold 39px "Microsoft YaHei",sans-serif';c.fillText('代币领取口',w/2,54);
  }, 2);
  panel(desk,label,148,355,150,189,37);
  slab(graphite,148,305,94,99,27,13);
  slab(steel,148,320,105,115,6,33);
  slab(steel,148,279,134,89,5,84).rotation.x=.58;
  lightStrip(desk,0xa9e8ca,148,332,111,84,3,5);
  slab(steel,148,196,163,229,9,164).rotation.x=.04;
  slab(steel,148,205,243,230,23,8);
  for(const x of [36,260]) slab(steel,x,210,165,8,28,159);
  for(const x of [43,253]) for(const y of [158,376]){
    const screw=cylinder(desk,0xc0c2b8,x,y,176,4,2,4);
    screw.rotation.x=Math.PI/2;
  }
  batchDecorations(desk);

  const capacity=32;
  const stamp=print(64,64,(c,w,h)=>{
    c.fillStyle='#d5b36d';c.fillRect(0,0,w,h);
    c.strokeStyle='#896b3f';c.lineWidth=3;c.beginPath();c.arc(32,32,27,0,Math.PI*2);c.stroke();
    c.fillStyle='#fae3a6';c.textAlign='center';c.font='bold 36px Georgia';c.fillText('1',32,44);
  });
  const face=new T.MeshStandardMaterial({map:stamp,metalness:.38,roughness:.4});
  const tokens=new T.InstancedMesh(new T.CylinderGeometry(9,9,2.6,24),[metal(0xb39352,.44,.41),face,face],capacity);
  tokens.count=0;tokens.frustumCulled=false;tokens.instanceMatrix.setUsage(T.DynamicDrawUsage);desk.add(tokens);
  const pose=new T.Object3D();
  function showTokens(amount, elapsed, interval){
    const emitted=Math.min(amount,Math.floor(elapsed/interval)+1);
    const visible=Math.min(capacity,emitted);
    tokens.count=visible;
    for(let i=0;i<visible;i++){
      const id=emitted-visible+i, age=elapsed-id*interval;
      const slot=id%capacity, angle=slot*2.39996, radius=Math.sqrt((slot+.5)/capacity);
      const slide=Math.min(1,age/.16), fall=Math.min(1,Math.max(0,(age-.16)/.24));
      const endX=148+Math.cos(angle)*91*radius, endZ=195+Math.sin(angle)*36*radius;
      const lipX=148+Math.cos(angle)*14;
      const bounce=fall===1?Math.max(0,1-(age-.4)/.16):0;
      const restY=201.8-(endZ-163)*.04+(1-radius)*2.6;
      pose.position.set(lipX+(endX-lipX)*fall,304-44*slide-(260-restY)*fall*fall+5*Math.sin(bounce*Math.PI),
        107+57*slide+(endZ-164)*fall);
      pose.rotation.set((1-fall)*.55+bounce*.25,id*2.4,(1-fall)*.25);
      pose.updateMatrix();tokens.setMatrixAt(i,pose.matrix);
    }
    if(visible) tokens.instanceMatrix.needsUpdate=true;
  }
  return {group:desk,showTokens,clear(){tokens.count=0;}};
}

function buildEntrance(room) {
  const {halfWidth, frontWallZ, backWallZ, ceilingY} = HALL;
  const fittings = new T.Group();
  room.add(fittings);
  const ink = 0x262331, bronze = 0xac8258;
  const wallDepth = frontWallZ - backWallZ;
  for (const side of [-1,1]) {
    box(fittings,ink,side*(halfWidth-52),(2160+ceilingY)/2,(frontWallZ+backWallZ)/2,104,ceilingY-2160,wallDepth);
    lightStrip(fittings,0xf1c38b,side*(halfWidth-110),2182,(frontWallZ+backWallZ)/2,7,9,wallDepth);
  }
  box(fittings,ink,0,ceilingY/2,frontWallZ+36,halfWidth*2,ceilingY,70);
  box(fittings,ink,0,ceilingY+32,(frontWallZ+1130)/2,halfWidth*2,64,frontWallZ-1130);
  box(fittings,ink,0,(ceilingY+2400)/2,backWallZ+50,halfWidth*2,ceilingY-2400,100);
  for (let z=1510; z<frontWallZ; z+=680) {
    box(fittings,0x373140,0,ceilingY-18,z,halfWidth*2,44,35);
    for (const x of [-1700,1700]) {
      box(fittings,0x302d38,x,ceilingY-26,z+160,480,50,84);
      lightStrip(fittings,0xffdfad,x,ceilingY-54,z+160,452,6,58);
    }
  }
  const glass=print(256,512,(c,w,h)=>{
    const sky=c.createLinearGradient(0,0,w,h);
    sky.addColorStop(0,'#293a4a'); sky.addColorStop(.53,'#344956'); sky.addColorStop(1,'#162c36');
    c.fillStyle=sky;c.fillRect(0,0,w,h);
    c.fillStyle='#abbcae80';c.fillRect(0,230,w,5);c.fillRect(0,242,w,2);
    c.strokeStyle='#dce1d21a';c.lineWidth=15;
    for(let x=-260;x<430;x+=75){c.beginPath();c.moveTo(x,0);c.lineTo(x+240,h);c.stroke();}
  });
  for(const side of [-1,1]){
    const x=side*182,z=frontWallZ-62;
    box(fittings,bronze,x,595,z,363,1170,32);
    panel(fittings,glass,x,600,z-18,327,1118).rotation.y=Math.PI;
    box(fittings,bronze,side*52,572,z-48,13,185,16);
    for (const y of [499,645]) box(fittings,bronze,side*52,y,z-32,13,12,30);
  }
  const exit=print(320,80,(c,w,h)=>{
    c.fillStyle='#245648';c.fillRect(0,0,w,h);c.fillStyle='#e7f5d7';
    c.textAlign='center';c.font='bold 41px sans-serif';c.fillText('出口  EXIT',w/2,54);
  }, 2);
  panel(fittings,exit,0,1310,frontWallZ-22,280,70).rotation.y=Math.PI;
  // Continue the skirting along the wall on each side of the doorway.
  for(const side of [-1,1]){
    const width=halfWidth-372,x=side*(372+width/2);
    box(fittings,0x26202a,x,159,frontWallZ-22,width,318,42);
    box(fittings,bronze,x,322,frontWallZ-22,width,12,44);
    for (let i=1;i<=6;i++) box(fittings,0x413542,side*(465+i*405),810,frontWallZ-12,12,940,23);
  }
  batchDecorations(fittings);
  return fittings;
}

export function buildHall(scene, floorY, stoolDepth, compact = false) {
  const room=new T.Group();
  room.position.y=floorY;
  room.userData.compact=compact;
  scene.add(room);
  const {halfWidth, backWallZ, frontWallZ, machineZ, ceilingY} = HALL;
  const wallZ=(backWallZ+frontWallZ)/2, depth=frontWallZ-backWallZ;
  const brass=0x9b754f, walnut=0x27212d, border=0x111421;

  const tile=floorTiles();
  tile.wrapS=tile.wrapT=T.RepeatWrapping;
  tile.repeat.set(2*halfWidth/525,depth/525);
  const ground=panel(room,tile,0,2,wallZ,2*halfWidth,depth);
  ground.material=new T.MeshStandardMaterial({map:tile,roughness:.53,metalness:.13});
  ground.receiveShadow=!compact;
  ground.rotation.x=-Math.PI/2;
  const mat=runner();
  mat.wrapT=T.RepeatWrapping;mat.repeat.y=9;
  const aisle=panel(room,mat,0,5,(frontWallZ+stoolDepth+135)/2,2510,frontWallZ-stoolDepth-135);
  aisle.material=new T.MeshStandardMaterial({map:mat,roughness:1});
  aisle.receiveShadow=!compact;
  aisle.rotation.x=-Math.PI/2;

  box(room,walnut,0,1200,backWallZ+50,halfWidth*2,2400,100);
  panel(room,backWallTexture(),0,1235,backWallZ+106,halfWidth*2-114,2350);
  const signZ=backWallZ+176;
  box(room,brass,0,2200,signZ-20,2460,586,75);
  panel(room,hallSign(),0,2200,signZ+19,2400,540);
  for(const sign of [-1,1]){
    const x=sign*(halfWidth-58);
    box(room,walnut,x,1080,wallZ,116,2160,depth);
    box(room,border,x-sign*65,282,wallZ,24,530,depth);
    box(room,brass,x-sign*74,548,wallZ,22,17,depth);
    lightStrip(room,0xffd39f,x-sign*62,1520,wallZ-240,8,10,depth-600);
    for(const z of [-655,1490,3620]){
      box(room,border,x-sign*22,960,z,162,1920,115);
      lightStrip(room,0xa881d1,x-sign*106,1195,z,9,522,29);
    }
  }
  for (const x of [-1270,1270]) {
    box(room,brass,x,6,(frontWallZ+stoolDepth+135)/2,8,5,frontWallZ-stoolDepth-135);
  }
  const entrance=buildEntrance(room);

  const amber=floorLight();
  for(const [i,x] of MACHINE_XS.entries()) {
    const pool=panel(room,amber,x,7,stoolDepth+120,1180,1450);
    pool.material.transparent=true;pool.material.depthWrite=false;
    pool.rotation.x=-Math.PI/2;
    for(const side of [-1,1]){
      const bx=x+side*450;
      box(room,walnut,bx,930,backWallZ+155,66,1860,72);
      lightStrip(room,i===1?0xffd9a1:0x8ba8dc,bx,1050,backWallZ+195,13,1400,12);
    }
  }

  // Include the moving plate at its rear limit and the front control-panel bumpers.
  const machineBack=-106, machineFront=CABINET.trayFront+76;
  const obstacles=MACHINE_XS.map(x=>({x,z:machineZ+(machineBack+machineFront)/2,
    w:(CABINET.halfWidth+11)*2,d:machineFront-machineBack}));
  const propZ=backWallZ+326;
  const screens=[0,1].map(i=>print(160,120,c=>{
    c.fillStyle=i?'#15162e':'#112a36'; c.fillRect(0,0,160,120);
    for(let j=0;j<46;j++){c.fillStyle=j%3?'#47677a':'#c3d7ad';c.fillRect((j*37)%160,(j*71)%120,2,2);}
    for(let j=0;j<3;j++) for(let k=0;k<5;k++){
      c.fillStyle=['#fabc64','#e66b80','#54cdbe'][j];const x=20+k*26,y=18+j*16;
      c.fillRect(x,y,12,6); c.fillRect(x-2,y+3,16,2);c.fillRect(x-2,y+6,2,2);c.fillRect(x+10,y+6,2,2);
    }
  }));
  for(const [i,x] of [-halfWidth+620,halfWidth-620].entries()){
    arcadeProp(room,x,propZ,i%2?0x3f897f:0x823b66,screens[i],['星海舰队','天际巡航'][i]);
    obstacles.push({x,z:propZ+42.25,w:548,d:524.5});
  }

  const fixtureZ=machineZ+280;
  cylinder(room,brass,0,ceilingY-32,fixtureZ,26,138,26);
  for(const [radius,drop] of [[345,188],[255,240]]){
    const ring=new T.Mesh(new T.TorusGeometry(radius,11,6,56),
      new T.MeshBasicMaterial({color:0xffd6aa,toneMapped:false}));
    ring.position.set(0,ceilingY-drop,fixtureZ);
    ring.rotation.x=Math.PI/2;
    room.add(ring);
    for(const i of [0,1,2]){
      const angle=i*2*Math.PI/3;
      cylinder(room,brass,Math.cos(angle)*radius,ceilingY-drop/2,fixtureZ+Math.sin(angle)*radius,3,drop,3);
    }
  }

  const seats=MACHINE_XS.map(x=>makeStool(room,x,stoolDepth));
  const avatar=makeAvatar(room);
  const { deposit, counter, derby, drop: dropStation, pinball: pinballStation } = SERVICE;
  const kiosk=makeDepositKiosk(room,deposit);
  const serviceCounter=makeServiceCounter(room,counter);
  const derbyTable=makeHorseDerbyTable(room,obstacles,derby,compact);
  const dropMachine=makeMonsterDropMachine(room,obstacles,dropStation,compact);
  const pinballMachine=makePinballMachine(room,obstacles,pinballStation,compact);
  const lotteryMachine=makeLotteryMachine(room,obstacles,SERVICE.lottery);
  buildScratchCafe(room,obstacles);
  buildHallLighting(room,MACHINE_XS,backWallZ,ceilingY,stoolDepth+180);
  for (const station of [deposit,counter]) {
    const sin=Math.sin(station.yaw), cos=Math.cos(station.yaw);
    const centerZ=(station.back+station.face)/2;
    obstacles.push({x:station.x+sin*centerZ,z:station.z+cos*centerZ,
      w:Math.abs(cos)*station.width+Math.abs(sin)*station.depth,
      d:Math.abs(sin)*station.width+Math.abs(cos)*station.depth});
  }
  batchDecorations(room);
  return {room,avatar,seats,obstacles,kiosk,serviceCounter,derbyTable,dropMachine,pinballMachine,lotteryMachine,entrance};
}
