import * as T from '../vendor/three-0.180.0/three.module.min.js';
import { CABINET, HALL } from './config.js';
import { buildHall } from './hall-world.js';
import { HallNetwork } from './hall-network.js';
import { SERVICE, nearbyService, nearbyScratchTable } from './service-layout.js';
import { HorseDerbyController } from './derby-ui.js';
import { MonsterDropController } from './drop-ui.js';
import { PinballController } from './pinball-ui.js';
import { LotteryController } from './lottery-ui.js';
import { audio } from './audio.js';

const directions = {
  KeyW: [0,-1], ArrowUp: [0,-1], KeyS: [0,1], ArrowDown: [0,1],
  KeyA: [-1,0], ArrowLeft: [-1,0], KeyD: [1,0], ArrowRight: [1,0],
};
const DEPOSIT_MS_PER_COIN = 27.5;
const STANDING_EYE_HEIGHT = 1260;
const SEATED_EYE_HEIGHT = 1050;
const SEATED_PITCH = -.15;

export class ArcadeHall {
  constructor(game) {
    this.game = game;
    this.floorY = CABINET.pedestalBottom;
    this.stoolDepth = HALL.seatZ;
    this.world = buildHall(game.view.scene, this.floorY, this.stoolDepth, game.view.compact);
    game.view.scene.traverse(object => {
      if (object.isLight) {
        object.layers.enable(this.world.derbyTable.viewerLayer);
        object.layers.enable(this.world.dropMachine.viewerLayer);
        object.layers.enable(this.world.pinballMachine.viewerLayer);
      }
    });
    this.player = this.world.avatar.root;
    this.player.position.set(-545,0,1690);
    this.camera = new T.PerspectiveCamera(75,1,10,14000);
    this.camera.rotation.order = 'YXZ';
    this.pitch = 0;
    this.lookDrag = null;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.player.visible = false;
    this.mode = 'walking';
    this.seatIndex = null;
    this.watchingIndex = null;
    this.keys = new Set();
    this.touch = new Map();
    this.walkPhase = 0;
    this.stride = 0;
    this.dialog = null;
    this.interact = document.getElementById('hall-interact');
    this.depositBtn = document.getElementById('hall-deposit');
    this.counterBtn = document.getElementById('hall-withdraw');
    this.derbyBtn = document.getElementById('hall-derby');
    this.gotoDerbyBtn = document.getElementById('hall-goto-derby');
    this.dropBtn = document.getElementById('hall-drop');
    this.gotoDropBtn = document.getElementById('hall-goto-drop');
    this.pinballBtn = document.getElementById('hall-pinball');
    this.gotoPinballBtn = document.getElementById('hall-goto-pinball');
    this.carriedEl = document.getElementById('hall-carried');
    this.hint = document.getElementById('hall-hint');
    this.cardEl = document.getElementById('hall-card');
    this.cardCoins = 0;         // 会员卡里已存入的币数
    this.carriedCoins = 0;      // 单机模式下的随身代币数
    this.depositing = null;     // 正在数币的动画状态
    this.autoWalkTarget = null;
    this.derby = new HorseDerbyController(this);
    this.dropGame = new MonsterDropController(this);
    this.pinballGame = new PinballController(this);
    this.lottery = new LotteryController(this);
    this.lotteryBtn = document.getElementById('hall-lottery');
    this.scratchBtn = document.getElementById('hall-scratch');
    this.bindDeposit();
    this.bindCounter();
    this.bind();
    this.world.avatar.pose(0,0);
    this.updateCamera();
    this.network = new HallNetwork(this);
  }

  get playing() { return this.mode === 'playing'; }

  /** 是否站在存币机可操作范围内 */
  get nearDeposit() {
    const { x,z } = this.player.position;
    return nearbyService(x, z, 'deposit');
  }

  get nearCounter() {
    const { x, z } = this.player.position;
    return Boolean(this.network?.wallet) && nearbyService(x, z, 'counter');
  }

  get nearDerby() {
    const { x, z } = this.player.position;
    return nearbyService(x, z, 'derby');
  }

  get nearDrop() {
    const { x, z } = this.player.position;
    return nearbyService(x, z, 'drop');
  }

  get nearPinball() {
    const { x, z } = this.player.position;
    return nearbyService(x, z, 'pinball');
  }

  /** 距离最近的座位序号（每台机器正前方一个座位）；不在任何座位附近返回 -1 */
  get nearSeatIndex() {
    const { x,z } = this.player.position;
    if (z <= this.stoolDepth-190) return -1;
    let best = -1, bestDist = 620;
    this.world.seats.forEach((seat,i) => {
      const d = Math.hypot(x-seat.position.x,z-seat.position.z);
      if (d < bestDist) { bestDist = d; best = i; }
    });
    return best;
  }

  get nearSeats() { return this.nearSeatIndex >= 0; }

  canStand(x,z) {
    const radius = 96;
    if (Math.abs(x)>HALL.halfWidth-160 || z < HALL.backWallZ+260 || z > HALL.frontWallZ-170) return false;
    for (const o of this.world.obstacles) {
      const dx=Math.max(0,Math.abs(x-o.x)-o.w/2);
      const dz=Math.max(0,Math.abs(z-o.z)-o.d/2);
      if (dx*dx+dz*dz < radius*radius) return false;
    }
    // 座位本身不挡路：只有站到凳子正中心才会被弹开，玩家可以贴着凳子走到任何一台机器前
    return this.world.seats.every(s => Math.hypot(x-s.position.x,z-s.position.z)>CABINET.seatGap);
  }

