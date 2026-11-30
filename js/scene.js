import * as T from '../vendor/three-0.180.0/three.module.min.js';
import { BOARD_COIN_RADIUS, CABINET, LAYOUT as L } from './config.js?v=3d17';
import { buildCabinet, decal } from './cabinet.js?v=3d17';
import { paintLanes, paintShield } from './cabinet-art.js?v=3d17';
import { canvasTexture, studioReflections } from './cabinet-textures.js?v=3d17';

function display(width, height, scale = 2) {
  const { ctx, texture } = canvasTexture(width * scale, height * scale);
  ctx.scale(scale, scale);
  texture.generateMipmaps = false;
  texture.minFilter = T.LinearFilter;
  return { ctx, texture, width, height };
}

/**
 * 机台前可搬运的收币筐：半透明亚克力筐身 + 金属筐沿 + 前脸计数灯牌
 */
function buildBasket(parent, pusher) {
  const W = CABINET.basketHalfW, back = CABINET.basketBackZ, front = CABINET.basketFrontZ;
  const floor = CABINET.basketFloor, wall = CABINET.basketWall;
  const group = new T.Group();
  group.position.set(CABINET.basketOffsetX, 0, 0);
  parent.add(group);

  const acrylic = new T.MeshPhysicalMaterial({
    color: 0xbfe9ff, metalness: .05, roughness: .12, clearcoat: 1,
    transparent: true, opacity: .26, side: T.DoubleSide, depthWrite: false,
  });
  const chrome = new T.MeshStandardMaterial({ color: 0xd8e2ea, metalness: .92, roughness: .18 });
  const dark = new T.MeshStandardMaterial({ color: 0x1a2226, metalness: .4, roughness: .5 });
  const midZ = (back + front) / 2, depth = front - back, midY = (floor + wall) / 2;

  // 筐底
  const base = new T.Mesh(new T.BoxGeometry(W * 2, 4, depth), dark);
  base.position.set(0, floor, midZ);
  base.receiveShadow = true;
  group.add(base);

  // 四面亚克力挡板
  for (const [x, z, w, d] of [
    [0, back, W * 2, 3], [0, front, W * 2, 3],
    [-W, midZ, 3, depth], [W, midZ, 3, depth],
  ]) {
    const pane = new T.Mesh(new T.BoxGeometry(w, wall - floor, d), acrylic);
    pane.position.set(x, midY, z);
    pane.castShadow = false;
    group.add(pane);
  }
  // 金属筐沿
  for (const [x, z, w, d] of [
    [0, back, W * 2 + 8, 8], [0, front, W * 2 + 8, 8],
    [-W, midZ, 8, depth], [W, midZ, 8, depth],
  ]) {
    const rim = new T.Mesh(new T.BoxGeometry(w, 7, d), chrome);
    rim.position.set(x, wall + 2, z);
    rim.castShadow = true;
    group.add(rim);
  }
  // 前脸计数灯牌
  const plate = new T.Mesh(new T.PlaneGeometry(W * 1.5, 34), new T.MeshBasicMaterial({ map: null, toneMapped: false }));
  plate.position.set(0, wall - 30, front + 2.2);
  group.add(plate);
  const plateCtx = document.createElement('canvas');
  plateCtx.width = 256; plateCtx.height = 48;
  const tex = new T.CanvasTexture(plateCtx);
  tex.colorSpace = T.SRGBColorSpace;
  plate.material.map = tex;
  plate.material.needsUpdate = true;
  let last = -1;
  return {
    group,
    /** 每帧更新：筐里币数变化时重画前脸灯牌 */
    update() {
      const n = pusher.basketCoins.length;
      if (n === last) return;
      last = n;
      const c = plateCtx.getContext('2d');
      c.fillStyle = '#0b1014'; c.fillRect(0, 0, 256, 48);
      c.strokeStyle = '#f0c783'; c.lineWidth = 3; c.strokeRect(2, 2, 252, 44);
      c.fillStyle = '#ffd452';
      c.font = '900 20px "Microsoft YaHei", sans-serif';
      c.textAlign = 'left'; c.textBaseline = 'middle';
      c.fillText('收币筐', 12, 25);
      c.font = '900 24px monospace'; c.textAlign = 'right';
      c.fillStyle = n > 0 ? '#7dd3fc' : '#475569';
      c.fillText(String(n).padStart(4, '0'), 244, 25);
      tex.needsUpdate = true;
    },
  };
}

