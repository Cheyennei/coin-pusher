/**
 * 《弹珠欢乐园 / 经典红灯打弹珠机》3D 双联机柜、25°倾斜钉板、14槽黄色隔片、独立红灯珠与伸缩弹簧拉杆
 */

import * as T from '../vendor/three-0.180.0/three.module.min.js';
import {
  PINBALL_BOARD,
  PINBALL_PEGS,
  PINBALL_SLOT_COUNT,
  slotCenterX,
} from './pinball-game.js';
import { ballReflectionMap, ballContactShadow } from './ball-machine-materials.js';

const boxGeo = new T.BoxGeometry(1, 1, 1);
const cylGeo = new T.CylinderGeometry(1, 1, 1, 18);
const sphereGeo = new T.SphereGeometry(1, 18, 12);

const BOARD_TILT_X = -Math.PI / 2 + 0.44; // 约 25° 倾斜面向玩家，还原真实台湾弹珠台倾角！

function archRailGeometry() {
  const { archCenterY, archRadius } = PINBALL_BOARD;
  const rail = new T.Shape();
  rail.absarc(0, archCenterY, archRadius + 6, 0, Math.PI, false);
  rail.absarc(0, archCenterY, archRadius, Math.PI, 0, true);
  rail.closePath();
  return new T.ExtrudeGeometry(rail, { depth: 19, curveSegments: 30, bevelEnabled: false });
}

function springGeometry() {
  const points = Array.from({ length: 73 }, (_, index) => {
    const t = index / 72;
    const angle = t * Math.PI * 14;
    return new T.Vector3(Math.cos(angle) * 7, -t * 33, Math.sin(angle) * 7);
  });
  return new T.TubeGeometry(new T.CatmullRomCurve3(points), 72, 1.1, 5, false);
}

function cabinetSideGeometry() {
  const outline = new T.Shape();
  outline.moveTo(318, 58);
  outline.lineTo(318, 1190);
  outline.lineTo(126, 1190);
  outline.lineTo(126, 936);
  outline.quadraticCurveTo(126, 855, 86, 817);
  outline.lineTo(-268, 624);
  outline.quadraticCurveTo(-286, 613, -286, 588);
  outline.lineTo(-286, 58);
  outline.closePath();
  return new T.ExtrudeGeometry(outline, { depth: 17, bevelEnabled: false }).rotateY(Math.PI / 2);
}

const archRailGeo = archRailGeometry();
const springGeo = springGeometry();
const cabinetSideGeo = cabinetSideGeometry();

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
 * 绘制倾斜钉板炫彩街机涂鸦底图（1:1 映射 x ∈ [-186, 186], y ∈ [0, 500]）
 */
function buildPlayfieldArtTexture() {
  return makeCanvasTex(768, 1024, (ctx, w, h) => {
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#1e103c');
    bg.addColorStop(0.45, '#3b155c');
    bg.addColorStop(0.82, '#1f1b4d');
    bg.addColorStop(1, '#0f172a');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 放射霓虹光束（街机经典星爆底纹）
    ctx.save();
    ctx.translate(w * 0.46, h * 0.36);
    for (let i = 0; i < 16; i++) {
      ctx.rotate((Math.PI * 2) / 16);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(251, 191, 36, 0.12)' : 'rgba(244, 114, 182, 0.10)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-28, -560);
      ctx.lineTo(28, -560);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // 顶部星光拱门彩绘标题
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = '#ec4899';
    ctx.shadowBlur = 18;
    ctx.fillStyle = '#fde047';
    ctx.font = '900 72px "Microsoft YaHei", sans-serif';
    ctx.fillText('弹珠欢乐园', w * 0.46, h * 0.25);
    ctx.shadowColor = '#38bdf8';
    ctx.fillStyle = '#7dd3fc';
    ctx.font = '900 34px sans-serif';
    ctx.fillText('RED LIGHT PINBALL', w * 0.46, h * 0.32);
    ctx.shadowBlur = 0;

    // 中部星轨圆环装饰
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.35)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(w * 0.46, h * 0.48, 170, 0, Math.PI * 2);
    ctx.stroke();

    // 右侧发射滑道底色条（x ∈ [148..182]）
    const laneLeftPx = ((PINBALL_BOARD.playRightWall + 186) / 372) * w;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fillRect(laneLeftPx, h * 0.28, w - laneLeftPx, h * 0.72);

    // 底部 14 槽槽底编号标识
    const leftPx = ((PINBALL_BOARD.leftWall + 186) / 372) * w;
    const rightPx = ((PINBALL_BOARD.playRightWall + 186) / 372) * w;
    const slotW = (rightPx - leftPx) / PINBALL_SLOT_COUNT;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fillRect(leftPx, h * 0.81, rightPx - leftPx, h * 0.19);
    ctx.font = '900 22px monospace';
    ctx.fillStyle = '#fde68a';
    for (let i = 0; i < PINBALL_SLOT_COUNT; i++) {
      ctx.fillText(String(i + 1), leftPx + (i + 0.5) * slotW, h * 0.94);
    }
  });
}