  /** 走回漫游区时若脚下离凳子太近，沿最近方向推开到凳子外侧 */
  unstickFromSeats() {
    for (const seat of this.world.seats) {
      const dx = this.player.position.x - seat.position.x;
      const dz = this.player.position.z - seat.position.z;
      const d = Math.hypot(dx, dz);
      const min = CABINET.seatGap + 70;
      if (d < min) {
        const nx = d > 1e-3 ? dx / d : 0, nz = d > 1e-3 ? dz / d : 1;
        this.player.position.x = seat.position.x + nx * min;
        this.player.position.z = seat.position.z + nz * min;
      }
    }
  }

  clearInput() {
    if (this.lookDrag && this.game.canvas.hasPointerCapture(this.lookDrag.id)) {
      this.game.canvas.releasePointerCapture(this.lookDrag.id);
    }
    this.lookDrag = null;
    this.keys.clear();
    this.touch.clear();
    document.querySelectorAll('#hall-pad .pressed').forEach(el => el.classList.remove('pressed'));
  }

  /** 靠近空闲座位按 E 直接坐下；靠近已被他人占用的云端机台时按 E 直接进入实时围观 */
  sitNearest() {
    if (this.mode !== 'walking') return;
    const index = this.nearSeatIndex;
    if (index < 0) return;
    this.clearInput();
    const occupant = this.network.occupant(index);
    if (occupant && this.network.cloud) {
      this.watchMachine(index);
      return;
    }
    this.network.requestSeat(index);
  }

  /** 从大厅直接进入实时围观（不占座位），或在已入座时临时切屏围观其他机台（保留原座位） */
  watchMachine(index) {
    if (index < 0 || index >= this.world.seats.length) return;
    if (this.mode === 'sitting' || this.network.pending || this.counterDialog.open || this.depositDialog.open) return;
    if (this.derby.open) this.closeDerby();
    if (this.dropGame.open) this.closeDrop();
    if (this.pinballGame?.open) this.closePinball();
    if (this.lottery.open) this.closeLottery();
    if (!this.playing) this.walkingLook = { yaw: this.player.rotation.y, pitch: this.pitch };
    this.autoWalkTarget = null;
    this.clearInput();
    this.game.view.cancelGesture();
    this.watchingIndex = index;
    this.startPlaying();
    this.network.sendWatch(index);
  }

  /** 围观模式下切换回自己已入座的机台 */
  returnToMySeat() {
    if (this.seatIndex === null) return;
    this.watchMachine(this.seatIndex);
  }

  sit(index) {
    this.clearInput();
    this.seatIndex = index;
    this.watchingIndex = index;
    this.seat = this.world.seats[index];
    this.sitFrom = this.player.position.clone();
    this.sitTime = 0;
    this.sitYaw = this.player.rotation.y;
    this.sitPitch = this.pitch;
    this.stride = 0;
    this.mode = 'sitting';
    this.interact.hidden = true;
    this.hint.textContent = '正在入座';
  }

  startPlaying() {
    this.mode = 'playing';
    document.body.dataset.location = 'machine';
    this.game.setActiveUnit(this.watchingIndex);
    this.resetMachineLook();
    this.game.canvas.focus({preventScroll:true});
  }

  standUp(notify = true) {
    if (!this.playing && this.mode !== 'sitting') return;
    const hadSeat = this.seatIndex !== null;
    if (notify) {
      if (hadSeat) this.network.send({type: 'stand'});
      else this.network.sendWatch(null);
    }
    const game = this.game;
    game.autoDrop = false;
    game.burstQueue = 0;
    document.getElementById('btn-auto').classList.remove('active');
    document.getElementById('auto-status').textContent = '关闭';
    game.view.cancelGesture();
    this.clearInput();
    this.mode = 'walking';
    this.watchingIndex = null;
    if (hadSeat && this.seat) {
      this.player.position.set(this.seat.position.x,0,this.stoolDepth+240);
      this.unstickFromSeats();
      this.player.rotation.y = 0;
      this.pitch = 0;
    } else if (this.walkingLook) {
      this.player.rotation.y = this.walkingLook.yaw;
      this.pitch = this.walkingLook.pitch;
    }
    this.walkingLook = null;
    this.seatIndex = null;
    game.syncJamPanel();
    this.world.avatar.pose(0,0);
    this.world.room.visible = true;
    game.view.setHallMode(true);
    document.body.dataset.location = 'hall';
    delete document.body.dataset.spectating;
    game.updateCloudUI?.();
    this.updateCamera();
    window.scrollTo(0,0);
    game.canvas.focus({preventScroll:true});
  }

  openDerby(walkIfFar = false) {
    if (this.mode !== 'walking' || this.counterDialog.open || this.depositDialog.open) return;
    if (this.dropGame?.open) this.closeDrop();
    if (this.pinballGame?.open) this.closePinball();
    if (this.lottery.open) this.closeLottery();
    if (!this.nearDerby) {
      if (walkIfFar) {
        this.autoWalkTarget = { x: SERVICE.derby.x, z: SERVICE.derby.z - 820, kind: 'derby' };
        this.hint.textContent = '🐎 正在走向黄金皇家赛马机…';
      }
      return;
    }
    this.autoWalkTarget = null;
    this.clearInput();
    this.network.move?.();
    document.body.dataset.derby = '1';
    this.derby.setOpen(true);
    this.updateCamera();
  }

