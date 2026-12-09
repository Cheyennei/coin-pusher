import * as T from '../vendor/three-0.180.0/three.module.min.js';
import { BOARD_COIN_RADIUS, CABINET, HALL, LAYOUT as L } from './config.js';
import { buildCabinet, buildFoodPusher, decal } from './cabinet.js';
import { FOOD_PUSHER_INDEX, isFoodPusher } from './service-layout.js';
import { paintFoodHoles, paintFoodWheel } from './food-cabinet-art.js';
import { FOOD_TURN_MS } from './food-wheel.js';
import { paintLanes, paintShield } from './cabinet-art.js';
import { canvasTexture, studioReflections } from './cabinet-textures.js';

import { FrameBudget, clarityLimit } from './render-quality.js';

function display(width, height, scale = 2) {
  const { ctx, texture } = canvasTexture(width * scale, height * scale);
  ctx.scale(scale, scale);
  texture.generateMipmaps = false;
  texture.minFilter = T.LinearFilter;
  return { ctx, texture, width, height };
}

let sharedCoinVisual = null;
let sharedFoodBall=null;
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
  const distantGeometry = new T.CylinderGeometry(BOARD_COIN_RADIUS, BOARD_COIN_RADIUS, thickness, 12);
  for (const shape of [geometry, distantGeometry]) {
    // Top and bottom share one material and contiguous indices.
    shape.groups[1].count += shape.groups[2].count;
    shape.groups.pop();
  }
  sharedCoinVisual = { geometry, distantGeometry, materials: [edge, face] };
  return sharedCoinVisual;
}

class CoinMeshes {
  constructor(scene, thickness, compact, initialCap = 256, isStatic = false) {
    this.scene = scene;
    this.compact = compact;
    this.isStatic = isStatic;
    const shared = getCoinVisual(thickness, compact);
    this.detail = shared;
    this.geometry = shared.geometry;
    this.inHall = false;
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
    this.mesh.castShadow = !this.inHall && !this.compact && !this.isStatic;
    this.mesh.receiveShadow = !this.compact;
    this.scene.add(this.mesh);
  }

  setHallMode(inHall) {
    this.inHall = inHall;
    this.geometry = inHall ? this.detail.distantGeometry : this.detail.geometry;
    this.mesh.geometry = this.geometry;
    this.mesh.castShadow = !inHall && !this.compact && !this.isStatic;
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
    if (!this.count) return;
    this.mesh.instanceMatrix.clearUpdateRanges();
    this.mesh.instanceMatrix.addUpdateRange(0, this.count * 16);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.clearUpdateRanges();
    this.mesh.instanceColor.addUpdateRange(0, this.count * 3);
    this.mesh.instanceColor.needsUpdate = true;
  }
}

/**
 * 三连机中的一台机器的 3D 视图：独立机柜模型 + 独立大屏/亮灯/特效贴图 + 动静分离硬币实例网格
 */