function buildSinglePinballCabinet(isInteractive = true, accentColor = 0xf59e0b) {
  const cab = new T.Group();

  const shellMat = new T.MeshStandardMaterial({ color: 0xf4efe6, roughness: 0.38, metalness: 0.08 });
  const darkPanelMat = new T.MeshStandardMaterial({ color: 0x1e1830, roughness: 0.48, metalness: 0.18 });
  const accentMat = new T.MeshStandardMaterial({ color: accentColor, roughness: 0.32, metalness: 0.22 });
  const neonTrimMat = new T.MeshBasicMaterial({ color: accentColor === 0xf59e0b ? 0xffe066 : 0xf472b6, toneMapped: false });
  const reflection = ballReflectionMap();
  const chromeMat = new T.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.27, metalness: 0.79, envMap: reflection, envMapIntensity: .68 });
  const yellowDivMat = new T.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.28, metalness: 0.25 });
  const whiteRailMat = new T.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.28, metalness: 0.12 });

  const addBox = (parent, mat, x, y, z, w, h, d) => {
    const m = new T.Mesh(boxGeo, mat);
    m.position.set(x, y, z);
    m.scale.set(w, h, d);
    parent.add(m);
    return m;
  };
  const addCyl = (parent, mat, x, y, z, r, h) => {
    const m = new T.Mesh(cylGeo, mat);
    m.position.set(x, y, z);
    m.scale.set(r, h, r);
    parent.add(m);
    return m;
  };

  // 1. 经典 L 型坐式弹珠机外壳（宽 440, 深 660, 高 1280）
  addBox(cab, darkPanelMat, 0, 26, 0, 444, 52, 620);         // 底座
  addBox(cab, accentMat, 0, 260, -18, 434, 420, 560);        // 下箱体
  for (const x of [-222, 205]) {
    const side = new T.Mesh(cabinetSideGeo, shellMat);
    side.position.x = x;
    cab.add(side);
    const trim = addBox(cab, neonTrimMat, x + 8.5, 724, 76, 12, 364, 5);
    trim.rotation.x = -1.07;
  }
  addBox(cab, darkPanelMat, 0, 640, -308, 430, 1160, 26);    // 背板
  addBox(cab, accentMat, 0, 1218, -165, 446, 36, 315);       // 顶帽

  // 左右发光灯带（图 1 标志性暖黄/粉霓虹侧轮廓灯！）
  addBox(cab, neonTrimMat, -220, 325, 286, 8, 484, 7);
  addBox(cab, neonTrimMat, 220, 325, 286, 8, 484, 7);
  addBox(cab, neonTrimMat, 0, 1236, -8, 442, 10, 10);

  // 前方操控面板 + 接币杯 + 投币口装饰
  addBox(cab, shellMat, 0, 490, 248, 404, 110, 126);
  addBox(cab, darkPanelMat, 0, 550, 248, 396, 16, 112);
  addBox(cab, chromeMat, -120, 557, 249, 43, 11, 68).rotation.y = -.08;
  addBox(cab, darkPanelMat, -120, 563, 249, 5, 4, 36).rotation.y = -.08;
  addBox(cab, darkPanelMat, 0, 268, 268, 344, 274, 17);
  addBox(cab, accentMat, 0, 268, 278, 330, 260, 7);
  addCyl(cab, chromeMat, 131, 350, 285, 9, 7).rotation.x = Math.PI / 2;
  addBox(cab, darkPanelMat, 131, 350, 289, 8, 2, 2);
  addBox(cab, darkPanelMat, 0, 385, 293, 146, 45, 13);
  addBox(cab, chromeMat, 0, 362, 313, 158, 7, 48);
  for (const side of [-1, 1]) addBox(cab, chromeMat, side * 75, 383, 308, 7, 46, 40);

  // 2. 顶部竖直背板 LED 数码管显示器（显示投入币数、本局随机倍率、红灯数量与得分）
  addBox(cab, darkPanelMat, 0, 1072, -200, 407, 196, 76);
  addBox(cab, accentMat, 0, 1072, -160, 400, 182, 10);
  addBox(cab, chromeMat, 0, 954, -163, 371, 14, 38);
  addBox(cab, neonTrimMat, 0, 948, -151, 354, 5, 16);
  const backboxTex = makeCanvasTex(640, 280);
  const backboxScreen = new T.Mesh(
    new T.PlaneGeometry(386, 168),
    new T.MeshBasicMaterial({ map: backboxTex, toneMapped: false })
  );
  backboxScreen.position.set(0, 1072, -154);
  cab.add(backboxScreen);

  // 3. 核心 25° 倾斜钉板玩区（playfield 局部：x ∈ [-186, 186], y ∈ [0, 500], z 垂直板面向上）
  const boardPivot = new T.Group();
  boardPivot.position.set(0, 578, 226); // 钉板底边 y=0 位于操作台后沿 (y=578, z=226)
  boardPivot.rotation.x = BOARD_TILT_X; // 绕 X 轴倾倒使 +Y 沿斜板向后上方延伸至背板下方！
  cab.add(boardPivot);

  const playfieldTex = buildPlayfieldArtTexture();
  const boardMesh = new T.Mesh(
    new T.PlaneGeometry(372, 500),
    new T.MeshStandardMaterial({ map: playfieldTex, roughness: 0.42, metalness: 0.06 })
  );
  boardMesh.position.set(0, 250, 0);
  boardPivot.add(boardMesh);

  const arch = new T.Mesh(archRailGeo, chromeMat);
  arch.position.z = 1;
  boardPivot.add(arch);
  // 左右侧栏 + 右侧发射滑道内隔板
  addBox(boardPivot, whiteRailMat, PINBALL_BOARD.leftWall - 4, 165, 10, 8, 310, 22);
  addBox(boardPivot, whiteRailMat, PINBALL_BOARD.outerRightWall + 4, 165, 10, 8, 310, 22);
  const laneWidth = PINBALL_BOARD.outerRightWall - PINBALL_BOARD.playRightWall;
  addBox(boardPivot, chromeMat, PINBALL_BOARD.laneCenterX, PINBALL_BOARD.laneTopY / 2, .5, laneWidth - 1, PINBALL_BOARD.laneTopY, 1);
  addBox(boardPivot, whiteRailMat, PINBALL_BOARD.playRightWall, PINBALL_BOARD.laneTopY / 2, 10, 3.2, PINBALL_BOARD.laneTopY, 20);
  addCyl(boardPivot, chromeMat, PINBALL_BOARD.playRightWall, PINBALL_BOARD.laneTopY, 10, 1.6, 20).rotation.x = Math.PI / 2;

  // 37 颗亮银金属圆钉（InstancedMesh）
  const pegInst = new T.InstancedMesh(cylGeo, chromeMat, PINBALL_PEGS.length);
  const dummy = new T.Object3D();
  for (let i = 0; i < PINBALL_PEGS.length; i++) {
    const p = PINBALL_PEGS[i];
    dummy.position.set(p.x, p.y, 11);
    dummy.rotation.set(Math.PI / 2, 0, 0);
    dummy.scale.set(PINBALL_BOARD.pegRadius, 22, PINBALL_BOARD.pegRadius);
    dummy.updateMatrix();
    pegInst.setMatrixAt(i, dummy.matrix);
  }
  pegInst.instanceMatrix.needsUpdate = true;
  boardPivot.add(pegInst);

  // 底部 15 片明黄色金属分道隔片（像图 3 一样整齐醒目！）
  const slotW = (PINBALL_BOARD.playRightWall - PINBALL_BOARD.leftWall) / PINBALL_SLOT_COUNT;
  for (let i = 0; i <= PINBALL_SLOT_COUNT; i++) {
    const dx = PINBALL_BOARD.leftWall + i * slotW;
    addBox(boardPivot, yellowDivMat, dx, (PINBALL_BOARD.slotTopY + PINBALL_BOARD.slotFloorY) / 2, 11, 3.2, PINBALL_BOARD.slotTopY - PINBALL_BOARD.slotFloorY, 22);
    addCyl(boardPivot, yellowDivMat, dx, PINBALL_BOARD.slotTopY, 11, 1.6, 22).rotation.x = Math.PI / 2;
  }
  // 槽底挡条
  addBox(boardPivot, yellowDivMat, (PINBALL_BOARD.leftWall + PINBALL_BOARD.playRightWall) / 2, PINBALL_BOARD.slotFloorY - 3, 10, PINBALL_BOARD.playRightWall - PINBALL_BOARD.leftWall, 6, 22);

  // 14 颗独立 LED 红灯珠 + 槽底红光面板（动态点亮对应倍率数量的红灯！）
  const slotLamps = [];
  for (let i = 0; i < PINBALL_SLOT_COUNT; i++) {
    const cx = slotCenterX(i);
    const bulbMat = new T.MeshStandardMaterial({
      color: 0x3f1218,
      emissive: 0x000000,
      emissiveIntensity: 0,
      roughness: 0.25,
    });
    const bulb = new T.Mesh(sphereGeo, bulbMat);
    bulb.scale.set(6.8, 6.8, 5.2);
    bulb.position.set(cx, PINBALL_BOARD.slotTopY + 11, 8);
    boardPivot.add(bulb);

    const floorMat = new T.MeshBasicMaterial({
      color: 0xff2233,
      transparent: true,
      opacity: 0,
      toneMapped: false,
    });
    const glowStrip = new T.Mesh(new T.PlaneGeometry(slotW - 4, PINBALL_BOARD.slotTopY - PINBALL_BOARD.slotFloorY - 4), floorMat);
    glowStrip.position.set(cx, (PINBALL_BOARD.slotTopY + PINBALL_BOARD.slotFloorY) / 2, 1.5);
    boardPivot.add(glowStrip);

    slotLamps.push({ bulbMat, floorMat });
  }

  // 右下角真实可拉伸弹簧发射拉杆（Plunger）
  const plungerGroup = new T.Group();
  plungerGroup.position.set(PINBALL_BOARD.laneCenterX, 34, 10);
  boardPivot.add(plungerGroup);
  addCyl(boardPivot, chromeMat, PINBALL_BOARD.laneCenterX, -24, 10, 11, 15);
  const spring = new T.Mesh(springGeo, chromeMat);
  spring.position.set(PINBALL_BOARD.laneCenterX, 15, 10);
  boardPivot.add(spring);
  addCyl(plungerGroup, chromeMat, 0, -28, 0, 4.5, 68);
  const plungerKnob = new T.Mesh(sphereGeo, new T.MeshStandardMaterial({ color: 0xef4444, roughness: 0.25, metalness: 0.2 }));
  plungerKnob.scale.set(11, 11, 11);
  plungerKnob.position.set(0, -64, 0);
  plungerGroup.add(plungerKnob);

  // 亮银 3D 大钢珠
  const ballMat = new T.MeshStandardMaterial({
    color: 0xf8fafc,
    metalness: 0.92,
    roughness: 0.17,
    envMap: reflection,
    envMapIntensity: 1.25,
  });
  const steelBall = new T.Mesh(sphereGeo, ballMat);
  steelBall.scale.setScalar(PINBALL_BOARD.ballRadius);
  steelBall.position.set(PINBALL_BOARD.laneCenterX, PINBALL_BOARD.launchY, PINBALL_BOARD.ballRadius + 1.2);
  const steelShadow = new T.Mesh(new T.PlaneGeometry(25, 25), new T.MeshBasicMaterial({
    map: ballContactShadow(), transparent: true, depthWrite: false, opacity: .83,
  }));
  steelShadow.position.set(PINBALL_BOARD.laneCenterX, PINBALL_BOARD.launchY, 2.2);
  boardPivot.add(steelShadow, steelBall);

  // 倾斜高透玻璃盖板
  const glazing = makeCanvasTex(128, 256, (ctx, w, h) => {
    const sheen = ctx.createLinearGradient(0, 0, w, h * .8);
    sheen.addColorStop(0, 'rgba(200, 219, 230, .10)');
    sheen.addColorStop(.16, 'rgba(200, 219, 230, .025)');
    sheen.addColorStop(.38, 'rgba(200, 219, 230, .02)');
    sheen.addColorStop(.43, 'rgba(234, 245, 255, .11)');
    sheen.addColorStop(.46, 'rgba(234, 245, 255, .06)');
    sheen.addColorStop(.54, 'rgba(221, 235, 246, .02)');
    sheen.addColorStop(1, 'rgba(200, 219, 230, .08)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, w, h);
  });
  const glass = new T.Mesh(
    new T.PlaneGeometry(378, 506),
    new T.MeshBasicMaterial({
      map: glazing,
      transparent: true,
      depthWrite: false,
    })
  );
  glass.position.set(0, 250, 26);
  boardPivot.add(glass);
  for (const side of [-1, 1]) {
    addBox(boardPivot, chromeMat, side * 190, 250, 21, 8, 508, 13);
    for (const y of [14, 246, 489]) {
      addCyl(boardPivot, darkPanelMat, side * 190, y, 28, 2, 2).rotation.x = Math.PI / 2;
    }
  }
  addBox(boardPivot, chromeMat, 0, 502, 21, 388, 8, 13);

  // 4. 图 1 同款橙黄白条坐式圆凳（摆放在机台正前方）
  const stool = new T.Group();
  stool.position.set(0, 0, 465);
  cab.add(stool);
  addCyl(stool, chromeMat, 0, 12, 0, 108, 24);
  addCyl(stool, chromeMat, 0, 165, 0, 22, 290);
  addCyl(stool, shellMat, 0, 326, 0, 116, 46);
  addCyl(stool, accentMat, 0, 362, 0, 118, 38);

  let lastBackboxKey = '';
  function paintBackbox(state) {
    const bet = state?.bet ?? 5;
    const mult = state?.mult ?? 0;
    const lights = state?.lights ?? 0;
    const phase = state?.phase || 'idle';
    const lastWin = state?.lastWin ?? 0;
    const key = `${phase}|${bet}|${mult}|${lights}|${lastWin}`;
    if (key === lastBackboxKey) return;
    lastBackboxKey = key;

    const { ctx, canvas } = backboxTex.userData;
    const w = canvas.width, h = canvas.height;
    ctx.fillStyle = '#140c24';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 6;
    ctx.strokeRect(5, 5, w - 10, h - 10);

    // 顶部两个经典红色 LED 数码管框（左：投币数，右：随机倍率）
    const drawLedBox = (bx, by, bw, bh, title, valText, color) => {
      ctx.fillStyle = '#09070f';
      ctx.fillRect(bx, by, bw, bh);
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = 3;
      ctx.strokeRect(bx, by, bw, bh);
      ctx.fillStyle = '#fde68a';
      ctx.font = 'bold 20px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(title, bx + bw / 2, by + 22);
      ctx.fillStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = 12;
      ctx.font = '900 54px monospace';
      ctx.fillText(valText, bx + bw / 2, by + 74);
      ctx.shadowBlur = 0;
    };

    drawLedBox(26, 20, 274, 102, '投入币数 BET', String(bet).padStart(2, '0'), '#ff3b4e');
    drawLedBox(
      340,
      20,
      274,
      102,
      '随机倍率 MULT',
      mult > 0 ? `${String(mult).padStart(2, '0')}×` : '--×',
      mult >= 12 ? '#fde047' : '#ff3b4e'
    );

    // 中部液晶蓝屏（还原图 2 / 图 3 中央蓝底状态屏）
    ctx.fillStyle = '#0c4a6e';
    ctx.fillRect(42, 138, w - 84, 72);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 3;
    ctx.strokeRect(42, 138, w - 84, 72);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fef08a';
    ctx.font = '900 30px "Microsoft YaHei", sans-serif';
    const bannerText = phase === 'win'
      ? `🎉 进红灯中奖！+${lastWin} 币！`
      : phase === 'miss'
        ? '未进红灯，再投一局试试手气！'
        : mult > 0
          ? `红灯亮 ${lights} 盏 · 命中赢 ${bet * mult} 币`
          : '选好币数投币 → 随机出倍亮红灯';
    ctx.fillText(bannerText, w / 2, 174);

    // 底部经典跑马小彩灯
    for (let i = 0; i < 10; i++) {
      ctx.beginPath();
      ctx.arc(68 + i * 56, 242, 11, 0, Math.PI * 2);
      ctx.fillStyle = i % 2 === 0 ? '#fbbf24' : '#f43f5e';
      ctx.fill();
    }

    backboxTex.needsUpdate = true;
  }

  paintBackbox({ phase: 'idle', bet: 5, mult: 0, lights: 0 });

  return {
    cab,
    slotLamps,
    plungerGroup,
    spring,
    steelBall,
    steelShadow,
    paintBackbox,
    isInteractive,
  };
}

