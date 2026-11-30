import * as T from '../vendor/three-0.180.0/three.module.min.js';
import { CABINET, LAYOUT as L } from './config.js';
import { backPrint, heading, canvasTexture } from './cabinet-textures.js';

const metal = (color, metalness, roughness) => new T.MeshStandardMaterial({ color, metalness, roughness });
const lacquer = metal(0x174542, .45, .26);
const dark = metal(0x182226, .48, .32);
const brass = metal(0xcb9b52, .8, .23);
const steel = metal(0xb1bcbd, .84, .24);
const deckMetal = metal(0x657276, .74, .34);
const lamp = new T.MeshStandardMaterial({ color: 0xffe6ac, emissive: 0xffa337, emissiveIntensity: .8 });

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
  const material = new T.MeshBasicMaterial({ map: texture, transparent, depthWrite: !transparent, toneMapped: false });
  const part = mesh(parent, new T.PlaneGeometry(w, h), material, x, y, z);
  part.castShadow = false;
  return part;
}

function rod(parent, a, b, radius, material) {
  const start = new T.Vector3(...a), end = new T.Vector3(...b);
  const axis = end.clone().sub(start);
  const mid = start.addScaledVector(axis, .5);
  const part = mesh(parent, new T.CylinderGeometry(radius, radius, axis.length(), 12), material, mid.x, mid.y, mid.z);
  part.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), axis.normalize());
  return part;
}

// Convex horizontal section, with optional photo coordinates at the corners of its top.
function slab(parent, outline, top, bottom, material, photo = null) {
  const shape = new T.Shape(outline.map(([x, z]) => new T.Vector2(x, -z)));
  const solid = new T.ExtrudeGeometry(shape, { depth: top - bottom, bevelEnabled: false });
  solid.rotateX(-Math.PI / 2);
  mesh(parent, solid, material, 0, bottom, 0);
  if (!photo) return;
  const positions = [], uv = [];
  for (let i = 1; i < outline.length - 1; i++) {
    for (const j of [0, i, i + 1]) {
      positions.push(outline[j][0], top + .15, outline[j][1]);
      uv.push(photo.uv[j][0] / 694, 1 - photo.uv[j][1] / 342);
    }
  }
  const surface = new T.BufferGeometry();
  surface.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
  surface.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  surface.computeVertexNormals();
  mesh(parent, surface, photo.material, 0, 0, 0);
}

function studs(parent, positions, radius, material) {
  const parts = new T.InstancedMesh(new T.SphereGeometry(radius, 12, 8), material, positions.length);
  const matrix = new T.Matrix4();
  positions.forEach(([x, y, z], i) => parts.setMatrixAt(i, matrix.makeTranslation(x, y, z)));
  parent.add(parts);
}

