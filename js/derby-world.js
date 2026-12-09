/**
 * 《黄金皇家赛马机》3D 环形绿茵沙盘、机械起跑闸门、中央四面金冠计分塔与 6 匹骑师骏马动画
 */

import * as T from '../vendor/three-0.180.0/three.module.min.js';
import { DERBY_HORSES, DERBY_SPECIAL_LABELS, sampleDerbyRace } from './horse-derby.js';
import { paintDerbyTrendBoard } from './derby-trend.js';

import { batchDecorations } from './mesh-batching.js';

const cube = new T.BoxGeometry(1, 1, 1);
const cyl = new T.CylinderGeometry(1, 1, 1, 20);
const sphere = new T.SphereGeometry(0.5, 14, 10);

// 体育场椭圆跑道几何常数（局部坐标，中心 0,0）
const STRAIGHT_HALF = 320; // L = 320，直道总长 640
const R_IN = 215;          // 内草坪护栏半径
const R_OUT = 385;         // 外护栏半径
const R_MID = (R_IN + R_OUT) / 2; // 300
const TRACK_Y = 472;       // 跑道表面距地面高度

// 基准周长（按中线计）：南直道 640 + 东半圆 π*300 + 北直道 640 + 西半圆 π*300
const SEG_STRAIGHT = STRAIGHT_HALF * 2;
const SEG_CURVE = Math.PI * R_MID;
const LAP_LEN = SEG_STRAIGHT * 2 + SEG_CURVE * 2;

// 终点线位于正面（南侧 z > 0）直道偏右 x = +200（对应 sFinish = 320 + 200 = 520）
// 全程跑 1.5 圈：起点位于背面（北侧 z < 0）直道偏左，出最后左弯后正好在正面长直道全力冲刺撞线！
const FINISH_S = STRAIGHT_HALF + 200; // 520 (在南直道 0..640 区间内)
const RACE_LAPS = 1.5;
const START_S = FINISH_S - RACE_LAPS * LAP_LEN;

/**
 * 将中线弧长 s 映射为跑道上的世界局部坐标 (x, z) 与前进朝向切线角 yaw（Three.js rotation.y，默认模型朝 +X 时）
 * laneOffset: 距内圈的径向半径 R ∈ [R_IN, R_OUT]
 */
function trackPoseAt(sRaw, radius) {
  const s = ((sRaw % LAP_LEN) + LAP_LEN) % LAP_LEN;
  // 段 1：南直道（z = +radius，x 从 -L 跑到 +L，前进方向 +X）
  if (s < SEG_STRAIGHT) {
    const u = s / SEG_STRAIGHT;
    const x = -STRAIGHT_HALF + u * SEG_STRAIGHT;
    return { x, z: radius, headingX: 1, headingZ: 0 };
  }
  // 段 2：东弯道（圆心 +L, 0，角度从 +π/2 逆时针转到 -π/2）
  const s2 = s - SEG_STRAIGHT;
  if (s2 < SEG_CURVE) {
    const frac = s2 / SEG_CURVE;
    const ang = Math.PI / 2 - frac * Math.PI; // z = R*sin(ang), x = L + R*cos(ang)
    const x = STRAIGHT_HALF + Math.cos(ang) * radius;
    const z = Math.sin(ang) * radius;
    // d/d(frac): dx = R * sin(ang) * π, dz = -R * cos(ang) * π
    return { x, z, headingX: Math.sin(ang), headingZ: -Math.cos(ang) };
  }
  // 段 3：北直道（z = -radius，x 从 +L 跑到 -L，前进方向 -X）
  const s3 = s2 - SEG_CURVE;
  if (s3 < SEG_STRAIGHT) {
    const u = s3 / SEG_STRAIGHT;
    const x = STRAIGHT_HALF - u * SEG_STRAIGHT;
    return { x, z: -radius, headingX: -1, headingZ: 0 };
  }
  // 段 4：西弯道（圆心 -L, 0，角度从 -π/2 逆时针转到 -3π/2）
  const s4 = s3 - SEG_STRAIGHT;
  const frac = s4 / SEG_CURVE;
  const ang = -Math.PI / 2 - frac * Math.PI;
  const x = -STRAIGHT_HALF + Math.cos(ang) * radius;
  const z = Math.sin(ang) * radius;
  return { x, z, headingX: Math.sin(ang), headingZ: -Math.cos(ang) };
}

function makeCanvasTex(w, h, drawFn, scale = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  if (drawFn) drawFn(ctx, w, h);
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.userData = { canvas, ctx };
  return tex;
}

/**
 * 绘制整张俯视赛马场草坪 + 泥沙6跑道 + 起终点白线高清贴图
 */