  closeDerby() {
    if (!this.derby?.open) return;
    delete document.body.dataset.derby;
    this.derby.setOpen(false);
    this.updateCamera();
    this.game.canvas.focus({ preventScroll: true });
  }

  openDrop(walkIfFar = false) {
    if (this.mode !== 'walking' || this.counterDialog.open || this.depositDialog.open) return;
    if (this.derby?.open) this.closeDerby();
    if (this.pinballGame?.open) this.closePinball();
    if (this.lottery.open) this.closeLottery();
    if (!this.nearDrop) {
      if (walkIfFar) {
        this.autoWalkTarget = { x: SERVICE.drop.x - 620, z: SERVICE.drop.z, kind: 'drop' };
        this.hint.textContent = '🔴 正在走向超级落球大转盘…';
      }
      return;
    }
    this.autoWalkTarget = null;
    this.clearInput();
    this.network.move?.();
    document.body.dataset.drop = '1';
    this.dropGame.setOpen(true);
    this.updateCamera();
  }

  closeDrop() {
    if (!this.dropGame?.open) return;
    delete document.body.dataset.drop;
    this.dropGame.setOpen(false);
    this.updateCamera();
    this.game.canvas.focus({ preventScroll: true });
  }

  openPinball(walkIfFar = false) {
    if (this.mode !== 'walking' || this.counterDialog.open || this.depositDialog.open) return;
    if (this.derby?.open) this.closeDerby();
    if (this.dropGame?.open) this.closeDrop();
    if (this.lottery.open) this.closeLottery();
    if (!this.nearPinball) {
      if (walkIfFar) {
        const { x, z } = SERVICE.pinball;
        const target = { x: x - 620, z, kind: 'pinball' };
        const player = this.player.position;
        if (player.x < 1450) {
          const aisleZ = player.z > 4300 ? z : Math.min(player.z, 2240);
          this.autoWalkTarget = {
            x: 1640,
            z: aisleZ,
            kind: 'pinball',
            next: { x: 1640, z, kind: 'pinball', next: target },
          };
        } else {
          this.autoWalkTarget = { x: 1640, z, kind: 'pinball', next: target };
        }
        this.hint.textContent = '🎯 正在走向弹珠欢乐园…';
      }
      return;
    }
    this.autoWalkTarget = null;
    this.clearInput();
    this.network.move?.();
    document.body.dataset.pinball = '1';
    this.pinballGame.setOpen(true);
    this.updateCamera();
  }

  closePinball() {
    if (!this.pinballGame?.open) return;
    delete document.body.dataset.pinball;
    this.pinballGame.setOpen(false);
    this.updateCamera();
    this.game.canvas.focus({ preventScroll: true });
  }

  get nearLottery() {
    const { x, z } = this.player.position;
    return nearbyService(x,z,'lottery');
  }

  get nearScratch() {
    const { x, z } = this.player.position;
    return nearbyScratchTable(x,z);
  }

  openLottery() {
    const atTable = this.nearScratch;
    if (this.mode !== 'walking' || this.depositDialog.open || this.counterDialog.open) return;
    if (!this.nearLottery && !atTable) return;
    if (this.derby.open) this.closeDerby();
    if (this.dropGame.open) this.closeDrop();
    if (this.pinballGame?.open) this.closePinball();
    this.autoWalkTarget = null;
    this.clearInput();
    document.body.dataset.lottery = '1';
    this.lottery.setOpen(true, atTable);
  }

  faceLotteryMachine() {
    const { x,z } = this.player.position;
    this.player.rotation.y = Math.atan2(x-SERVICE.lottery.x,z-SERVICE.lottery.z);
    this.pitch = -.16;
    this.updateCamera();
  }

  goToLottery() {
    if (this.mode !== 'walking') return;
    if (this.lottery.open) this.closeLottery();
    const { x, z } = SERVICE.lottery;
    const target = { x:x+1080, z, kind:'lottery' };
    const player = this.player.position;
    // Approach via the aisle between the café and the derby table instead of cutting through either.
    const kind = 'lottery';
    if (player.x > -1080 && player.z > 2500 && player.z < 4200) {
      const crossingZ = player.z < 3200 ? 2340 : 4380;
      this.autoWalkTarget = {x:player.x,z:crossingZ,kind,next:{x:-1600,z:crossingZ,kind,next:target}};
    } else if (player.z < z - 540 || player.x > -1080) {
      this.autoWalkTarget = {x:-1600,z:player.z,kind,next:{x:-1600,z,kind,next:target}};
    } else {
      this.autoWalkTarget = target;
    }
  }

  closeLottery() {
    if (!this.lottery.open) return;
    delete document.body.dataset.lottery;
    this.lottery.setOpen(false);
    this.updateCamera();
    this.game.canvas.focus({ preventScroll:true });
  }

