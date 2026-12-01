import * as T from '../vendor/three-0.180.0/three.module.min.js';
import { SERVICE } from './service-layout.js?v=wallet1';
import { MACHINE_COUNT, machineX, HALL } from './config.js?v=ledger1';

const MACHINE_XS = Array.from({ length: MACHINE_COUNT }, (_, i) => machineX(i));

const cube = new T.BoxGeometry(1, 1, 1);
const round = new T.CylinderGeometry(1, 1, 1, 16);
const oval = new T.SphereGeometry(.5, 16, 10);
const capsule = new T.CapsuleGeometry(.5, 1, 4, 10);
const mobileOval = new T.SphereGeometry(.5, 10, 7);
const mobileCapsule = new T.CapsuleGeometry(.5, 1, 3, 8);
const materials = new Map();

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
  mesh.material = new T.MeshBasicMaterial({color, toneMapped:false});
  return mesh;
}

function print(width,height,paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'),width,height);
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
  return print(384,384,(c,w,h) => {
    const glaze = c.createLinearGradient(0,0,w,h);
    glaze.addColorStop(0,'#24283a');
    glaze.addColorStop(.55,'#171a29');
    glaze.addColorStop(1,'#202638');
    c.fillStyle=glaze;
    c.fillRect(0,0,w,h);
    for(let i=0;i<155;i++){
      c.fillStyle=i%3 ? '#8c9bbc0e' : '#c4a99513';
      c.fillRect(i*93%w,i*57%h,3+i%8,1);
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

/** 存币机：矮柜台 + 旋转数币转盘 + 顶部显示屏（屏幕贴图由 hall.js 每帧重绘） */
function makeDepositKiosk(parent, x, z, reach) {
  const kiosk = new T.Group();
  kiosk.position.set(x, 0, z);
  parent.add(kiosk);

  const navy = 0x1d3348, brass = 0xc1975e;
  // 柜台主体与台面
  box(kiosk, navy, 0, 330, 0, 520, 660, 300);
  box(kiosk, brass, 0, 672, 0, 548, 24, 326);
  box(kiosk, 0x2b4a63, 0, 360, 156, 470, 560, 12);
  // 台面前沿斜面 + 中央投币漏斗
  const lip = box(kiosk, 0x14232f, 0, 646, 178, 430, 52, 60);
  lip.rotation.x = -0.5;
  const funnel = new T.Mesh(new T.CylinderGeometry(46, 34, 16, 24), new T.MeshStandardMaterial({ color: 0x0b1014, metalness: .5, roughness: .45 }));
  funnel.position.set(0, 690, 120);
  funnel.castShadow = true;
  kiosk.add(funnel);
  const funnelRim = new T.Mesh(new T.TorusGeometry(46, 4, 8, 28), materials.get(0xc1975e));
  funnelRim.position.set(0, 698, 120);
  funnelRim.rotation.x = Math.PI / 2;
  kiosk.add(funnelRim);

  // 旋转数币转盘（黄铜大圆盘，绕 Y 轴缓慢旋转）
  const turntable = new T.Group();
  turntable.position.set(0, 688, -10);
  kiosk.add(turntable);
  const disc = new T.Mesh(new T.CylinderGeometry(178, 178, 14, 40), materials.get(0xb08b4a));
  disc.castShadow = true;
  turntable.add(disc);
  const discTop = new T.Mesh(new T.CylinderGeometry(160, 160, 3, 40), materials.get(0xd9b66c));
  discTop.position.y = 8;
  turntable.add(discTop);
  for (let i = 0; i < 10; i++) {
    const a = i * Math.PI / 5;
    const pin = cylinder(turntable, 0xf3e2b6, Math.cos(a) * 124, 14, Math.sin(a) * 124, 13, 20, 13);
    pin.castShadow = true;
  }
  cylinder(turntable, 0x7c5f2e, 0, 14, 0, 44, 12, 44);

  // 背部立屏（底边紧贴台面后沿，不留缝）
  box(kiosk, 0x14232f, 0, 900, -128, 470, 470, 56);
  const screen = print(512, 320, (c, w, h) => {
    c.fillStyle = '#08151c'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#7dd3fc'; c.font = 'bold 34px "Microsoft YaHei", sans-serif';
    c.textAlign = 'center'; c.fillText('COIN DEPOSIT', w / 2, 54);
  });
  panel(kiosk, screen, 0, 900, -98, 430, 410);
  // 顶部招贴灯箱
  box(kiosk, brass, 0, 1150, -120, 500, 70, 70);
  const marquee = print(512, 96, (c, w, h) => {
    c.fillStyle = '#0f2a3a'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#ffd452'; c.font = 'bold 52px "Microsoft YaHei", sans-serif';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('存 币 机', w / 2, h / 2 + 2);
  });
  panel(kiosk, marquee, 0, 1150, -84, 460, 60);

  // 地面指示光圈
  const ring = new T.Mesh(new T.TorusGeometry(reach * 0.62, 5, 8, 48), materials.get(0x3d6b7d));
  ring.position.set(0, 6, 210);
  ring.rotation.x = Math.PI / 2;
  kiosk.add(ring);

  return { group: kiosk, turntable, screenTex: screen, ring };
}

function arcadeProp(parent,x,z,color,screen) {  const cabinet=new T.Group();
  cabinet.position.set(x,0,z);
  parent.add(cabinet);
  box(cabinet,0x182a34,0,360,40,520,720,490);
  box(cabinet,color,0,750,40,534,70,520);
  box(cabinet,0x242637,0,1024,-25,524,508,343);
  box(cabinet,color,0,1320,-27,546,120,386);
  box(cabinet,0xf8c77b,0,1320,169,404,42,6);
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
  });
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
  room.add(desk);
  box(desk,0x201a29,0,240,0,610,480,314);
  box(desk,0x703755,0,252,161,553,345,19);
  for(const x of [-258,258]) box(desk,0xad7d54,x,252,176,12,345,7);
  lightStrip(desk,0xeab88b,0,458,172,560,7,12);
  box(desk,0x6a5760,0,493,0,650,33,355);
  box(desk,0x181822,-154,552,76,197,81,77);
  lightStrip(desk,0x64bdad,-154,562,117,133,18,4);
  const sign = print(432,112,(c,w,h)=>{
    c.fillStyle='#251b2b';c.fillRect(0,0,w,h);
    c.strokeStyle='#b48961';c.lineWidth=3;c.strokeRect(4,4,w-8,h-8);
    c.font='bold 54px "Microsoft YaHei", sans-serif';
    c.textAlign='center';c.textBaseline='middle';c.fillStyle='#f3d1a2';
    c.fillText('服务台 · 取币',w/2,h/2);
  });
  for(const x of [-269,269]) box(desk,0x846447,x,689,-102,15,407,15);
  box(desk,0x885f53,0,870,-102,566,147,18);
  panel(desk,sign,0,870,-91,544,129);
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
  ground.rotation.x=-Math.PI/2;
  const mat=runner();
  mat.wrapT=T.RepeatWrapping;mat.repeat.y=9;
  const aisle=panel(room,mat,0,5,(frontWallZ+stoolDepth+135)/2,2510,frontWallZ-stoolDepth-135);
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
  box(room,border,0,159,frontWallZ,halfWidth*2,318,80);
  box(room,brass,0,322,frontWallZ,halfWidth*2,12,86);

  const amber=floorLight();
  for(const [i,x] of MACHINE_XS.entries()) {
    const pool=panel(room,amber,x,7,stoolDepth+120,1180,1450);
    pool.material.transparent=true;pool.material.depthWrite=false;
    pool.rotation.x=-Math.PI/2;
    for(const side of [-1,1]){
      const bx=x+side*450;
      box(room,walnut,bx,930,machineZ-345,66,1860,72);
      lightStrip(room,i===1?0xffd9a1:0x8ba8dc,bx,1050,machineZ-305,13,1400,12);
    }
  }

  const obstacles=MACHINE_XS.map(x=>({x,z:machineZ,w:840,d:900}));
  const propZ=backWallZ+585;
  const screens=[0,1].map(i=>print(160,120,c=>{
    c.fillStyle=i?'#15162e':'#112a36'; c.fillRect(0,0,160,120);
    for(let j=0;j<46;j++){c.fillStyle=j%3?'#47677a':'#c3d7ad';c.fillRect((j*37)%160,(j*71)%120,2,2);}
    for(let j=0;j<3;j++) for(let k=0;k<5;k++){
      c.fillStyle=['#fabc64','#e66b80','#54cdbe'][j];const x=20+k*26,y=18+j*16;
      c.fillRect(x,y,12,6); c.fillRect(x-2,y+3,16,2);c.fillRect(x-2,y+6,2,2);c.fillRect(x+10,y+6,2,2);
    }
  }));
  for(const [i,x] of [-halfWidth+620,halfWidth-620].entries()){
    arcadeProp(room,x,propZ,i%2?0x3f897f:0x823b66,screens[i]);
    obstacles.push({x,z:propZ+115,w:548,d:560});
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
  const { deposit, counter } = SERVICE;
  const kiosk=makeDepositKiosk(room,deposit.x,deposit.z,deposit.reach);
  makeServiceCounter(room,counter);
  obstacles.push({x:deposit.x,z:deposit.z,w:560,d:340},{x:counter.x,z:counter.z,w:650,d:355});
  return {room,avatar,seats,obstacles,kiosk};
}
