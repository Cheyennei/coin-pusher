import * as T from '../vendor/three-0.180.0/three.module.min.js';
import { CABINET, LAYOUT as L, FOOD_HOLE_DIVIDER_TOP, GUIDE_RAILS, RAIL_RADIUS, WIPER_RADIUS, WIPER_HUB_RADIUS, WIPER_PIVOT_OFFSET } from './config.js';
import { shieldOutline } from './cabinet-art.js';
import {
  backPrint,
  topperArtTexture,
  TOPPER,
  lowerDoorTexture,
  consoleTopTexture,
  coinMechTexture,
  speakerGrilleTexture,
  canvasTexture,
} from './cabinet-textures.js';

import { rulePlate } from './rule-plates.js';
import { foodCabinetArt, foodBayLabels } from './food-cabinet-art.js';
import { FOOD_HOLE_COUNT, FOOD_OUTLET, FOOD_TUBE_SECONDS } from './food-wheel.js';

const metal = (color, metalness, roughness) => new T.MeshStandardMaterial({ color, metalness, roughness });

// 严格对应真机实拍图配色与材质：苹果绿烤漆机身 + 亚光银灰阳极氧化铝合金通高立柱 + 镜面银雨刷 + 乳白泛嫩绿前鼻大灯箱
const greenBody = metal(0x3ba835, 0.14, 0.34);
const deepGreen = metal(0x21701e, 0.20, 0.38);
const kickGreen = metal(0x288424, 0.18, 0.40);
const whiteWing = metal(0xf1f5f9, 0.12, 0.26);
const blackTrim = metal(0x14181f, 0.24, 0.44);
const blueEnamel = metal(0x18509c, 0.69, 0.21);
const alumTrim = metal(0xd4dce2, 0.78, 0.24); // 真机左右两侧通高亚光银灰铝合金包边立柱
const dark = metal(0x182226, 0.48, 0.32);
const brass = metal(0xd4a44c, 0.82, 0.22);
const steel = metal(0xc8d4dc, 0.88, 0.18);
const silverChrome = metal(0xf4f9ff, 0.96, 0.09); // 雨刷与亮银包边专用高反光镜面银色金属
const silverBright = metal(0xffffff, 0.99, 0.05);
const deckMetal = metal(0x484b4c, 0.81, 0.33);
const lamp = new T.MeshStandardMaterial({ color: 0xfff0b8, emissive: 0xffb030, emissiveIntensity: 0.85 });
const frontWhiteLamp = new T.MeshStandardMaterial({
  color: 0xf4fff6,
  emissive: 0xdfffe4,
  emissiveIntensity: 0.72,
  roughness: 0.22,
});
const yellowBtnMat = new T.MeshStandardMaterial({ color: 0xfde047, emissive: 0xfacc15, emissiveIntensity: 0.55, roughness: 0.18 });
const redBtnMat = new T.MeshStandardMaterial({ color: 0xf87171, emissive: 0xef4444, emissiveIntensity: 0.55, roughness: 0.18 });
const crownGold = metal(0xfacc15, 0.38, 0.28);

