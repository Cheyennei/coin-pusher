/**
 * 《超级落球大转盘 / Monster Drop · 幸运弹球王》3D 圆柱透明亚克力立柜、16孔旋转大奖盘与多球物理弹跳渲染
 */

import * as T from '../vendor/three-0.180.0/three.module.min.js';
import {
  DROP_GEOM,
  DROP_SECTORS,
  DROP_LETTERS,
  dropMouthRadius,
  sectorPositionAt,
  wheelAngleAt,
  sampleBallPose,
} from './monster-drop.js';
import { ballReflectionMap, ballContactShadow } from './ball-machine-materials.js';
import { RELAY, relayPosition } from './drop-relay.js';

const boxGeo = new T.BoxGeometry(1, 1, 1);
const cylGeo = new T.CylinderGeometry(1, 1, 1, 28);
const octGeo = new T.CylinderGeometry(1, 1, 1, 8);
const sphereGeo = new T.SphereGeometry(1, 20, 14);

function makeCanvasTex(w, h, drawFn) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (drawFn) drawFn(ctx, w, h);
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.userData = { canvas, ctx };
  return tex;
}

/**
 * 绘制 16 孔高对比街机荧光大奖圆盘贴图（Three.js CircleGeometry 默认旋转 -X 90° 后，u=0.5+x/2R, v=0.5-z/2R）
 * 注意：Three.js CylinderGeometry 顶面 UV：中心 (0.5, 0.5)，x 对应 +U，z 对应 +V。
 * 为了绝对精确对齐 sectorPositionAt(k, 0) = (sin(θ_k)*R_hole, cos(θ_k)*R_hole)，我们直接按世界局部 (x, z) 坐标作画！
 */
function buildWheelTopTexture() {
  return makeCanvasTex(1024, 1024, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    const R = w * 0.485;
    const scale = R / DROP_GEOM.wheelRadius;
    const n = DROP_SECTORS.length;
    const step = (Math.PI * 2) / n;

    ctx.clearRect(0, 0, w, h);

    // 外圈金属包边底盘
    ctx.beginPath();
    ctx.arc(cx, cy, R + 6, 0, Math.PI * 2);
    ctx.fillStyle = '#fde68a';
    ctx.fill();

    // 逐扇区绘制（局部坐标 x = r*sin(theta), z = r*cos(theta) -> 屏幕 px = cx + x*s, py = cy + z*s）
    // 在 Canvas 2D arc 中角度 a 满足 cos(a) 沿 +X，sin(a) 沿 +Y(+Z)，故 canvasAngle = π/2 - theta
    for (let i = 0; i < n; i++) {
      const sec = DROP_SECTORS[i];
      const thetaMid = i * step;
      const a0 = Math.PI / 2 - (thetaMid + step * 0.5);
      const a1 = Math.PI / 2 - (thetaMid - step * 0.5);

      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R, a0, a1, false);
      ctx.closePath();
      ctx.fillStyle = sec.color;
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255, 248, 220, 0.65)';
      ctx.stroke();

      // The colored border surrounds a cutout in the wheel geometry.
      const hx = cx + Math.sin(thetaMid) * DROP_GEOM.holeRadius * scale;
      const hy = cy + Math.cos(thetaMid) * DROP_GEOM.holeRadius * scale;
      const hr = dropMouthRadius(sec) * scale;

      ctx.beginPath();
      ctx.arc(hx, hy, hr + 3.5 * scale, 0, Math.PI * 2);
      ctx.fillStyle = sec.rim;
      ctx.fill();

      // 扇区外沿奖项文字与内侧字母标识
      ctx.save();
      ctx.translate(cx + Math.sin(thetaMid) * (R * 0.88), cy + Math.cos(thetaMid) * (R * 0.88));
      ctx.rotate(-thetaMid);
      ctx.fillStyle = sec.type === 'miss' ? '#a1a1aa' : '#ffffff';
      ctx.shadowColor = 'rgba(0,0,0,0.9)';
      ctx.shadowBlur = 4;
      ctx.font = sec.major ? '900 21px "Microsoft YaHei", sans-serif' : '900 20px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(sec.label, 0, 0);
      ctx.restore();

      if (typeof sec.letter === 'number') {
        const lx = cx + Math.sin(thetaMid) * (R * 0.44);
        const ly = cy + Math.cos(thetaMid) * (R * 0.44);
        ctx.beginPath();
        ctx.arc(lx, ly, 16, 0, Math.PI * 2);
        ctx.fillStyle = '#fef08a';
        ctx.fill();
        ctx.fillStyle = '#1e1b4b';
        ctx.font = '900 20px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(DROP_LETTERS[sec.letter], lx, ly + 1);
      }
    }

    // 中心圆盘徽章
    const centerGrad = ctx.createRadialGradient(cx, cy, 12, cx, cy, R * 0.34);
    centerGrad.addColorStop(0, '#431407');
    centerGrad.addColorStop(0.7, '#1e1b4b');
    centerGrad.addColorStop(1, '#f59e0b');
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.34, 0, Math.PI * 2);
    ctx.fillStyle = centerGrad;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#fde68a';
    ctx.stroke();

    ctx.fillStyle = '#fef08a';
    ctx.font = '900 34px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('幸运落球', cx, cy - 16);
    ctx.fillStyle = '#fda4af';
    ctx.font = '900 22px sans-serif';
    ctx.fillText('MONSTER DROP', cx, cy + 20);
  });
}