class CoinMeshes {
  constructor(scene, thickness) {
    this.scene = scene;
    this.geometry = new T.CylinderGeometry(BOARD_COIN_RADIUS, BOARD_COIN_RADIUS, thickness, 32);
    const stamp = new T.TextureLoader().load(new URL('../assets/token-face.webp', import.meta.url).href);
    stamp.colorSpace = T.SRGBColorSpace;
    stamp.anisotropy = 4;
    const edge = new T.MeshStandardMaterial({ color: 0xd2d4d2, metalness: .8, roughness: .25 });
    const face = new T.MeshStandardMaterial({ map: stamp, bumpMap: stamp, bumpScale: .32, metalness: .81, roughness: .28 });
    this.materials = [edge, face, face];
    this.pose = new T.Object3D();
    this.gold = new T.Color(0xf1eeeb);
    this.silver = new T.Color(0xd0e4fa);
    this.resize(256);
  }

  resize(capacity) {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.dispose();
    }
    this.capacity = capacity;
    this.mesh = new T.InstancedMesh(this.geometry, this.materials, capacity);
    this.mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.scene.add(this.mesh);
  }

  begin(count) {
    if (count > this.capacity) this.resize(Math.max(count, this.capacity * 2));
    this.count = 0;
  }

  add(x, height, depth, tiltX, spin, tiltZ, silver) {
    this.pose.position.set(x, height, depth);
    this.pose.rotation.set(tiltX, spin, tiltZ);
    this.pose.updateMatrix();
    this.mesh.setMatrixAt(this.count, this.pose.matrix);
    this.mesh.setColorAt(this.count++, silver ? this.silver : this.gold);
  }

  end() {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
}

/**
 * 三连机中的一台机器的 3D 视图：独立机柜模型 + 独立大屏/亮灯/特效贴图 + 独立硬币实例网格
 */
class UnitView {
  constructor(scene, unit) {
    this.unit = unit;
    this.group = new T.Group();
    this.group.position.x = unit.x;
    scene.add(this.group);
    this.displays = {
      lcd: display(L.SCREEN_W + 24, L.SCREEN_H + 24),
      lanes: display(L.BOARD_RIGHT - L.BOARD_LEFT, L.HOLE_H + 8),
      shield: display(L.SPIN_W + 12, L.SPIN_H + 12),
    };
    this.parts = buildCabinet(this.group, unit.board, unit.pusher, this.displays);
    this.fx = display(L.W, 740, 1);
    this.fxPlane = decal(this.group, 0, CABINET.boardTop - 370, 45, L.W, 740, this.fx.texture, true);
    this.basket = buildBasket(this.group, unit.pusher);
    this.coins = new CoinMeshes(this.group, unit.pusher.H);
    this.lastDisplay = -Infinity;
  }

  updateDisplays() {
    const {board,screen,pools,jackpots,pusher,totalCollected,spinQueue,effects} = this.unit;
    const {lcd,lanes,shield} = this.displays;
    lcd.ctx.save();
    lcd.ctx.translate(12-L.SCREEN_X,12-L.SCREEN_Y);
    screen.render(lcd.ctx,pools,jackpots,{
      credits: pusher.trayCount,
      totalCollected,
      spinQueue,
      payoutQueue: board.payoutQueue,
      outSymbols: board.currentOutSymbols,
    });
    lcd.ctx.restore();
    lcd.texture.needsUpdate=true;

    lanes.ctx.fillStyle='#393238';
    lanes.ctx.fillRect(0,0,lanes.width,lanes.height);
    lanes.ctx.save();
    lanes.ctx.translate(-L.BOARD_LEFT,4-L.HOLE_Y);
    paintLanes(lanes.ctx, board);
    lanes.ctx.restore();
    lanes.texture.needsUpdate=true;
    shield.ctx.clearRect(0,0,shield.width,shield.height);
    paintShield(shield.ctx,board);
    shield.texture.needsUpdate=true;
    this.fxPlane.visible = effects.particles.length + effects.texts.length > 0;
    if (this.fxPlane.visible) {
      this.fx.ctx.clearRect(0,0,L.W,740);
      effects.render(this.fx.ctx);
      this.fx.texture.needsUpdate=true;
    }
  }

