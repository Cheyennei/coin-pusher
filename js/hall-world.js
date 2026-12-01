import * as T from '../vendor/three-0.180.0/three.module.min.js';
import { MACHINE_COUNT, machineX, HALL } from './config.js?v=3d34';

const MACHINE_XS = Array.from({ length: MACHINE_COUNT }, (_, i) => machineX(i));

const cube = new T.BoxGeometry(1, 1, 1);
const round = new T.CylinderGeometry(1, 1, 1, 24);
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

const carpet = () => print(256,256,(c,w,h) => {
  c.fillStyle='#242443';
  c.fillRect(0,0,w,h);
  for (let i=0;i<45;i++) {
    const x=(i*97+18)%w, y=(i*67+31)%h;
    c.strokeStyle=['#56537e','#286067','#805065','#8b765b'][i%4];
    c.lineWidth=1.8;
    c.beginPath();
    if(i%3===0) {c.moveTo(x-6,y+3);c.lineTo(x+2,y-4);c.lineTo(x+6,y+3);}
    else if(i%3===1) c.arc(x,y,3,0,Math.PI*1.6);
    else {c.moveTo(x,y);c.lineTo(x+6,y-3);}
    c.stroke();
  }
});

export function makeAvatar(parent, jacket = 0xb64c39) {
  const root = new T.Group(), hips = new T.Group();
  parent.add(root);
  root.add(hips);
  const trim=0xf1d8ac, denim=0x26364b, hair=0x332a31, skin=0xd9956e;
  box(hips,jacket,0,145,0,280,298,154);
  box(hips,trim,0,14,0,279,25,157);
  box(hips,denim,0,-15,0,230,72,138);
  box(hips,skin,0,320,0,93,84,88);
  box(hips,skin,0,419,-6,178,178,156);
  box(hips,hair,0,504,2,191,65,165);
  box(hips,hair,0,453,62,183,111,50);
  box(hips,hair,-68,474,-68,52,63,29);
  for(const x of [-46,46]) box(hips,hair,x,434,-85,19,12,6);
  box(hips,trim,0,223,79,96,16,4);
  box(hips,trim,0,200,79,61,12,4);
  const legs=[], knees=[], arms=[];
  for (const sign of [-1,1]) {
    const leg=new T.Group(), knee=new T.Group(), arm=new T.Group();
    hips.add(leg,arm); leg.add(knee);
    leg.position.set(sign*64,-22,0);
    knee.position.y=-231;
    arm.position.set(sign*167,268,0);
    box(leg,denim,0,-111,0,101,234,114);
    box(knee,denim,0,-100,0,91,206,96);
    box(knee,trim,0,-212,-25,111,56,158);
    box(knee,0x393646,0,-240,-25,114,13,160);
    box(arm,trim,0,-104,0,79,216,107);
    box(arm,jacket,0,-205,0,80,34,108);
    box(arm,skin,0,-244,-2,68,58,83);
    legs.push(leg); knees.push(knee); arms.push(arm);
  }
  const jacketParts = [];
  root.traverse(mesh => { if (mesh.material === materials.get(jacket)) jacketParts.push(mesh); });
  return { root, setJacket(color) {
    if (!materials.has(color)) materials.set(color, new T.MeshStandardMaterial({color, roughness: .65}));
    for (const mesh of jacketParts) mesh.material = materials.get(color);
  }, pose(stride, sit) {
    hips.position.y=501-87*sit+Math.abs(stride)*9;
    for(let i=0;i<2;i++) {
      const swing=(i ? -stride : stride)*(1-sit);
      legs[i].rotation.x=.44*swing+1.48*sit;
      knees[i].rotation.x=-.45*Math.max(0,-swing)-1.48*sit;
      arms[i].rotation.x=-.38*swing+.62*sit;
    }
  }};
}