/**
 * 在大厅东侧南端建造双联排《弹珠欢乐园》3D 机柜（左主玩机 + 右装饰机，还原图 1/图 3 电玩城氛围）
 */
export function makePinballMachine(room, obstacles, station, compact = false) {
  const group = new T.Group();
  group.position.set(station.x, 0, station.z);
  group.rotation.y = -Math.PI / 2; // 面向大厅中央走道（-X 方向）
  room.add(group);

  // 主玩机（x = 0 居中方便特写取景）与右侧姐妹机（x = +480）
  const mainCab = buildSinglePinballCabinet(true, 0xf59e0b);
  group.add(mainCab.cab);

  const twinCab = buildSinglePinballCabinet(false, 0xec4899);
  twinCab.cab.position.set(485, 0, 0);
  // 装饰机常亮几盏红灯营造电玩城热闹氛围
  for (const idx of [2, 5, 8, 11]) {
    twinCab.slotLamps[idx].bulbMat.emissive.setHex(0xff1e2d);
    twinCab.slotLamps[idx].bulbMat.emissiveIntensity = 1.3;
    twinCab.slotLamps[idx].floorMat.opacity = 0.28;
  }
  twinCab.paintBackbox({ phase: 'armed', bet: 10, mult: 3, lights: 4 });
  group.add(twinCab.cab);

  // 独立特写图层 viewerLayer = 4（仅主玩机启用，保证特写镜头聚焦单台精致全貌）
  const viewerLayer = 4;
  mainCab.cab.traverse((obj) => obj.layers.enable(viewerLayer));
  const camera = new T.PerspectiveCamera(44, 1, 30, 5000);
  camera.layers.set(viewerLayer);
  let prevAspect = 0;

  function frameCamera(aspect) {
    if (aspect === prevAspect) return camera;
    prevAspect = aspect;
    camera.aspect = aspect;
    const portrait = aspect < 0.85;
    camera.fov = portrait ? 52 : 44;
    camera.updateProjectionMatrix();

    // 机台 group.rotation.y = -π/2，局部 +Z 对应世界 -X
    // 从玩家坐姿偏高处正视整块倾斜钉板、14槽红灯排与上方数码管背板！
    const dist = portrait ? Math.max(870, 560 / aspect) : Math.max(930, 860 / Math.min(1.4, aspect));
    const baseY = room.position.y;
    camera.position.set(station.x - dist, baseY + 1210, station.z);
    camera.lookAt(station.x + 25, baseY + 816, station.z);
    return camera;
  }

  // 碰撞盒覆盖双联机与圆凳
  obstacles.push({ x: station.x - 70, z: station.z - 240, w: 940, d: 1020 });

  function update(viewState, nowSec) {
    const litSet = new Set(viewState?.litSlots || []);
    const rare = Boolean(viewState?.rare);
    const winningSlot = viewState?.winningSlot ?? -1;
    const pulse = 0.72 + 0.28 * Math.sin(nowSec * (rare ? 14 : 7));

    for (let i = 0; i < PINBALL_SLOT_COUNT; i++) {
      const lamp = mainCab.slotLamps[i];
      const isLit = litSet.has(i);
      const isWinner = winningSlot === i;
      if (isWinner) {
        lamp.bulbMat.emissive.setHex(0xfde047);
        lamp.bulbMat.emissiveIntensity = 2.4;
        lamp.floorMat.color.setHex(0xfde047);
        lamp.floorMat.opacity = 0.65;
      } else if (isLit) {
        lamp.bulbMat.emissive.setHex(rare ? 0xff4500 : 0xff1122);
        lamp.bulbMat.emissiveIntensity = 1.8 * pulse;
        lamp.floorMat.color.setHex(0xff1e2e);
        lamp.floorMat.opacity = 0.42 * pulse;
      } else {
        lamp.bulbMat.emissive.setHex(0x000000);
        lamp.bulbMat.emissiveIntensity = 0;
        lamp.floorMat.opacity = 0;
      }
    }

    // 弹簧拉杆随蓄力值 power ∈ [0, 1] 实时往外拉出
    const pull = Math.max(0, Math.min(1, viewState?.pullPower || 0));
    mainCab.plungerGroup.position.y = 34 - pull * 42;
    mainCab.spring.scale.y = 1 - pull * .55;
    mainCab.spring.position.y = 15 - pull * 18;

    // 钢珠 2D 钉板坐标映射至 3D
    const bx = viewState?.ballX ?? PINBALL_BOARD.laneCenterX;
    const by = viewState?.ballY ?? PINBALL_BOARD.launchY;
    mainCab.steelBall.position.set(bx, by, PINBALL_BOARD.ballRadius + 1.2);
    mainCab.steelShadow.position.set(bx, by, 2.2);

    mainCab.paintBackbox(viewState);
  }

  return { group, viewerLayer, frameCamera, update };
}