  render(now, displayInterval) {
    const {board:b,pusher:p} = this.unit;
    if (now-this.lastDisplay >= displayInterval) {
      this.updateDisplays();
      this.lastDisplay=now;
    }
    for (const arm of this.parts.wipers) arm.rotation.z=b.wiperAngle;
    this.parts.plate.position.z=p.pusherY;
    this.parts.shieldGlow.material.opacity = b.spinFlash > 0 ? .94 : .36 + .22 * Math.sin(b.ledPhase*8);
    this.parts.shield.position.x=b.spinX-L.W/2;
    this.parts.outletIndicator.emissiveIntensity = p.fallingCoins.length ? 2.5 : .18;
    this.basket.update();
    const coins=this.coins;
    coins.begin(b.coins.length+p.coins.length+
      p.intakeCoins.length+p.fallingCoins.length+p.pickupCoins.length+p.trayCoins.length+
      p.basketCoins.length);
    for (const c of b.coins) {
      coins.add(c.x-L.W/2, CABINET.boardTop-c.y, p.R, Math.PI/2, c.rot, 0, c.isFreeStacker);
    }
    for (const c of p.coins) {
      const entryTilt = c.entryHeight ? Math.PI / 2 * T.MathUtils.clamp(
        (c.z - p.PUSHER_Z) / (c.entryHeight - p.PUSHER_Z), 0, 1) : 0;
      coins.add(c.x, c.z + p.H / 2, c.y, Math.min(entryTilt,Math.asin(Math.min(1,(c.clearance ?? 0)/p.R))), c.rot, c.tiltY, c.tint === 'silver');
    }
    for (const c of p.intakeCoins) coins.add(c.x,c.z,c.y,c.tiltX,c.rot,c.tiltY,c.tint==='silver');
    for (const c of p.fallingCoins) coins.add(c.x,c.z,c.y,c.tiltX,c.rot,c.tiltY,c.tint==='silver');
    for (const c of p.trayCoins) coins.add(c.x,CABINET.trayFloor+c.z+p.H/2,c.y,0,c.rot,0,c.tint==='silver');
    for (const c of p.basketCoins) coins.add(c.x+CABINET.basketOffsetX,c.z+p.H/2,c.y,0,c.rot,0,c.tint==='silver');
    for (const c of p.pickupCoins) {
      coins.add(c.x,CABINET.trayFloor+c.z+24*Math.sin(c.t*Math.PI),c.y+c.t*70,c.t,c.rot,0,c.tint==='silver');
    }
    coins.end();
  }}