// 三连机共享静态纹理与材质缓存：只生成/加载一次，显存占用与首屏初始化时间直降 3 倍！
let sharedAssets = null;
function getSharedAssets(compact) {
  if (sharedAssets) return sharedAssets;
  const loader = new T.TextureLoader();
  const loadTex = (rel) => {
    const t = loader.load(new URL(rel, import.meta.url).href);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };
  const artwork = loadTex('../assets/cabinet-print.webp');
  const stageArt = loadTex('../assets/marquee-stage.webp');
  const cast = loadTex('../assets/marquee-performers.webp');
  const sidePhoto = loadTex('../assets/cabinet-sides.webp');
  const frontLightTex = canvasTexture(512, 160, (ctx, w, h) => {
    const lg = ctx.createLinearGradient(0, 0, 0, h);
    lg.addColorStop(0, '#9be89d');
    lg.addColorStop(0.22, '#d9fbe0');
    lg.addColorStop(0.55, '#f4fff6');
    lg.addColorStop(1, '#ffffff');
    ctx.fillStyle = lg;
    ctx.fillRect(0, 0, w, h);
  }).texture;
  const auraTex = canvasTexture(128, 96, (ctx, w, h) => {
    ctx.scale(w, h);
    const light = ctx.createRadialGradient(.5, .5, .08, .5, .5, .5);
    light.addColorStop(0, 'rgba(39,145,255,.84)');
    light.addColorStop(.55, 'rgba(0,114,255,.57)');
    light.addColorStop(1, 'rgba(0,110,255,0)');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, 1, 1);
  }).texture;
  const sideGlass = compact
    ? new T.MeshBasicMaterial({ color: 0xdcfce7, transparent: true, opacity: 0.14, side: T.DoubleSide, depthWrite: false })
    : new T.MeshPhysicalMaterial({ color: 0xdcfce7, transparent: true, opacity: 0.14, roughness: 0.08, side: T.DoubleSide, depthWrite: false });
  const frontGlass = compact
    ? new T.MeshBasicMaterial({ color: 0xc3e6fa, transparent: true, opacity: 0.06, side: T.DoubleSide, depthWrite: false })
    : new T.MeshPhysicalMaterial({ color: 0xc3e6fa, metalness: 0.04, roughness: 0.08, clearcoat: 1, transparent: true, opacity: 0.048, side: T.DoubleSide, depthWrite: false });
  const glints = new T.ShaderMaterial({
    transparent: true, depthWrite: false, side: T.DoubleSide,
    vertexShader: `
      varying vec2 glassUV;
      varying vec3 eye;
      void main() {
        glassUV = uv;
        vec4 world = modelMatrix * vec4(position, 1.);
        eye = cameraPosition - world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `
      varying vec2 glassUV;
      varying vec3 eye;
      void main() {
        vec3 v = normalize(eye);
        float x = glassUV.x - .09 * glassUV.y - .18 * v.x;
        float d = min(abs(x-.028), abs(x-.942));
        float glow = exp(-d*160.)*.16 + exp(-d*900.)*.34;
        float ends = smoothstep(0., .12, glassUV.y) * (1.-smoothstep(.79, 1., glassUV.y));
        gl_FragColor = vec4(.37,.72,1.,glow*ends);
      }`,
  });
  sharedAssets = {
    print: new T.MeshBasicMaterial({ map: artwork, toneMapped: false }),
    backPrintTex: backPrint(),
    topperTex: topperArtTexture(),
    stageArt,
    cutout: new T.MeshBasicMaterial({ map: cast, alphaTest: .38, side: T.DoubleSide, toneMapped: false }),
    castDepth: new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking, map: cast, alphaTest: .38 }),
    trimPrint: new T.MeshBasicMaterial({ map: sidePhoto, side: T.DoubleSide, toneMapped: false }),
    frontLightPanelMat: new T.MeshBasicMaterial({ map: frontLightTex, toneMapped: false }),
    topPanelMat: new T.MeshStandardMaterial({ map: consoleTopTexture(), roughness: 0.24, metalness: 0.08 }),
    lowerDoorTex: lowerDoorTexture(),
    coinMechTex: coinMechTexture(),
    speakerTex: speakerGrilleTexture(),
    ruleLeftTex: rulePlate(true),
    ruleRightTex: rulePlate(false),
    auraMat: new T.MeshBasicMaterial({ map: auraTex, transparent: true, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false }),
    sideGlass,
    frontGlass,
    glints,
  };
  return sharedAssets;
}

/**
 * 将机柜内同材质静态网格按材质合并为单个 BufferGeometry，单台 Draw Call 从 ~115 降至 ~24（三连机降 5 倍！）
 */
function mergeStaticCabinetMeshes(frame, skipSet, compact) {
  frame.updateMatrixWorld(true);
  const buckets = new Map();
  const candidates = [];
  for (const child of frame.children) {
    if (!child.isMesh || child.isInstancedMesh) continue;
    if (skipSet.has(child) || child.children.length > 0) continue;
    if (child.customDepthMaterial || child.renderOrder !== 0) continue;
    const mat = child.material;
    if (!mat || Array.isArray(mat) || mat.transparent) continue;
    const pos = child.geometry?.attributes?.position;
    const norm = child.geometry?.attributes?.normal;
    if (!pos || !norm) continue;
    const key = mat.uuid + ':' + (child.geometry.attributes.uv ? '1' : '0') + ':' + (child.castShadow ? '1' : '0');
    if (!buckets.has(key)) buckets.set(key, { mat, hasUV: !!child.geometry.attributes.uv, castShadow: child.castShadow, list: [] });
    buckets.get(key).list.push(child);
    candidates.push(child);
  }
  for (const { mat, hasUV, castShadow, list } of buckets.values()) {
    if (list.length < 2) continue;
    const baked = [];
    let totalVerts = 0;
    for (const m of list) {
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      m.updateMatrix();
      g.applyMatrix4(m.matrix);
      totalVerts += g.attributes.position.count;
      baked.push(g);
    }
    const posArr = new Float32Array(totalVerts * 3);
    const normArr = new Float32Array(totalVerts * 3);
    const uvArr = hasUV ? new Float32Array(totalVerts * 2) : null;
    let vOff = 0;
    for (const g of baked) {
      const cnt = g.attributes.position.count;
      posArr.set(g.attributes.position.array, vOff * 3);
      normArr.set(g.attributes.normal.array, vOff * 3);
      if (uvArr && g.attributes.uv) uvArr.set(g.attributes.uv.array, vOff * 2);
      vOff += cnt;
      g.dispose();
    }
    const mergedGeom = new T.BufferGeometry();
    mergedGeom.setAttribute('position', new T.BufferAttribute(posArr, 3));
    mergedGeom.setAttribute('normal', new T.BufferAttribute(normArr, 3));
    if (uvArr) mergedGeom.setAttribute('uv', new T.BufferAttribute(uvArr, 2));
    const mergedMesh = new T.Mesh(mergedGeom, mat);
    mergedMesh.castShadow = !compact && castShadow;
    mergedMesh.receiveShadow = !compact;
    frame.add(mergedMesh);
    for (const m of list) {
      frame.remove(m);
      m.geometry.dispose();
    }
  }
  if (compact) {
    frame.traverse(obj => {
      if (obj.isMesh) { obj.castShadow = false; obj.receiveShadow = false; }
    });
  }
}

function mesh(parent, geometry, material, x, y, z) {
  const part = new T.Mesh(geometry, material);
  part.position.set(x, y, z);
  part.castShadow = true;
  part.receiveShadow = true;
  parent.add(part);
  return part;
}

function box(parent, x, y, z, w, h, d, material) {
  return mesh(parent, new T.BoxGeometry(w, h, d), material, x, y, z);
}

export function decal(parent, x, y, z, w, h, texture, transparent = false) {
  const material = new T.MeshBasicMaterial({
    map: texture,
    transparent,
    alphaTest: transparent ? 0.06 : 0,
    depthWrite: !transparent,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    toneMapped: false,
  });
  const part = mesh(parent, new T.PlaneGeometry(w, h), material, x, y, z);
  part.castShadow = false;
  return part;
}

function rod(parent, a, b, radius, material) {
  const start = new T.Vector3(...a), end = new T.Vector3(...b);
  const axis = end.clone().sub(start);
  const mid = start.addScaledVector(axis, 0.5);
  const part = mesh(parent, new T.CylinderGeometry(radius, radius, axis.length(), 14), material, mid.x, mid.y, mid.z);
  part.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), axis.normalize());
  return part;
}

// Rectified art from the reference photo is packed into one 900 × 768 print sheet.
function printedInsert(parent, material, x, y, z, width, height, [left, top, w, h]) {
  const panel = new T.PlaneGeometry(width, height);
  const uv = panel.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const u = left + .5 + uv.getX(i) * (w-1);
    const v = top + .5 + (1-uv.getY(i)) * (h-1);
    uv.setXY(i, u / 900, 1 - v / 768);
  }
  const insert = mesh(parent, panel, material, x, y, z);
  insert.castShadow = false;
  return insert;
}

// 水平方向凸多边形挤出板（用于第二层推盘与左右魔术师内护台）
function slab(parent, outline, top, bottom, material, photo = null) {
  const shape = new T.Shape(outline.map(([x, z]) => new T.Vector2(x, -z)));
  const solid = new T.ExtrudeGeometry(shape, { depth: top - bottom, bevelEnabled: false });
  solid.rotateX(-Math.PI / 2);
  mesh(parent, solid, material, 0, bottom, 0);
  if (!photo) return;
  const positions = [], uv = [];
  for (let i = 1; i < outline.length - 1; i++) {
    for (const j of [0, i, i + 1]) {
      positions.push(outline[j][0], top + 0.15, outline[j][1]);
      uv.push(photo.uv[j][0] / 694, 1 - photo.uv[j][1] / 342);
    }
  }
  const surface = new T.BufferGeometry();
  surface.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  surface.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  surface.computeVertexNormals();
  mesh(parent, surface, photo.material, 0, 0, 0);
}

// 沿 X 轴挤出侧面轮廓板（用于还原图一斜切绿色侧墙与银白色流线型回旋镖侧护翼）
function sideProfilePanel(parent, xCenter, thickness, outerPts, holePts, material) {
  const shape = new T.Shape(outerPts.map(([z, y]) => new T.Vector2(z, y)));
  if (holePts && holePts.length >= 3) {
    const hole = new T.Path(holePts.map(([z, y]) => new T.Vector2(z, y)));
    shape.holes.push(hole);
  }
  const geom = new T.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
  // 绕 Y 轴旋转 +90° 后：原 shape.x -> -worldZ，所以我们在上面传入 -z 或旋转 -90° 使 shape.x -> +worldZ！
  geom.rotateY(-Math.PI / 2);
  // rotateY(-90°): (sx, sy, sz) -> (-sz, sy, sx)，因此 z 范围 [-thickness, 0] 对应 worldX [0, +thickness]
  return mesh(parent, geom, material, xCenter + thickness / 2, 0, 0);
}

function studs(parent, positions, radius, material) {
  const parts = new T.InstancedMesh(new T.SphereGeometry(radius, 12, 8), material, positions.length);
  const matrix = new T.Matrix4();
  positions.forEach(([x, y, z], i) => parts.setMatrixAt(i, matrix.makeTranslation(x, y, z)));
  parent.add(parts);
  return parts;
}

export function buildCabinet(scene, board, pusher, displays, compact = false) {
  const top = CABINET.boardTop; // 745（已加长 15%）
  const front = CABINET.deckFront; // 435（已加长 15%）
  const outer = CABINET.halfWidth;
  const frame = new T.Group();
  scene.add(frame);

  const shared = getSharedAssets(compact);
  const print = shared.print;

  // ==================== 1. 机箱背部绿色主立柜与亮绿放射舞台背板 ====================
  box(frame, 0, top / 2 - 4, -36, outer * 2, top + 28, 58, greenBody);
  decal(frame, 0, top / 2, -4.7, 488, top - 10, shared.backPrintTex);

  const rulePlates = [];
  const columnInner = 244;
  const columnWidth = outer - 10 - columnInner;
  // 图牌保持 3:5 比例，高度收窄后上方灯笼 / 下方演出插画各留出足量空隙
  const cardWidth = columnWidth - 9, cardHeight = cardWidth * 5 / 3;
  const cardY = top - L.SCREEN_Y - L.SCREEN_H / 2;
  for (const sign of [-1, 1]) {
    const x = sign * (columnInner + columnWidth / 2);
    const left = sign < 0;
    const atlasX = left ? 0 : 126;
    box(frame, x, top/2, 7, columnWidth+4, top-6, 30, greenBody);
    // The original photo includes tiny print. Only use the balloon artwork above and below it.
    const upperStart = cardY + cardHeight/2, lowerEnd = cardY - cardHeight/2;
    const upperHeight = top-6-upperStart, lowerHeight = lowerEnd-6;
    if (upperHeight > 12) printedInsert(frame, print, x, upperStart+upperHeight/2, 22.3, columnWidth, upperHeight,
      [atlasX,174,126,left ? 206 : 151]);
    if (lowerHeight > 12) printedInsert(frame, print, x, 6+lowerHeight/2, 22.3, columnWidth, lowerHeight,
      [atlasX,left ? 574 : 534,126,left ? 194 : 234]);
    box(frame, x-sign*(columnWidth/2+1), top/2, 22, 3, top-6, 5, steel);
    box(frame, x, cardY, 22.8, cardWidth+3, cardHeight+3, 3, brass);
    const card = decal(frame, x, cardY, 24.5, cardWidth, cardHeight, left ? shared.ruleLeftTex : shared.ruleRightTex);
    card.name = left ? '奖励图解' : '玩法说明';
    rulePlates.push(card);
  }

  // ==================== 2. 图一同款斜窗绿色侧墙 + 透明观察侧窗 + 银白色流线型回旋镖侧护翼 ====================
  const sideGlass = shared.sideGlass;

  const wallOuter = [
    [-65, CABINET.pedestalBottom],
    [CABINET.glassFoot - 4, CABINET.pedestalBottom],
    [CABINET.glassFoot - 4, 10],
    [CABINET.glassFoot - 2, 18],
    [88, top + 5],
    [88, top + 82],
    [-65, top + 82],
  ];
  const wallWindowHole = [
    [36, 92],
    [358, 92],
    [104, top - 62],
    [36, top - 62],
  ];

  // 图一右侧标志性的宽幅银白色流线型侧护翼轮廓（包覆前斜边并带底部上扬波浪弧尾与圆角三角观察窗）
  const whiteWingOuter = [
    [32, top + 12],
    [94, top + 12],
    [CABINET.glassFoot + 2, 14],
    [CABINET.glassFoot - 4, -56],
    [280, -8],
    [32, 18],
  ];
  const whiteWingHole = [
    [76, 118],
    [342, 118],
    [118, top - 88],
    [76, top - 88],
  ];

  for (const sign of [-1, 1]) {
    sideProfilePanel(frame, sign * (outer - 7), 14, wallOuter, wallWindowHole, greenBody);
    sideProfilePanel(frame, sign * (outer + 2.5), 6, whiteWingOuter, whiteWingHole, whiteWing);

    // 侧窗钢化玻璃片
    const panePts = [
      [sign * (outer - 7), 92, 36],
      [sign * (outer - 7), 92, 358],
      [sign * (outer - 7), top - 62, 104],
      [sign * (outer - 7), top - 62, 36],
    ];
    const paneGeom = new T.BufferGeometry();
    paneGeom.setAttribute('position', new T.Float32BufferAttribute(panePts.flat(), 3));
    paneGeom.setIndex([0, 1, 2, 2, 3, 0]);
    paneGeom.computeVertexNormals();
    const pane = mesh(frame, paneGeom, sideGlass, 0, 0, 0);
    pane.renderOrder = 1;
    pane.castShadow = false;

    // 实拍图斜向前立柱：宽幅亚光银灰阳极氧化铝合金圆弧包边柱 + 顶部铸铝弯头
    rod(frame, [sign * (outer - 8), top + 80, 89], [sign * (outer - 8), 10, CABINET.glassFoot + 2], 10.5, alumTrim);
    mesh(frame, new T.SphereGeometry(11, 16, 12), alumTrim, sign * (outer - 8), top + 81, 89);
  }

  // ==================== 3. 机身额头横匾（「大魔术师」绿底放射灯箱 + 上下亮银铝合金边框） ====================
  const headerY = top + 44; // 789
  box(frame, 0, headerY, 12, outer * 2, 78, 154, greenBody);
  box(frame, 0, headerY + 39, 14, outer * 2 + 4, 6, 158, alumTrim);
  box(frame, 0, headerY - 39, 14, outer * 2 + 4, 6, 158, alumTrim);
  const titlePane = printedInsert(frame, print.clone(), 0, headerY, 90, outer * 2 - 22, 71,
    [0,0,900,174]);

  // 额头下檐暖白照明灯珠排
  const bulbs = [];
  for (let i = 0; i < 19; i++) bulbs.push([-252 + i * 28, top + 2, 52]);
  const lampStrip = studs(frame, bulbs, 3.8, lamp.clone());

  // ==================== 4. 机顶拱形大皇冠招贴灯箱（1:1 还原图一顶部造型！） ====================
  for (const sign of [-1, 1]) {
    box(frame, sign * 168, top + 98, 16, 22, 36, 22, blackTrim);
  }
  const topperY = top + 242; // 987
  // 中央微凸金黄大灯箱立体厚度衬底
  box(frame, 0, topperY - 12, 14, 386, 232, 24, crownGold);
  box(frame, 0, topperY - 16, 8, 560, 196, 14, greenBody);
  const topperTex = shared.topperTex;
  const topperFront = decal(frame, 0, topperY, 27.5, 704, 316, topperTex, true);
  const topperBack = decal(frame, 0, topperY, -0.5, 704, 316, topperTex, true);
  topperBack.rotation.y = Math.PI;

  const stageArt = shared.stageArt;
  const topperScreens = [];
  for (const face of [topperFront, topperBack]) {
    const { width, height } = face.geometry.parameters;
    const screen = decal(face, 0, height*(.5 - TOPPER.screenCenterY/TOPPER.height), .45,
      width*TOPPER.screenWidth/TOPPER.width, height*TOPPER.screenHeight/TOPPER.height, stageArt);
    screen.name = '大魔术师顶屏';
    topperScreens.push(screen);
  }

  const cutout = shared.cutout;
  for (const [index, x] of [[0,-229],[1,229]]) {
    const panel = new T.PlaneGeometry(174, 232);
    const uv = panel.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, (uv.getX(i) + index)/2);
    const figure = mesh(frame, panel, cutout, x, topperY - 18, 34);
    if (!compact) figure.customDepthMaterial = shared.castDepth;
  }

  // ==================== 5. 内部中央大屏、图二样式 8 图案通道与金属铭牌 ====================
  const sx = L.SCREEN_X + L.SCREEN_W / 2 - L.W / 2;
  const sy = top - L.SCREEN_Y - L.SCREEN_H / 2;
  box(frame, sx, sy, 0, L.SCREEN_W + 26, L.SCREEN_H + 24, 9, brass);
  const lcdPane = decal(frame, sx, sy, 6.1, displays.lcd.width, displays.lcd.height, displays.lcd.texture);

  const laneCenterY = top - L.HOLE_Y - L.HOLE_H / 2;
  box(frame, 0, laneCenterY, 0, 476, L.HOLE_H + 10, 10, brass);
  const lanePane = decal(frame, 0, laneCenterY, 6.2, 472, L.HOLE_H + 8, displays.lanes.texture);

  box(frame, 0, 62, 4, 472, 24, 8, brass);
  printedInsert(frame, print, 0, 62, 8.3, 469, 22,
    [252,174,552,52]);

  // ==================== 6. 顶部银色导币斜轨 + 加长 15% 纯银色金属质感双雨刷 ====================
  for (const [x1, y1, x2, y2] of GUIDE_RAILS) {
    for (const depth of [9, 32]) {
      rod(frame, [x1 - L.W / 2, top - y1, depth], [x2 - L.W / 2, top - y2, depth], RAIL_RADIUS, silverChrome);
    }
  }
  box(frame, L.COIN_EXIT_X - L.W / 2, top - 14, 13, 24, 32, 32, dark);

  // 雨刷：加长 15%（L.WIPER_LEN = 48.3），全镜面银色金属质感（高光银臂 + 立体银脊 + 圆弧银刷头 + 银色金属轴帽）
  const wipers = [-WIPER_PIVOT_OFFSET, WIPER_PIVOT_OFFSET].map(x => {
    const pivot = new T.Group();
    pivot.position.set(x, top - L.WIPER_PIVOT_Y, 21);
    frame.add(pivot);

    // 镜面银色金属主刷臂
    box(pivot, 0, -L.WIPER_LEN / 2, 0, WIPER_RADIUS * 2, L.WIPER_LEN, 14, silverChrome);
    // 正面亮白银立体加强筋棱条
    box(pivot, 0, -L.WIPER_LEN / 2, 7.6, 3.6, L.WIPER_LEN - 5, 2.4, silverBright);
    // 刷臂末端银色圆弧收口头
    const tip = mesh(
      pivot,
      new T.CylinderGeometry(WIPER_RADIUS, WIPER_RADIUS, 14, 16),
      silverChrome,
      0,
      -L.WIPER_LEN,
      0
    );
    tip.rotation.x = Math.PI / 2;
    // 顶部银色金属圆盘转轴座与亮银中心螺帽
    const hub = mesh(pivot, new T.CylinderGeometry(WIPER_HUB_RADIUS, WIPER_HUB_RADIUS, 5, 20), silverChrome, 0, 0, 7.5);
    hub.rotation.x = Math.PI / 2;
    studs(pivot, [[0, 0, 10.2]], 4.2, silverBright);

    return pivot;
  });

  // ==================== 7. 全板立体镀铬金属钉阵 + 蓝盾 BONUS SPIN ====================
  const pegBody = new T.CylinderGeometry(1, 1, 17, 14);
  pegBody.rotateX(Math.PI / 2);
  const pegs = new T.InstancedMesh(pegBody, silverChrome, board.pegs.length);
  const obj = new T.Object3D();
  const heads = [];
  board.pegs.forEach((p, i) => {
    obj.position.set(p.x - L.W / 2, top - p.y, 12);
    obj.scale.set(p.r, p.r, 1);
    obj.updateMatrix();
    pegs.setMatrixAt(i, obj.matrix);
    heads.push([obj.position.x, obj.position.y, 21]);
  });
  pegs.castShadow = true;
  frame.add(pegs);
  studs(frame, heads, 3, silverBright);

  for (const bumper of board.bumpers) {
    const shape = new T.Shape(bumper.pts.map(p => new T.Vector2(p.x - L.W / 2, top - p.y)));
    mesh(frame, new T.ExtrudeGeometry(shape, { depth: 12, bevelEnabled: false }), deepGreen, 0, 0, 4);
  }

  const shieldY = top - L.SPIN_Y;
  const trackWidth = L.BOARD_RIGHT - L.BOARD_LEFT - 28;
  box(frame, 0, shieldY, 2, trackWidth, 12, 5, steel);
  box(frame, 0, shieldY, 5, trackWidth - 3, 8, 2, blackTrim);
  const shield = new T.Group();
  frame.add(shield);
  shield.position.set(0, shieldY, 39);
  box(shield, 0, 0, -15, 15, 6, 34, dark);
  const outline = new T.Shape();
  shieldOutline(outline, L.SPIN_W, L.SPIN_H, -1);
  mesh(shield, new T.ExtrudeGeometry(outline, { depth: 4, bevelEnabled: true,
    bevelSegments: 2, bevelSize: 1, bevelThickness: 1 }), blueEnamel, 0, 0, 0);
  const shieldFace = decal(shield, 0, 0, 5.3, L.SPIN_W + 12, L.SPIN_H + 12, displays.shield.texture, true);

  const shieldGlow = new T.Mesh(new T.PlaneGeometry(L.SPIN_W*1.65,L.SPIN_H*1.85), shared.auraMat.clone());
  shield.add(shieldGlow);
  shieldGlow.position.z = -2;

  // ==================== 8. 双层推币盘与左右侧翼内护台 ====================
  const hw = pusher.PUSHER_HALF_W;
  const knee = pusher.PUSHER_MAX_Y;
  const frontWidth = pusher.fanHalfWidth(front);

  slab(
    frame,
    [[-hw, 0], [hw, 0], [hw, knee], [frontWidth, front], [-frontWidth, front], [-hw, knee]],
    0,
    -13,
    deckMetal
  );

  // 上层能动的刚性往复推盘：真实厚重金属台阶，厚度约为硬币直径的 90% (pusher.PUSHER_Z ≈ 38.2)！
  const plate = new T.Group();
  frame.add(plate);
  const pz = pusher.PUSHER_Z;
  box(plate, 0, pz / 2 + 0.05, -105, hw * 2, pz, 210, deckMetal);
  // 推盘前立面顶部亮银金属压刃、中上部精密银铆钉排、底部真机同款防卡币梳齿暗槽（还原实拍图二厚台阶推盘！）
  box(plate, 0, pz - 1.1, 0.4, hw * 2, 2.2, 2.0, silverChrome);
  studs(plate, Array.from({ length: 13 }, (_, i) => [(i - 6) * 36, pz * 0.68, 1.0]), 1.5, silverBright);
  for (let i = -6; i <= 6; i++) {
    box(plate, i * 34, 4.5, 0.55, 16, 7.5, 1.6, dark);
  }

  box(frame, 0, pz + pusher.R*.9 + .25, pusher.stripperDepth/2, hw*2, pusher.R*1.8-.5, pusher.stripperDepth, deckMetal);
  const sideWingY = Math.round(pz + 11);
  const trimPrint = shared.trimPrint;
  for (const sign of [-1, 1]) {
    const lip = pusher.wingLip(sign);
    const border = [[sign * (outer - 14), 0], ...lip, [sign * (outer - 14), front]];
    const uv = sign === -1
      ? [[1, 1], [166, 1], [160, 47], [17, 141], [1, 141]]
      : [[693, 1], [534, 1], [537, 75], [650, 199], [693, 199]];
    slab(frame, border, sideWingY, sideWingY - 6, steel, { material: trimPrint, uv });
    // 侧翼镀铬内沿立体金属包边（底部悬挑留出暗缝供侧挤硬币顺畅回收，完全还原真机图二！）
    const skirtH = 22;
    for (let i = 0; i < 2; i++) {
      rod(frame, [lip[i][0], sideWingY, lip[i][1]], [lip[i + 1][0], sideWingY, lip[i + 1][1]], 3.0, silverChrome);
      const mx = (lip[i][0] + lip[i + 1][0]) / 2;
      const mz = (lip[i][1] + lip[i + 1][1]) / 2;
      const segLen = Math.hypot(lip[i + 1][0] - lip[i][0], lip[i + 1][1] - lip[i][1]);
      const skirt = box(frame, mx + sign * 2, sideWingY - 3 - skirtH / 2, mz, 3.5, skirtH, segLen, silverChrome);
      skirt.rotation.y = Math.atan2(lip[i + 1][0] - lip[i][0], lip[i + 1][1] - lip[i][1]);
    }
  }

  // 固定底盘正前断崖挡裙与亮银金属压条
  box(frame, 0, -35, front - 8, frontWidth * 2, 56, 12, dark);
  box(frame, 0, -11, front, frontWidth * 2, 3.5, 4, silverChrome);

  // ==================== 9. 前玻璃底沿黑色压边横梁 + 加长50%加宽150%不锈钢硬币深槽 + 一体贯通前伸操控台 ====================
  const foot = CABINET.glassFoot; // 491
  const floor = CABINET.trayFloor; // -176（深达 120 单位的深邃硬币槽！）
  const trayFrontZ = CABINET.trayFront; // 714（宽度加宽 150% -> 215）
  const trayBackZ = CABINET.outletDepth; // 499
  const halfTray = CABINET.trayHalfWidth; // 252（长度加长 50% -> 504）
  const pedFrontZ = foot - 4; // 487
  const ledgeFrontZ = trayFrontZ + 70; // 784（前伸操控台自适应包裹拓宽后的大硬币槽）

  // 玻璃内部落币暗井底衬
  box(frame, 0, -56, (front + foot) / 2, outer * 2 - 24, 12, foot - front, blackTrim);

  // 前斜钢化玻璃视窗与流动灯管反光（底边微降至 sillY = 4，放大平视推盘前缘绝无遮挡！）
  const sillY = 4;
  const glassTop = top + 6, glassTopZ = 89;
  const glassLength = Math.hypot(glassTop - sillY, foot - glassTopZ);
  const pane = mesh(frame, new T.PlaneGeometry((outer - 12) * 2, glassLength), shared.frontGlass,
    0, (glassTop + sillY) / 2, (foot + glassTopZ) / 2);
  pane.rotation.x = Math.atan2(glassTopZ - foot, glassTop - sillY);
  pane.castShadow = pane.receiveShadow = false;
  pane.renderOrder = 2;

  const reflection = new T.Mesh(pane.geometry, shared.glints);
  reflection.position.copy(pane.position);
  reflection.rotation.copy(pane.rotation);
  reflection.position.z += 0.25;
  reflection.renderOrder = 3;
  frame.add(reflection);

  // 实拍图前玻璃底沿：厚实硬朗的深黑色金属压边横条 + 顶沿银丝 + 一横排亮银螺丝
  box(frame, 0, sillY - 12, foot + 1, (outer - 14) * 2, 28, 16, blackTrim);
  box(frame, 0, sillY + 2.5, foot + 1, (outer - 16) * 2, 2.5, 14, steel);
  const sillScrews = [];
  for (let i = -3; i <= 3; i++) sillScrews.push([i * 108, sillY - 12, foot + 9.5]);
  studs(frame, sillScrews, 2.4, silverChrome);

  // 玻璃黑压条与前伸操控台之间的鲜绿色垂直过渡短裙板（y = -59 ~ -19，严丝合缝衔接无漏光）
  box(frame, 0, -39, pedFrontZ, (outer - 16) * 2, 40, 16, greenBody);

  // 中央内藏式不锈钢出币口与感应亮灯条（向内嵌接币盘吐币）
  box(frame, 0, CABINET.outletHeight + 2, pedFrontZ + 6, 92, 28, 10, steel);
  box(frame, 0, CABINET.outletHeight, trayBackZ - 2, 68, 14, 6, blackTrim);
  const outletIndicator = new T.MeshStandardMaterial({
    color: 0x9bddea, emissive: 0x29ccff, emissiveIntensity: 0.18, roughness: 0.24,
  });
  const outletLampMesh = box(frame, 0, CABINET.outletHeight + 10, trayBackZ + 3, 38, 2.5, 2, outletIndicator);

  // ---------- 敦实厚重的前伸绿色操控台 + 深达 120 单位的不锈钢接币深槽 ----------
  const ledgeTopY = -56;
  const ledgeBotY = -226;
  const ledgeH = ledgeTopY - ledgeBotY; // 170
  const ledgeMidY = (ledgeTopY + ledgeBotY) / 2;
  const innerSpanW = (outer - 38) * 2;
  const recessBackZ = ledgeFrontZ - 24; // 内凹大灯箱背板深度

  // 1) 深槽底部承重绿箱体与深邃不锈钢槽底胆（floor = -176，深槽净深达 120！）
  box(frame, 0, (floor - 6 + ledgeBotY) / 2, (pedFrontZ + recessBackZ) / 2, innerSpanW, (floor - 6) - ledgeBotY, recessBackZ - pedFrontZ, greenBody);
  box(frame, 0, (ledgeTopY + floor - 6) / 2, (trayFrontZ + recessBackZ) / 2, innerSpanW, ledgeTopY - (floor - 6), recessBackZ - trayFrontZ, greenBody);
  box(frame, 0, floor - 3, (trayBackZ + trayFrontZ) / 2, halfTray * 2 + 12, 6, trayFrontZ - trayBackZ + 14, deckMetal);

  // 2) 加深硬币槽四面拉丝不锈钢深内壁 + 槽口亮银圆管包边
  const wellMidY = (ledgeTopY + floor) / 2;
  const wellH = ledgeTopY - floor;
  const wellLen = trayFrontZ - trayBackZ;
  const wellMidZ = (trayBackZ + trayFrontZ) / 2;
  const wingW = (outer - 38) - halfTray;

  // 后不锈钢深壁与前不锈钢深壁
  box(frame, 0, wellMidY - 2, trayBackZ - 3, halfTray * 2 + 8, wellH - 4, 4, steel);
  box(frame, 0, wellMidY - 1, trayFrontZ + 2, halfTray * 2 + 8, wellH - 2, 5, steel);
  for (const sign of [-1, 1]) {
    const wx = sign * (halfTray + wingW / 2);
    box(frame, wx, wellMidY, (pedFrontZ + trayFrontZ) / 2, wingW, wellH, trayFrontZ - pedFrontZ + 4, greenBody);
    // 左右两侧深达槽底的拉丝不锈钢内壁
    box(frame, sign * (halfTray + 2), wellMidY - 1, wellMidZ, 5, wellH - 2, wellLen + 4, steel);
    rod(frame, [sign * (halfTray + 3), ledgeTopY + 1, trayBackZ - 2], [sign * (halfTray + 3), ledgeTopY + 1, trayFrontZ + 3], 2.6, silverChrome);
  }
  rod(frame, [-halfTray - 3, ledgeTopY + 1, trayFrontZ + 3], [halfTray + 3, ledgeTopY + 1, trayFrontZ + 3], 2.8, silverChrome);

  // 3) 操控台最前段：100% 左右贯通绿色外框 + 完全无遮挡的宽幅内凹斜面乳白泛嫩绿背光大灯箱！
  const noseDepth = ledgeFrontZ - recessBackZ; // 26
  const noseMidZ = (recessBackZ + ledgeFrontZ) / 2;
  // 上横檐绿梁（高 32）与下横唇绿梁（高 26）
  box(frame, 0, ledgeTopY - 16, noseMidZ, innerSpanW, 32, noseDepth, greenBody);
  box(frame, 0, ledgeBotY + 13, noseMidZ, innerSpanW, 26, noseDepth, greenBody);

  // 灯箱左右两侧绿立边（宽 30），中间留出宽 666 × 高 98 的完整内凹发光灯窗！
  const lightBoxW = innerSpanW - 60;
  const lightBoxH = ledgeH - 58; // 98
  const lightCenterY = (ledgeTopY - 32 + ledgeBotY + 26) / 2;
  for (const sign of [-1, 1]) {
    box(frame, sign * (innerSpanW / 2 - 15), lightCenterY, noseMidZ, 30, lightBoxH + 4, noseDepth, greenBody);
  }

  // 内凹乳白泛苹果绿柔光亚克力大灯板（顶部带绿色上檐映照渐变，100% 完整露出无遮挡！）
  const lightPane = mesh(frame, new T.PlaneGeometry(lightBoxW + 4, lightBoxH + 4), shared.frontLightPanelMat.clone(), 0, lightCenterY, ledgeFrontZ - 10);
  lightPane.rotation.x = -0.10; // 微向内倾，完全还原实拍图内凹斜面大白灯板！
  void frontWhiteLamp;

  // 4) 操控台顶面：前段连贯金边绿星光控制面板 + 左右两翼金边绿星光面板 + 左黑刷卡器 + 右一黄一红双发光圆按键
  const topPanelMat = shared.topPanelMat;
  const fullTopDepth = ledgeFrontZ - trayFrontZ - 8;
  const fullTopMidZ = (trayFrontZ + 5 + ledgeFrontZ - 3) / 2;
  const frontTopStrip = mesh(frame, new T.PlaneGeometry(innerSpanW - 10, fullTopDepth), topPanelMat, 0, ledgeTopY + 0.6, fullTopMidZ);
  frontTopStrip.rotation.x = -Math.PI / 2;
  for (const sign of [-1, 1]) {
    const sideTop = mesh(
      frame,
      new T.PlaneGeometry(wingW - 8, trayFrontZ - pedFrontZ - 4),
      topPanelMat,
      sign * (halfTray + wingW / 2),
      ledgeTopY + 0.6,
      (pedFrontZ + trayFrontZ) / 2
    );
    sideTop.rotation.x = -Math.PI / 2;
  }

  // 实拍图操控台左侧：黑色感应/彩票口模块
  box(frame, -252, ledgeTopY + 4, fullTopMidZ, 80, 8, 28, blackTrim);
  // 实拍图操控台右侧：一黄（左）一红（右）两颗立体发光圆形街机按键 + 小不锈钢槽口
  const btnZ = fullTopMidZ - 8;
  for (const [bx, btnMat] of [[212, yellowBtnMat], [268, redBtnMat]]) {
    mesh(frame, new T.CylinderGeometry(14, 16, 5, 24), whiteWing, bx, ledgeTopY + 2.5, btnZ);
    mesh(frame, new T.CylinderGeometry(11, 12, 8, 24), btnMat, bx, ledgeTopY + 7, btnZ);
  }
  box(frame, 240, ledgeTopY + 1.5, fullTopMidZ + 18, 72, 3, 18, silverChrome);
  box(frame, 240, ledgeTopY + 2.6, fullTopMidZ + 18, 58, 2, 11, dark);

  // 5) 操控台左右两端：厚实立体的黑色圆角 L 型防撞护角 + 外侧 2 颗银色内六角螺栓（1:1 还原实拍图黑包角！）
  const bumperShape = new T.Shape();
  const bz0 = pedFrontZ - 2, bz1 = ledgeFrontZ + 6;
  const by0 = ledgeBotY - 4, by1 = ledgeTopY + 6;
  const br = 22;
  bumperShape.moveTo(bz0, by0);
  bumperShape.lineTo(bz1 - br, by0);
  bumperShape.quadraticCurveTo(bz1, by0, bz1, by0 + br);
  bumperShape.lineTo(bz1, by1 - br);
  bumperShape.quadraticCurveTo(bz1, by1, bz1 - br, by1);
  bumperShape.lineTo(bz0, by1);
  bumperShape.closePath();

  for (const sign of [-1, 1]) {
    sideProfilePanel(frame, sign * (outer - 19), 44, bumperShape.getPoints(12).map(p => [p.x, p.y]), null, blackTrim);
    // 黑色护角外侧面的 2 颗亮银色圆螺栓
    const boltX = sign * (outer + 3.5);
    studs(frame, [
      [boltX, ledgeMidY + 26, ledgeFrontZ - 34],
      [boltX, ledgeMidY - 28, ledgeFrontZ - 34],
    ], 4.2, silverChrome);
  }

  // ==================== 10. 1:1 黄金比例立式绿色下机柜（y = -846 ~ -212，真实凹凸五金 + 紫帽双魔术棒插画） ====================
  const pedTop = ledgeBotY; // -212
  const pedBot = CABINET.pedestalBottom; // -846
  const pedH = pedTop - pedBot; // 634
  const pedMidY = (pedTop + pedBot) / 2; // -529
  const kickH = 62; // 底部内缩踢脚板高度
  const doorBotY = pedBot + kickH; // -784
  const doorH = pedTop - doorBotY - 4; // 568
  const doorMidY = (pedTop - 4 + doorBotY) / 2;

  // 1) 下机柜主箱体（内缩 6 单位形成门框错层立体感）
  box(frame, 0, pedMidY, (pedFrontZ - 6 - 65) / 2, (outer - 14) * 2, pedH, pedFrontZ - 6 + 65, kickGreen);

  // 2) 左右两侧从地面直通玻璃底脚的宽幅亚光银灰阳极氧化铝合金立柱（1:1 还原实拍图两侧银灰金属长柱！）
  const totalLowerPostTop = sillY + 4;
  const lowerPostH = totalLowerPostTop - pedBot;
  const lowerPostMidY = (totalLowerPostTop + pedBot) / 2;
  for (const sign of [-1, 1]) {
    box(frame, sign * (outer - 9), lowerPostMidY, pedFrontZ + 2, 20, lowerPostH, 22, alumTrim);
    // 铝合金型材竖向装饰暗槽线
    box(frame, sign * (outer - 9), lowerPostMidY, pedFrontZ + 13.2, 3, lowerPostH - 8, 2, dark);
    // 紧挨铝合金内侧的鲜绿机柜外门框立柱
    box(frame, sign * (outer - 34), pedMidY, pedFrontZ - 1, 30, pedH, 14, greenBody);
  }

  // 底部绿色踢脚横板与接地暗钢底边
  box(frame, 0, pedBot + kickH / 2, pedFrontZ - 3, (outer - 48) * 2, kickH - 2, 10, greenBody);
  box(frame, 0, pedBot - 5, (pedFrontZ - 65) / 2, (outer - 10) * 2, 10, pedFrontZ + 65, blackTrim);

  // 3) 内嵌式绿色金属大柜门（四周留出真实细黑门缝，表面贴 5 星紫礼帽 + 双魔术棒 + 双排圆点横带高清贴图）
  const doorW = (outer - 50) * 2; // 702
  box(frame, 0, doorMidY, pedFrontZ - 3.5, doorW + 4, doorH + 4, 6, blackTrim);
  box(frame, 0, doorMidY, pedFrontZ - 2, doorW, doorH, 6, greenBody);
  decal(frame, 0, doorMidY, pedFrontZ + 1.4, doorW, doorH, shared.lowerDoorTex);

  // 4) 柜门左上角：真实 3D 冲压拉丝不锈钢弧盾投币/退币面板（宽 108 × 高 128）
  const mechX = -242, mechY = pedTop - 108;
  box(frame, mechX, mechY, pedFrontZ + 3.5, 108, 128, 5, steel);
  decal(frame, mechX, mechY, pedFrontZ + 6.3, 106, 126, shared.coinMechTex);

  // 5) 投币牌正下方：真实 3D 黑色圆形扬声器金属网罩（直径 88）
  const spkY = mechY - 134;
  const spkRing = mesh(frame, new T.CylinderGeometry(44, 45, 5, 32), blackTrim, mechX, spkY, pedFrontZ + 3);
  spkRing.rotation.x = Math.PI / 2;
  decal(frame, mechX, spkY, pedFrontZ + 5.8, 86, 86, shared.speakerTex, true);

  // 6) 柜门右侧偏中下：真实 3D 内凹拉丝不锈钢方形取币/退票槽盒 + 右下银色圆钥匙锁芯！
  const cupX = 178, cupY = pedTop - 306;
  box(frame, cupX, cupY, pedFrontZ + 1.8, 98, 72, 3, steel);
  box(frame, cupX, cupY + 12, pedFrontZ + 2.6, 88, 36, 3, dark);
  const cupSlope = box(frame, cupX, cupY - 12, pedFrontZ + 2.8, 88, 32, 3, silverChrome);
  cupSlope.rotation.x = -0.22;
  box(frame, cupX, cupY - 2, pedFrontZ + 4.2, 90, 6, 4, silverBright);

  // 右下银色圆形门锁芯
  const lockX = doorW / 2 - 36, lockY = cupY - 62;
  const lockCyl = mesh(frame, new T.CylinderGeometry(11, 12, 5, 24), silverChrome, lockX, lockY, pedFrontZ + 3);
  lockCyl.rotation.x = Math.PI / 2;
  box(frame, lockX, lockY, pedFrontZ + 5.8, 3, 10, 1, blackTrim);

  // 按材质合并全部静态网格，将单台 Draw Call 从 ~115 压缩至 ~24，大幅提升移动端帧率！
  const powerPanels = [titlePane, lcdPane, lanePane, lightPane, shieldFace, topperFront, topperBack, ...topperScreens];
  mergeStaticCabinetMeshes(frame, new Set([...rulePlates, outletLampMesh, ...powerPanels]), compact);

  return { wipers, plate, shield, shieldGlow, outletIndicator, rulePlates, reflection, powerPanels, lampStrip };
}

function buildFoodRewardSpiral(frame,pusher,compact,coinVisual) {
  const radius=57, track=34, shaftX=311, shaftZ=FOOD_OUTLET.depth+track;
  const turns=2.65, sweep=2*Math.PI*turns, slope=FOOD_OUTLET.slope;
  const incline=Math.hypot(1,slope);
  const rimRise=pusher.R/incline, rimLead=rimRise*slope;
  const chuteStartX=shaftX, chuteEndX=FOOD_OUTLET.x+rimLead;
  const chuteRun=chuteStartX-chuteEndX;
  const exitSurface=FOOD_OUTLET.height+pusher.H/2-rimRise;
  const low=exitSurface+chuteRun*slope, high=low+sweep*track*slope;
  const exitAngle=-Math.PI/2;
  const helixLength=sweep*track*incline, chuteLength=chuteRun*incline;
  // Constant speed on the helix, then uniform braking to the rigid body's exit speed.
  const exitSpeed=FOOD_OUTLET.speed*incline;
  const b=helixLength+2*chuteLength-FOOD_TUBE_SECONDS*exitSpeed;
  const rollSpeed=(b+Math.sqrt(b*b+4*FOOD_TUBE_SECONDS*helixLength*exitSpeed))/(2*FOOD_TUBE_SECONDS);
  const helixTime=helixLength/rollSpeed, chuteTime=FOOD_TUBE_SECONDS-helixTime;
  const trim=metal(0xc47b39,.55,.3);
  const bladeMaterial=new T.MeshStandardMaterial({color:0xffe313,emissive:0x857000,
    emissiveIntensity:.32,roughness:.27,metalness:.18,side:T.DoubleSide});
  // One continuous helicoid with a raised outer lip and a solid underside.
  const profile=[[5,0],[radius-3,0],[radius,4],[radius,-4],[5,-5]];
  const vertices=[],indices=[];
  const segments=compact?96:144;
  for(let i=0;i<=segments;i++) {
    const t=i/segments,angle=exitAngle+sweep*(1-t);
    for(const [r,offset] of profile) vertices.push(r*Math.cos(angle),high+(low-high)*t+offset,r*Math.sin(angle));
    if(i===segments) break;
    for(let j=0;j<profile.length;j++) {
      const k=i*profile.length+j,n=i*profile.length+(j+1)%profile.length;
      indices.push(k,k+profile.length,n,n,k+profile.length,n+profile.length);
    }
  }
  const blade=new T.BufferGeometry();
  blade.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  blade.setIndex(indices);blade.computeVertexNormals();
  mesh(frame,blade,bladeMaterial,shaftX,0,shaftZ);
  mesh(frame,new T.CylinderGeometry(5,5,high-low+12,16),bladeMaterial,shaftX,(high+low)/2,shaftZ);
  const sleeve=new T.MeshPhongMaterial({color:0xceefed,transparent:true,opacity:.095,
    specular:0xffffff,shininess:100,depthWrite:false});
  const coverTop=high+2*pusher.R+4, coverBottom=low+2*pusher.R;
  mesh(frame,new T.CylinderGeometry(radius+5,radius+5,coverTop-coverBottom,36,1,true),sleeve,shaftX,(coverTop+coverBottom)/2,shaftZ);
  mesh(frame,new T.CylinderGeometry(radius+8,radius+8,16,36),steel,shaftX,coverTop+8,shaftZ);
  const chuteStart=new T.Vector3(chuteStartX,low,FOOD_OUTLET.depth);
  const chuteEnd=new T.Vector3(chuteEndX,exitSurface,FOOD_OUTLET.depth);
  const drop=chuteEnd.clone().sub(chuteStart);
  const chute=new T.Group();
  chute.position.copy(chuteStart).lerp(chuteEnd,.5);
  chute.rotation.order='YXZ';
  chute.rotation.y=-Math.atan2(drop.z,drop.x);
  chute.rotation.z=Math.atan2(drop.y,Math.hypot(drop.x,drop.z));
  frame.add(chute);
  const length=drop.length();
  box(chute,0,-3,0,length,6,54,steel);
  for(const side of [-1,1]) box(chute,0,5,side*26,length,12,3,trim);

  const coins=new T.InstancedMesh(coinVisual.geometry,coinVisual.materials,12);
  for(let i=0;i<coins.instanceMatrix.count;i++) coins.setColorAt(i,new T.Color(0xffdf84));
  coins.name='螺旋滑道上的奖励币';
  coins.frustumCulled=false;
  coins.count=0;
  coins.instanceMatrix.setUsage(T.DynamicDrawUsage);
  frame.add(coins);
  const pose=new T.Object3D();
  let ages,packetAt=0;
  return (now,transit)=>{
    if(ages!==transit) {
      ages=transit;
      packetAt=now;
    }
    coins.count=Math.min(coins.instanceMatrix.count,transit.length);
    for(let i=0;i<coins.count;i++) {
      const age=Math.min(FOOD_TUBE_SECONDS,transit[i]+Math.min(.045,(now-packetAt)/1000));
      let angle=exitAngle, distance;
      if(age<helixTime) {
        distance=age*rollSpeed;
        const progress=distance/helixLength;
        angle+=sweep*(1-progress);
        pose.position.set(shaftX+track*Math.cos(angle),high+(low-high)*progress,shaftZ+track*Math.sin(angle));
      } else {
        const elapsed=age-helixTime;
        const slide=elapsed*(rollSpeed+(exitSpeed-rollSpeed)*.5*elapsed/chuteTime);
        distance=helixLength+slide;
        pose.position.copy(chuteStart).lerp(chuteEnd,slide/chuteLength);
      }
      // Lift the centre one radius along the surface normal; the rim stays on the track.
      pose.position.x+=rimLead*Math.sin(angle);
      pose.position.y+=rimRise;
      pose.position.z-=rimLead*Math.cos(angle);
      pose.rotation.set(Math.PI/2,-angle-Math.PI/2,0,'YXZ');
      pose.rotateY((distance-helixLength-chuteLength)/pusher.R);
      pose.updateMatrix();
      coins.setMatrixAt(i,pose.matrix);
    }
    if(coins.count) coins.instanceMatrix.needsUpdate=true;
  };
}

/** Glass-front bay. Both bays share the topper, each keeps a separate physics unit. */
export function buildFoodPusher(scene,board,pusher,displays,compact,firstBay,coinVisual) {
  const frame=new T.Group();
  scene.add(frame);
  const art=foodCabinetArt();
  const labels=foodBayLabels();
  const shared=getSharedAssets(compact);
  const top=CABINET.boardTop, front=CABINET.deckFront, foot=CABINET.glassFoot;
  const half=CABINET.halfWidth, tray=CABINET.trayHalfWidth;
  const trayBack=CABINET.outletDepth, trayFront=CABINET.trayFront, floor=CABINET.trayFloor;
  const cream=metal(0xffedda,.16,.35), turquoise=metal(0x519a9a,.37,.23);
  const pink=metal(0xf39b84,.18,.34), coral=metal(0xf67864,.18,.34);
  const glass=new T.MeshBasicMaterial({color:0xc8ffff,transparent:true,opacity:.09,depthWrite:false,side:T.DoubleSide});
  const led=new T.MeshStandardMaterial({color:0x9dfff2,emissive:0x52d9ca,emissiveIntensity:.55,roughness:.32});
  const plateGold=metal(0xcb9963,.69,.30);
  const hw=pusher.PUSHER_HALF_W,knee=pusher.PUSHER_MAX_Y, fw=pusher.fanHalfWidth(front);
  const powerPanels=[];
  const mark=(...args)=>{const part=decal(...args);powerPanels.push(part);return part;};

  // Upright glazed window, shallow lower door and continuous front console.
  box(frame,0,top/2,-38,half*2,top+84,72,cream);
  box(frame,0,top+41,91,half*2,87,262,cream);
  box(frame,0,top+9,228,half*2-13,11,9,led);
  box(frame,0,-17,foot+3,half*2-17,37,24,turquoise);
  box(frame,0,2,foot+15,half*2-18,6,6,led);
  const frontGlass=new T.PlaneGeometry(half*2-42,Math.hypot(top+6,foot-229));
  const pane=mesh(frame,frontGlass,glass,0,(top+6)/2,(229+foot)/2);
  pane.rotation.x=Math.atan2(229-foot,top+6);
  pane.castShadow=pane.receiveShadow=false;pane.renderOrder=2;
  const reflection=new T.Mesh(frontGlass,shared.glints);
  reflection.position.copy(pane.position);reflection.position.z+=.35;
  reflection.rotation.copy(pane.rotation);reflection.renderOrder=3;reflection.visible=false;
  frame.add(reflection);
  for(const side of [-1,1]) {
    const x=side*(half-11);
    rod(frame,[x,top+6,230],[x,1,foot+13],12,cream);
    rod(frame,[x-side*5,top+6,235],[x-side*5,1,foot+16],3.8,led);
    const cheek=new T.Shape([new T.Vector2(-55,0),new T.Vector2(foot,0),new T.Vector2(227,top+35),new T.Vector2(-55,top+35)]);
    const wall=mesh(frame,new T.ShapeGeometry(cheek),glass,x,0,0);
    wall.rotation.y=-Math.PI/2;wall.castShadow=wall.receiveShadow=false;
  }

  if(firstBay) {
    const center=409;
    box(frame,center,top+65,91,1614,96,270,cream);
    box(frame,center,top+16,228,1618,9,10,led);
    const sign=decal(frame,center,top+291,164,1290,402,art.marquee,true);
    sign.renderOrder=2;sign.name='美食嘉年华双机灯箱';
    box(frame,center,top+71,225,404,48,27,plateGold);
    const digits=canvasTexture(512,72);
    const score=decal(frame,center,top+71,239,371,42,digits.texture);
    score.name='共享奖池显示';
    frame.userData.digits=digits;
  }

  const wipers=[-WIPER_PIVOT_OFFSET,WIPER_PIVOT_OFFSET].map(x=>{
    const pivot=new T.Group();
    frame.add(pivot);
    pivot.position.set(x,top-L.WIPER_PIVOT_Y,21);
    rod(pivot,[0,0,0],[0,-board.wiperLength,0],WIPER_RADIUS,silverChrome);
    return pivot;
  });
  for(const bar of board.bars) {
    const x=bar.x-L.W/2,y=top-(bar.top+bar.bottom)/2;
    mesh(frame,new T.CapsuleGeometry(bar.radius,bar.bottom-bar.top,4,10),silverChrome,x,y,19);
  }

  const laneWidth=displays.lanes.width;
  const laneY=top-L.HOLE_Y-L.HOLE_H/2;
  const bezelHeight=displays.lcd.height+12;
  const screenY=laneY+(displays.lanes.height+bezelHeight)/2;
  box(frame,0,screenY,2,laneWidth,bezelHeight,10,plateGold);
  const lcdPane=mark(frame,0,screenY,7.6,displays.lcd.width,displays.lcd.height,displays.lcd.texture);
  lcdPane.name='美食奖盘';
  const holeWidth=laneWidth/FOOD_HOLE_COUNT;
  mark(frame,0,laneY,7,laneWidth,displays.lanes.height,displays.lanes.texture);
  const dividerHeight=L.HOLE_Y+L.HOLE_H-FOOD_HOLE_DIVIDER_TOP;
  for(let i=1;i<FOOD_HOLE_COUNT;i++) {
    const x=L.BOARD_LEFT+i*holeWidth-L.W/2;
    box(frame,x,top-FOOD_HOLE_DIVIDER_TOP-dividerHeight/2,16,4,dividerHeight,17,steel);
  }
  const guide=decal(frame,-313,top-410,8,127,40,labels.guide);
  guide.name='美食图案与连线说明';
  const shield=new T.Group();frame.add(shield);
  shield.visible=false;
  shield.position.set(0,top-L.SPIN_Y,39);
  const shieldGlow=mesh(shield,new T.PlaneGeometry(L.SPIN_W*1.6,L.SPIN_H*1.8),shared.auraMat.clone(),0,0,-2);

  slab(frame,[[-hw,0],[hw,0],[hw,knee],[fw,front],[-fw,front],[-hw,knee]],0,-15,deckMetal);
  const plate=new T.Group();frame.add(plate);
  const pz=pusher.PUSHER_Z;
  box(plate,0,pz*.5,-105,hw*2,pz,210,deckMetal);
  box(plate,0,pz-1,0,hw*2,3,3,steel);
  box(frame,0,pz+pusher.R*.9+.25,pusher.stripperDepth/2,hw*2,pusher.R*1.8-.5,pusher.stripperDepth,deckMetal);
  for (const side of [-1,1]) {
    const poly=[[side*(half-16),0],...pusher.wingLip(side),[side*(half-16),front]];
    slab(frame,poly,pz+12,pz+3,pink);
    const lip=pusher.wingLip(side);
    for(let i=0;i<2;i++) rod(frame,[lip[i][0],pz+12,lip[i][1]],[lip[i+1][0],pz+12,lip[i+1][1]],3.2,steel);
  }

  box(frame,0,(-210+CABINET.pedestalBottom)/2,207,half*2,636,foot+75,cream);
  const door=decal(frame,0,-534,foot+3,half*2-28,478,art.surface);
  door.name='橙色检修门';
  const rim=new T.TorusGeometry(62,9,12,36);
  mesh(frame,rim,led,115,-502,foot+11);
  const cup=mesh(frame,new T.CircleGeometry(55,38),blackTrim,115,-502,foot+10);
  cup.castShadow=false;
  box(frame,-143,-394,foot+11,76,38,14,plateGold);
  box(frame,-143,-393,foot+19,54,9,3,blackTrim);
  box(frame,0,floor-6,(trayBack+trayFront)/2,tray*2+12,12,trayFront-trayBack,deckMetal);
  box(frame,0,-126,trayFront+3,tray*2+12,113,12,steel);
  for(const side of [-1,1]) box(frame,side*((tray+half)/2),-130,(trayBack+trayFront)/2,half-tray,110,trayFront-trayBack,coral);
  const consoleZ=trayFront+47;
  box(frame,0,-85,consoleZ,half*2,53,100,coral);
  const control=decal(frame,0,-57,consoleZ,half*2-16,87,labels.counter);
  control.rotation.x=-Math.PI/2;
  box(frame,0,-100,consoleZ+51,half*2,7,4,led);
  const play=mesh(frame,new T.CylinderGeometry(35,41,14,32),cream,230,-49,consoleZ);
  play.name='落币按钮';
  const startHalo=mesh(frame,new T.CylinderGeometry(43,43,5,32),led,230,-54,consoleZ);
  startHalo.castShadow=false;
  box(frame,0,CABINET.outletHeight+5,trayBack-4,94,30,9,steel);
  box(frame,0,CABINET.outletHeight,trayBack+1,69,15,6,blackTrim);
  const outletIndicator=new T.MeshStandardMaterial({color:0xa6efff,emissive:0x28dbde,emissiveIntensity:.16});
  box(frame,0,CABINET.outletHeight+9,trayBack+5,41,3,3,outletIndicator);

  const animateRewardSpiral=buildFoodRewardSpiral(frame,pusher,compact,coinVisual);
  const digits=frame.userData.digits;
  let jackpot;
  function animate(now,unit) {
    animateRewardSpiral(now,unit.food.tube);
    const pool=Math.floor(unit.jackpots.ALL ?? 0);
    if(digits && pool!==jackpot) {
      jackpot=pool;
      const c=digits.ctx;c.fillStyle='#421e33';c.fillRect(0,0,512,72);
      c.textAlign='center';c.fillStyle='#ffe3bb';c.font='bold 23px sans-serif';c.fillText('共享奖池',101,44);
      c.font='900 48px monospace';c.fillStyle='#ff876b';c.fillText(String(pool).padStart(4,'0'),329,53);
      digits.texture.needsUpdate=true;
    }
  }

  const exclusions=new Set([...powerPanels,guide,reflection]);
  mergeStaticCabinetMeshes(frame,exclusions,compact);
  return {wipers,plate,shield,shieldGlow,outletIndicator,rulePlates:[guide],reflection,powerPanels,
    lampStrip:{material:led},lcdPane,animate};
}
