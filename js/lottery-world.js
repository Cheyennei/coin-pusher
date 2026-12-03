import * as T from '../vendor/three-0.180.0/three.module.min.js';
import { canvasTexture } from './cabinet-textures.js';
import { TICKET_TYPES } from './lottery-tickets.js';
import { batchDecorations } from './mesh-batching.js';
import { ORDER_LIMIT } from './lottery.js';

export const PRINT_INTERVAL = .24;
export const COIN_FEED_TIME = .28;
const cardLength = 94;
const slotY = 998;
const slotZ = 271;
const trayY = 872;
const coinY = 966;

function enamelShell(width,height,depth) {
  const r = 37, x = width/2 - 7, y = height/2 - 7;
  const shape = new T.Shape();
  shape.moveTo(-x+r,-y);
  shape.lineTo(x-r,-y); shape.quadraticCurveTo(x,-y,x,-y+r);
  shape.lineTo(x,y-r); shape.quadraticCurveTo(x,y,x-r,y);
  shape.lineTo(-x+r,y); shape.quadraticCurveTo(-x,y,-x,y-r);
  shape.lineTo(-x,-y+r); shape.quadraticCurveTo(-x,-y,-x+r,-y);
  return new T.ExtrudeGeometry(shape, { depth:depth-14, bevelEnabled:true, bevelThickness:7,
    bevelSize:7, bevelSegments:3, steps:1, curveSegments:7 }).translate(0,0,-(depth-14)/2);
}