export class MachineView {
  constructor(canvas, game) {
    this.canvas = canvas;
    this.game = game;
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = T.PCFSoftShadowMap;
    this.scene = new T.Scene();
    this.scene.background = new T.Color(0x0c191c);
    this.scene.fog = new T.Fog(0x0c191c, 2600, 6800);
    this.environment = studioReflections(this.renderer);
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = .75;
    this.scene.add(new T.HemisphereLight(0xfff8e6, 0x7a9680, 1.5));
    const key = new T.DirectionalLight(0xfff0da, 2.45);
    key.position.set(-460, 1180, 740);
    key.target.position.set(0, 120, 200);
    key.castShadow = true;
    Object.assign(key.shadow.camera, { left: -740, right: 740, top: 1220, bottom: -1180, near: 10, far: 3600 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -.0004;
    key.shadow.normalBias = .7;
    this.scene.add(key, key.target);
    const rim = new T.DirectionalLight(0xc2ebff, 1.35);
    rim.position.set(520, 620, -180);
    this.scene.add(rim);
    const floor = new T.Mesh(new T.PlaneGeometry(12000, 12000), new T.MeshStandardMaterial({ color: 0x132629, roughness: .88 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = CABINET.pedestalBottom - 14;
    floor.receiveShadow = true;
    this.scene.add(floor);

    this.unitViews = game.units.map(unit => new UnitView(this.scene, unit));
    this.activeView = this.unitViews[Math.floor(this.unitViews.length / 2)];
    this.unitX = this.activeView.unit.x;
    this.camera = new T.PerspectiveCamera(34, 1, 5, 14000);
    this.baseTarget = new T.Vector3(this.unitX, 272, 185);
    this.target = new T.Vector3(this.unitX, 272, 185);
    this.lastFitDist = 1400;
    this.overview = false;
    this.key = key;
    this.setHallMode(true);
    this.resetCamera();
    this.bindCamera();
    this.lastDisplay = -Infinity;
    this.resize = new ResizeObserver(() => {
      const {clientWidth: w, clientHeight: h} = canvas;
      if (!w || !h) return;
      this.renderer.setSize(w, h, false);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.setCamera();
    });
    this.resize.observe(canvas);
  }

  /** 三连机：当前入座的机台（相机、灯光、规则图牌点击都以它为准） */
  get parts() { return this.activeView.parts; }

  setActiveUnit(index) {
    this.activeView = this.unitViews[index];
    this.unitX = this.activeView.unit.x;
  }

  /** 游戏厅漫游时三台机器全部可见；入座游玩时只显示当前这一台，画面与单机时完全一致 */
  setHallMode(isHall) {
    for (const uv of this.unitViews) uv.group.visible = isHall || uv === this.activeView;
    const key = this.key;
    if (isHall) {
      key.position.set(-460, 1280, 900);
      key.target.position.set(0, 120, 200);
      Object.assign(key.shadow.camera, { left: -2100, right: 2100, top: 1500, bottom: -1400, near: 10, far: 4600 });
      key.shadow.mapSize.set(2048, 2048);
    } else {
      key.position.set(this.unitX - 460, 1180, 740);
      key.target.position.set(this.unitX, 120, 200);
      Object.assign(key.shadow.camera, { left: -740, right: 740, top: 1220, bottom: -1180, near: 10, far: 3600 });
      key.shadow.mapSize.set(1024, 1024);
    }
    key.target.updateMatrixWorld();
    key.shadow.camera.updateProjectionMatrix();
    if (key.shadow.map) { key.shadow.map.dispose(); key.shadow.map = null; }
  }

  resetCamera() {
    this.yaw = this.overview ? -.095 : -.045;
    this.pitch = this.overview ? .145 : .25;
    this.zoom = this.overview ? .99 : 1.03;
    const baseY = this.overview ? 96 : 272;
    const baseZ = this.overview ? 215 : 185;
    this.baseTarget.set(this.unitX, baseY, baseZ);
    this.target.set(this.unitX, baseY, baseZ);
    this.setCamera();
  }

  setCamera() {
    const cp = Math.cos(this.pitch);
    const forward = new T.Vector3(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    const right = new T.Vector3(forward.z, 0, -forward.x).normalize();
    const up = new T.Vector3().crossVectors(forward, right);
    const tan = Math.tan(T.MathUtils.degToRad(this.camera.fov / 2));
    let fit = 0;
    // 用固定基准点 baseTarget 计算视距，使上下拖动平移 target.y 时缩放距离恒定稳定、绝不裁切任何区域！
    const bodyWidth = CABINET.halfWidth + 10;
    const ledgeFront = CABINET.trayFront + 72;
    const bounds = this.overview ? [
      [355, CABINET.boardTop + 410, 30],
      [bodyWidth, CABINET.boardTop + 84, 92],
      [bodyWidth, -50, ledgeFront],
      [bodyWidth, -228, ledgeFront],
      [bodyWidth, CABINET.pedestalBottom - 16, CABINET.glassFoot],
    ] : [
      [bodyWidth, CABINET.boardTop + 85, 92],
      [bodyWidth, 4, CABINET.glassFoot],
      [bodyWidth, -230, ledgeFront],
    ];
    for (const [w, h, z] of bounds) {
      for (const sign of [-1, 1]) {
        const point = new T.Vector3(w * sign + this.unitX, h, z).sub(this.baseTarget);
        const half = Math.max(Math.abs(point.dot(up)), Math.abs(point.dot(right)) / this.camera.aspect);
        fit = Math.max(fit, point.dot(forward) + half / tan);
      }
    }
    this.lastFitDist = fit * 1.04 / this.zoom;
    this.camera.position.copy(this.target).addScaledVector(forward, this.lastFitDist);
    this.camera.lookAt(this.target);
  }

  bindCamera() {
    const ray = new T.Raycaster(), pointer = new T.Vector2();
    const dialog = document.getElementById('plate-dialog');
    const plateAt = event => {
      const rect = this.canvas.getBoundingClientRect();
      pointer.set(2*(event.clientX-rect.left)/rect.width-1, 1-2*(event.clientY-rect.top)/rect.height);
      ray.setFromCamera(pointer,this.camera);
      return ray.intersectObjects(this.parts.rulePlates,false)[0]?.object;
    };
    const pointers = new Map();
    let tap = false, span = 0;
    this.cancelGesture = () => {
      for (const id of pointers.keys()) {
        if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
      }
      pointers.clear();
      this.canvas.style.cursor = '';
      tap = false;
    };
    const distance = () => {
      const [a,b] = pointers.values();
      return Math.hypot(a.x-b.x, a.y-b.y);
    };
    const zoomBy = ratio => {
      this.zoom = T.MathUtils.clamp(this.zoom * ratio, .48, 2.5);
      this.setCamera();
    };
    this.canvas.addEventListener('pointerdown', e => {
      if (!this.game.hall?.playing || e.button !== 0) return;
      this.canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, {x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY});
      tap = pointers.size === 1;
      if (pointers.size === 2) span = distance();
    });
    this.canvas.addEventListener('pointermove', e => {
      if (!this.game.hall?.playing) return;
      const p = pointers.get(e.pointerId);
      if (!p) {
        this.canvas.style.cursor = e.pointerType === 'mouse' && plateAt(e) ? 'zoom-in' : '';
        return;
      }
      const dx = e.clientX-p.x, dy = e.clientY-p.y;
      p.x=e.clientX; p.y=e.clientY;
      if (Math.hypot(p.x-p.startX,p.y-p.startY) > 5) tap=false;
      if (pointers.size === 2) {
        const next=distance();
        if (span > 1 && next > 1) zoomBy(next/span);
        span=next;
      } else if (!tap && pointers.size === 1) {
        this.yaw = T.MathUtils.clamp(this.yaw - dx*.006, -1.17, 1.17);
        if (e.shiftKey) {
          this.pitch = T.MathUtils.clamp(this.pitch + dy*.004, .05, .88);
        } else {
          // 纵向拖动直接上下平移视野高度，放大时可自由查看从顶冠、雨刷到推盘、深硬币槽的任意位置！
          const panSpeed = this.lastFitDist * 0.00115;
          this.target.y = T.MathUtils.clamp(
            this.target.y + dy * panSpeed,
            CABINET.pedestalBottom + 70,
            CABINET.boardTop + 340
          );
        }
        this.setCamera();
      }
    });
    this.canvas.addEventListener('pointerup', e => {
      if (!pointers.has(e.pointerId)) return;
      const drop = tap && pointers.size === 1;
      pointers.delete(e.pointerId);
      tap=false;
      if (!drop) return;
      const hit = plateAt(e);
      if (hit) {
        const illustration = hit.material.map.image;
        illustration.setAttribute('role','img');
        illustration.setAttribute('aria-label',hit.name);
        dialog.setAttribute('aria-label',hit.name);
        dialog.querySelector('.plate-image').replaceChildren(illustration);
        dialog.showModal();
      } else {
        this.game.tryDropCoin();
      }
    });
    const cancel = e => { pointers.delete(e.pointerId); tap=false; };
    this.canvas.addEventListener('pointercancel', cancel);
    this.canvas.addEventListener('lostpointercapture', cancel);
    this.canvas.addEventListener('wheel', e => {
      if (!this.game.hall?.playing) return;
      e.preventDefault();
      zoomBy(Math.exp(-e.deltaY*.001));
    }, { passive:false });
    const overviewButton = document.getElementById('btn-overview');
    overviewButton.addEventListener('click', () => {
      this.overview = !this.overview;
      overviewButton.textContent = this.overview ? '回到游玩' : '查看整机';
      this.resetCamera();
    });
    document.getElementById('btn-camera').addEventListener('click', () => this.resetCamera());
  }

  render() {
    const now = performance.now();
    const hall = this.game.hall;
    const inHall = !hall || !hall.playing;
    for (const uv of this.unitViews) {
      if (!inHall && uv !== this.activeView) continue;
      // 入座的机台 30fps 刷新大屏；游戏厅里远处的机台屏幕低频刷新即可
      const interval = (!inHall || uv === this.activeView) ? 1000 / 30 : 250;
      uv.render(now, interval, uv === this.activeView && !inHall);
    }
    this.renderer.render(this.scene, inHall ? hall.camera : this.camera);
  }
}