class UnitView {
  constructor(scene, unit, compact, index = 0) {
    this.unit = unit;
    this.foodTheme = isFoodPusher(index);
    this.group = new T.Group();
    this.group.position.set(unit.x, 0, HALL.machineZ);
    scene.add(this.group);
    // 手机与桌面统一采用 2× 高清动态屏贴图（配合脏检查与帧率节流，放大依然清晰锐利）
    const scale = 2;
    this.displays = {
      lcd: this.foodTheme
        ? display(L.BOARD_RIGHT - L.BOARD_LEFT - 12, 416, scale)
        : display(L.SCREEN_W + 24, L.SCREEN_H + 24, scale),
      lanes: display(L.BOARD_RIGHT - L.BOARD_LEFT, L.HOLE_H + 8, scale),
      shield: display(L.SPIN_W + 12, L.SPIN_H + 12, scale),
    };
    if(this.foodTheme) {
      this.parts=buildFoodPusher(this.group,unit.board,unit.pusher,this.displays,compact,index===FOOD_PUSHER_INDEX,getCoinVisual(unit.pusher.H,compact));
      sharedFoodBall ??= {
        geometry:new T.SphereGeometry(BOARD_COIN_RADIUS*.89,18,12),
        material:new T.MeshStandardMaterial({color:0xff755f,roughness:.31,metalness:.04})
      };
      this.foodBalls=new T.InstancedMesh(sharedFoodBall.geometry,sharedFoodBall.material,128);
      this.foodBalls.count=0;
      this.foodBalls.frustumCulled=false;
      this.foodBalls.instanceMatrix.setUsage(T.DynamicDrawUsage);
      this.foodBallMatrix=new T.Matrix4();
      this.group.add(this.foodBalls);
    } else this.parts=buildCabinet(this.group,unit.board,unit.pusher,this.displays,compact);
    this.fx = display(L.W, 740, 1);
    this.fxPlane = decal(this.group, 0, CABINET.boardTop - 370, 45, L.W, 740, this.fx.texture, true);
    // 动静分离：动态币（钉板/推盘/落币）每帧更新；静态币（币槽）仅在币数变化或滑落动画时重建，消除千枚静止币每帧矩阵开销！
    this.coins = new CoinMeshes(this.group, unit.pusher.H, compact, 256, false);
    this.staticCoins = new CoinMeshes(this.group, unit.pusher.H, compact, 256, true);
    this.lastStaticKey = '';
    this.lastLanesKey = '';
    this.lastShieldGlow = null;
    // 错峰刷新三台机大屏，避免同一帧集中上传 3 份 Canvas 纹理导致手机掉帧
    this.lastDisplay = -1000 + index * 160;
    this.lastRender = -Infinity;
  }

