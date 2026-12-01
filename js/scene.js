import * as T from '../vendor/three-0.180.0/three.module.min.js';
import { BOARD_COIN_RADIUS, CABINET, LAYOUT as L } from './config.js?v=ledger1';
import { buildCabinet, decal } from './cabinet.js?v=contact2';
import { paintLanes, paintShield } from './cabinet-art.js?v=out1';
import { canvasTexture, studioReflections } from './cabinet-textures.js?v=3d34';

function display(width, height, scale = 2) {
  const { ctx, texture } = canvasTexture(width * scale, height * scale);
  ctx.scale(scale, scale);
  texture.generateMipmaps = false;
  texture.minFilter = T.LinearFilter;
  return { ctx, texture, width, height };
}

// 共享收币筐材质与代币材质：三连机共用同一套材质与几何体，大幅降低显存与着色器编译开销
let sharedBasketMats = null;
function getBasketMaterials(compact) {
  if (sharedBasketMats) return sharedBasketMats;
  sharedBasketMats = {
    acrylic: compact
      ? new T.MeshBasicMaterial({ color: 0xbfe9ff, transparent: true, opacity: .24, side: T.DoubleSide, depthWrite: false })
      : new T.MeshPhysicalMaterial({
        color: 0xbfe9ff, metalness: .05, roughness: .12, clearcoat: 1,
        transparent: true, opacity: .26, side: T.DoubleSide, depthWrite: false,
      }),
    chrome: new T.MeshStandardMaterial({ color: 0xd8e2ea, metalness: .92, roughness: .18 }),
    dark: new T.MeshStandardMaterial({ color: 0x1a2226, metalness: .4, roughness: .5 }),
  };
  return sharedBasketMats;
}

/**
 * 机台前可搬运的收币筐：半透明亚克力筐身 + 金属筐沿 + 前脸计数灯牌
 */