function makeStool(parent,x,z) {
  const stool=new T.Group();
  stool.position.set(x,0,z);
  parent.add(stool);
  cylinder(stool,0x455560,0,18,0,122,36,122);
  cylinder(stool,0x9b9c90,0,196,0,31,340,31);
  const ring=new T.Mesh(new T.TorusGeometry(87,9,8,32),materials.get(0x9b9c90));
  ring.position.y=174;
  ring.rotation.x=Math.PI/2;
  stool.add(ring);
  cylinder(stool,0xc59c57,0,361,0,131,18,131);
  cylinder(stool,0xad3e48,0,389,0,134,48,134);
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

export function buildHall(scene, floorY, stoolDepth) {
  const room=new T.Group();
  room.position.y=floorY;
  scene.add(room);
  const {halfWidth, backWallZ, frontWallZ, machineZ, ceilingY} = HALL;
  const wallZ = (backWallZ + frontWallZ) / 2;
  const roomDepth = frontWallZ - backWallZ;
  const rug=carpet();
  rug.wrapS=rug.wrapT=T.RepeatWrapping;
  rug.repeat.set(halfWidth / 230, roomDepth / 230);
  const ground=panel(room,rug,0,2,wallZ,halfWidth * 2,roomDepth);
  ground.rotation.x=-Math.PI/2;
  const wall=0x25464b, base=0x192c3b, brass=0xc1975e;
  box(room,wall,0,1180,backWallZ + 50,halfWidth * 2,2360,100);
  box(room,base,0,365,backWallZ + 114,halfWidth * 2,730,35);
  for (const x of [-halfWidth + 20,halfWidth - 20]) {
    box(room,wall,x,1180,wallZ,100,2360,roomDepth);
    box(room,base,x*.985,365,wallZ,35,730,roomDepth);
    box(room,brass,x*.978,745,wallZ,15,20,roomDepth);
  }
  // 前墙：只做半高矮墙，避免遮挡漫游时向前看的视野
  box(room,wall,0,190,frontWallZ,halfWidth * 2,380,80);
  box(room,brass,0,382,frontWallZ,halfWidth * 2,16,88);
  for(const y of [730,2120,2155]) box(room,brass,0,y,backWallZ + 100,halfWidth * 2 - 120,19,22);
  const pilasterCount = Math.max(4, Math.round(halfWidth * 2 / 1700));
  for(let i=0;i<=pilasterCount;i++) {
    const x = -halfWidth + 300 + i * (halfWidth * 2 - 600) / pilasterCount;
    box(room,0x704351,x,1190,backWallZ + 122,86,2360,97);
    box(room,brass,x,1170,backWallZ + 177,12,2220,8);
  }
  const sign=print(1024,128,(c,w,h)=>{
    c.fillStyle='#152c36'; c.fillRect(0,0,w,h);
    c.textAlign='center'; c.textBaseline='middle'; c.fillStyle='#f5cf87';
    c.font='bold 88px Georgia'; c.fillText('STARLIGHT   ARCADE',w/2,h/2+3);
  });
  panel(room,sign,0,2230,backWallZ + 80,1720,214);
  const screens=[0,1].map(i=>print(160,120,c=>{
    c.fillStyle=i?'#15162e':'#112a36'; c.fillRect(0,0,160,120);
    for(let j=0;j<46;j++){c.fillStyle=j%3?'#47677a':'#c3d7ad';c.fillRect((j*37)%160,(j*71)%120,2,2);}
    for(let j=0;j<3;j++) for(let k=0;k<5;k++){
      c.fillStyle=['#fabc64','#e66b80','#54cdbe'][j];const x=20+k*26,y=18+j*16;
      c.fillRect(x,y,12,6); c.fillRect(x-2,y+3,16,2);c.fillRect(x,y+6,2,2);c.fillRect(x+10,y+6,2,2);
    }
    c.fillStyle='#a5f6e3'; c.fillRect(73,98,14,4); c.fillRect(78,93,4,7);
  }));
  // 三连机：三台大魔术师推币机并排（真机取代装饰机位），每台机器正前方各配一个座位
  const obstacles=MACHINE_XS.map(x=>({x,z:machineZ,w:840,d:900}));
  const propZ = backWallZ + 585;
  for(const [i,x] of [-halfWidth + 610,halfWidth - 610].entries()) {
    arcadeProp(room,x,propZ,i%2?0x468784:0xb66156,screens[i%2]);
    obstacles.push({x,z:propZ + 115,w:548,d:560});
  }
  // 中央水晶吊灯：吊在座位区后上方，左右两台机器的空隙之间，不遮挡漫游视野
  const lampZ = machineZ - 260;
  cylinder(room,0x6b5a3a,0,ceilingY - 30,lampZ,200,30,200);
  const chandelier=new T.Mesh(new T.TorusGeometry(132,12,10,40),materials.get(0xc59c57));
  chandelier.position.set(0,ceilingY - 190,lampZ);
  chandelier.rotation.x=Math.PI/2;
  room.add(chandelier);
  for(let i=0;i<8;i++){
    const a=i*Math.PI/4;
    cylinder(room,0xfff0b8,Math.cos(a)*132,ceilingY - 236,lampZ + Math.sin(a)*132,24,64,24);
  }
  const seats=MACHINE_XS.map(x=>makeStool(room,x,stoolDepth));
  const avatar=makeAvatar(room);
  const kiosk=makeDepositKiosk(room,HALL.depositX,HALL.depositZ,HALL.depositReach);
  obstacles.push({x:HALL.depositX,z:HALL.depositZ,w:560,d:340});
  return {room,avatar,seats,obstacles,kiosk};
}