export function buildCabinet(scene, board, pusher, displays) {
  const top = CABINET.boardTop;
  const frame = new T.Group();
  scene.add(frame);
  box(frame, 0, 318, -35, 523, 687, 60, lacquer);
  decal(frame, 0, top - 307, -4.7, 488, 616, backPrint());

  for (const sign of [-1, 1]) {
    box(frame, sign * 257, 336, 0, 21, 686, 44, lacquer);
    box(frame, sign * 246, 336, 19, 4, 682, 5, brass);
    box(frame, sign * 263, 336, 19, 2, 682, 4, brass);
  }
  // Side safety glass is mounted between the marquee and the covered return channels.
  const glass = new T.MeshPhysicalMaterial({
    color: 0xb9f2e7, transparent: true, opacity: .08, roughness: .12, side: T.DoubleSide, depthWrite: false,
  });
  for (const sign of [-1, 1]) {
    const points = [
      [sign * 258, 654, 16], [sign * 258, 654, 82],
      [sign * 309, 45, 250], [sign * 309, 32, 10],
    ];
    const surface = new T.BufferGeometry();
    surface.setAttribute('position', new T.Float32BufferAttribute(points.flat(), 3));
    surface.setIndex([0, 1, 2, 2, 3, 0]);
    surface.computeVertexNormals();
    const pane = mesh(frame, surface, glass, 0, 0, 0);
    pane.castShadow = false;
    rod(frame, points[0], points[1], 3.5, brass);
    rod(frame, points[1], points[2], 2.8, steel);
    rod(frame, points[2], points[3], 4, lacquer);
  }
  box(frame, 0, 687, -5, 548, 74, 77, dark);
  box(frame, 0, 687, 33, 548, 72, 5, brass);
  decal(frame, 0, 687, 36, 538, 67, heading('MAGIC CIRCUS', '魔 术 马 戏 团   ·   推 币 机'));
  box(frame, 0, 655, 45, 534, 6, 77, lacquer);
  box(frame, 0, 655, 84, 534, 3, 3, brass);
  const bulbs = [];
  for (let i = 0; i < 19; i++) bulbs.push([-251 + i * 28, 728, 20]);
  studs(frame, bulbs, 4, lamp);

  const sx = L.SCREEN_X + L.SCREEN_W / 2 - L.W / 2;
  const sy = top - L.SCREEN_Y - L.SCREEN_H / 2;
  box(frame, sx, sy, 0, L.SCREEN_W + 26, L.SCREEN_H + 24, 9, brass);
  decal(frame, sx, sy, 5, displays.lcd.width, displays.lcd.height, displays.lcd.texture);
  box(frame, 0, top - L.HOLE_Y - L.HOLE_H / 2, 0, 476, 57, 10, brass);
  decal(frame, 0, top - L.HOLE_Y - L.HOLE_H / 2, 5.3, 472, 54, displays.lanes.texture);

  const plaque = canvasTexture(720, 32, (ctx, w, h) => {
    const finish = ctx.createLinearGradient(0, 0, 0, h);
    finish.addColorStop(0, '#f7dda0');
    finish.addColorStop(.48, '#c9a65e');
    finish.addColorStop(1, '#8b6730');
    ctx.fillStyle = finish;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#352b1a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 21px Georgia, serif';
    ctx.fillText('★   HAPPINESS & FUNNY   ★', w / 2, h / 2);
  });
  box(frame, 0, 35, 1, 472, 16, 8, brass);
  decal(frame, 0, 35, 5.3, 470, 15, plaque.texture);

  for (const [x1, y1, x2, y2] of [
    [L.LEFT_RAMP_OUT_X, L.LEFT_RAMP_OUT_Y, L.LEFT_RAMP_IN_X, L.LEFT_RAMP_IN_Y],
    [L.RIGHT_RAMP_OUT_X, L.RIGHT_RAMP_OUT_Y, L.RIGHT_RAMP_IN_X, L.RIGHT_RAMP_IN_Y],
  ]) {
    for (const depth of [9, 32]) {
      rod(frame, [x1 - L.W / 2, top - y1, depth], [x2 - L.W / 2, top - y2, depth], 3.1, steel);
    }
  }
  box(frame, L.COIN_EXIT_X - L.W / 2, top - 12, 13, 23, 30, 32, dark);
  const wipers = [L.WIPER_LEFT_PIVOT_X, L.WIPER_RIGHT_PIVOT_X].map(x => {
    const pivot = new T.Group();
    pivot.position.set(x - L.W / 2, top - L.WIPER_PIVOT_Y, 21);
    frame.add(pivot);
    box(pivot, 0, -L.WIPER_LEN / 2, 0, 7, L.WIPER_LEN, 14, steel);
    box(pivot, 0, -L.WIPER_LEN / 2, 7, 4, L.WIPER_LEN - 6, 2, dark);
    studs(pivot, [[0, 0, 9]], 6, brass);
    return pivot;
  });
  const pegBody = new T.CylinderGeometry(1, 1, 17, 14);
  pegBody.rotateX(Math.PI / 2);
  const pegs = new T.InstancedMesh(pegBody, steel, board.pegs.length);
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
  studs(frame, heads, 3, steel);
  for (const bumper of board.bumpers) {
    const shape = new T.Shape(bumper.pts.map(p => new T.Vector2(p.x - L.W / 2, top - p.y)));
    mesh(frame, new T.ExtrudeGeometry(shape, {depth: 12, bevelEnabled: false}), lacquer, 0, 0, 4);
  }

  const shield = new T.Group();
  frame.add(shield);
  shield.position.set(0, top - L.SPIN_Y, 10);
  const outline = new T.Shape();
  const w = L.SPIN_W / 2, h = L.SPIN_H / 2;
  outline.moveTo(-w + h, -h);
  outline.lineTo(w - h, -h);
  outline.absarc(w - h, 0, h, -Math.PI / 2, Math.PI / 2, false);
  outline.lineTo(-w + h, h);
  outline.absarc(-w + h, 0, h, Math.PI / 2, 1.5 * Math.PI, false);
  mesh(shield, new T.ExtrudeGeometry(outline, { depth: 7, bevelEnabled: false }), steel, 0, 0, 0);
  decal(shield, 0, 0, 7.3, L.SPIN_W + 12, L.SPIN_H + 12, displays.shield.texture, true);
  const hw = pusher.PUSHER_HALF_W, knee = pusher.PUSHER_MAX_Y, front = pusher.FAN_END_Y;
  const outer = 318, frontWidth = pusher.fanHalfWidth(front);
  slab(frame, [[-hw, 0], [hw, 0], [hw, knee], [frontWidth, front], [-frontWidth, front], [-hw, knee]], 0, -13, deckMetal);
  // The push plate translates as one rigid piece. Its rear is hidden inside the cabinet.
  const plate = new T.Group();
  frame.add(plate);
  box(plate, 0, pusher.PUSHER_Z / 2, -88, hw * 2, pusher.PUSHER_Z, 176, deckMetal);
  box(plate, 0, pusher.PUSHER_Z - 2, .3, hw * 2, 3, 2, steel);
  studs(plate, Array.from({ length: 9 }, (_, i) => [(i - 4) * 48, 5, 1]), 2, brass);

  const photo = new T.TextureLoader().load(new URL('../assets/cabinet-sides.png', import.meta.url).href);
  photo.colorSpace = T.SRGBColorSpace;
  const trimPrint = new T.MeshBasicMaterial({ map: photo, side: T.DoubleSide, toneMapped: false });
  for (const sign of [-1, 1]) {
    const lip = [[sign * hw, 0], [sign * (hw - pusher.R), knee], [sign * (frontWidth - pusher.R), front]];
    const border = [[sign * outer, 0], ...lip, [sign * outer, front]];
    const uv = sign === -1 ? [[1, 1], [166, 1], [160, 47], [17, 141], [1, 141]]
      : [[693, 1], [534, 1], [537, 75], [650, 199], [693, 199]];
    slab(frame, border, 27, 6, steel, { material: trimPrint, uv });
    for (let i = 0; i < 2; i++) {
      rod(frame, [lip[i][0], 27, lip[i][1]], [lip[i+1][0], 27, lip[i+1][1]], 2.8, brass);
    }
    box(frame, sign * (outer - 6), -41, 153, 12, 134, 385, lacquer);
  }

  // The apron conceals the space under the fixed deck while leaving the front drop free.
  box(frame, 0, -35, front - 8, frontWidth * 2, 56, 12, dark);
  box(frame, 0, -11, front, frontWidth * 2, 3, 4, steel);
  const floor = CABINET.trayFloor;
  box(frame, 0, floor - 20, 160, outer * 2, 31, 476, lacquer);
  box(frame, 0, floor - 4, 332, outer * 2 - 10, 8, 144, dark);
  box(frame, 0, floor + 10, 402, outer * 2, 28, 10, steel);
  for (const sign of [-1, 1]) box(frame, sign * (outer - 6), floor + 14, 333, 12, 36, 147, steel);
  box(frame, 0, floor - 16, 406, outer * 2, 24, 6, lacquer);
  box(frame, 0, floor - 23, 409, outer * 2 - 8, 3, 2, brass);
  return { wipers, plate, shield };
}