  updateDisplays(now) {
    const {board,screen,pools,jackpots,pusher,totalCollected,spinQueue,effects} = this.unit;
    const {lcd,lanes,shield} = this.displays;
    const food=this.unit.food;
    if(food) {
      if(this.lastFoodHit!==food.last?.id) {
        this.lastFoodHit=food.last?.id;
        this.foodHitAt=now;
      }
      paintFoodWheel(lcd.ctx,lcd.width,lcd.height,food,1-(now-this.foodHitAt)/1400);
      lcd.texture.needsUpdate=true;
      const stamp=[Math.floor(food.clock/FOOD_TURN_MS),food.free>0||food.inMini>0].join('/');
      if(stamp!==this.lastLanesKey) {
        this.lastLanesKey=stamp;
        paintFoodHoles(lanes.ctx,lanes.width,lanes.height,food,true);
        lanes.texture.needsUpdate=true;
      }
    } else {
    lcd.ctx.save();
    lcd.ctx.translate(12-L.SCREEN_X,12-L.SCREEN_Y);
    screen.render(lcd.ctx,pools,jackpots,{
      foodTheme:this.foodTheme,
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
      paintLanes(lanes.ctx,board,screen.drawIcon);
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
    }

    this.fxPlane.visible = effects.particles.length + effects.texts.length > 0;
    if (this.fxPlane.visible) {
      this.fx.ctx.clearRect(0,0,L.W,740);
      effects.render(this.fx.ctx);
      this.fx.texture.needsUpdate=true;
    }
  }

  render(now, displayInterval, updateInterval, detailed) {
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
    if (this.foodTheme) this.parts.lcdPane.material.color.setScalar(awake || detailed ? 1 : .44);
    if (powerChanged || ((awake || this.foodTheme&&detailed) && now-this.lastDisplay >= displayInterval)) {
      this.updateDisplays(now);
      this.lastDisplay=now;
    }
    this.parts.animate?.(now,this.unit);
    for (const arm of this.parts.wipers) arm.rotation.z=b.wiperAngle;
    this.parts.plate.position.z=p.pusherY;
    this.parts.shieldGlow.material.opacity = b.spinFlash > 0 ? .94 : .36 + .22 * Math.sin(b.ledPhase*8);
    this.parts.shield.position.x=b.spinX-L.W/2;
    this.parts.outletIndicator.emissiveIntensity = !awake ? 0 : p.fallingCoins.length ? 2.5 : .18;

    // 1) 动态硬币（钉板、推盘、入井、出币落下、投币拾取动画）
    const coins=this.coins;
    coins.begin(b.coins.length+p.coins.length+
      p.intakeCoins.length+p.fallingCoins.length+p.pickupCoins.length);
    let balls=0;
    for (const c of b.coins) {
      if(c.foodBall && this.foodBalls) {
        if(balls<this.foodBalls.instanceMatrix.count) {
          this.foodBallMatrix.makeTranslation(c.x-L.W/2,CABINET.boardTop-c.y,p.R);
          this.foodBalls.setMatrixAt(balls++,this.foodBallMatrix);
        }
      } else coins.add(c.x-L.W/2, CABINET.boardTop-c.y, p.R, Math.PI/2, c.rot, 0, c.isFreeStacker);
    }
    if(this.foodBalls) {
      this.foodBalls.count=balls;
      if(balls) this.foodBalls.instanceMatrix.needsUpdate=true;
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

    // 2) 静态硬币（币槽）：仅当币数/结构变化或有币正在平铺滑落时才重建矩阵与上传 GPU！
    let sliding = false;
    for (let i = 0; i < p.trayCoins.length; i++) {
      if (p.trayCoins[i].slide) { sliding = true; break; }
    }
    const staticKey = `${p.trayRevision}:${p.trayCoins.length}`;
    if (sliding || staticKey !== this.lastStaticKey) {
      this.lastStaticKey = staticKey;
      const sc = this.staticCoins;
      sc.begin(p.trayCoins.length);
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
      sc.end();
    }
  }
}

export class MachineView {
  constructor(canvas, game) {
    this.canvas = canvas;
    this.game = game;
    this.compact = matchMedia('(pointer: coarse)').matches ||
      /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    this.renderer = new T.WebGLRenderer({ canvas, antialias: !this.compact, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = !this.compact;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.type = T.PCFSoftShadowMap;
    this.scene = new T.Scene();
    this.scene.background = new T.Color(0x1b1826);
    this.scene.fog = new T.Fog(0x1b1826, 5100, 10900);
    if (!this.compact) {
      this.environment = studioReflections(this.renderer);
      this.scene.environment = this.environment.texture;
      this.scene.environmentIntensity = .75;
    }
    this.scene.add(new T.HemisphereLight(0xfff8e6, this.compact ? 0x90ab96 : 0x7a9680, this.compact ? 2.15 : 1.5));
    const key = new T.DirectionalLight(0xfff0da, this.compact ? 2.65 : 2.45);
    key.position.set(-460, 1280, HALL.machineZ + 900);
    key.target.position.set(0, 120, HALL.machineZ + 200);
    key.castShadow = !this.compact;
    Object.assign(key.shadow.camera, { left: -2100, right: 2100, top: 1500, bottom: -1400, near: 10, far: 4600 });
    key.shadow.camera.updateProjectionMatrix();
    key.shadow.mapSize.set(2048, 2048);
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
    this.setHallMode(true);
    this.bindMachinePointers();
    this.lastDisplay = -Infinity;
    this.frameBudget = new FrameBudget();
    this.fpsLabels = document.querySelectorAll('[data-fps]');
    const gl = this.renderer.getContext();
    this.maxDimension = Math.min(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
    this.resize = new ResizeObserver(() => this.resizeView());
    this.resize.observe(canvas);
    document.addEventListener('visibilitychange', () => this.frameBudget.resetSample());
  }

  resizeView() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.dpr = window.devicePixelRatio || 1;
    this.frameBudget.resize(clarityLimit(width, height, this.dpr, this.compact, this.maxDimension));
    this.renderer.setDrawingBufferSize(width, height, this.frameBudget.ratio);
    this.game.hall?.updateCamera();
  }

  updateFrameBudget(now) {
    if ((window.devicePixelRatio || 1) !== this.dpr) this.resizeView();
    if (document.hidden) return;
    const fps = this.frameBudget.sample(now);
    if (fps === null) return;
    const ratio = this.frameBudget.ratio;
    if (this.renderer.getPixelRatio() !== ratio) {
      this.renderer.setDrawingBufferSize(this.canvas.clientWidth, this.canvas.clientHeight, ratio);
    }
    const label = fps + ' FPS';
    for (const node of this.fpsLabels) {
      if (node.textContent !== label) node.textContent = label;
    }
  }

  /** Cabinet parts for the currently played or spectated machine. */
  get parts() { return this.activeView.parts; }

  setActiveUnit(index) {
    this.cancelGesture();
    this.activeView = this.unitViews[index];
    this.activeView.lastDisplay = -Infinity;
    this.activeView.lastRender = -Infinity;
    const x = this.activeView.unit.x;
    this.bedLamps[0].position.set(x-150,235,HALL.machineZ+45);
    this.bedLamps[1].position.set(x+175,205,HALL.machineZ+310);
    this.setHallMode(!this.game.hall?.playing);
  }

  /** All cabinets share the hall, with near-field detail reserved for the viewed machine. */
  setHallMode(isHall) {
    this.lastShadow = -Infinity;
    for (const lamp of this.bedLamps) lamp.visible = !isHall;
    for (const uv of this.unitViews) {
      const detailed = !isHall && uv === this.activeView;
      uv.group.visible = true;
      uv.coins.setHallMode(!detailed);
      uv.staticCoins.setHallMode(!detailed);
      uv.parts.reflection.visible = detailed;
    }
  }

  bindMachinePointers() {
    const ray = new T.Raycaster(), pointer = new T.Vector2();
    const dialog = document.getElementById('plate-dialog');
    const plateAt = event => {
      const hall = this.game.hall;
      const rect = this.canvas.getBoundingClientRect();
      if (!hall || !rect.width || !rect.height) return null;
      hall.updateCamera();
      hall.camera.updateMatrixWorld();
      this.activeView.group.updateWorldMatrix(true,true);
      if (hall.mouseLocked) pointer.set(0,0);
      else pointer.set(2*(event.clientX-rect.left)/rect.width-1, 1-2*(event.clientY-rect.top)/rect.height);
      ray.setFromCamera(pointer,hall.camera);
      return ray.intersectObjects(this.parts.rulePlates,false)[0]?.object;
    };
    const pointers = new Map();
    let tap = false;
    this.canvas.addEventListener('wheel',e=>{
      const hall=this.game.hall;
      if (!hall?.playing || !hall.canMouseLook) return;
      e.preventDefault();
      const unit=e.deltaMode===1 ? 16 : e.deltaMode===2 ? this.canvas.clientHeight : 1;
      hall.adjustMachineZoom(Math.exp(-T.MathUtils.clamp(e.deltaY*unit,-480,480)*.0018));
    },{passive:false});
    this.cancelGesture = () => {
      const ids = [...pointers.keys()];
      pointers.clear();
      this.canvas.style.cursor = '';
      tap = false;
      for (const id of ids) {
        if (this.canvas.hasPointerCapture(id)) this.canvas.releasePointerCapture(id);
      }
    };
    const interact=e=>{
      const hit=plateAt(e);
      if (!hit) { this.game.tryDropCoin(); return; }
      this.game.hall.releaseMouseLook();
      const illustration=hit.material.map.image;
      illustration.setAttribute('role','img');
      illustration.setAttribute('aria-label',hit.name);
      dialog.setAttribute('aria-label',hit.name);
      dialog.querySelector('.plate-image').replaceChildren(illustration);
      dialog.showModal();
    };
    this.canvas.addEventListener('pointerdown', e => {
      if (!this.game.hall?.playing || e.button !== 0 || !this.game.hall.canMouseLook) return;
      if (this.game.hall.mouseLocked) { interact(e); return; }
      this.canvas.setPointerCapture(e.pointerId);
      this.canvas.focus({preventScroll:true});
      pointers.set(e.pointerId, {x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,type:e.pointerType});
      tap = pointers.size === 1 && e.isPrimary;
    });
    this.canvas.addEventListener('pointermove', e => {
      if (!this.game.hall?.playing || this.game.hall.mouseLocked) return;
      if (document.querySelector('dialog[open]')) {
        this.cancelGesture();
        return;
      }
      const p = pointers.get(e.pointerId);
      if (!p) {
        this.canvas.style.cursor = e.pointerType === 'mouse' && plateAt(e) ? 'zoom-in' : '';
        return;
      }
      const dx = p.x-e.clientX, dy = p.y-e.clientY;
      if (pointers.size===2 && p.type==='touch') {
        const other=[...pointers.values()].find(other=>other!==p && other.type==='touch');
        if (other) {
          const before=Math.hypot(p.x-other.x,p.y-other.y);
          const after=Math.hypot(e.clientX-other.x,e.clientY-other.y);
          if (before>8 && after>8) this.game.hall.adjustMachineZoom(after/before);
        }
      }
      p.x=e.clientX; p.y=e.clientY;
      if (Math.hypot(p.x-p.startX,p.y-p.startY) > 5) tap=false;
      if (!tap && pointers.size === 1) this.game.hall.look(dx,dy,e.pointerType);
    });
    this.canvas.addEventListener('pointerup', e => {
      if (!pointers.has(e.pointerId)) return;
      const p = pointers.get(e.pointerId);
      const drop = this.game.hall?.playing && !document.querySelector('dialog[open]') &&
        tap && pointers.size === 1 && Math.hypot(e.clientX-p.startX,e.clientY-p.startY) <= 5;
      pointers.delete(e.pointerId);
      tap=false;
      if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId);
      if (!drop) return;
      interact(e);
    });
    const cancel = e => { pointers.delete(e.pointerId); tap=false; };
    this.canvas.addEventListener('pointercancel', cancel);
    this.canvas.addEventListener('lostpointercapture', cancel);
    window.addEventListener('blur', () => this.cancelGesture());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.cancelGesture();
    });
    document.getElementById('btn-camera').addEventListener('click', () => {
      this.cancelGesture();
      this.game.hall?.resetMachineLook();
    });
  }

  render() {
    const now = performance.now();
    this.updateFrameBudget(now);
    const hall = this.game.hall;
    if (!hall) return;
    const inHall = !hall.playing;
    const subStation = inHall && hall?.derby.open
      ? [hall.derby.viewport, hall.world.derbyTable]
      : inHall && hall?.dropGame?.open
        ? [hall.dropGame.viewport, hall.world.dropMachine]
        : inHall && hall?.pinballGame?.open
          ? [hall.pinballGame.viewport, hall.world.pinballMachine]
          : null;
    if (subStation && subStation[0]?.w > 0 && subStation[0].h > 0) {
      const [{ x, top, w, h }, targetWorld] = subStation;
      const renderer = this.renderer;
      const canvas = renderer.domElement;
      const y = canvas.clientHeight - top - h;
      renderer.clear();
      renderer.setViewport(x,y,w,h);
      renderer.setScissor(x,y,w,h);
      renderer.setScissorTest(true);
      renderer.render(this.scene,targetWorld.frameCamera(w/h));
      renderer.setScissorTest(false);
      renderer.setViewport(0,0,canvas.clientWidth,canvas.clientHeight);
      return;
    }
    for (const uv of this.unitViews) {
      const detailed = !inHall && uv === this.activeView;
      const displayInterval = detailed
        ? (this.compact ? 1000 / 20 : 1000 / 30)
        : (this.compact ? 400 : 200);
      uv.render(now, displayInterval, this.compact && !detailed ? 66 : 0, detailed);
    }
    for (const lamp of this.bedLamps) lamp.visible = !inHall && this.activeView.unit.machineAwake;
    if (this.renderer.shadowMap.enabled && now - this.lastShadow >= (inHall ? 100 : 1000 / 30)) {
      this.renderer.shadowMap.needsUpdate = true;
      this.lastShadow = now;
    }
    this.renderer.render(this.scene,hall.camera);
  }
}