function buildBasket(parent, pusher, compact) {
  const W = CABINET.basketHalfW, back = CABINET.basketBackZ, front = CABINET.basketFrontZ;
  const floor = CABINET.basketFloor, wall = CABINET.basketWall;
  const group = new T.Group();
  group.position.set(CABINET.basketOffsetX, 0, 0);
  parent.add(group);

  const { acrylic, chrome, dark } = getBasketMaterials(compact);
  const midZ = (back + front) / 2, depth = front - back, midY = (floor + wall) / 2;

  // 筐底
  const base = new T.Mesh(new T.BoxGeometry(W * 2, 4, depth), dark);
  base.position.set(0, floor, midZ);
  base.receiveShadow = !compact;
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
    rim.castShadow = !compact;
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
    update(n = pusher.basketCoins.length) {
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

let sharedCoinVisual = null;
function getCoinVisual(thickness, compact) {
  if (sharedCoinVisual) return sharedCoinVisual;
  const segments = compact ? 20 : 32;
  const geometry = new T.CylinderGeometry(BOARD_COIN_RADIUS, BOARD_COIN_RADIUS, thickness, segments, 3);
  const pos = geometry.attributes.position, normals = geometry.attributes.normal;
  const shoulder = .65; // same bevel as the rounded physical cylinder, in cabinet units
  const ringSize = segments+1;
  for (let i=0; i<pos.count; i++) {
    const ring = Math.floor(i/ringSize);
    const cap = ring >= 4;
    const end = cap || ring === 0 || ring === 3;
    const scale = end ? (BOARD_COIN_RADIUS-shoulder)/BOARD_COIN_RADIUS : 1;
    const y = end ? pos.getY(i) : Math.sign(pos.getY(i))*(thickness/2-shoulder);
    pos.setXYZ(i,pos.getX(i)*scale,y,pos.getZ(i)*scale);
    if (!cap && end) normals.setXYZ(i,normals.getX(i)*.7071,Math.sign(y)*.7071,normals.getZ(i)*.7071);
  }
  const stamp = new T.TextureLoader().load(new URL('../assets/token-face.webp', import.meta.url).href);
  stamp.colorSpace = T.SRGBColorSpace;
  stamp.anisotropy = 4;
  // The dark waist and narrow milled ridges make layered edges readable even
  // on the mobile renderer where shadow maps and bump sampling are disabled.
  const {ctx,texture: milling} = canvasTexture(512,32);
  const bands = ctx.createLinearGradient(0,0,0,32);
  for (const [at,color] of [[0,'#fbf7e9'],[.18,'#dfd7c6'],[.42,'#a7a298'],[.8,'#aba59a'],[1,'#f3ead7']]) {
    bands.addColorStop(at,color);
  }
  ctx.fillStyle=bands; ctx.fillRect(0,0,512,32);
  for (let x=0;x<512;x+=8) {
    ctx.fillStyle='rgba(60,49,37,.38)'; ctx.fillRect(x,7,2,18);
    ctx.fillStyle='rgba(255,250,230,.32)'; ctx.fillRect(x+2,7,1,18);
  }
  milling.needsUpdate=true;
  const edge = new T.MeshStandardMaterial({ map:milling, metalness:.74, roughness:.32 });
  const face = new T.MeshStandardMaterial({ map: stamp, bumpMap: compact ? null : stamp, bumpScale: .28, metalness: compact ? .48 : .68, roughness: .32 });
  sharedCoinVisual = { geometry, materials: [edge, face, face] };
  return sharedCoinVisual;
}

class CoinMeshes {
  constructor(scene, thickness, compact, initialCap = 256, isStatic = false) {
    this.scene = scene;
    this.compact = compact;
    this.isStatic = isStatic;
    const shared = getCoinVisual(thickness, compact);
    this.geometry = shared.geometry;
    this.materials = shared.materials;
    this.pose = new T.Object3D();
    this.gold = new T.Color(0xe8cb96);
    this.silver = new T.Color(0xd0e4fa);
    this.resize(initialCap);
  }

  resize(capacity) {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.dispose();
    }
    this.capacity = capacity;
    this.mesh = new T.InstancedMesh(this.geometry, this.materials, capacity);
    this.mesh.instanceMatrix.setUsage(this.isStatic ? T.StaticDrawUsage : T.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = !this.compact && !this.isStatic;
    this.mesh.receiveShadow = !this.compact;
    this.scene.add(this.mesh);
  }

  begin(count) {
    if (count > this.capacity) this.resize(Math.max(count, this.capacity * 2));
    this.count = 0;
  }

  add(x, height, depth, tiltX, spin, tiltZ, silver, orientation) {
    this.pose.position.set(x, height, depth);
    if (orientation) this.pose.quaternion.set(orientation.x, orientation.y, orientation.z, orientation.w);
    else this.pose.rotation.set(tiltX, spin, tiltZ);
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
 * 三连机中的一台机器的 3D 视图：独立机柜模型 + 独立大屏/亮灯/特效贴图 + 动静分离硬币实例网格
 */
class UnitView {
  constructor(scene, unit, compact, index = 0) {
    this.unit = unit;
    this.group = new T.Group();
    this.group.position.x = unit.x;
    scene.add(this.group);
    // 手机与桌面统一采用 2× 高清动态屏贴图（配合脏检查与帧率节流，放大依然清晰锐利）
    const scale = 2;
    this.displays = {
      lcd: display(L.SCREEN_W + 24, L.SCREEN_H + 24, scale),
      lanes: display(L.BOARD_RIGHT - L.BOARD_LEFT, L.HOLE_H + 8, scale),
      shield: display(L.SPIN_W + 12, L.SPIN_H + 12, scale),
    };
    this.parts = buildCabinet(this.group, unit.board, unit.pusher, this.displays, compact);
    this.fx = display(L.W, 740, 1);
    this.fxPlane = decal(this.group, 0, CABINET.boardTop - 370, 45, L.W, 740, this.fx.texture, true);
    this.basket = buildBasket(this.group, unit.pusher, compact);
    // 动静分离：动态币（钉板/推盘/落币）每帧更新；静态币（币槽/收币筐）仅在币数变化或滑落动画时重建，消除千枚静止币每帧矩阵开销！
    this.coins = new CoinMeshes(this.group, unit.pusher.H, compact, 256, false);
    this.staticCoins = new CoinMeshes(this.group, unit.pusher.H, compact, 256, true);
    this.lastStaticKey = '';
    this.lastLanesKey = '';
    this.lastShieldGlow = null;
    // 错峰刷新三台机大屏，避免同一帧集中上传 3 份 Canvas 纹理导致手机掉帧
    this.lastDisplay = -1000 + index * 160;
    this.lastRender = -Infinity;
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
      outSymbols: board.currentOutSymbols, outPhase: board.outPhase,
    });
    lcd.ctx.restore();
    lcd.texture.needsUpdate=true;

    // 底部 8 洞亮灯状态脏检查：无变化时跳过重绘与 texImage2D 上传
    const hasFlash = board.holeFlash.some(f => f > 0.01);
    const lanesKey = hasFlash
      ? `F:${board.holeFlash.map(f => (f * 20 | 0)).join(',')}`
      : `${board.allHolesActive ? 1 : 0}|${board.litSlots.join(',')}|${board.currentOutSymbols.join(',')}`;
    const laneState = lanesKey + '|' + board.outPhase;
    if (laneState !== this.lastLanesKey) {
      this.lastLanesKey = laneState;
      lanes.ctx.fillStyle='#393238';
      lanes.ctx.fillRect(0,0,lanes.width,lanes.height);
      lanes.ctx.save();
      lanes.ctx.translate(-L.BOARD_LEFT,4-L.HOLE_Y);
      paintLanes(lanes.ctx, board);
      lanes.ctx.restore();
      lanes.texture.needsUpdate=true;
    }

    // BONUS SPIN 蓝盾闪烁状态脏检查：只在灯珠亮灭切换时重绘上传
    const shieldGlow = board.spinFlash > 0 || Math.sin(board.ledPhase * 8) > -.45;
    if (shieldGlow !== this.lastShieldGlow) {
      this.lastShieldGlow = shieldGlow;
      shield.ctx.clearRect(0,0,shield.width,shield.height);
      paintShield(shield.ctx,board);
      shield.texture.needsUpdate=true;
    }

    this.fxPlane.visible = effects.particles.length + effects.texts.length > 0;
    if (this.fxPlane.visible) {
      this.fx.ctx.clearRect(0,0,L.W,740);
      effects.render(this.fx.ctx);
      this.fx.texture.needsUpdate=true;
    }
  }

  render(now, displayInterval, updateInterval) {
    if (now - this.lastRender < updateInterval) return;
    this.lastRender = now;
    const {board:b,pusher:p, machineAwake: awake} = this.unit;
    const powerChanged = awake !== this.lastPower;
    if (powerChanged) {
      this.lastPower = awake;
      for (const panel of this.parts.powerPanels) panel.material.color.setScalar(awake ? 1 : .15);
      this.parts.lampStrip.material.emissiveIntensity = awake ? .85 : 0;
      this.parts.shieldGlow.visible = awake;
    }
    if (powerChanged || (awake && now-this.lastDisplay >= displayInterval)) {
      this.updateDisplays();
      this.lastDisplay=now;
    }
    for (const arm of this.parts.wipers) arm.rotation.z=b.wiperAngle;
    this.parts.plate.position.z=p.pusherY;
    this.parts.shieldGlow.material.opacity = b.spinFlash > 0 ? .94 : .36 + .22 * Math.sin(b.ledPhase*8);
    this.parts.shield.position.x=b.spinX-L.W/2;
    this.parts.outletIndicator.emissiveIntensity = !awake ? 0 : p.fallingCoins.length ? 2.5 : .18;
    const hall = this.unit.game.hall;
    const wallet = hall?.network?.wallet;
    const mine = wallet && hall.seatIndex === this.unit.index;
    const basketCount = mine ? wallet.basket : p.basketCoins.length;
    this.basket.update(basketCount);

    // 1) 动态硬币（钉板、推盘、入井、出币落下、投币拾取动画）
    const coins=this.coins;
    coins.begin(b.coins.length+p.coins.length+
      p.intakeCoins.length+p.fallingCoins.length+p.pickupCoins.length);
    for (const c of b.coins) {
      coins.add(c.x-L.W/2, CABINET.boardTop-c.y, p.R, Math.PI/2, c.rot, 0, c.isFreeStacker);
    }
    for (const c of p.coins) {
      const entryTilt = c.entryHeight ? Math.PI / 2 * T.MathUtils.clamp(
        (c.z - p.PUSHER_Z) / (c.entryHeight - p.PUSHER_Z), 0, 1) : 0;
      coins.add(c.x, c.z + p.H / 2, c.y, Math.min(entryTilt,Math.asin(Math.min(1,(c.clearance ?? 0)/p.R))), c.rot, c.tiltY, c.tint === 'silver', c.q);
    }
    for (const c of p.intakeCoins) coins.add(c.x,c.z,c.y,c.tiltX,c.rot,c.tiltY,c.tint==='silver');
    for (const c of p.fallingCoins) coins.add(c.x,c.z,c.y,c.tiltX,c.rot,c.tiltY,c.tint==='silver');
    for (const c of p.pickupCoins) {
      coins.add(c.x,CABINET.trayFloor+c.z+24*Math.sin(c.t*Math.PI),c.y+c.t*70,c.t,c.rot,0,c.tint==='silver');
    }
    coins.end();

    // 2) 静态硬币（币槽 + 收币筐）：仅当币数/结构变化或有币正在平铺滑落时才重建矩阵与上传 GPU！
    let sliding = false;
    for (let i = 0; i < p.trayCoins.length; i++) {
      if (p.trayCoins[i].slide) { sliding = true; break; }
    }
    const staticKey = `${p.trayRevision}:${p.trayCoins.length}:${basketCount}`;
    if (sliding || staticKey !== this.lastStaticKey) {
      this.lastStaticKey = staticKey;
      const sc = this.staticCoins;
      sc.begin(p.trayCoins.length + basketCount);
      for (const c of p.trayCoins) {
        let { x, y, z } = c;
        if (c.slide) {
          const t = Math.min(1, (p.pusherTime - c.slide.start) / 0.32);
          const blend = t * t * (3 - 2 * t);
          x = T.MathUtils.lerp(c.slide.x, x, blend);
          y = T.MathUtils.lerp(c.slide.y, y, blend);
          z = T.MathUtils.lerp(c.slide.z, z, blend) + Math.sin(t * Math.PI) * p.H;
          if (t >= 1) c.slide = null;
        }
        sc.add(x, CABINET.trayFloor + z + p.H / 2, y, 0, c.rot, 0, c.tint === 'silver');
      }
      if (mine) {
        const layout = p.basketLayout();
        for (let i = 0; i < basketCount; i++) {
          const c = p.basketPosition(i, layout);
          sc.add(c.x + CABINET.basketOffsetX, c.z + p.H / 2, c.y, 0, i * 2.399, 0, i % 7 === 0);
        }
      } else {
        for (const c of p.basketCoins) {
          sc.add(c.x+CABINET.basketOffsetX, c.z+p.H/2, c.y, 0, c.rot, 0, c.tint==='silver');
        }
      }
      sc.end();
    }
  }
}

export class MachineView {
  constructor(canvas, game) {
    this.canvas = canvas;
    this.game = game;
    this.compact = matchMedia('(pointer: coarse), (any-pointer: coarse)').matches ||
      /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    this.renderer = new T.WebGLRenderer({ canvas, antialias: !this.compact, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = !this.compact;
    this.renderer.shadowMap.type = T.PCFSoftShadowMap;
    this.scene = new T.Scene();
    this.scene.background = new T.Color(0x0c191c);
    this.scene.fog = new T.Fog(0x0c191c, 2600, 6800);
    if (!this.compact) {
      this.environment = studioReflections(this.renderer);
      this.scene.environment = this.environment.texture;
      this.scene.environmentIntensity = .75;
    }
    this.scene.add(new T.HemisphereLight(0xfff8e6, this.compact ? 0x90ab96 : 0x7a9680, this.compact ? 2.15 : 1.5));
    const key = new T.DirectionalLight(0xfff0da, this.compact ? 2.65 : 2.45);
    key.position.set(-460, 1180, 740);
    key.target.position.set(0, 120, 200);
    key.castShadow = !this.compact;
    Object.assign(key.shadow.camera, { left: -740, right: 740, top: 1220, bottom: -1180, near: 10, far: 3600 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -.0004;
    key.shadow.normalBias = .7;
    this.scene.add(key, key.target);
    const rim = new T.DirectionalLight(0xc2ebff, this.compact ? 1.55 : 1.35);
    rim.position.set(520, 620, -180);
    this.scene.add(rim);
    // Lamps inside the cabinet can illuminate the bed beneath the marquee.
    // Only the seated cabinet needs near-field highlights on individual coins.
    this.bedLamps = [new T.PointLight(0xffe7ad,135000,640), new T.PointLight(0xe5eeff,70000,550)];
    this.scene.add(...this.bedLamps);
    const floor = new T.Mesh(new T.PlaneGeometry(12000, 12000), new T.MeshStandardMaterial({ color: 0x132629, roughness: .88 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = CABINET.pedestalBottom - 14;
    floor.receiveShadow = !this.compact;
    this.scene.add(floor);

    this.unitViews = game.units.map((unit, idx) => new UnitView(this.scene, unit, this.compact, idx));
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
      // 减负后释放手机端高清渲染倍率（最高 1.65× DPR / 150 万像素），放大细节清晰锐利不发糊
      const pixelRatio = this.compact ? Math.min(1.65, Math.sqrt(1500000 / (w * h))) : 1.75;
      this.renderer.setDrawingBufferSize(w, h, Math.min(window.devicePixelRatio || 1, pixelRatio));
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
    this.activeView.lastDisplay = -Infinity;
    this.activeView.lastRender = -Infinity;
    this.bedLamps[0].position.set(this.unitX-150,235,45);
    this.bedLamps[1].position.set(this.unitX+175,205,310);
  }

  /** 游戏厅漫游时三台机器全部可见；入座游玩时只显示当前这一台，画面与单机时完全一致 */
  setHallMode(isHall) {
    for (const lamp of this.bedLamps) lamp.visible = !isHall;
    for (const uv of this.unitViews) {
      uv.group.visible = isHall || uv === this.activeView;
      // The close-up reflection bands are too thin to sample consistently in motion at lobby distance.
      uv.parts.reflection.visible = !isHall;
    }
    const background = isHall ? 0x1b1826 : 0x0c191c;
    this.scene.background.setHex(background);
    this.scene.fog.color.setHex(background);
    this.scene.fog.near = isHall ? 5100 : 2600;
    this.scene.fog.far = isHall ? 10900 : 6800;
    if (this.compact) return;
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
      const displayInterval = inHall
        ? (this.compact ? 400 : (uv !== this.activeView ? 200 : 1000 / 30))
        : (this.compact ? 1000 / 20 : 1000 / 30);
      uv.render(now, displayInterval, this.compact && inHall ? 66 : 0);
    }
    for (const lamp of this.bedLamps) lamp.visible = !inHall && this.activeView.unit.machineAwake;
    this.renderer.render(this.scene, inHall ? hall.camera : this.camera);
  }
}