  bind() {
    const canvas = this.game.canvas;
    const lotteryRay = new T.Raycaster();
    const lotteryPointer = new T.Vector2();
    const ticketAt = event => {
      if (!this.nearLottery) return null;
      const machine = this.world.lotteryMachine;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return null;
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      if (x < 0 || x > 1 || y < 0 || y > 1) return null;
      const camera = this.camera;
      camera.updateMatrixWorld();
      machine.group.updateWorldMatrix(true,true);
      lotteryPointer.set(x*2-1, 1-y*2);
      lotteryRay.setFromCamera(lotteryPointer,camera);
      return lotteryRay.intersectObjects(machine.ticketFaces,false)[0]?.object.userData.ticket ?? null;
    };
    canvas.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || this.lookDrag || this.mode !== 'walking' ||
          this.derby.open || this.dropGame?.open || this.pinballGame?.open || document.querySelector('dialog[open]')) return;
      const ticket = ticketAt(event);
      if (this.lottery.open && !ticket) return;
      this.lookDrag = { id: event.pointerId, x: event.clientX, y: event.clientY, ticket };
      canvas.setPointerCapture(event.pointerId);
      canvas.focus({ preventScroll: true });
    });
    canvas.addEventListener('pointermove', event => {
      const drag = this.lookDrag;
      if (!drag || drag.id !== event.pointerId) {
        if (this.mode === 'walking') {
          canvas.style.cursor = !this.derby.open && !this.dropGame.open && !this.pinballGame?.open &&
            !document.querySelector('dialog[open]') && ticketAt(event) ? 'pointer' : '';
        }
        return;
      }
      if (drag.ticket) {
        if (Math.hypot(event.clientX-drag.x,event.clientY-drag.y) <= 5) return;
        drag.ticket = null;
      }
      if (this.lottery.open) return;
      this.look(drag.x - event.clientX, drag.y - event.clientY, event.pointerType);
      drag.x = event.clientX;
      drag.y = event.clientY;
    });
    canvas.addEventListener('pointerup', event => {
      const drag = this.lookDrag;
      if (!drag || drag.id !== event.pointerId) return;
      this.lookDrag = null;
      if (!drag.ticket || event.button !== 0 ||
          Math.hypot(event.clientX-drag.x,event.clientY-drag.y) > 5 || ticketAt(event) !== drag.ticket) return;
      this.lottery.buySample(drag.ticket);
    });
    canvas.addEventListener('lostpointercapture', event => {
      if (this.lookDrag?.id === event.pointerId) this.lookDrag = null;
    });
    this.interact.addEventListener('click',()=>this.sitNearest());
    this.depositBtn?.addEventListener('click',()=>this.openDeposit());
    this.counterBtn.addEventListener('click', () => this.openCounter());
    this.derbyBtn?.addEventListener('click', () => this.openDerby());
    this.gotoDerbyBtn?.addEventListener('click', () => this.openDerby(true));
    this.dropBtn?.addEventListener('click', () => this.openDrop());
    this.gotoDropBtn?.addEventListener('click', () => this.openDrop(true));
    this.pinballBtn?.addEventListener('click', () => this.openPinball());
    this.gotoPinballBtn?.addEventListener('click', () => this.openPinball(true));
    this.lotteryBtn.addEventListener('click', () => this.openLottery());
    this.scratchBtn.addEventListener('click', () => this.openLottery());
    document.getElementById('hall-goto-lottery').addEventListener('click', () => this.goToLottery());
    document.getElementById('btn-leave-seat').addEventListener('click',()=>this.standUp());
    window.addEventListener('keydown',e=>{
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return;
      if (e.target?.matches?.('input, textarea, select')) return;
      if (this.playing) {
        if (e.code==='Escape' && document.getElementById('rules-modal').classList.contains('hidden')) this.standUp();
        if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
          e.preventDefault();
          this.keys.add(e.code);
        }
        return;
      }
      if (this.lottery.open) {
        if (e.code === 'Escape') this.closeLottery();
        return;
      }
      if (this.derby?.open) {
        if (e.code === 'Escape') {
          e.preventDefault();
          this.closeDerby();
        }
        return;
      }
      if (this.dropGame?.open) {
        if (e.code === 'Escape') {
          e.preventDefault();
          this.closeDrop();
        } else if (e.code === 'Space' && !e.repeat) {
          e.preventDefault();
          this.dropGame.triggerDrop();
        }
        return;
      }
      if (this.pinballGame?.open) {
        if (e.code === 'Escape') {
          e.preventDefault();
          this.closePinball();
        } else if (e.code === 'Space' && !e.repeat) {
          e.preventDefault();
          this.pinballGame.onKeyDownSpace();
        }
        return;
      }
      if (this.mode !== 'walking') return;
      if (directions[e.code]) {
        e.preventDefault();
        this.autoWalkTarget = null;
        this.keys.add(e.code);
      } else if (e.code==='KeyE' && !e.repeat) {
        e.preventDefault();
        if (this.nearCounter) this.openCounter();
        else if (this.nearDeposit) this.openDeposit();
        else if (this.nearScratch) this.openLottery();
        else if (this.nearPinball) this.openPinball();
        else if (this.nearDrop) this.openDrop();
        else if (this.nearDerby) this.openDerby();
        else if (this.nearLottery) this.openLottery();
        else this.sitNearest();
      }
    });
    window.addEventListener('keyup',e=>{
      this.keys.delete(e.code);
      if (e.code === 'Space' && this.pinballGame?.open) {
        this.pinballGame.onKeyUpSpace();
      }
    });
    window.addEventListener('blur',()=>this.clearInput());
    document.addEventListener('visibilitychange',()=>{ if(document.hidden) this.clearInput(); });
    document.querySelectorAll('#hall-pad button').forEach(btn=>{
      btn.addEventListener('pointerdown',e=>{
        if (this.mode!=='walking') return;
        e.preventDefault();
        this.autoWalkTarget = null;
        btn.setPointerCapture(e.pointerId);
        this.touch.set(e.pointerId,btn.dataset.move);
        btn.classList.add('pressed');
      });
      const release=e=>{
        this.touch.delete(e.pointerId);
        btn.classList.remove('pressed');
      };
      btn.addEventListener('pointerup',release);
      btn.addEventListener('lostpointercapture',release);
      btn.addEventListener('pointercancel',release);
    });
  }

  turn(angle) {
    const yaw = this.player.rotation.y + angle;
    this.player.rotation.y = Math.atan2(Math.sin(yaw), Math.cos(yaw));
  }

  look(dx, dy, pointerType) {
    const canvas = this.game.canvas;
    const gain = pointerType === 'mouse' ? .0035 : 2.5 / Math.max(1, Math.min(canvas.clientWidth, canvas.clientHeight));
    this.turn(dx * gain);
    this.pitch = T.MathUtils.clamp(this.pitch + dy * gain, -1.22, 1.22);
  }

  resetMachineLook() {
    if (!this.playing) return;
    this.player.rotation.y = 0;
    this.pitch = SEATED_PITCH;
    this.updateCamera();
  }

  updateCamera() {
    const {x,z} = this.playing ? this.world.seats[this.watchingIndex].position : this.player.position;
    const aspect = this.game.canvas.clientWidth/Math.max(1,this.game.canvas.clientHeight);
    const derbyOpen = Boolean(this.derby?.open);
    const dropOpen = Boolean(this.dropGame?.open);
    const pinballOpen = Boolean(this.pinballGame?.open);
    const serviceOpen = this.depositDialog.open || this.counterDialog.open;
    this.world.entrance.visible = !derbyOpen && !dropOpen && !pinballOpen;
    const fov = derbyOpen || dropOpen || pinballOpen || serviceOpen ? (aspect < .85 ? 64 : 47) : (aspect < .85 ? 84 : 75);
    if (aspect !== this.camera.aspect || fov !== this.camera.fov) {
      this.camera.aspect = aspect;
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
    if (derbyOpen || dropOpen || pinballOpen) return;
    if (serviceOpen) {
      const atCounter = this.counterDialog.open;
      const station = atCounter ? SERVICE.counter : SERVICE.deposit;
      const portrait = aspect < .85;
      const distance = portrait ? Math.max(1040, station.width / aspect) : 1450;
      const offset = portrait ? 0 : -150;
      const targetY = atCounter ? 625 : 710;
      this.camera.position.set(station.x + station.frontX * distance - station.frontZ * offset,
        this.floorY + targetY + (portrait ? 600 : 520), station.z + station.frontZ * distance + station.frontX * offset);
      this.camera.lookAt(station.x + station.frontX * 100, this.floorY + targetY, station.z);
      return;
    }
    const seated = this.playing ? 1 : this.mode === 'sitting' ? T.MathUtils.smoothstep(this.sitTime, 0, .78) : 0;
    const bob = this.mode !== 'walking' || this.reducedMotion.matches ? 0 : 4 * this.stride * this.stride;
    const eyeHeight = T.MathUtils.lerp(STANDING_EYE_HEIGHT, SEATED_EYE_HEIGHT, seated);
    this.camera.position.set(x, this.floorY + eyeHeight + bob, z);
    this.camera.rotation.set(this.pitch, this.player.rotation.y, 0, 'YXZ');
  }

  // ==================== 存币机：从随身倒币 → 旋转数币 → 存入账户 ====================
  carriedCount() {
    if (this.network?.wallet) return this.network.wallet.carried;
    return this.carriedCoins;
  }

  /** 单机模式下把随身代币一次性倒入存币机 */
  drainCarried() {
    const total = this.carriedCoins;
    this.carriedCoins = 0;
    return total;
  }

  bindCounter() {
    this.counterDialog = document.getElementById('withdraw-dialog');
    this.withdrawForm = document.getElementById('withdraw-form');
    this.withdrawAmount = document.getElementById('withdraw-amount');
    this.withdrawBalance = document.getElementById('withdraw-balance');
    this.withdrawStatus = document.getElementById('withdraw-status');
    this.withdrawSubmit = document.getElementById('withdraw-submit');
    this.withdrawPending = false;
    this.dispensing = null;
    this.counterDialog.addEventListener('close', () => {
      this.dispensing = null;
      this.world.serviceCounter.clear();
      this.updateWallet();
    });
    this.withdrawForm.addEventListener('submit', event => {
      event.preventDefault();
      if (this.withdrawPending || this.dispensing) return;
      const amount = this.withdrawAmount.valueAsNumber;
      this.network.move();
      this.withdrawPending = this.network.send({ type: 'withdraw', amount });
      this.updateWallet();
    });
  }

  openCounter() {
    if (this.mode !== 'walking' || !this.nearCounter || this.counterDialog.open || this.depositDialog.open) return;
    this.clearInput();
    this.withdrawStatus.textContent = '';
    const balance = this.network.wallet.balance;
    this.withdrawAmount.value = Math.min(50, balance) || '';
    this.updateWallet();
    this.counterDialog.showModal();
  }

  showCounterStatus(text) {
    this.withdrawPending = false;
    this.withdrawStatus.textContent = text;
    this.updateWallet();
    if (this.depositDialog.open) this.depositTipEl.textContent = text;
  }

  onWithdrawal(amount) {
    this.withdrawPending = false;
    if (!this.counterDialog.open) return;
    // Large withdrawals use a sample of the issued tokens for the visible cascade.
    this.dispensing = { amount, visibleAmount: Math.min(amount, 80), startedAt: performance.now() };
    this.withdrawStatus.textContent = '正在出币，请看柜台正面的接币盘。';
    this.updateWallet();
  }

  updateDispenser() {
    if (!this.dispensing) return;
    const {amount, visibleAmount, startedAt} = this.dispensing;
    const elapsed = (performance.now() - startedAt) / 1000;
    const interval = .065;
    this.world.serviceCounter.showTokens(visibleAmount, elapsed, interval);
    if (elapsed >= (visibleAmount - 1) * interval + .56) {
      this.dispensing = null;
      this.showCounterStatus(`已取出 ${amount} 枚，已放入随身代币。`);
    }
  }

  closeServiceDialogs() {
    this.withdrawPending = false;
    this.autoWalkTarget = null;
    this.closeDerby();
    this.closeDrop();
    this.closePinball();
    this.closeDeposit();
    if (this.counterDialog.open) this.counterDialog.close();
  }

  refreshDepositButton() {
    const total = this.carriedCount();
    this.depositAllBtn.disabled = total === 0;
    this.depositAllBtn.textContent = total > 0 ? `存入随身（${total} 枚）` : '随身没有代币';
  }

  bindDeposit() {
    this.depositDialog = document.getElementById('deposit-dialog');
    this.depositCountEl = document.getElementById('deposit-count');
    this.depositCardEl = document.getElementById('deposit-card');
    this.depositTipEl = document.getElementById('deposit-tip');
    this.depositAllBtn = document.getElementById('btn-deposit-all');

    this.depositAllBtn.addEventListener('click', () => this.startDeposit());
    document.getElementById('btn-deposit-cancel').addEventListener('click', () => this.closeDeposit());
  }

  openDeposit() {
    if (this.mode !== 'walking' || !this.nearDeposit || this.depositDialog.open || this.counterDialog.open) return;
    this.clearInput();
    if (this.depositing) {
      // 数币尚未结束时重新打开：只恢复界面显示，不中断计数
      this.depositCountEl.textContent = this.depositing.counted;
      this.depositCardEl.textContent = this.cardCoins;
      this.depositAllBtn.disabled = true;
      this.depositAllBtn.textContent = '旋转数币中…';
      this.depositTipEl.textContent = '转盘正在逐枚清点硬币…';
      this.depositDialog.showModal();
      return;
    }
    const total = this.carriedCount();
    this.depositAllBtn.disabled = total === 0;
    this.depositAllBtn.textContent = total > 0
      ? `存入随身（${total} 枚）`
      : '随身没有代币';
    this.depositTipEl.textContent = total > 0
      ? '把随身代币倒进数币口，机器会旋转逐枚点数存入账户'
      : '随身还没有代币，先回到推币机前把槽里的币收到随身';
    this.depositCountEl.textContent = '0';
    this.depositCardEl.textContent = this.cardCoins;
    this.depositDialog.showModal();
  }

  /** 关闭面板只是收起界面；正在进行的数币会在后台继续跑完并入卡 */
  closeDeposit() {
    if (this.depositDialog.open) this.depositDialog.close();
  }

  startDeposit() {
    if (this.depositing) return;
    if (this.network.cloud) {
      if (this.carriedCount() <= 0) return;
      this.depositAllBtn.disabled = true;
      this.depositAllBtn.textContent = '正在提交云端数币…';
      this.network.sendDepositCarried();
      return;
    }
    const coins = this.drainCarried();
    if (coins <= 0) return;
    this._beginDepositAnim(coins, null);
  }

  onCloudDeposited(amount, serverCardCoins) {
    if (amount <= 0) {
      this.depositAllBtn.disabled = false;
      this.depositAllBtn.textContent = '随身没有代币';
      this.cardCoins = serverCardCoins;
      this.updateWallet();
      return;
    }
    this._beginDepositAnim(amount, serverCardCoins);
  }

  _beginDepositAnim(coins, finalCardCoins) {
    this.depositing = { total: coins, counted: 0, startedAt: performance.now(), finalCardCoins };
    this.depositAllBtn.disabled = true;
    this.depositAllBtn.textContent = '旋转数币中…';
    this.depositTipEl.textContent = '转盘正在逐枚清点硬币…';
    this.depositCountEl.textContent = '0';
  }

  updateDeposit() {
    const kiosk = this.world.kiosk;
    if (!this.depositing) {
      if (!this.playing) this.paintKioskScreen(kiosk, null);
      return;
    }
    const d = this.depositing;
    const elapsed = performance.now() - d.startedAt;
    const progress = Math.min(d.total, elapsed / DEPOSIT_MS_PER_COIN);
    d.counted = Math.floor(progress);
    if (!this.playing) {
      kiosk.turntable.rotation.y = elapsed * .012;
      kiosk.feed(d.counted, d.total - d.counted, progress - d.counted);
      if (this.depositDialog.open && this.depositCountEl.textContent !== String(d.counted)) {
        this.depositCountEl.textContent = d.counted;
      }
      this.paintKioskScreen(kiosk, d);
    }
    if (d.counted >= d.total) {
      if (this.playing) kiosk.feed(d.counted, 0, 0);
      this.cardCoins = this.network.wallet?.balance ?? d.finalCardCoins ?? (this.cardCoins + d.total);
      if (this.depositDialog.open) {
        this.depositCardEl.textContent = this.cardCoins;
        this.depositTipEl.textContent = `✅ 已存入 ${d.total} 枚到账户`;
        this.depositAllBtn.textContent = '随身没有代币';
        this.depositAllBtn.disabled = true;
      }
      this.depositing = null;
      this.game.showToast(`💳 已存入 ${d.total} 枚代币到会员卡（余额 ${this.cardCoins}）`);
      audio.playWin();
      this.updateWallet();
    }
  }

  /** 存币机背部立屏实时显示：本次数币数量与会员卡余额 */
  paintKioskScreen(kiosk, d) {
    const ctx = kiosk.screenTex.userData.canvas.getContext('2d');
    const w = 512, h = 320;
    const counted = d ? d.counted : 0;
    const key = `${counted}|${this.cardCoins}|${d ? 'on' : 'off'}`;
    if (kiosk.lastScreen === key) return;
    kiosk.lastScreen = key;
    ctx.fillStyle = '#08151c';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#235063';
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 6, w - 12, h - 12);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#7dd3fc';
    ctx.font = 'bold 34px "Microsoft YaHei", sans-serif';
    ctx.fillText(d ? '正在清点' : '设备就绪', w / 2, 48);

    ctx.fillStyle = '#8fb6c8';
    ctx.font = 'bold 24px "Microsoft YaHei", sans-serif';
    ctx.fillText('本次数币', w / 2, 110);
    ctx.fillStyle = d ? '#ffd452' : '#475569';
    ctx.font = '900 78px monospace';
    ctx.fillText(String(counted).padStart(3, '0'), w / 2, 172);

    ctx.fillStyle = '#8fb6c8';
    ctx.font = 'bold 22px "Microsoft YaHei", sans-serif';
    ctx.fillText('会员卡余额', w / 2, 238);
    ctx.fillStyle = '#fde047';
    ctx.font = '900 40px monospace';
    ctx.fillText(String(this.cardCoins), w / 2, 282);
    kiosk.screenTex.needsUpdate = true;
  }

  updateWallet() {
    const wallet = this.network?.wallet;
    const update = (el, value) => {
      if (el && el.textContent !== String(value)) el.textContent = value;
    };
    update(this.cardEl, wallet?.balance ?? this.cardCoins);
    update(this.carriedEl, this.carriedCount());
    if (this.carriedEl) this.carriedEl.closest('span').hidden = false;
    if (wallet) {
      update(this.withdrawBalance, wallet.balance);
      this.withdrawAmount.max = wallet.balance;
      this.withdrawSubmit.disabled = wallet.balance === 0 || this.withdrawPending || Boolean(this.dispensing);
      if (Number(this.withdrawAmount.value) > wallet.balance) this.withdrawAmount.value = wallet.balance || '';
    }
  }

  update(dt) {
    this.network.update(dt);
    this.updateDeposit();
    this.updateDispenser();
    this.derby?.update(performance.now());
    this.dropGame?.update(dt);
    this.pinballGame?.update(dt, performance.now());
    this.lottery.update(performance.now());
    if (this.playing) {
      if (!document.querySelector('dialog[open]')) {
        this.turn((Number(this.keys.has('ArrowLeft')) - Number(this.keys.has('ArrowRight'))) * dt * 1.8);
      }
      this.updateCamera();
      return;
    }
    if (this.mode==='sitting') {
      this.sitTime += dt;
      const t=Math.min(1,this.sitTime/.78), ease=t*t*(3-2*t);
      const target=this.seat.position;
      this.player.position.x=T.MathUtils.lerp(this.sitFrom.x,target.x,ease);
      this.player.position.z=T.MathUtils.lerp(this.sitFrom.z,target.z,ease);
      this.player.rotation.y = this.sitYaw * (1 - ease);
      this.pitch = T.MathUtils.lerp(this.sitPitch, SEATED_PITCH, ease);
      this.world.avatar.pose(0,ease);
      if (t===1) this.startPlaying();
    } else if (this.mode==='walking') {
      let dx=0,dz=0;
      if (!this.derby?.open && !this.dropGame?.open && !this.pinballGame?.open && !this.lottery.open && !this.depositDialog.open && !this.counterDialog.open) {
        this.turn((Number(this.keys.has('ArrowLeft')) - Number(this.keys.has('ArrowRight'))) * dt * 1.8);
        const motion = new Set(this.keys);
        motion.delete('ArrowLeft');
        motion.delete('ArrowRight');
        for (const key of this.touch.values()) motion.add(key);
        for (const key of motion) {
          const direction = directions[key];
          if (direction) { dx+=direction[0]; dz+=direction[1]; }
        }
        const yaw = this.player.rotation.y;
        const localX = dx;
        dx = Math.cos(yaw)*localX + Math.sin(yaw)*dz;
        dz = Math.cos(yaw)*dz - Math.sin(yaw)*localX;
        if (!dx && !dz && this.autoWalkTarget) {
          const targetKind = this.autoWalkTarget.kind || 'derby';
          const arrived = targetKind === 'pinball'
            ? this.nearPinball
            : targetKind === 'drop'
              ? this.nearDrop
              : targetKind === 'derby' && this.nearDerby;
          const open = () => {
            if (targetKind === 'lottery') this.faceLotteryMachine();
            else if (targetKind === 'pinball') this.openPinball();
            else if (targetKind === 'drop') this.openDrop();
            else this.openDerby();
          };
          if (arrived) {
            open();
          } else {
            const tx = this.autoWalkTarget.x - this.player.position.x;
            const tz = this.autoWalkTarget.z - this.player.position.z;
            if (Math.hypot(tx, tz) < 40) {
              this.autoWalkTarget = this.autoWalkTarget.next ?? null;
              if (!this.autoWalkTarget) open();
            } else {
              dx = tx;
              dz = tz;
            }
          }
        }
      }
      const len=Math.hypot(dx,dz), pos=this.player.position;
      let travelled = 0;
      if (len && !this.network.pending) {
        const oldX = pos.x, oldZ = pos.z;
        const distance=1100*dt/len;
        const x=pos.x+dx*distance,z=pos.z+dz*distance;
        if (this.canStand(x,pos.z)) pos.x=x;
        if (this.canStand(pos.x,z)) pos.z=z;
        travelled = Math.hypot(pos.x-oldX,pos.z-oldZ);
        if (this.autoWalkTarget) {
          if (!travelled) this.autoWalkTarget = null;
          else {
            const delta = Math.atan2(-dx,-dz) - this.player.rotation.y;
            this.turn(Math.atan2(Math.sin(delta),Math.cos(delta)) * (1-Math.exp(-dt*6)));
          }
        }
        this.walkPhase+=travelled/110;
      }
      this.stride=T.MathUtils.damp(this.stride,travelled ? Math.sin(this.walkPhase) : 0,22,dt);
      this.world.avatar.pose(this.stride,0);
      const near=this.nearSeatIndex;
      const occupant = this.network.occupant(near);
      const canWatch = Boolean(occupant && this.network.cloud);
      this.interact.disabled = Boolean((occupant && !canWatch) || this.network.pending || (!this.network.ready && !this.network.solo));
      if (this.showingWatchAction !== canWatch) {
        this.interact.innerHTML = canWatch ? '👁️ 围观 <kbd>E</kbd>' : '坐下 <kbd>E</kbd>';
        this.showingWatchAction = canWatch;
      }
      const atCounter = this.nearCounter;
      const atKiosk = this.nearDeposit && !atCounter;
      const atPinball = this.nearPinball && !atCounter && !atKiosk && near < 0;
      const atDrop = this.nearDrop && !atCounter && !atKiosk && !atPinball && near < 0;
      const atDerby = this.nearDerby && !atCounter && !atKiosk && !atPinball && !atDrop && near < 0;
      const atTable = this.nearScratch;
      const atLottery = !atTable && this.nearLottery;
      this.lotteryBtn.hidden = !atLottery;
      this.scratchBtn.hidden = !atTable;
      if (atLottery && !this.wasAtLottery) this.network.chat?.setOpen(false);
      this.wasAtLottery = atLottery;
      this.counterBtn.hidden = !atCounter;
      if (this.interact.hidden===(near>=0)) this.interact.hidden=near<0;
      if (this.depositBtn) {
        if (this.depositBtn.hidden===atKiosk) this.depositBtn.hidden=!atKiosk;
        if (atCounter || atKiosk) this.interact.hidden=true;
      }
      if (this.pinballBtn) {
        this.pinballBtn.hidden = !atPinball;
      }
      if (this.dropBtn) {
        this.dropBtn.hidden = !atDrop;
      }
      if (this.derbyBtn) {
        this.derbyBtn.hidden = !atDerby;
      }
      const prompt = atCounter ? '服务台 · 从账户取币后即可投币、落球、打弹珠或赛马押注'
        : atKiosk ? `存币机 · 随身 ${this.carriedCount()} 枚，按 E 存入账户`
        : atTable ? '刮奖桌 · 按 E 打开票夹刮奖'
        : atLottery ? this.lottery.hallMessage || '星光彩票售卖机 · 点击机柜票样直接购票'
        : atPinball ? '🎯 弹珠欢乐园 · 按 E 选币投币摇倍率，把钢珠打进红灯槽赢大奖'
        : atDrop ? '🔴 超级落球大转盘 · 按 E 瞄准金孔拍球搏大奖'
        : atDerby ? '🐎 黄金皇家赛马机 · 按 E 打开押注台与俯瞰实况'
        : occupant ? `${near+1} 号机 · 游客 ${occupant.id}${occupant.online ? ' 游玩中（可点击围观实时实况）' : ' 重连中'}`
        : this.network.pending ? '正在确认座位…'
        : near>=0 ? `${near+1} 号机 · 大魔术师推币机` : '走近推币机、皇家赛马、超级落球王或弹珠机游玩，右侧服务台取币';
      if (this.hint.textContent!==prompt) this.hint.textContent=prompt;
      this.updateWallet();
    }
    this.updateCamera();
  }
}