function wheelFaceGeometry() {
  const shape = new T.Shape();
  shape.absarc(0, 0, DROP_GEOM.wheelRadius, 0, Math.PI * 2, false);
  for (const sector of DROP_SECTORS) {
    const { x, z } = sectorPositionAt(sector.index, 0);
    const hole = new T.Path();
    hole.absarc(x, -z, dropMouthRadius(sector), 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  const geometry = new T.ShapeGeometry(shape, 24);
  const { position, uv } = geometry.attributes;
  const scale = .485 / DROP_GEOM.wheelRadius;
  for (let i = 0; i < position.count; i++) {
    uv.setXY(i, .5 + position.getX(i) * scale, .5 + position.getY(i) * scale);
  }
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

/**
 * 构建整座 2.2 米高《超级落球大转盘》透明亚克力街机立柜
 */
export function makeMonsterDropMachine(room, obstacles, station, compact = false) {
  const group = new T.Group();
  group.position.set(station.x, 0, station.z);
  // 面向大厅中央通道（-X 方向）
  group.rotation.y = -Math.PI / 2;
  room.add(group);

  const darkBody = new T.MeshStandardMaterial({ color: 0x1b1528, roughness: 0.45, metalness: 0.22 });
  const crimsonPanel = new T.MeshStandardMaterial({ color: 0x7f1d3a, roughness: 0.38, metalness: 0.18 });
  const brass = new T.MeshStandardMaterial({ color: 0xd4a656, roughness: 0.26, metalness: 0.72 });
  const reflection = ballReflectionMap();
  const chrome = new T.MeshStandardMaterial({ color: 0xdbe4ee, roughness: 0.24, metalness: 0.78, envMap: reflection, envMapIntensity: .65 });
  const neonPink = new T.MeshBasicMaterial({ color: 0xff5ca8, toneMapped: false });
  const neonGold = new T.MeshBasicMaterial({ color: 0xffe074, toneMapped: false });
  const neonCyan = new T.MeshBasicMaterial({ color: 0x5eead4, toneMapped: false });

  const addBox = (parent, mat, x, y, z, w, h, d) => {
    const m = new T.Mesh(boxGeo, mat);
    m.position.set(x, y, z);
    m.scale.set(w, h, d);
    parent.add(m);
    return m;
  };
  const addCyl = (parent, mat, x, y, z, radius, height, geo = cylGeo) => {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(radius, height, radius);
    parent.add(m);
    return m;
  };

  // 1. 八角豪华街机底座 (y = 0 ~ 608)
  addCyl(group, darkBody, 0, 28, 0, 355, 56, octGeo);
  addCyl(group, brass, 0, 60, 0, 362, 10, octGeo);
  addCyl(group, crimsonPanel, 0, 312, 0, 336, 496, octGeo);
  const skirt = new T.Mesh(new T.CylinderGeometry(349, 343, 55, 32, 1, true), darkBody);
  skirt.position.y = 586.5;
  group.add(skirt);
  const skirtLip = new T.Mesh(new T.RingGeometry(302, 350, 48), brass);
  skirtLip.rotation.x = -Math.PI / 2;
  skirtLip.position.y = 615;
  group.add(skirtLip);
  const servicePanel = addBox(group, darkBody, 0, 182, 320, 194, 157, 13);
  servicePanel.rotation.x = -.04;
  addBox(group, crimsonPanel, 0, 182, 328, 179, 140, 5);
  addCyl(group, chrome, 64, 211, 334, 6.5, 8).rotation.x = Math.PI / 2;
  addBox(group, darkBody, 64, 211, 339, 6, 2, 2);

  // 正前方伸出的倾斜拍击控台 + 巨型发光红蘑菇按钮 (局部 +Z 为正面)
  const consoleGroup = new T.Group();
  consoleGroup.position.set(0, 488, 352);
  consoleGroup.rotation.x = 0.28;
  group.add(consoleGroup);
  addBox(consoleGroup, darkBody, 0, -45, -18, 250, 110, 125);
  addBox(consoleGroup, brass, 0, 12, 0, 268, 16, 145);
  addBox(consoleGroup, chrome, -85, 23, 19, 23, 6, 65);
  addBox(consoleGroup, darkBody, -85, 27, 19, 5, 2.5, 35);
  addCyl(consoleGroup, chrome, 0, 24, 8, 46, 12);
  const bigRedMat = new T.MeshStandardMaterial({
    color: 0xef4444,
    emissive: 0xdc2626,
    emissiveIntensity: 0.55,
    roughness: 0.25,
  });
  const slapBtnMesh = addCyl(consoleGroup, bigRedMat, 0, 36, 8, 38, 20);

  // 底座正面发光铭牌
  const lowerPlateTex = makeCanvasTex(512, 140, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, '#2a0e24');
    g.addColorStop(0.5, '#581c45');
    g.addColorStop(1, '#2a0e24');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 5;
    ctx.strokeRect(5, 5, w - 10, h - 10);
    ctx.fillStyle = '#fef08a';
    ctx.font = '900 44px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('幸运落球大转盘', w / 2, 52);
    ctx.fillStyle = '#7dd3fc';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillText('PRESS TO DROP · 瞄准金孔拍下按钮', w / 2, 102);
  });
  const lowerPlate = new T.Mesh(
    new T.PlaneGeometry(250, 68),
    new T.MeshBasicMaterial({ map: lowerPlateTex, toneMapped: false })
  );
  lowerPlate.position.set(0, 285, 342);
  group.add(lowerPlate);

  // 2. 16 孔旋转大奖圆盘（位于 y = DROP_GEOM.wheelY = 620）
  const wheelGroup = new T.Group();
  wheelGroup.position.set(0, DROP_GEOM.wheelY, 0);
  group.add(wheelGroup);

  const wheelTopTex = buildWheelTopTexture();
  const discPlane = new T.Mesh(
    wheelFaceGeometry(),
    new T.MeshStandardMaterial({ map: wheelTopTex, roughness: 0.4, metalness: 0.12 })
  );
  discPlane.name = 'drop-wheel-face';
  discPlane.position.y = DROP_GEOM.faceHeight;
  wheelGroup.add(discPlane);

  const wheelEdge = new T.Mesh(new T.CylinderGeometry(DROP_GEOM.wheelRadius, DROP_GEOM.wheelRadius, 23, 48, 1, true), brass);
  wheelEdge.position.y = -9.5;
  wheelGroup.add(wheelEdge);
  const pocketMat = new T.MeshStandardMaterial({ color: 0x20232c, roughness: .53, side: T.DoubleSide });
  for (const sector of DROP_SECTORS) {
    const { x, z } = sectorPositionAt(sector.index, 0);
    const mouth = dropMouthRadius(sector);
    const throat = DROP_GEOM.ballRadius + 1;
    const pocket = new T.Mesh(new T.CylinderGeometry(mouth, throat, 13, 32, 1, true), pocketMat);
    pocket.position.set(x, DROP_GEOM.faceHeight - 6.5, z);
    wheelGroup.add(pocket);
    const channel = new T.Mesh(new T.CylinderGeometry(throat, throat, 43, 24, 1, true), pocketMat);
    channel.position.set(x, DROP_GEOM.faceHeight - 34.5, z);
    wheelGroup.add(channel);
  }

  // 中心凸起宝石帽与 16 根分道镀铬立针
  addCyl(wheelGroup, brass, 0, 14, 0, 56, 26);
  const dome = new T.Mesh(sphereGeo, crimsonPanel);
  dome.scale.set(46, 22, 46);
  dome.position.y = 26;
  wheelGroup.add(dome);
  for (let i = 0; i < 16; i++) {
    const a = ((i + 0.5) * Math.PI * 2) / 16;
    addCyl(
      wheelGroup,
      chrome,
      Math.sin(a) * (DROP_GEOM.holeRadius + 24),
      12,
      Math.cos(a) * (DROP_GEOM.holeRadius + 24),
      3.5,
      22
    );
  }

  // 正前方落点双层荧光瞄准光圈（固定不动，正对机械爪铅垂线 (0, wheelY + 6, holeRadius)）
  const reticle = new T.Group();
  reticle.position.set(0, DROP_GEOM.wheelY + 6, DROP_GEOM.holeRadius);
  const reticleOuter = new T.Mesh(
    new T.RingGeometry(28, 39, 32),
    new T.MeshBasicMaterial({
      color: 0xffe03b,
      side: T.DoubleSide,
      transparent: true,
      opacity: 0.92,
      toneMapped: false,
    })
  );
  reticleOuter.rotation.x = -Math.PI / 2;
  const reticleInner = new T.Mesh(
    new T.RingGeometry(23, 27, 32),
    new T.MeshBasicMaterial({
      color: 0xffffff,
      side: T.DoubleSide,
      transparent: true,
      opacity: 0.95,
      toneMapped: false,
    })
  );
  reticleInner.rotation.x = -Math.PI / 2;
  reticle.add(reticleOuter, reticleInner);
  group.add(reticle);

  // 3. 4 根流光立柱与 360° 高透亚克力圆筒罩 (y = 620 ~ 1460)
  for (const deg of [38, 142, 218, 322]) {
    const rad = (deg * Math.PI) / 180;
    const px = Math.sin(rad) * 326;
    const pz = Math.cos(rad) * 326;
    addCyl(group, brass, px, 1040, pz, 8, 840);
    addBox(group, deg < 180 ? neonPink : neonCyan, px * 1.034, 1040, pz * 1.034, 5, 770, 5);
    for (const y of [651, 1423]) addCyl(group, chrome, px, y, pz, 13, 16);
  }

  const glassGeo = new T.CylinderGeometry(314, 314, 830, 32, 1, true);
  const glassMat = new T.MeshPhysicalMaterial({
    color: 0xdbeafe,
    transparent: true,
    opacity: compact ? 0.09 : 0.12,
    roughness: 0.12,
    metalness: 0.1,
    depthWrite: false,
    side: T.FrontSide,
    clearcoat: .7,
    envMap: reflection,
    envMapIntensity: .65,
  });
  const glassTube = new T.Mesh(glassGeo, glassMat);
  glassTube.position.y = 1035;
  group.add(glassTube);

  // 4. 机舱内顶前伸镀铬导球臂 + 双瓣机械爪 + 待命红球 (y = 1360, z = +holeRadius)
  const armGroup = new T.Group();
  armGroup.position.set(0, DROP_GEOM.clawY + 52, 0);
  group.add(armGroup);
  addBox(armGroup, chrome, 0, 26, DROP_GEOM.holeRadius / 2, 28, 22, DROP_GEOM.holeRadius + 40);
  addCyl(armGroup, brass, 0, 6, DROP_GEOM.holeRadius, 32, 28);

  const clawLeft = new T.Group();
  const clawRight = new T.Group();
  clawLeft.position.set(-18, -8, DROP_GEOM.holeRadius);
  clawRight.position.set(18, -8, DROP_GEOM.holeRadius);
  armGroup.add(clawLeft, clawRight);
  addBox(clawLeft, chrome, -6, -22, 0, 6, 38, 12).rotation.z = 0.25;
  addBox(clawRight, chrome, 6, -22, 0, 6, 38, 12).rotation.z = -0.25;
  for (const x of [-18, 18]) {
    addCyl(armGroup, darkBody, x, -8, DROP_GEOM.holeRadius, 6, 15).rotation.x = Math.PI / 2;
  }
  const feeder = addBox(group, darkBody, 0, DROP_GEOM.clawY + 39, -145, 156, 70, 57);
  feeder.rotation.x = -.22;
  addBox(group, chrome, 0, DROP_GEOM.clawY + 10, -126, 150, 8, 14);

  const redBallMat = new T.MeshStandardMaterial({
    color: 0xff2a3a,
    emissive: 0x7f1d1d,
    emissiveIntensity: 0.07,
    roughness: 0.28,
    metalness: 0.12,
    envMap: reflection,
    envMapIntensity: .6,
  });
  const goldBallMat = new T.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0xb45309,
    emissiveIntensity: 0.1,
    roughness: 0.24,
    metalness: 0.68,
    envMap: reflection,
  });

  const heldBall = new T.Mesh(sphereGeo, redBallMat);
  heldBall.scale.setScalar(DROP_GEOM.ballRadius);
  heldBall.position.set(0, DROP_GEOM.clawY, DROP_GEOM.holeRadius);
  group.add(heldBall);

  // 5. 顶部皇冠灯箱 + JACKPOT 与 D-R-O-P 四灯实时电子屏 (y = 1455 ~ 1790)
  addCyl(group, brass, 0, 1460, 0, 358, 14, octGeo);
  addCyl(group, darkBody, 0, 1610, 0, 342, 286, octGeo);
  addCyl(group, crimsonPanel, 0, 1766, 0, 305, 36, octGeo);
  addCyl(group, neonGold, 0, 1790, 0, 260, 12, octGeo);
  addCyl(group, brass, 0, 1490, 0, 344, 7, octGeo);
  addCyl(group, brass, 0, 1735, 0, 344, 7, octGeo);

  addBox(group, brass, 0, 1610, 344, 404, 170, 10);
  const headerTex = makeCanvasTex(640, 260);
  const headerScreen = new T.Mesh(
    new T.PlaneGeometry(390, 158),
    new T.MeshBasicMaterial({ map: headerTex, toneMapped: false })
  );
  headerScreen.position.set(0, 1610, 351);
  group.add(headerScreen);

  // 6. 在飞红球 & 黄金狂暴瀑布球 InstancedMesh
  const MAX_RED = 18;
  const MAX_GOLD = 36;
  const redBallsMesh = new T.InstancedMesh(sphereGeo, redBallMat, MAX_RED);
  const goldBallsMesh = new T.InstancedMesh(sphereGeo, goldBallMat, MAX_GOLD);
  redBallsMesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  goldBallsMesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  redBallsMesh.frustumCulled = false;
  goldBallsMesh.frustumCulled = false;
  redBallsMesh.count = 0;
  goldBallsMesh.count = 0;
  const shadowGeo = new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const shadowMat = new T.MeshBasicMaterial({ map: ballContactShadow(), transparent: true, depthWrite: false });
  const ballShadows = new T.InstancedMesh(shadowGeo, shadowMat, MAX_GOLD);
  ballShadows.instanceMatrix.setUsage(T.DynamicDrawUsage);
  ballShadows.frustumCulled = false;
  ballShadows.count = 0;
  group.add(redBallsMesh, goldBallsMesh, ballShadows);

  // 7. 独立特写取景图层 viewerLayer = 3（与赛马 viewerLayer = 2 互不干扰）
  // The three banks sit on the same circular lane centres used by the referee.
  const ringGeometry=new T.TorusGeometry(36,4,8,32);
  const ringMaterials=[0x374556,0x54e9ff,0x63ffc3,0xd96069].map(color=>
    new T.MeshBasicMaterial({color,toneMapped:false}));
  const gates=RELAY.gates.map(time=>[-1,0,1].map(lane=>{
    const ring=new T.Mesh(ringGeometry,ringMaterials[0]);
    const x=lane*RELAY.laneWidth;
    ring.position.set(x,RELAY.startY+(RELAY.endY-RELAY.startY)*time/RELAY.finish,
      Math.sqrt(RELAY.radius**2-x*x));
    ring.rotation.x=-Math.PI*.41;
    group.add(ring);
    return ring;
  }));
  const guideMat=redBallMat.clone();
  guideMat.color.setHex(0xffffff);
  guideMat.emissive.setHex(0x232731);
  const focusTint=new T.Color(0xffb745), otherTint=new T.Color(0xa4b7cf);
  const guideBalls=new T.InstancedMesh(sphereGeo,guideMat,36);
  guideBalls.frustumCulled=false;
  guideBalls.count=0;
  group.add(guideBalls);
  const viewerLayer = 3;
  group.traverse((obj) => obj.layers.enable(viewerLayer));
  const camera = new T.PerspectiveCamera(46, 1, 40, 6500);
  camera.layers.set(viewerLayer);
  let prevAspect = 0;

  function frameCamera(aspect) {
    if (aspect === prevAspect) return camera;
    prevAspect = aspect;
    camera.aspect = aspect;
    const portrait = aspect < 0.85;
    camera.fov = portrait ? 54 : 45;
    camera.updateProjectionMatrix();

    // 机台 group.rotation.y = -π/2，因此局部 +Z 对应世界 -X 方向！
    // 相机站在机台正前方（世界 x = station.x - dist, z = station.z）完整收入顶部皇冠彩金大屏、机械双爪、16孔转盘与拍击控台！
    const dist = portrait ? Math.max(1350, 880 / aspect) : Math.max(1360, 1080 / aspect);
    const baseY = room.position.y;
    camera.position.set(station.x - dist, baseY + 1440, station.z);
    camera.lookAt(station.x, baseY + 1000, station.z);
    return camera;
  }

  obstacles.push({ x: station.x, z: station.z, w: 760, d: 760 });

  let lastHeaderKey = '';
  const dummy = new T.Object3D();

  function paintHeader(jackpot, litLetters, pendingFrenzy) {
    const lKey = (litLetters || []).map((v) => (v ? '1' : '0')).join('');
    const fMode = pendingFrenzy > 0 ? 'F' : 'N';
    const key = `${jackpot}|${lKey}|${fMode}`;
    if (key === lastHeaderKey) return;
    lastHeaderKey = key;

    const { ctx, canvas } = headerTex.userData;
    const w = canvas.width, h = canvas.height;
    ctx.fillStyle = '#0c0a18';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = pendingFrenzy > 0 ? '#fb7185' : '#fbbf24';
    ctx.lineWidth = 6;
    ctx.strokeRect(5, 5, w - 10, h - 10);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pendingFrenzy > 0 ? '#fda4af' : '#fde68a';
    ctx.font = '900 28px "Microsoft YaHei", sans-serif';
    ctx.fillText(
      pendingFrenzy > 0 ? `🌋 狂暴球雨倾泻中 (${pendingFrenzy})` : '👑 MONSTER JACKPOT 超级彩金',
      w / 2,
      40
    );

    ctx.fillStyle = '#ffe03b';
    ctx.shadowColor = '#f59e0b';
    ctx.shadowBlur = 14;
    ctx.font = '900 80px monospace';
    ctx.fillText(String(jackpot ?? 500), w / 2, 118);
    ctx.shadowBlur = 0;

    // 底部 D - R - O - P 四盏集字圆灯（集满送 12 球瀑布）
    for (let i = 0; i < 4; i++) {
      const lx = w / 2 + (i - 1.5) * 92;
      const ly = 205;
      const on = Boolean(litLetters?.[i]);
      ctx.beginPath();
      ctx.arc(lx, ly, 26, 0, Math.PI * 2);
      ctx.fillStyle = on ? '#fde047' : '#1e293b';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = on ? '#fffbeb' : '#475569';
      ctx.stroke();

      ctx.fillStyle = on ? '#1c1917' : '#64748b';
      ctx.font = '900 28px sans-serif';
      ctx.fillText(DROP_LETTERS[i], lx, ly + 2);
    }

    headerTex.needsUpdate = true;
  }

  /**
   * 每帧更新转盘旋转角、机械爪开合、按钮回弹及所有在飞球的 60FPS 3D 弹跳位置
   */
  function update(state, nowServerMs, slapAnim = 0) {
    const epochMs = state?.epochMs ?? 0;
    const wAngle = wheelAngleAt(epochMs, nowServerMs);
    wheelGroup.rotation.y = wAngle;

    // 瞄准光圈呼吸闪烁
    const pulse = 0.72 + 0.28 * Math.sin(nowServerMs * 0.009);
    reticleOuter.material.opacity = pulse;
    reticle.scale.setScalar(0.97 + 0.05 * pulse);
    slapBtnMesh.position.y = 36 - slapAnim * 8;

    const balls = state?.balls || [];
    const runs=state?.relays ?? [];
    const focus=runs.find(run=>run.mine) ?? runs[0];
    for (let i=0;i<3;i++) for (let j=0;j<3;j++) {
      const ring=gates[i][j];
      const target=focus?.route[i]===j-1;
      const grade=focus?.results[i];
      ring.material=ringMaterials[target ? (grade===undefined ? 1 : grade ? 2 : 3) : 0];
      ring.scale.setScalar(target && i===focus.results.length ? 1+.09*pulse : 1);
    }
    guideBalls.count=Math.min(runs.length,36);
    for (let i=0;i<guideBalls.count;i++) {
      const p=relayPosition(runs[i],nowServerMs);
      dummy.position.set(p.x,p.y,p.z);
      dummy.scale.setScalar(DROP_GEOM.ballRadius);
      dummy.updateMatrix();
      guideBalls.setMatrixAt(i,dummy.matrix);
      guideBalls.setColorAt(i,runs[i]===focus ? focusTint : otherTint);
    }
    if (guideBalls.count) {
      guideBalls.instanceMatrix.needsUpdate=true;
      guideBalls.instanceColor.needsUpdate=true;
    }
    const aim=focus && relayPosition(focus,nowServerMs);
    reticle.position.x=aim?.x ?? 0;
    reticle.position.z=aim?.z ?? DROP_GEOM.holeRadius;
    let newestAge = Infinity;
    let redIdx = 0;
    let goldIdx = 0;
    let shadowIdx = 0;

    for (let i = 0; i < balls.length; i++) {
      const b = balls[i];
      const age = nowServerMs - b.spawnAt;
      if (age >= 0 && age < newestAge && !b.isGold) newestAge = age;
      const pose = sampleBallPose(b, epochMs, nowServerMs);
      if (!pose.visible) continue;

      dummy.position.set(pose.x, pose.y, pose.z);
      const compression = pose.squash || 0;
      const width = DROP_GEOM.ballRadius * (1 + compression / 2);
      dummy.scale.set(width, DROP_GEOM.ballRadius * (1 - compression), width);
      dummy.updateMatrix();
      if (b.isGold) {
        if (goldIdx < MAX_GOLD) goldBallsMesh.setMatrixAt(goldIdx++, dummy.matrix);
      } else if (redIdx < MAX_RED) {
        redBallsMesh.setMatrixAt(redIdx++, dummy.matrix);
      }
      const gap = pose.y - DROP_GEOM.wheelY - DROP_GEOM.ballRadius;
      if (pose.phase !== 'sink' && gap < 87 && shadowIdx < MAX_GOLD) {
        const size = 62 - Math.max(0, gap) * .47;
        dummy.position.set(pose.x, DROP_GEOM.wheelY + DROP_GEOM.faceHeight + .4, pose.z);
        dummy.scale.set(size, 1, size);
        dummy.updateMatrix();
        ballShadows.setMatrixAt(shadowIdx++, dummy.matrix);
      }
    }

    redBallsMesh.count = redIdx;
    goldBallsMesh.count = goldIdx;
    ballShadows.count = shadowIdx;
    if (redIdx > 0) redBallsMesh.instanceMatrix.needsUpdate = true;
    if (goldIdx > 0) goldBallsMesh.instanceMatrix.needsUpdate = true;
    if (shadowIdx > 0) ballShadows.instanceMatrix.needsUpdate = true;

    // 机械爪开合与待命红球重新装填动画
    const clawOpen = newestAge < 220 ? Math.sin((1 - newestAge / 220) * (Math.PI / 2)) : 0;
    clawLeft.rotation.z = -clawOpen * 0.55;
    clawRight.rotation.z = clawOpen * 0.55;
    heldBall.visible = newestAge > 200 && !focus;
    if (heldBall.visible && newestAge < 360) {
      const reloadT = (newestAge - 200) / 160;
      heldBall.position.y = DROP_GEOM.clawY + (1 - reloadT) * 26;
    } else {
      heldBall.position.y = DROP_GEOM.clawY;
    }

    paintHeader(state?.jackpot ?? 500, state?.litLetters, state?.pendingFrenzy ?? 0);
  }

  return { group, viewerLayer, frameCamera, update };
}