export function makeLotteryMachine(room, obstacles, station) {
  const group = new T.Group();
  group.position.set(station.x, 0, station.z);
  group.rotation.y = station.yaw;
  room.add(group);
  const cabinet = new T.Group();
  group.add(cabinet);
  const cube = new T.BoxGeometry();
  const cabinetMat = new T.MeshStandardMaterial({ color: 0xe5dbcd, roughness: .46, metalness: .17 });
  const panel = new T.MeshStandardMaterial({color:0x253332,roughness:.42,metalness:.2});
  const steel = new T.MeshStandardMaterial({ color: 0xb8aaa0, roughness: .34, metalness: .55 });
  const dark = new T.MeshStandardMaterial({ color: 0x0f191b, roughness: .72 });
  const lamp = new T.MeshBasicMaterial({ color: 0xfbd09c, toneMapped: false });
  const turquoise = new T.MeshBasicMaterial({ color: 0x75e4cd, toneMapped: false });
  const pressLight = new T.MeshBasicMaterial({color:0xffe3af,toneMapped:false});
  const useIndicator = new T.MeshBasicMaterial({color:0x75e4cd,toneMapped:false});
  const box = (mat, x, y, z, w, h, d) => {
    const mesh = new T.Mesh(cube, mat);
    mesh.position.set(x,y,z);
    mesh.scale.set(w,h,d);
    cabinet.add(mesh);
    return mesh;
  };
  const face = (map,x,y,z,w,h) => {
    const mesh = new T.Mesh(new T.PlaneGeometry(w,h), new T.MeshBasicMaterial({map,toneMapped:false}));
    mesh.position.set(x,y,z);
    cabinet.add(mesh);
    return mesh;
  };
  const shell = new T.Mesh(enamelShell(1130,1920,520),cabinetMat);
  shell.position.set(0,1057,-14);
  cabinet.add(shell);
  box(dark,0,46,9,1145,92,545);
  box(steel,0,91,17,1090,12,521);
  box(panel,0,1781,242,1040,263,52);
  box(panel,0,1326,234,1028,629,47);
  box(dark,0,1326,258,1015,607,15);
  for (const x of [-541,541]) {
    box(steel,x,1060,246,29,1710,29);
    box(lamp,x,1490,262,5,738,4);
  }
  face(canvasTexture(1280,310,(c,w,h) => {
    const bg=c.createLinearGradient(0,0,w,h);
    bg.addColorStop(0,'#173132'); bg.addColorStop(.6,'#2c4d43'); bg.addColorStop(1,'#142927');
    c.fillStyle=bg; c.fillRect(0,0,w,h);
    c.strokeStyle='#cd9c6b'; c.lineWidth=4; c.strokeRect(26,22,w-52,h-44);
    c.fillStyle='#ffe5b4'; c.textAlign='center'; c.font='900 96px "Microsoft YaHei",sans-serif';
    c.fillText('星光即开票',w/2,155);
    c.fillStyle='#c0e2cf'; c.font='600 29px sans-serif'; c.letterSpacing='5px';
    c.fillText('STARLIGHT TICKET VENDING',w/2,220);
  }).texture,0,1781,269,1012,233);

  const cardTextures = new Map(TICKET_TYPES.map((type,index) => [type.id,canvasTexture(768,448,(c,w,h) => {
    const bg=c.createLinearGradient(0,0,w,h);
    bg.addColorStop(0,type.accent); bg.addColorStop(1,'#221b28');
    c.fillStyle=bg; c.fillRect(0,0,w,h);
    c.strokeStyle='#ffebc4'; c.lineWidth=4; c.strokeRect(13,13,w-26,h-26);
    c.fillStyle='#120f16ad'; c.fillRect(17,17,w-34,89);
    c.fillStyle='#fff1c9'; c.font='900 57px "Microsoft YaHei",sans-serif'; c.textAlign='center';
    c.fillText(type.name,w/2,80,w-60);
    c.font='bold 124px "Segoe UI Emoji","Microsoft YaHei",sans-serif';
    c.fillText(type.icon,172,262);
    c.fillStyle='#f6eedb'; c.fillRect(313,132,402,188);
    for (let i=0;i<3;i++) {
      const x=329+i*127;
      const foil = c.createLinearGradient(x,201,x+96,278);
      foil.addColorStop(0,'#7a868b'); foil.addColorStop(.5,'#edf1f1'); foil.addColorStop(1,'#8d969a');
      c.fillStyle=foil; c.fillRect(x,194,109,93);
      c.font='bold 32px sans-serif'; c.fillStyle='#545c60';
      c.fillText('✦',x+55,252);
    }
    c.fillStyle='#343433'; c.font='800 37px "Microsoft YaHei",sans-serif';
    c.fillText(type.modeTag,512,177);
    c.fillStyle='#171f22'; c.fillRect(17,340,w-34,91);
    c.fillStyle='#ffecb3'; c.font='900 55px "Microsoft YaHei",sans-serif';
    c.fillText(type.price+' 币',546,406);
    c.fillStyle='#d3d9cc'; c.font='700 31px monospace';
    c.fillText('ST · 0'+(index+1),161,396);
  }).texture]));
  const ticketFaces = [];
  const selectionLamps = new Map();
  const controls = new T.Group();
  cabinet.add(controls);
  const windowGlare = canvasTexture(160,100,(ctx,w,h) => {
    const fill=ctx.createLinearGradient(0,0,w,h);
    fill.addColorStop(0,'#ffffff34'); fill.addColorStop(.42,'#ffffff00'); fill.addColorStop(1,'#ffffff14');
    ctx.fillStyle=fill; ctx.fillRect(0,0,w,h);
  }).texture;
  TICKET_TYPES.forEach((type,i) => {
    const x = (i % 3 - 1) * 324, y = i < 3 ? 1418 : 1170;
    box(steel,x,y,265,309,214,24);
    box(dark,x,y,279,297,202,8);
    const sample = face(cardTextures.get(type.id),x,y,284,280,185);
    sample.userData.ticket = type.id;
    ticketFaces.push(sample);
    const glaze = face(windowGlare,x,y,285,280,185);
    glaze.material.transparent = true;
    glaze.material.depthWrite = false;
    const button = box(panel,x,y-126,275,129,30,20);
    button.userData.ticket = type.id;
    ticketFaces.push(button);
    const indicator = box(turquoise,x,y-126,287,86,7,5);
    controls.add(button,indicator);
    selectionLamps.set(type.id,indicator);
  });

  const label = (text,w,h,x,y,z,color='#f1dfba') => face(canvasTexture(w*2,h*2,(ctx,cw,ch) => {
    ctx.fillStyle='#20332f'; ctx.fillRect(0,0,cw,ch);
    ctx.fillStyle=color; ctx.textAlign='center'; ctx.textBaseline='middle';
    ctx.font=`700 ${Math.floor(ch*.71)}px "Microsoft YaHei",sans-serif`;
    ctx.fillText(text,cw/2,ch/2,cw-12);
  }).texture,x,y,z,w,h);
  box(panel,0,slotY+21,253,566,144,24);
  label('出票口',142,26,0,slotY+42,267);
  box(steel,0,slotY,268,536,55,21);
  box(dark,0,slotY,280,476,27,6);
  box(dark,0,trayY-18,335,552,26,132);
  box(steel,0,trayY-1,401,552,38,20);
  for (const x of [-267,267]) box(steel,x,trayY,335,19,42,133);
  for (let i=0;i<6;i++) box(panel,0,trayY-3,287+i*18,486,7,7);
  label('取票托盘',168,24,0,trayY,412);
  box(panel,420,910,251,151,245,34);
  label('代币投入口',120,31,420,1011,271);
  box(steel,420,coinY,275,77,63,18);
  box(dark,420,coinY,286,9,43,6);
  box(dark,420,868,273,88,36,18);
  box(useIndicator,452,924,274,16,10,8);
  box(panel,0,323,246,1018,390,20);
  box(cabinetMat,0,326,257,997,366,12);
  for (const x of [-486,486]) for (const y of [161,490]) box(steel,x,y,266,16,16,6);
  for (let i=0;i<14;i++) box(panel,-340+i*28,221,265,17,13,5);
  box(steel,411,330,267,31,46,9);
  box(dark,411,330,273,6,17,4);
  label('仅使用游戏厅代币',272,34,-298,480,265);
  batchDecorations(cabinet);

  const paper = new T.PlaneGeometry(377,cardLength,1,5);
  const uv = paper.attributes.uv;
  for (let i=0; i<uv.count; i++) uv.setY(i,1-uv.getY(i));
  const roll = new T.MeshBasicMaterial({ color: 0xffffff, side:T.DoubleSide, toneMapped:false });
  const strip = Array.from({length:ORDER_LIMIT}, () => {
    // Each segment has its own shape so it can follow the printer rollers.
    const mesh = new T.Mesh(paper.clone(),roll);
    mesh.frustumCulled=false;
    mesh.visible=false;
    group.add(mesh);
    return mesh;
  });
  const payment = new T.Mesh(
    new T.CylinderGeometry(20,20,4,24),
    new T.MeshStandardMaterial({color:0xe6bc69,metalness:.55,roughness:.35})
  );
  payment.visible = false;
  group.add(payment);
  let count = 0, startedAt = -Infinity, illuminated;
  const end = 303;
  function print(ticket, quantity, now) {
    roll.map = cardTextures.get(ticket);
    if (!roll.map) return;
    roll.needsUpdate = true;
    if (illuminated) illuminated.material = turquoise;
    illuminated = selectionLamps.get(ticket);
    if (illuminated) illuminated.material = pressLight;
    useIndicator.color.setHex(0xffca73);
    count = Math.min(ORDER_LIMIT, quantity);
    startedAt = now;
    update(now);
  }
  function update(now) {
    if (!count) return;
    const paymentTime = (now-startedAt)/1000;
    payment.visible = paymentTime < COIN_FEED_TIME;
    if (payment.visible) {
      const t = paymentTime / COIN_FEED_TIME;
      payment.position.set(420+34*(1-t),coinY+58*(1-t),286+110*(1-t));
      payment.rotation.set(.25*(1-t),0,Math.PI/2-t*.1);
    }
    const elapsed = paymentTime - COIN_FEED_TIME;
    const feed = elapsed / PRINT_INTERVAL * cardLength;
    const done = elapsed > count*PRINT_INTERVAL + .78;
    for (const [i, mesh] of strip.entries()) {
      mesh.visible = i < count && feed > i * cardLength && !done;
      if (!mesh.visible) continue;
      const pos = mesh.geometry.attributes.position;
      for (let k=0; k<pos.count; k++) {
        const along = feed - i*cardLength - Math.floor(k/2)*cardLength/5;
        const t = Math.max(0,along);
        const over = Math.max(0,t-end);
        const z = slotZ + 10 + 122*(1-Math.exp(-t/84)) - Math.min(94,over*.38);
        const y = Math.max(trayY+3+i*.9,slotY - Math.max(0,t-23)*.72);
        pos.setY(k,y);
        pos.setZ(k,z);
      }
      pos.needsUpdate = true;
    }
    if (done) {
      count = 0;
      if (illuminated) illuminated.material = turquoise;
      useIndicator.color.setHex(0x75e4cd);
    }
  }
  const sin=Math.sin(station.yaw), cos=Math.cos(station.yaw);
  const rear=station.back;
  // Separate the full-width cabinet and projecting tray to keep the sides accessible.
  for (const [localZ,width,depth] of [[(rear+290)/2,station.width,290-rear],[340.5,552,143]]) {
    obstacles.push({x:station.x+sin*localZ,z:station.z+cos*localZ,
      w:Math.abs(cos)*width+Math.abs(sin)*depth,
      d:Math.abs(sin)*width+Math.abs(cos)*depth});
  }
  return { group, ticketFaces, print, update };
}