function buildTurfTexture() {
  return makeCanvasTex(1024, 640, (ctx, w, h) => {
    // 映射范围：x ∈ [-740, 740] (1480), z ∈ [-460, 460] (920)
    const sx = w / 1480;
    const sz = h / 920;
    const toX = (x) => w / 2 + x * sx;
    const toY = (z) => h / 2 + z * sz;

    // 外围深绿绒布底衬
    ctx.fillStyle = '#143828';
    ctx.fillRect(0, 0, w, h);

    // 草坪双色条纹
    for (let i = -18; i <= 18; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#1b5138' : '#1f5c40';
      ctx.fillRect(toX(i * 42), 0, 42 * sx + 1, h);
    }

    const stadiumPath = (r) => {
      ctx.beginPath();
      ctx.arc(toX(STRAIGHT_HALF), toY(0), r * sx, -Math.PI / 2, Math.PI / 2, false);
      ctx.arc(toX(-STRAIGHT_HALF), toY(0), r * sx, Math.PI / 2, -Math.PI / 2, false);
      ctx.closePath();
    };

    // 跑道外沿沙地层
    stadiumPath(R_OUT + 6);
    ctx.fillStyle = '#d9be8a';
    ctx.fill();

    stadiumPath(R_OUT);
    const sand = ctx.createRadialGradient(w / 2, h / 2, 80, w / 2, h / 2, 520);
    sand.addColorStop(0, '#8c6239');
    sand.addColorStop(0.65, '#9d6f42');
    sand.addColorStop(1, '#7f5732');
    ctx.fillStyle = sand;
    ctx.fill();

    // 6 条分道细虚线
    ctx.strokeStyle = 'rgba(255, 244, 214, 0.63)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([9, 6]);
    for (let lane = 1; lane < 6; lane++) {
      const r = R_IN + ((R_OUT - R_IN) * lane) / 6;
      stadiumPath(r);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 中央内场修剪绿茵草地
    stadiumPath(R_IN);
    ctx.save();
    ctx.clip();
    for (let i = -14; i <= 14; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#226b46' : '#287a51';
      ctx.fillRect(toX(i * 38), 0, 38 * sx + 1, h);
    }
    // 内场中心皇家金环纹章
    ctx.strokeStyle = 'rgba(246, 208, 122, 0.42)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 118 * sx, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#e3e7b9';
    ctx.textAlign = 'center';
    ctx.font = 'bold 22px Georgia,serif';
    for (const [x,word] of [[-340,'ROYAL'],[340,'DERBY']]) {
      ctx.fillText(word,toX(x),toY(0)+7);
    }

    // 内外白护栏底线
    for (const r of [R_IN, R_OUT]) {
      stadiumPath(r);
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // 南直道终点黑白棋盘线 (x = +200, z ∈ [R_IN, R_OUT])
    const fx = toX(200);
    const cellH = ((R_OUT - R_IN) * sz) / 12;
    const cellW = 7;
    for (let r = 0; r < 12; r++) {
      for (let c = 0; c < 2; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#ffffff' : '#18181b';
        ctx.fillRect(fx - cellW + c * cellW, toY(R_IN) + r * cellH, cellW, cellH + 0.5);
      }
    }

    // 北直道起跑白线 (START_S 对应北直道 x = -200, z ∈ [-R_OUT, -R_IN])
    const startPose = trackPoseAt(START_S, R_MID);
    const gx = toX(startPose.x);
    ctx.fillStyle = 'rgba(255, 238, 170, 0.85)';
    ctx.fillRect(gx - 2, toY(-R_OUT), 4, (R_OUT - R_IN) * sz);
  }, 2);
}

function makeNumberClothTex(num, saddleHex) {
  return makeCanvasTex(64, 64, (ctx, w, h) => {
    const hex = '#' + saddleHex.toString(16).padStart(6, '0');
    ctx.fillStyle = hex;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 5;
    ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 40px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(num), w / 2, h / 2 + 2);
  }, 2);
}

/**
 * 构建单匹 3D 关节赛马 + 彩衣骑师（默认朝向 +X）
 */
function createRaceHorseMesh(cfg) {
  const root = new T.Group();
  const bodyPivot = new T.Group();
  bodyPivot.position.y = 26;
  root.add(bodyPivot);

  const coatMat = new T.MeshStandardMaterial({ color: cfg.coat, roughness: 0.52, metalness: 0.08 });
  const maneMat = new T.MeshStandardMaterial({ color: cfg.mane, roughness: 0.7 });
  const saddleMat = new T.MeshStandardMaterial({ color: cfg.saddle, roughness: 0.42 });
  const whiteMat = new T.MeshStandardMaterial({ color: 0xf5f5f4, roughness: 0.55 });
  const goldMat = new T.MeshStandardMaterial({ color: 0xfbbf24, metalness: 0.65, roughness: 0.28 });

  const addPart = (parent, geo, mat, x, y, z, sx, sy, sz) => {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    parent.add(m);
    return m;
  };

  // 躯干、前胸与后臀
  addPart(bodyPivot, sphere, coatMat, 0, 2, 0, 42, 18, 15);
  addPart(bodyPivot, sphere, coatMat, 13, 3, 0, 18, 17, 14.5);
  addPart(bodyPivot, sphere, coatMat, -14, 3, 0, 17, 16.5, 14);

  // 昂扬马颈 + 马头 + 鬃毛 + 鼻梁金饰
  const neck = new T.Group();
  neck.position.set(16, 7, 0);
  neck.rotation.z = -0.52;
  bodyPivot.add(neck);
  addPart(neck, cube, coatMat, 4, 9, 0, 9, 20, 8.5);
  addPart(neck, cube, maneMat, -1, 10, 0, 4, 19, 3.5);
  addPart(neck, sphere, coatMat, 9, 19, 0, 15, 8.5, 7.5).rotation.z = -0.35;
  addPart(neck, cube, goldMat, 12, 18, 0, 3, 5, 8.2);
  for (const side of [-1, 1]) {
    addPart(neck, cube, coatMat, 5, 24, side * 2.6, 2.5, 5.5, 2);
  }

  // 飘扬马尾
  const tail = new T.Group();
  tail.position.set(-20, 6, 0);
  bodyPivot.add(tail);
  addPart(tail, sphere, maneMat, -7, -2, 0, 16, 5.5, 5).rotation.z = 0.35;

  // 彩鞍与两侧号码布
  addPart(bodyPivot, cube, saddleMat, 1, 8, 0, 16, 7, 16.2);
  const numTex = makeNumberClothTex(cfg.id, cfg.saddle);
  const marker = new T.Sprite(new T.SpriteMaterial({ map: numTex, toneMapped:false, depthTest:false }));
  marker.position.y = 66;
  marker.scale.set(30,30,1);
  marker.renderOrder = 6;
  root.add(marker);
  const numMat = new T.MeshBasicMaterial({ map: numTex, toneMapped: false });
  for (const side of [-1, 1]) {
    const badge = new T.Mesh(new T.PlaneGeometry(12, 10), numMat);
    badge.position.set(0, 4, side * 8.3);
    if (side < 0) badge.rotation.y = Math.PI;
    bodyPivot.add(badge);
  }

  // 俯身冲刺骑师（白马裤 + 彩衣 + 头盔）
  const jockey = new T.Group();
  jockey.position.set(2, 13, 0);
  bodyPivot.add(jockey);
  addPart(jockey, sphere, whiteMat, -2, 0, 0, 10, 7, 11);
  const torso = addPart(jockey, sphere, saddleMat, 3, 6, 0, 14, 9, 9.5);
  torso.rotation.z = -0.48;
  addPart(jockey, sphere, saddleMat, 10, 11, 0, 8.5, 8.5, 8);
  addPart(jockey, cube, goldMat, 13.5, 10.5, 0, 4, 2, 7.5); // 帽檐

  // 四条关节腿（前左、前右、后左、后右）
  const legs = [];
  const legPositions = [
    [13, -3, 4.8],
    [13, -3, -4.8],
    [-13, -3, 4.8],
    [-13, -3, -4.8],
  ];
  for (const [lx, ly, lz] of legPositions) {
    const leg = new T.Group();
    leg.position.set(lx, ly, lz);
    bodyPivot.add(leg);
    addPart(leg, cube, coatMat, 0, -7, 0, 4.2, 14, 3.8);
    addPart(leg, cube, whiteMat, 0, -15, 0, 3.4, 7, 3.2);
    addPart(leg, cube, maneMat, 0.5, -19, 0, 4.4, 2.8, 3.8);
    legs.push(leg);
  }

  // 脚下贴地阴影 + 末脚冲刺金色光环
  const shadow = new T.Mesh(
    new T.CircleGeometry(18, 16),
    new T.MeshBasicMaterial({ color: 0x07150e, transparent: true, opacity: 0.42, depthWrite: false })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.scale.set(1.35, 0.72, 1);
  shadow.position.y = 0.8;
  root.add(shadow);

  const aura = new T.Mesh(
    new T.RingGeometry(15, 25, 24),
    new T.MeshBasicMaterial({
      color: 0xffdf5e,
      transparent: true,
      opacity: 0,
      side: T.DoubleSide,
      depthWrite: false,
      blending: T.AdditiveBlending,
      toneMapped: false,
    })
  );
  aura.rotation.x = -Math.PI / 2;
  aura.position.y = 1.6;
  root.add(aura);

  return { root, bodyPivot, neck, tail, jockey, legs, aura, marker };
}

/**
 * 在大厅创建整座《黄金皇家赛马机》沙盘及周边 6 把丝绒圆凳
 */
export function makeHorseDerbyTable(room, obstacles, station, compact = false) {
  const group = new T.Group();
  group.position.set(station.x, 0, station.z);
  room.add(group);

  const walnut = new T.MeshStandardMaterial({ color: 0x4b2f23, roughness: 0.46, metalness: 0.12 });
  const darkBase = new T.MeshStandardMaterial({ color: 0x1e1824, roughness: 0.62 });
  const brass = new T.MeshStandardMaterial({ color: 0xc99e56, metalness: 0.68, roughness: 0.28 });
  const railWhite = new T.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.4 });
  const crimson = new T.MeshStandardMaterial({ color: 0x8b263e, roughness: 0.48 });
  const neonGold = new T.MeshBasicMaterial({ color: 0xffe096, toneMapped: false });

  const addMesh = (parent, geo, mat, x, y, z, sx, sy, sz) => {
    const m = new T.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    parent.add(m);
    return m;
  };

  const staticDecor = new T.Group();
  group.add(staticDecor);

  // 1. 皇家基座与胡桃木包铜沙盘台体（总宽 1520，深 980，台面高 472）
  addMesh(staticDecor, cube, darkBase, 0, 36, 0, 1400, 72, 860);
  addMesh(staticDecor, cube, brass, 0, 76, 0, 1424, 12, 884);
  addMesh(staticDecor, cube, walnut, 0, 258, 0, 1460, 352, 920);
  addMesh(staticDecor, cube, darkBase, 0, 450, 0, 1536, 32, 996);
  addMesh(staticDecor, cube, brass, 0, 468, 0, 1554, 6, 1014);

  // 四边胡桃木扶手护舷 + 黄铜包角 + 暖金灯带
  addMesh(staticDecor, cube, walnut, 0, 492, 482, 1540, 30, 52);
  addMesh(staticDecor, cube, walnut, 0, 492, -482, 1540, 30, 52);
  addMesh(staticDecor, cube, walnut, -748, 492, 0, 52, 30, 920);
  addMesh(staticDecor, cube, walnut, 748, 492, 0, 52, 30, 920);
  addMesh(staticDecor, cube, neonGold, 0, 438, 463, 1420, 6, 6);
  addMesh(staticDecor, cube, neonGold, 0, 438, -463, 1420, 6, 6);
  addMesh(staticDecor, cube, neonGold, -733, 438, 0, 6, 6, 860);
  addMesh(staticDecor, cube, neonGold, 733, 438, 0, 6, 6, 860);

  // 2. 跑道与绿茵场平面
  const turfTex = buildTurfTexture();
  const turf = new T.Mesh(
    new T.PlaneGeometry(1480, 920),
    new T.MeshStandardMaterial({ map: turfTex, roughness: 0.78, metalness: 0.04 })
  );
  turf.rotation.x = -Math.PI / 2;
  turf.position.y = TRACK_Y + 0.5;
  group.add(turf);

  // 跑道白色立柱小护栏（内圈）
  for (let i = 0; i < 28; i++) {
    const pose = trackPoseAt((i / 28) * LAP_LEN, R_IN - 4);
    addMesh(staticDecor, cyl, railWhite, pose.x, TRACK_Y + 9, pose.z, 2.2, 18, 2.2);
  }

  // 3. 正面直道终点红金凯旋拱门 (x = 200, 跨度 z ∈ [R_IN - 14, R_OUT + 14])
  const archX = 200;
  const zInner = R_IN - 12;
  const zOuter = R_OUT + 12;
  const zMid = (zInner + zOuter) / 2;
  const archSpan = zOuter - zInner;
  addMesh(staticDecor, cyl, brass, archX, TRACK_Y + 62, zInner, 5, 124, 5);
  addMesh(staticDecor, cyl, brass, archX, TRACK_Y + 62, zOuter, 5, 124, 5);
  addMesh(staticDecor, cube, crimson, archX, TRACK_Y + 118, zMid, 16, 22, archSpan + 18);
  addMesh(staticDecor, cube, brass, archX, TRACK_Y + 131, zMid, 20, 5, archSpan + 24);
  const finishBannerTex = makeCanvasTex(256, 48, (ctx, w, h) => {
    ctx.fillStyle = '#7f1d1d';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#fde68a';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, w - 4, h - 4);
    ctx.fillStyle = '#fef08a';
    ctx.font = '900 24px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★ FINISH 终点 ★', w / 2, h / 2 + 1);
  }, 2);
  const bannerMat = new T.MeshBasicMaterial({ map: finishBannerTex, toneMapped: false });
  for (const dir of [-1, 1]) {
    const p = new T.Mesh(new T.PlaneGeometry(archSpan, 18), bannerMat);
    p.position.set(archX + dir * 8.5, TRACK_Y + 118, zMid);
    p.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    group.add(p);
  }

  // 4. 北侧背面直道机械起跑闸门架（开赛瞬间双门弹开）
  const startMid = trackPoseAt(START_S, R_MID);
  const gateGroup = new T.Group();
  gateGroup.position.set(startMid.x, TRACK_Y, startMid.z);
  group.add(gateGroup);
  const halfTrackW = (R_OUT - R_IN) / 2 + 10;
  addMesh(gateGroup, cyl, railWhite, 0, 44, -halfTrackW, 4, 88, 4);
  addMesh(gateGroup, cyl, railWhite, 0, 44, halfTrackW, 4, 88, 4);
  addMesh(gateGroup, cube, brass, 0, 86, 0, 14, 10, halfTrackW * 2 + 12);

  const gateDoors = [];
  for (let lane = 0; lane < 6; lane++) {
    const zLocal = -((R_OUT - R_IN) / 2) + ((lane + 0.5) * (R_OUT - R_IN)) / 6;
    const hinge = new T.Group();
    hinge.position.set(-4, 24, zLocal - 10);
    gateGroup.add(hinge);
    addMesh(hinge, cube, railWhite, 0, 0, 10, 3, 24, 19);
    gateDoors.push(hinge);
  }

  // 5. 中央四面皇家金冠动态计分塔（高控制在 830 以内，不挡后方推币机视线，且全厅可见！）
  const tower = new T.Group();
  tower.position.set(0, TRACK_Y, 0);
  group.add(tower);
  addMesh(tower, cyl, darkBase, 0, 16, 0, 105, 32, 105);
  addMesh(tower, cyl, brass, 0, 35, 0, 112, 6, 112);
  addMesh(tower, cube, walnut, 0, 115, 0, 148, 155, 148);
  addMesh(tower, cube, darkBase, 0, 228, 0, 246, 112, 246);
  addMesh(tower, cube, brass, 0, 288, 0, 260, 10, 260);

  // 塔顶旋转立体黄金皇冠
  const crown = new T.Group();
  crown.position.set(0, 328, 0);
  tower.add(crown);
  const crownRing = new T.Mesh(new T.TorusGeometry(42, 6, 8, 24), brass);
  crownRing.rotation.x = Math.PI / 2;
  crown.add(crownRing);
  for (let k = 0; k < 6; k++) {
    const a = (k * Math.PI) / 3;
    const spike = addMesh(crown, cyl, brass, Math.cos(a) * 40, 18, Math.sin(a) * 40, 5, 34, 5);
    spike.rotation.z = -Math.cos(a) * 0.18;
    spike.rotation.x = Math.sin(a) * 0.18;
    addMesh(crown, sphere, neonGold, Math.cos(a) * 44, 37, Math.sin(a) * 44, 11, 11, 11);
  }

  // 四面高清赛况电子屏
  const towerTex = makeCanvasTex(512, 240);
  const screenMat = new T.MeshBasicMaterial({ map: towerTex, toneMapped: false });
  for (const [dx, dz, ry] of [
    [0, 125, 0],
    [0, -125, Math.PI],
    [125, 0, Math.PI / 2],
    [-125, 0, -Math.PI / 2],
  ]) {
    const lcd = new T.Mesh(new T.PlaneGeometry(228, 98), screenMat);
    lcd.position.set(dx, 228, dz);
    lcd.rotation.y = ry;
    tower.add(lcd);
  }

  // 6. 外围 6 把皇家丝绒圆凳 + 对应台沿金属押注铭牌
  const stoolCoords = [
    [-390, 620, 0],
    [390, 620, 0],
    [-390, -620, Math.PI],
    [390, -620, Math.PI],
    [-885, 0, Math.PI / 2],
    [885, 0, -Math.PI / 2],
  ];
  for (const [sx, sz] of stoolCoords) {
    addMesh(staticDecor, cyl, darkBase, sx, 15, sz, 112, 28, 112);
    addMesh(staticDecor, cyl, brass, sx, 190, sz, 26, 330, 26);
    addMesh(staticDecor, cyl, brass, sx, 355, sz, 120, 16, 120);
    addMesh(staticDecor, cyl, crimson, sx, 382, sz, 124, 42, 124);
  }

  // 正面皇家赛马铭牌
  const frontSignTex = makeCanvasTex(640, 96, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, '#2a1810');
    g.addColorStop(0.5, '#4b2c18');
    g.addColorStop(1, '#2a1810');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#f3c978';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, w - 8, h - 8);
    ctx.fillStyle = '#ffe59e';
    ctx.font = '900 44px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('🐎 黄金皇家赛马机 · ROYAL DERBY', w / 2, h / 2 + 2);
  }, 2);
  const signMesh = new T.Mesh(new T.PlaneGeometry(540, 78), new T.MeshBasicMaterial({ map: frontSignTex, toneMapped: false }));
  signMesh.position.set(0, 285, 464);
  group.add(signMesh);

  // 7. 6 匹 3D 赛马实例
  const horses = DERBY_HORSES.map((cfg) => createRaceHorseMesh(cfg));
  for (const h of horses) {
    h.root.position.y = TRACK_Y + 0.6;
    group.add(h.root);
  }
  batchDecorations(staticDecor);
  batchDecorations(crown);
  const viewerLayer = 2;
  group.traverse(object => object.layers.enable(viewerLayer));
  horses.forEach(h => h.marker.layers.set(viewerLayer));
  const camera = new T.OrthographicCamera(-1,1,1,-1,1,6500);
  camera.layers.set(viewerLayer);
  let previousAspect = 0;
  function frameCamera(aspect) {
    if (aspect === previousAspect) return camera;
    previousAspect = aspect;
    const vertical = aspect < .86;
    const height = vertical ? Math.max(1530, 1050/aspect) : Math.max(960, 1570/aspect);
    camera.top = height/2; camera.bottom = -camera.top;
    camera.right = height*aspect/2; camera.left = -camera.right;
    const y = room.position.y + TRACK_Y;
    camera.position.set(station.x + (vertical ? 880 : 0), y+2150, station.z + (vertical ? 0 : 950));
    camera.lookAt(station.x,y,station.z);
    camera.updateProjectionMatrix();
    return camera;
  }

  // 碰撞障碍物（把沙盘与贴边圆凳圈入，四周走道依然宽达 1000+）
  obstacles.push({ x: station.x, z: station.z, w: 1860, d: 1320 });

  // 8. 赛马台旁「彩票店风格」双面立式高清走势图大看板（仅在主大厅层可见，不遮挡俯瞰跑马特写）
  const trendStand = new T.Group();
  const trendOffsetX = -1060;
  const trendOffsetZ = -340;
  trendStand.position.set(trendOffsetX, 0, trendOffsetZ);
  // 斜向东北方（面向从推币机区走来与赛马台旁的玩家），背面亦同步显示走势图
  trendStand.rotation.y = Math.PI - 0.36;
  group.add(trendStand);

  const trendDecor = new T.Group();
  trendStand.add(trendDecor);

  const markerRed = new T.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35 });
  const markerBlue = new T.MeshStandardMaterial({ color: 0x2563eb, roughness: 0.35 });
  const markerInk = new T.MeshStandardMaterial({ color: 0x18181b, roughness: 0.4 });
  const chalkWood = new T.MeshStandardMaterial({ color: 0x854d0e, roughness: 0.55 });

  // 底座与双黄铜立柱支架
  addMesh(trendDecor, cube, darkBase, 0, 22, 0, 620, 44, 210);
  addMesh(trendDecor, cube, brass, 0, 48, 0, 636, 10, 224);
  for (const sx of [-285, 285]) {
    addMesh(trendDecor, cube, walnut, sx, 620, 0, 38, 1140, 68);
    addMesh(trendDecor, cube, brass, sx, 620, 36, 14, 1120, 6);
    addMesh(trendDecor, cube, brass, sx, 620, -36, 14, 1120, 6);
    // 两侧立柱暖金装饰灯条
    addMesh(trendDecor, cube, neonGold, sx + (sx < 0 ? -21 : 21), 830, 0, 5, 620, 8);
  }
  // 下部胡桃木裙板（带黄铜横撑）
  addMesh(trendDecor, cube, walnut, 0, 278, 0, 540, 440, 42);
  addMesh(trendDecor, cube, brass, 0, 502, 0, 590, 14, 72);
  // 走势图主体厚木背框与四边红金画框
  addMesh(trendDecor, cube, walnut, 0, 835, 0, 574, 626, 46);
  addMesh(trendDecor, cube, crimson, 0, 1188, 0, 614, 76, 84);
  addMesh(trendDecor, cube, brass, 0, 1230, 0, 630, 10, 94);
  addMesh(trendDecor, cube, brass, 0, 1146, 0, 620, 10, 88);

  // 顶部复古射灯臂（正反双侧照亮白板）
  for (const dir of [-1, 1]) {
    addMesh(trendDecor, cube, brass, -140, 1218, dir * 68, 8, 8, 92);
    addMesh(trendDecor, cube, brass, 140, 1218, dir * 68, 8, 8, 92);
    addMesh(trendDecor, cube, darkBase, 0, 1216, dir * 112, 340, 18, 28);
    addMesh(trendDecor, cube, neonGold, 0, 1205, dir * 112, 316, 5, 16);
    // 彩票店经典白板笔槽 + 红蓝黑三支记号笔 + 板擦
    addMesh(trendDecor, cube, brass, 0, 520, dir * 48, 536, 12, 42);
    addMesh(trendDecor, cyl, markerRed, -150, 532, dir * 54, 5, 62, 5).rotation.z = Math.PI / 2;
    addMesh(trendDecor, cyl, markerBlue, -68, 532, dir * 54, 5, 62, 5).rotation.z = Math.PI / 2;
    addMesh(trendDecor, cyl, markerInk, 14, 532, dir * 54, 5, 62, 5).rotation.z = Math.PI / 2;
    addMesh(trendDecor, cube, chalkWood, 150, 534, dir * 54, 72, 20, 26);
  }

  // 顶部灯箱招牌贴图
  const trendMarqueeTex = makeCanvasTex(512, 72, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, '#7f1d1d');
    g.addColorStop(0.5, '#b91c1c');
    g.addColorStop(1, '#7f1d1d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 4;
    ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = '#fef08a';
    ctx.font = '900 34px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('📈 彩票店级赛马走势图', w / 2, h / 2 + 1);
  }, 2);
  const trendMarqueeMat = new T.MeshBasicMaterial({ map: trendMarqueeTex, toneMapped: false });
  for (const dir of [-1, 1]) {
    const m = new T.Mesh(new T.PlaneGeometry(576, 60), trendMarqueeMat);
    m.position.set(0, 1188, dir * 43);
    if (dir < 0) m.rotation.y = Math.PI;
    trendStand.add(m);
  }

  // 双面高清 1024×1120 走势图白板（可射线点击直接打开 30 期完整互动走势大表）
  const trendTex = makeCanvasTex(1024, 1120, (ctx, w, h) => {
    paintDerbyTrendBoard(ctx, w, h, [], { roundId: 1, phase: 'betting' });
  }, compact ? 1 : 1.5);
  const trendScreenMat = new T.MeshBasicMaterial({ map: trendTex, toneMapped: false });
  const trendHitTargets = [];
  for (const dir of [-1, 1]) {
    const board = new T.Mesh(new T.PlaneGeometry(542, 594), trendScreenMat);
    board.position.set(0, 835, dir * 24.5);
    if (dir < 0) board.rotation.y = Math.PI;
    board.userData.derbyTrendBoard = true;
    trendStand.add(board);
    trendHitTargets.push(board);
  }

  batchDecorations(trendDecor);

  const trendObstacle = {
    x: station.x + trendOffsetX,
    z: station.z + trendOffsetZ,
    w: 440,
    d: 260,
  };

  let lastTowerKey = '';
  let lastTrendKey = '';

  function paintTrendScreen(state) {
    const history = Array.isArray(state?.history) ? state.history : [];
    const latest = history[0];
    const key = `${state?.roundId ?? 1}|${state?.phase ?? 'betting'}|${history.length}|${latest?.roundId ?? 0}|${latest?.quinella ?? ''}`;
    if (key === lastTrendKey) return;
    lastTrendKey = key;
    const { ctx } = trendTex.userData;
    paintDerbyTrendBoard(ctx, 1024, 1120, history, {
      roundId: state?.roundId,
      phase: state?.phase,
    });
    trendTex.needsUpdate = true;
  }

  function paintTowerScreen(state, liveRanks) {
    const phase = state?.phase || 'betting';
    const sec = Math.ceil((state?.remainingMs ?? 0) / 1000);
    const roundId = state?.roundId ?? 1;
    const special = state?.special || 'normal';
    const rankKey = phase === 'racing' && liveRanks ? liveRanks.slice(0, 3).map((r) => r.id).join('-') : '';
    const winKey = state?.winner ? `${state.winner.first}-${state.winner.second}` : '';
    const key = `${roundId}|${phase}|${sec}|${special}|${rankKey}|${winKey}`;
    if (key === lastTowerKey) return;
    lastTowerKey = key;

    const { ctx, canvas } = towerTex.userData;
    const w = canvas.width, h = canvas.height;
    ctx.fillStyle = '#0f1722';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = special === 'double' ? '#fbbf24' : special === 'dark' ? '#f43f5e' : '#b48a4e';
    ctx.lineWidth = 5;
    ctx.strokeRect(5, 5, w - 10, h - 10);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // 顶栏标题
    ctx.fillStyle = '#fde68a';
    ctx.font = 'bold 24px "Microsoft YaHei", sans-serif';
    ctx.fillText(`第 #${roundId} 场 · ${DERBY_SPECIAL_LABELS[special] || '皇家赛马'}`, w / 2, 34);

    if (phase === 'idle') {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '900 34px "Microsoft YaHei", sans-serif';
      ctx.fillText('💤 赛马休眠待机中', w / 2, 102);
      ctx.fillStyle = '#cbd5e1';
      ctx.font = 'bold 26px "Microsoft YaHei", sans-serif';
      ctx.fillText('走近坐上赛马座椅 · 自动开启新局', w / 2, 166);
    } else if (phase === 'betting') {
      ctx.fillStyle = '#86efac';
      ctx.font = '900 32px "Microsoft YaHei", sans-serif';
      ctx.fillText('开放押注中 · 走近按 E 下注', w / 2, 92);
      ctx.fillStyle = sec <= 5 ? '#fb7185' : '#ffd452';
      ctx.font = '900 72px monospace';
      ctx.fillText(`${String(sec).padStart(2, '0')}s`, w / 2, 168);
    } else if (phase === 'racing') {
      ctx.fillStyle = '#fda4af';
      ctx.font = '900 30px "Microsoft YaHei", sans-serif';
      ctx.fillText('🔥 骏马冲刺中 · 实时领先', w / 2, 86);
      if (liveRanks && liveRanks.length >= 3) {
        ctx.font = '900 42px "Microsoft YaHei", sans-serif';
        ctx.fillStyle = '#fef08a';
        ctx.fillText(
          `🥇#${liveRanks[0].id}   🥈#${liveRanks[1].id}   🥉#${liveRanks[2].id}`,
          w / 2,
          162
        );
      }
    } else if (phase === 'result' && state?.winner) {
      const { first, second, quinella } = state.winner;
      const qOdds = state.quinellaOdds?.[quinella] ?? '';
      ctx.fillStyle = '#fde047';
      ctx.font = '900 36px "Microsoft YaHei", sans-serif';
      ctx.fillText(`🏆 冠军 #${first} · 亚军 #${second}`, w / 2, 96);
      ctx.fillStyle = '#67e8f9';
      ctx.font = 'bold 30px "Microsoft YaHei", sans-serif';
      ctx.fillText(`连赢 [${quinella}] 赔率 ${qOdds}×`, w / 2, 166);
    }

    towerTex.needsUpdate = true;
  }

  /**
   * 每帧更新 3D 赛马姿态、机械闸门开关与中央计分塔
   * @param {object} state 当前公开赛马快照（含本地平滑递增的 liveElapsedMs）
   * @param {number} nowSec 秒级动画时钟
   */
  function update(state, nowSec) {
    const phase = state?.phase || 'betting';
    crown.rotation.y = nowSec * (phase === 'idle' ? 0.18 : 0.85);

    const duration = Math.max(1, state?.durationMs || 12500);
    const elapsed = Math.max(0, state?.liveElapsedMs ?? state?.elapsedMs ?? 0);

    // 闸门开合动画
    const gateOpen = phase === 'betting' || phase === 'idle' ? 0 : Math.min(1, elapsed / 220);
    for (const door of gateDoors) {
      door.rotation.y = -gateOpen * 1.48;
    }

    let liveRanks = null;
    if (phase === 'betting' || phase === 'idle' || !state?.racePlan) {
      // 赛前各马在起跑闸门内蓄势待发（轻微原地踏步点头）
      for (let i = 0; i < 6; i++) {
        const h = horses[i];
        const laneR = R_IN + 16 + (i * (R_OUT - R_IN - 32)) / 5;
        const pose = trackPoseAt(START_S - 8, laneR);
        h.root.position.set(pose.x, TRACK_Y + 0.6, pose.z);
        h.root.rotation.y = Math.atan2(-pose.headingZ, pose.headingX);
        const idle = Math.sin(nowSec * 3.5 + i * 1.3);
        h.bodyPivot.position.y = 26 + Math.abs(idle) * 0.8;
        h.bodyPivot.rotation.z = 0;
        h.neck.rotation.z = -0.52 + idle * 0.05;
        h.aura.material.opacity = 0;
        for (let k = 0; k < 4; k++) h.legs[k].rotation.z = 0;
      }
    } else {
      const progress01 = phase === 'result' ? 1 : Math.min(1, elapsed / duration);
      const sampled = sampleDerbyRace(state.racePlan, progress01);
      liveRanks = [...sampled].sort((a, b) => a.rank - b.rank);

      for (let i = 0; i < 6; i++) {
        const st = sampled[i];
        const h = horses[i];
        // 内道靠拢效应：起跑在各自固定泳道，开跑后前名次略向内栏贴靠但保持错位不重叠
        const baseLaneR = R_IN + 16 + (i * (R_OUT - R_IN - 32)) / 5;
        const packR = R_IN + 18 + (st.rank - 1) * 18 + ((i % 2) * 5);
        const blend = Math.min(1, progress01 * 3.5);
        const laneR = baseLaneR * (1 - blend * 0.55) + packR * (blend * 0.55);

        const sArc = START_S + st.distance * (RACE_LAPS * LAP_LEN);
        const pose = trackPoseAt(sArc, laneR);
        h.root.position.set(pose.x, TRACK_Y + 0.6, pose.z);
        h.root.rotation.y = Math.atan2(-pose.headingZ, pose.headingX);

        // 四蹄奔跑动画（频率随实时速度变化，冲线进入 result 后转为小步慢跑致意）
        const activeSpeed = phase === 'result' ? 0.25 : st.speed;
        const stridePhase = nowSec * (11 + activeSpeed * 11) + i * 1.7;
        const amp = phase === 'result' ? 0.22 : Math.min(0.88, 0.35 + activeSpeed * 0.45);
        h.bodyPivot.position.y = 26 + Math.abs(Math.sin(stridePhase)) * (phase === 'result' ? 1.5 : 4.2);
        h.bodyPivot.rotation.z = Math.cos(stridePhase) * 0.09 * amp;
        h.neck.rotation.z = -0.55 + Math.sin(stridePhase) * 0.14 * amp;
        h.tail.rotation.z = Math.sin(stridePhase * 1.3) * 0.22;
        h.jockey.position.y = 13 + Math.max(0, Math.sin(stridePhase + 0.5)) * 1.8 * amp;

        // 对角四拍步态
        h.legs[0].rotation.z = Math.sin(stridePhase) * amp;
        h.legs[1].rotation.z = Math.sin(stridePhase + 0.7) * amp;
        h.legs[2].rotation.z = -Math.sin(stridePhase + 0.35) * amp;
        h.legs[3].rotation.z = -Math.sin(stridePhase + 1.05) * amp;

        // 末脚大招冲刺或冠军冲线金色光环
        const showAura = (phase === 'racing' && st.boosting) || (phase === 'result' && st.rank === 1);
        h.aura.material.opacity = showAura ? 0.55 + 0.25 * Math.sin(nowSec * 12) : 0;
        if (showAura) h.aura.scale.setScalar(1 + 0.08 * Math.sin(nowSec * 10));
      }
    }

    paintTowerScreen(state, liveRanks);
    paintTrendScreen(state);
    return liveRanks;
  }

  return { group, update, frameCamera, viewerLayer, trendStand, trendHitTargets, trendObstacle };
}
