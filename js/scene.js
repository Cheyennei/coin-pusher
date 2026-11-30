import * as T from '../vendor/three-0.180.0/three.module.min.js';
import { BOARD_COIN_RADIUS, CABINET, LAYOUT as L } from './config.js';
import { buildCabinet, decal } from './cabinet.js';
import { paintLanes, paintShield } from './cabinet-art.js';
import { canvasTexture, coinStamp, studioReflections } from './cabinet-textures.js';

function display(width, height, scale = 2) {
  const { ctx, texture } = canvasTexture(width * scale, height * scale);
  ctx.scale(scale, scale);
  texture.generateMipmaps = false;
  texture.minFilter = T.LinearFilter;
  return { ctx, texture, width, height };
}

class CoinMeshes {
  constructor(scene, thickness) {
    this.scene = scene;
    this.geometry = new T.CylinderGeometry(BOARD_COIN_RADIUS, BOARD_COIN_RADIUS, thickness, 32);
    const stamp = coinStamp();
    const edge = new T.MeshStandardMaterial({ color: 0xe2cfa5, metalness: .8, roughness: .25 });
    const face = new T.MeshStandardMaterial({ map: stamp, bumpMap: stamp, bumpScale: .55, metalness: .66, roughness: .3 });
    this.materials = [edge, face, face];
    this.pose = new T.Object3D();
    this.gold = new T.Color(0xffcb64);
    this.silver = new T.Color(0xdae9f5);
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
    this.scene.add(new T.HemisphereLight(0xfff2d8, 0x80908a, 1.4));
    const key = new T.DirectionalLight(0xffecd3, 2.4);
    key.position.set(-400, 910, 480);
    key.target.position.set(0, 200, 80);
    key.castShadow = true;
    Object.assign(key.shadow.camera, { left: -550, right: 550, top: 620, bottom: -620, near: 10, far: 2000 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -.0004;
    key.shadow.normalBias = .7;
    this.scene.add(key, key.target);
    const rim = new T.DirectionalLight(0xb0dee8, 1.35);
    rim.position.set(430, 450, -150);
    this.scene.add(rim);
    const floor = new T.Mesh(new T.PlaneGeometry(12000, 12000), new T.MeshStandardMaterial({ color: 0x172d30, roughness: .88 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = CABINET.trayFloor - 36;
    floor.receiveShadow = true;
    this.scene.add(floor);

    this.displays = {
      lcd: display(L.SCREEN_W + 24, L.SCREEN_H + 24),
      lanes: display(L.BOARD_RIGHT - L.BOARD_LEFT, 54),
      shield: display(L.SPIN_W + 12, L.SPIN_H + 12),
    };
    this.parts = buildCabinet(this.scene, game.board, game.pusher, this.displays);
    this.fx = display(L.W, 630, 1);
    this.fxPlane = decal(this.scene, 0, CABINET.boardTop - 315, 45, L.W, 630, this.fx.texture, true);
    this.coins = new CoinMeshes(this.scene, game.pusher.H);
    this.camera = new T.PerspectiveCamera(33, 1, 5, 12000);
    this.target = new T.Vector3(0, 286, 98);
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

  resetCamera() {
    this.yaw = -.085;
    this.pitch = .29;
    this.zoom = 1;
    this.setCamera();
  }

  setCamera() {
    const cp = Math.cos(this.pitch);
    const forward = new T.Vector3(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp);
    const right = new T.Vector3(forward.z, 0, -forward.x).normalize();
    const up = new T.Vector3().crossVectors(forward, right);
    const tan = Math.tan(T.MathUtils.degToRad(this.camera.fov / 2));
    let fit = 0;
    // Fit both the shallow marquee and the deep collection tray at narrow aspect ratios.
    for (const [w,h,z] of [[275,733,35],[265,660,-70],[318,30,270],[320,-114,410],[320,-114,-78]]) {
      for (const sign of [-1, 1]) {
        const point = new T.Vector3(w * sign,h,z).sub(this.target);
        const half = Math.max(Math.abs(point.dot(up)), Math.abs(point.dot(right)) / this.camera.aspect);
        fit = Math.max(fit, point.dot(forward) + half / tan);
      }
    }
    this.camera.position.copy(this.target).addScaledVector(forward, fit * 1.045 / this.zoom);
    this.camera.lookAt(this.target);
  }

  bindCamera() {
    const pointers = new Map();
    let tap = false, span = 0;
    const distance = () => {
      const [a,b] = pointers.values();
      return Math.hypot(a.x-b.x, a.y-b.y);
    };
    const zoomBy = ratio => {
      this.zoom = T.MathUtils.clamp(this.zoom * ratio, .8, 1.8);
      this.setCamera();
    };
    this.canvas.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      this.canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, {x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY});
      tap = pointers.size === 1;
      if (pointers.size === 2) span = distance();
    });
    this.canvas.addEventListener('pointermove', e => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX-p.x, dy = e.clientY-p.y;
      p.x=e.clientX; p.y=e.clientY;
      if (Math.hypot(p.x-p.startX,p.y-p.startY) > 5) tap=false;
      if (pointers.size === 2) {
        const next=distance();
        if (span > 1 && next > 1) zoomBy(next/span);
        span=next;
      } else if (!tap && pointers.size === 1) {
        this.yaw = T.MathUtils.clamp(this.yaw - dx*.006, -1.17, 1.17);
        this.pitch = T.MathUtils.clamp(this.pitch + dy*.004, .06, .88);
        this.setCamera();
      }
    });
    this.canvas.addEventListener('pointerup', e => {
      if (!pointers.has(e.pointerId)) return;
      const drop = tap && pointers.size === 1;
      pointers.delete(e.pointerId);
      tap=false;
      if (drop) this.game.tryDropCoin();
    });
    const cancel = e => { pointers.delete(e.pointerId); tap=false; };
    this.canvas.addEventListener('pointercancel', cancel);
    this.canvas.addEventListener('lostpointercapture', cancel);
    this.canvas.addEventListener('wheel', e => {
      e.preventDefault();
      zoomBy(Math.exp(-e.deltaY*.001));
    }, { passive:false });
    document.getElementById('btn-camera').addEventListener('click', () => this.resetCamera());
  }

  updateDisplays() {
    const {board,screen,pools,jackpots,credits,totalCollected,spinQueue,effects} = this.game;
    const {lcd,lanes,shield} = this.displays;
    lcd.ctx.save();
    lcd.ctx.translate(12-L.SCREEN_X,12-L.SCREEN_Y);
    screen.render(lcd.ctx,pools,jackpots,{credits,totalCollected,spinQueue,payoutQueue:board.payoutQueue});
    lcd.ctx.restore();
    lcd.texture.needsUpdate=true;

    lanes.ctx.fillStyle='#112c24';
    lanes.ctx.fillRect(0,0,lanes.width,lanes.height);
    lanes.ctx.save();
    lanes.ctx.translate(-L.BOARD_LEFT,4-L.HOLE_Y);
    paintLanes(lanes.ctx,board,pools,screen.mode==='stacker'?screen.stacker.counts:null);
    lanes.ctx.restore();
    lanes.texture.needsUpdate=true;
    shield.ctx.clearRect(0,0,shield.width,shield.height);
    paintShield(shield.ctx,board);
    shield.texture.needsUpdate=true;
    this.fxPlane.visible = effects.particles.length + effects.texts.length > 0;
    if (this.fxPlane.visible) {
      this.fx.ctx.clearRect(0,0,L.W,630);
      effects.render(this.fx.ctx);
      this.fx.texture.needsUpdate=true;
    }
  }

  render() {
    const {board:b,pusher:p} = this.game;
    const now = performance.now();
    if (now-this.lastDisplay >= 1000/30) {
      this.updateDisplays();
      this.lastDisplay=now;
    }
    for (const arm of this.parts.wipers) arm.rotation.z=b.wiperAngle;
    this.parts.plate.position.z=p.pusherY;
    this.parts.shield.position.x=b.spinX-L.W/2;
    const coins=this.coins;
    coins.begin(b.chuteCoins.length+b.wiperCoins.length+b.coins.length+p.coins.length+
      p.fallingCoins.length+p.pickupCoins.length+p.trayCoins.length);
    const boardCoin = (c,x,y) => coins.add(x-L.W/2,CABINET.boardTop-y,p.R,Math.PI/2,c.rot,0,c.isFreeStacker);
    const mid=(L.WIPER_LEFT_PIVOT_X+L.WIPER_RIGHT_PIVOT_X)/2;
    for (const c of b.chuteCoins) {
      boardCoin(c,T.MathUtils.lerp(L.COIN_EXIT_X-8,mid,c.progress),
        T.MathUtils.lerp(L.RIGHT_RAMP_OUT_Y-p.R,L.RIGHT_RAMP_IN_Y-p.R,c.progress));
    }
    for (const c of b.wiperCoins) {
      // The coin first clears the ramp, then follows the moving guide down to release.
      const guideProgress = Math.max(0, (c.t - .28) / .72);
      const length = guideProgress * (L.WIPER_LEN + 4);
      const pivotY = T.MathUtils.lerp(L.RIGHT_RAMP_IN_Y - p.R, L.WIPER_PIVOT_Y, Math.min(1, c.t / .28));
      boardCoin(c, mid + Math.sin(b.wiperAngle) * length, pivotY + Math.cos(b.wiperAngle) * length);
    }
    for (const c of b.coins) boardCoin(c,c.x,c.y);
    for (const c of p.coins) {
      const entryTilt = c.entryHeight ? Math.PI / 2 * T.MathUtils.clamp(
        (c.z - p.PUSHER_Z) / (c.entryHeight - p.PUSHER_Z), 0, 1) : 0;
      coins.add(c.x, c.z + p.H / 2, c.y, c.tiltX + entryTilt, c.rot, c.tiltY, c.tint === 'silver');
    }
    for (const c of p.fallingCoins) coins.add(c.x,c.z,c.y,c.tiltX,c.rot,c.tiltY,c.tint==='silver');
    for (const c of p.trayCoins) coins.add(c.x,CABINET.trayFloor+c.z+p.H/2,c.y,0,c.rot,0,c.tint==='silver');
    for (const c of p.pickupCoins) {
      coins.add(c.x,CABINET.trayFloor+c.z+24*Math.sin(c.t*Math.PI),c.y+c.t*70,c.t,c.rot,0,c.tint==='silver');
    }
    coins.end();
    this.renderer.render(this.scene,this.camera);
  }
}
