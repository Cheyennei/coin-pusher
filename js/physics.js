import {
  CABINET,
  LAYOUT,
  SYMBOLS,
  BOARD_COIN_RADIUS,
  COIN_THICKNESS,
  PUSHER_THICKNESS,
  SPIN_OPENING_RADIUS,
  GUIDE_RAILS, RAIL_RADIUS, WIPER_RADIUS, WIPER_HUB_RADIUS, WIPER_PIVOT_OFFSET,
} from './config.js?v=3d34';
import { audio } from './audio.js?v=3d34';


import { World, Vec2, Circle, Box, Polygon } from '../vendor/planck-1.4.2/planck.mjs';

// Cabinet coordinates are in model units, Planck integrates in metres (positive Y down the board).
const BOARD_SCALE = 30;
// 奖励出币速度在 0.9x 基础上再调为 0.8x（即原速度 0.72x，70ms / 0.72 ≈ 97.2ms），出口留足净空连续均匀吐币。
const PAYOUT_INTERVAL = 0.07 / 0.72;
const boardPoint = (x,y) => Vec2(x/BOARD_SCALE, y/BOARD_SCALE);

function solidSegment(body, x1, y1, x2, y2, radius) {
  const dx = x2-x1, dy = y2-y1;
  body.createFixture(Box(Math.hypot(dx,dy)/(2*BOARD_SCALE), radius/BOARD_SCALE,
    boardPoint((x1+x2)/2,(y1+y2)/2), Math.atan2(dy,dx)), { friction: .16 });
  for (const [x,y] of [[x1,y1],[x2,y2]]) body.createFixture(Circle(boardPoint(x,y),radius/BOARD_SCALE));
}

/**
 * 粒子与飘字特效管理
 */
export class EffectsLayer {
  constructor() {
    this.particles = [];
    this.texts = [];
  }

  burst(x, y, color = '#ffd452', count = 14) {
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + Math.random() * 0.4;
      const spd = 60 + Math.random() * 145;
      this.particles.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 40,
        r: 2 + Math.random() * 3,
        color,
        life: 0.55 + Math.random() * 0.35,
        maxLife: 0.9,
      });
    }
  }

  floatText(x, y, text, color = '#ffd452', size = 16) {
    this.texts.push({ x, y, text, color, size, life: 0.95, maxLife: 0.95 });
  }

  update(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.vy += 320 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
    }
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.y -= 38 * dt;
      t.life -= dt;
      if (t.life <= 0) this.texts.splice(i, 1);
    }
  }

  render(ctx) {
    for (const p of this.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    for (const t of this.texts) {
      const alpha = Math.max(0, Math.min(1, t.life / (t.maxLife * 0.7)));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `900 ${t.size}px "Microsoft YaHei", sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = 'rgba(0,0,0,0.88)';
      ctx.strokeText(t.text, t.x, t.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
      ctx.restore();
    }
  }
}

/**
 * 上半部竖直面板物理（严格对照手绘图一 & 实拍图）：
 * - 右上角出币口 + 左右对称三角导流斜轨
 * - 轨道中间出口正下方：两个同步摆动的雨刷（可切换摇摆 / 固定）
 * - 雨刷末端下方留足散射间距 -> 一横排 8 颗金属钉
 * - 中央屏幕中间完全无钉子（仅两侧通道有分流钉和导流块）
 * - SPIN 上方 7 颗钉子 -> 蓝盾 BONUS SPIN -> SPIN 下方 8 颗钉子 -> 8 个圆形背光图案洞
 */
export class BoardPhysics {
  constructor(effects, callbacks) {
    this.effects = effects;
    this.callbacks = callbacks;

    this.feedQueue = [];
    this.nextCoinId = 0;
    this.lastFeedWasReward = false;
    this.coins = [];
    this.pegs = [];
    this.bumpers = [];
    this.pendingPegScatters = [];
    this.buildPegsAndBumpers();
    this.buildBoardWorld();

    // 双摆臂雨刷状态：两个平行刷臂同步摆动，支持随时锁定固定
    this.wiperTime = 0;
    this.wiperLocked = false;
    this.wiperAngle = 0;

    // 移动 BONUS-SPIN（调慢移速，沉稳易预判）
    this.spinX = LAYOUT.W / 2;
    this.spinDir = 1;
    this.spinSpeed = 125;
    this.spinFlash = 0;
    this.ledPhase = 0;

    // 8 个图案圆洞：每次同时随机亮 2 个灯（可以相同！），任意一个被通过后熄灭等待 0.2 秒再随机亮起下一组；
    // 奖励期间图案不 +1；每个图案每累计亮满 30 次后下一次亮起放入右侧 OUT 框，若硬币通过该亮灯图案则被 OUT 清零！
    this.litSlots = [0, 0];
    this.litHoles = new Set();
    this.holeLitCounts = new Array(8).fill(0);
    this.outDangerHoles = new Set();
    this.currentOutSymbols = [];
    this.holeFlash = new Array(8).fill(0);
    this.allHolesActive = false;
    this.relightTimer = 0;
    this.rollTwoLitHoles();

    // 中奖奖励硬币吐出队列（统一从右上角出币口轨道连续吐出，且不参与 BONUS SPIN 和图案 +1！）
    this.payoutQueue = 0;
    this.payoutTimer = 0;
  }

  queuePayout(amount) {
    if (amount <= 0) return;
    const wasEmpty = this.payoutQueue === 0;
    this.payoutQueue += Math.round(amount);
    if (wasEmpty) {
      this.payoutTimer = PAYOUT_INTERVAL;
    }
  }

  /**
   * 统计当前尚未发放并落入推盘完毕的奖励硬币总数（队列待吐 + 斜轨中 + 双刷中 + 钉板下落中）
   */
  remainingRewardCoins() {
    let count = this.payoutQueue;
    for (const c of this.coins) {
      if (c.isRewardCoin) count++;
    }
    return count;
  }

  isRewardPayoutBusy() {
    return this.remainingRewardCoins() > 0;
  }

  toggleWiperLock() {
    this.wiperLocked = !this.wiperLocked;
    return this.wiperLocked;
  }

  buildPegsAndBumpers() {
    const pegs = [];
    const addPeg = (x, y, r = 5.6, material = 'chrome') => {
      pegs.push({ x, y, r, material, hit: 0 });
    };

    // 1. 雨刷下方（距离雨刷末端留足 42px 自由散射距离）：一横排严格 8 颗金属钉
    const laneWidth = (LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT) / SYMBOLS.length;
    const row8Left = LAYOUT.BOARD_LEFT + laneWidth / 2;
    const row8Right = LAYOUT.BOARD_RIGHT - laneWidth / 2;
    for (let i = 0; i < 8; i++) {
      const x = row8Left + (i * (row8Right - row8Left)) / 7;
      addPeg(x, LAYOUT.TOP_8_PEGS_Y, 4.4, 'chrome');
    }

    // 2. 屏幕左右两侧通道的镀铬分流钉（适配加长 15% 后的纵向高度，屏幕中间 100% 无钉子！）
    const sideRows = [224, 277, 330, 383, 436, 489];
    sideRows.forEach((y, rIdx) => {
      const even = rIdx % 2 === 0;
      addPeg(even ? LAYOUT.BOARD_LEFT + 15 : LAYOUT.BOARD_LEFT + 28, y, 5.0, 'chrome');
      addPeg(even ? LAYOUT.BOARD_RIGHT - 15 : LAYOUT.BOARD_RIGHT - 28, y, 5.0, 'chrome');
    });

    // 屏幕左右两侧圆角三角亚克力导流块
    this.bumpers = [
      {
        pts: [
          { x: LAYOUT.BOARD_LEFT + 2, y: 308 },
          { x: LAYOUT.BOARD_LEFT + 26, y: 358 },
          { x: LAYOUT.BOARD_LEFT + 2, y: 408 },
        ],
        cx: LAYOUT.BOARD_LEFT + 9,
        cy: 358,
        r: 17,
      },
      {
        pts: [
          { x: LAYOUT.BOARD_RIGHT - 2, y: 308 },
          { x: LAYOUT.BOARD_RIGHT - 26, y: 358 },
          { x: LAYOUT.BOARD_RIGHT - 2, y: 408 },
        ],
        cx: LAYOUT.BOARD_RIGHT - 9,
        cy: 358,
        r: 17,
      },
    ];

    // 3. BONUS SPIN 上方一点：严格 7 颗金属钉
    const spin7Left = LAYOUT.BOARD_LEFT + 44;
    const spin7Right = LAYOUT.BOARD_RIGHT - 44;
    for (let i = 0; i < 7; i++) {
      const x = spin7Left + (i * (spin7Right - spin7Left)) / 6;
      addPeg(x, LAYOUT.ABOVE_SPIN_7_PEGS_Y, 5.8, 'chrome');
    }

    // 4. 最后一排 8 颗金属钉：精准放在下方每个图案的正上方中间一一对应！
    const boardW = LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT;
    const holeW = boardW / 8;
    for (let i = 0; i < 8; i++) {
      const cx = LAYOUT.BOARD_LEFT + (i + 0.5) * holeW;
      addPeg(cx, LAYOUT.BELOW_SPIN_8_PEGS_Y, 5.2, 'chrome');
    }

    // 5. 图案和图案中间各放置上下 2 颗镀铬金属钉用于隔离（共 7 组 × 2 颗）
    for (let i = 1; i < 8; i++) {
      const divX = LAYOUT.BOARD_LEFT + i * holeW;
      addPeg(divX, LAYOUT.HOLE_Y + 32, 4.3, 'chrome');
      addPeg(divX, LAYOUT.HOLE_Y + 49, 4.3, 'chrome');
    }

    this.pegs = pegs;
  }

  /**
   * 随机生成两个亮灯（0..7 独立随机，允许两个亮灯相同！）：
   * 若某个被抽中亮灯的图案此前已累计亮满 30 次，则本次亮灯期间将其置于右侧 OUT 框预警！
   */
  rollTwoLitHoles() {
    this.relightTimer = 0;
    const a = Math.floor(Math.random() * 8);
    const b = Math.floor(Math.random() * 8);
    this.litSlots = [a, b];
    this.litHoles = new Set([a, b]);
    this.outDangerHoles.clear();

    for (const idx of this.litHoles) {
      if (this.holeLitCounts[idx] >= 30) {
        this.outDangerHoles.add(idx);
        this.holeLitCounts[idx] = 0;
      } else {
        this.holeLitCounts[idx]++;
      }
    }
    this.currentOutSymbols = [...this.outDangerHoles];
  }

  /**
   * 命中亮灯图案后先熄灭当前亮灯，等待 delay 秒（默认 0.2s）后再出现下一次随机亮灯图案
   */
  scheduleRelight(delay = 0.2) {
    this.litSlots = [];
    this.litHoles.clear();
    this.outDangerHoles.clear();
    this.currentOutSymbols = [];
    this.relightTimer = delay;
  }

  /**
   * 调试辅助：指定某个图案直接达到亮满 30 次后的下一次亮灯状态（立即放入右侧 OUT 框验证）
   */
  triggerDebugOutWarning(symIdx = 0) {
    this.relightTimer = 0;
    this.holeLitCounts[symIdx] = 30;
    const other = Math.floor(Math.random() * 8);
    this.litSlots = [symIdx, other];
    this.litHoles = new Set([symIdx, other]);
    this.outDangerHoles.clear();
    for (const idx of this.litHoles) {
      if (this.holeLitCounts[idx] >= 30) {
        this.outDangerHoles.add(idx);
        this.holeLitCounts[idx] = 0;
      } else {
        this.holeLitCounts[idx]++;
      }
    }
    this.currentOutSymbols = [...this.outDangerHoles];
  }

  /**
   * 投币 / 吐奖币：统一从右上角「出币口」出来，沿右侧斜向轨道滚到中间漏斗口，再进入下方双雨刷通道！
   * @param {'normal'|'reward'|'stacker'|boolean} mode
   */
  spawnCoin(mode = 'normal') {
    const coinType = mode === true ? 'stacker' : (mode === false ? 'normal' : mode);
    if (coinType === 'reward') this.queuePayout(1);
    else this.feedQueue.push(coinType);
  }

  buildBoardWorld() {
    // 大幅提升竖直钉板重力加速度（680 -> 2150），配合抛光镀铬钉低摩擦，还原金属硬币干脆利落的急速坠落感！
    this.world = new World(boardPoint(0, 2150));
    const frame = this.world.createBody();
    for (const [x1,y1,x2,y2] of GUIDE_RAILS) solidSegment(frame,x1,y1,x2,y2,RAIL_RADIUS);
    for (const wallX of [LAYOUT.BOARD_LEFT-5,LAYOUT.BOARD_RIGHT+5]) {
      frame.createFixture(Box(5/BOARD_SCALE,460/BOARD_SCALE,boardPoint(wallX,340),0));
    }
    frame.createFixture(Box(10,3/BOARD_SCALE,boardPoint(LAYOUT.W/2,-30),0));
    for (const p of this.pegs) {
      const fixture = frame.createFixture(Circle(boardPoint(p.x,p.y),p.r/BOARD_SCALE), { friction: 0.04, restitution: 0.18 });
      fixture.setUserData(p);
    }
    for (const bumper of this.bumpers) frame.createFixture(Polygon(bumper.pts.map(p=>boardPoint(p.x,p.y))));
    this.arms = [-WIPER_PIVOT_OFFSET,WIPER_PIVOT_OFFSET].map(offset => {
      const arm = this.world.createKinematicBody(boardPoint(LAYOUT.W/2+offset,LAYOUT.WIPER_PIVOT_Y));
      solidSegment(arm,0,0,0,LAYOUT.WIPER_LEN,WIPER_RADIUS);
      arm.createFixture(Circle(WIPER_HUB_RADIUS/BOARD_SCALE));
      return arm;
    });
    this.world.on('begin-contact', contact => {
      const a = contact.getFixtureA(), b = contact.getFixtureB();
      const peg = a.getUserData() || b.getUserData();
      if (peg) {
        peg.hit = 1;
        audio.playPegHit();
        // 对分隔钉以上的圆钉碰撞加入真实金属压花边缘微散射（队列延迟到 step 后施加，固定雨刷单投也具备自然随机散落）
        if (peg.y <= LAYOUT.BELOW_SPIN_8_PEGS_Y + 4) {
          const dynBody = a.getBody().isDynamic() ? a.getBody() : (b.getBody().isDynamic() ? b.getBody() : null);
          if (dynBody) this.pendingPegScatters.push({ body: dynBody, peg });
        }
      } else if (a.getBody().isDynamic() && b.getBody().isDynamic()) {
        audio.playCoinClink();
      }
    });
  }

  feedCoin(isRewardActive = false) {
    const payoutDue = this.payoutQueue > 0 && this.payoutTimer >= PAYOUT_INTERVAL;
    // 奖励期间（抽奖 / 吐奖 / 小游戏）玩家投进去的普通币先累计排队，不占用右上出币口；
    // 奖励结束后它们再从右上出币口陆续出来。叠叠乐的免费币不受影响，否则小游戏没法进行。
    const holdPlayerCoin = (this.payoutQueue > 0 || isRewardActive) && this.feedQueue[0] === 'normal';
    if (!payoutDue && (holdPlayerCoin || !this.feedQueue.length)) return;
    const r = BOARD_COIN_RADIUS;
    const [x1,y1,x2,y2] = GUIDE_RAILS[1];
    const x = Math.min(LAYOUT.COIN_EXIT_X, LAYOUT.BOARD_RIGHT-r-2);
    const slope = (y2-y1)/(x2-x1);
    const y = y1+(x-x1)*slope - (r+RAIL_RADIUS+.6)*Math.hypot(1,slope);
    // Let a stalled guide drain before the rail compresses into a multi-coin arch.
    // Coins already on the pegboard do not limit the payout cadence.
    const beforeGuideExit = LAYOUT.WIPER_PIVOT_Y + LAYOUT.WIPER_LEN + r;
    const inGuideLimit = payoutDue ? 5 : 3;
    let inGuide = 0;
    for (const c of this.coins) {
      if (Math.hypot(c.x - x, c.y - y) < 2 * r + 0.5) return;
      const nearMouth = Math.abs(c.x - LAYOUT.W / 2) < WIPER_PIVOT_OFFSET + LAYOUT.WIPER_LEN + r;
      if (c.y < beforeGuideExit && (c.inRewardGuide || !payoutDue || nearMouth) && ++inGuide >= inGuideLimit) return;
    }
    const isRewardCoin = payoutDue;
    const mode = isRewardCoin ? 'reward' : this.feedQueue.shift();
    this.lastFeedWasReward = isRewardCoin;
    const vx = -(isRewardCoin ? 403 : 390) + (Math.random() - 0.5) * 32;
    const spinJitter = (Math.random() - 0.5) * 14;
    const body = this.world.createDynamicBody({
      position: boardPoint(x,y), linearVelocity: boardPoint(vx,vx*slope),
      angularVelocity: vx/r + spinJitter, bullet: true, allowSleep: false,
    });
    body.createFixture(Circle(r/BOARD_SCALE), { density: 1, friction: .08, restitution: .14 });
    // 每枚硬币携带真实的通道横向游隙、出射微偏角与初速微差，避免固定雨刷时 100% 机械落入同一固定洞口
    const coinObj = {
      body, x, y, rot: 0, r, id: this.nextCoinId++,
      progressY: y, stallTime: 0, unjamCount: 0,
      hitSpin: false, isFreeStacker: mode === 'stacker', isRewardCoin,
      guideOffset: (Math.random() - 0.5) * 26,
      angleJitter: (Math.random() - 0.5) * 0.24,
      speedJitter: 480 + Math.random() * 95,
      scatterCooldown: 0,
      inRewardGuide: isRewardCoin,
    };
    body.setUserData(coinObj);
    this.coins.push(coinObj);
    if (isRewardCoin) {
      this.payoutQueue--;
      this.payoutTimer = Math.max(0,this.payoutTimer-PAYOUT_INTERVAL);
      audio.playPayoutEject();
    } else audio.playDrop();
  }

  driveRewardGuide(coin, angle) {
    const center = LAYOUT.W / 2;
    const pivot = LAYOUT.WIPER_PIVOT_Y;
    const bend = LAYOUT.RIGHT_RAMP_IN_X - center;
    const sin = Math.sin(angle), cos = Math.cos(angle);
    const dx = coin.x - center, dy = coin.y - pivot;
    if (dy > 0 && (dy > LAYOUT.WIPER_LEN + coin.r ||
        dx * sin + dy * cos > LAYOUT.WIPER_LEN + coin.r)) {
      coin.inRewardGuide = false;
      coin.body.setGravityScale(1.45);
      return;
    }
    const speed = 691;
    let vx, vy;
    if (dy < 0 && dx > bend) {
      const [x1,y1,x2,y2] = GUIDE_RAILS[1];
      vx = -speed;
      vy = vx * (y2 - y1) / (x2 - x1);
    } else if (dy < -6 && dx < -10) {
      // A rebound can put a coin on the opposite rail. Drive it along that
      // rail to the mouth before applying downward pressure again.
      vx = speed * .75;
      vy = 0;
    } else if (dy < -14 && dx > 6) {
      const entry = Math.min(1, dx / bend);
      vx = -speed * (0.4 + 0.6 * entry);
      vy = speed * (1 - entry);
    } else {

      const play = Math.max(0, WIPER_PIVOT_OFFSET * cos - coin.r - WIPER_RADIUS - 2);
      const targetX = Math.max(0, dy) * Math.tan(angle) + (coin.guideOffset / 13) * Math.min(8, play);
      vx = (dy > 0 ? speed * sin : 0) + Math.max(-speed, Math.min(speed, (targetX - dx) * 35));
      vy = dy > 0 ? speed * cos : speed;
    }
    // Limit motor force so the feeder yields to contact forces at the bend.
    const velocity = coin.body.getLinearVelocity();
    const deltaX = vx - velocity.x * BOARD_SCALE, deltaY = vy - velocity.y * BOARD_SCALE;
    const gain = Math.min(200, 110000 / (Math.hypot(deltaX, deltaY) || 1));
    const mass = coin.body.getMass();
    coin.body.applyForceToCenter(boardPoint(deltaX * gain * mass, deltaY * gain * mass), true);
  }

  releaseFromPeg(c) {
    // Pick a reachable side of the supporting pin. The wall-side gap of an
    // outside pin can be narrower than a coin, particularly on the first row.
    let pin = null;
    for (let edge = c.body.getContactList(); edge; edge = edge.next) {
      const contact = edge.contact;
      if (!contact.isTouching()) continue;
      const peg = contact.getFixtureA().getUserData() || contact.getFixtureB().getUserData();
      if (peg && peg.y >= c.y && (!pin || peg.y < pin.y)) pin = peg;
    }
    const velocity = c.body.getLinearVelocity();
    if (Math.abs(velocity.y * BOARD_SCALE) > 100 || Math.abs(velocity.x * BOARD_SCALE) > 160) return;
    const x = pin ? pin.x : c.x;
    const clearance = c.r + (pin ? pin.r : c.r) + 2;
    let bestCost = Infinity, side = c.x < LAYOUT.W / 2 ? 1 : -1;
    for (const sign of [-1, 1]) {
      const target = x + sign * clearance;
      if (target < LAYOUT.BOARD_LEFT + c.r || target > LAYOUT.BOARD_RIGHT - c.r) continue;
      let cost = Math.abs(target - c.x);
      for (const other of this.coins) {
        if (other === c) continue;
        cost += Math.max(0, 2 * c.r + 4 - Math.hypot(target - other.x, c.y - other.y)) * 3;
      }
      if (cost < bestCost) { bestCost = cost; side = sign; }
    }
    const mass = c.body.getMass();
    const strength = 220 + Math.min(c.unjamCount, 4) * 36;
    c.releaseSide = side;
    c.releaseTime = .12;
    c.body.applyLinearImpulse(boardPoint(side * strength * mass, -0.90 * strength * mass),
      c.body.getWorldCenter(), true);
  }

  update(dt, isRewardActive = false, compact = false) {
    this.ledPhase += dt;
    // 4. 更新移动 BONUS-SPIN（奖励期间自动移动到最右边停靠待命，结束奖励再重新启动！）
    const minSpinX = LAYOUT.BOARD_LEFT + LAYOUT.SPIN_W / 2 + 18;
    const maxSpinX = LAYOUT.BOARD_RIGHT - LAYOUT.SPIN_W / 2 - 18;
    const parkRight = isRewardActive || this.payoutQueue > 0;

    const previousSpinX = this.spinX;
    if (parkRight) {
      if (this.spinX < maxSpinX) {
        this.spinX = Math.min(maxSpinX, this.spinX + 240 * dt);
      }
      this.spinDir = -1; // 结束奖励恢复启动时直接向左出发
    } else {
      this.spinX += this.spinDir * this.spinSpeed * dt;
      if (this.spinX >= maxSpinX) {
        this.spinX = maxSpinX;
        this.spinDir = -1;
      } else if (this.spinX <= minSpinX) {
        this.spinX = minSpinX;
        this.spinDir = 1;
      }
    }
    if (this.spinFlash > 0) this.spinFlash = Math.max(0, this.spinFlash - dt * 2.5);

    // 5. 亮灯闪烁衰减与图案 +1 后等待 0.2 秒再出现下一次亮灯图案
    for (let i = 0; i < 8; i++) {
      if (this.holeFlash[i] > 0) this.holeFlash[i] = Math.max(0, this.holeFlash[i] - dt * 2.8);
    }
    if (this.relightTimer > 0) {
      this.relightTimer = Math.max(0, this.relightTimer - dt);
      if (this.relightTimer === 0) {
        this.rollTwoLitHoles();
      }
    }
    for (const peg of this.pegs) {
      if (peg.hit > 0) peg.hit = Math.max(0, peg.hit - dt * 4);
    }

    // 钉板无币且无待发币时跳过 Planck 刚体子步求解，仅同步雨刷姿态，空闲 CPU 占用降为 0！
    if (this.coins.length === 0 && this.feedQueue.length === 0 && this.payoutQueue === 0) {
      if (!this.wiperLocked) {
        this.wiperTime += dt;
        this.wiperAngle = .905 * Math.sin(this.wiperTime * 1.55);
      }
      for (const arm of this.arms) {
        arm.setTransform(arm.getPosition(), -this.wiperAngle);
        arm.setAngularVelocity(0);
      }
      return;
    }

    const rewardTraffic = this.payoutQueue > 0 || this.coins.some(c => c.isRewardCoin);
    const hz = compact ? (rewardTraffic ? 240 : 180) : (rewardTraffic ? 480 : 240);
    const subSteps = Math.max(1, Math.ceil(dt * hz));
    const velIters = compact ? 8 : 12;
    const posIters = compact ? (rewardTraffic ? 10 : 6) : (rewardTraffic ? 14 : 8);
    const sdt = dt/subSteps;
    for (let s = 0; s < subSteps; s++) {
      if (this.payoutQueue > 0) this.payoutTimer = Math.min(PAYOUT_INTERVAL*2, this.payoutTimer+sdt);
      this.feedCoin(isRewardActive);
      if (!this.wiperLocked) this.wiperTime += sdt;
      const angle = this.wiperLocked ? this.wiperAngle : .905*Math.sin(this.wiperTime*1.55);
      for (const arm of this.arms) arm.setAngularVelocity((-angle-arm.getAngle())/sdt);
      // 斜轨单列匀速导流与漏斗垂直导入：杜绝硬币冲过中线滚上左轨回弹架拱，保证 50+ 枚奖励币 100% 连续不间断！
      const sin = Math.sin(angle), cos = Math.cos(angle);
      // 找出当前最靠近漏斗中心咽喉的那枚硬币优先下咽，避免两币并排卡喉
      let throatLeader = null;
      for (const coin of this.coins) {
        if (coin.y < LAYOUT.WIPER_PIVOT_Y + 6 && coin.x <= LAYOUT.RIGHT_RAMP_IN_X + coin.r * 1.2) {
          if (!throatLeader || coin.y > throatLeader.y || (Math.abs(coin.y - throatLeader.y) < 3 && Math.abs(coin.x - LAYOUT.W/2) < Math.abs(throatLeader.x - LAYOUT.W/2))) {
            throatLeader = coin;
          }
        }
      }
      for (const coin of this.coins) {
        if (coin.isRewardCoin) {
          if (coin.inRewardGuide) {
            this.driveRewardGuide(coin, angle);
          } else {
            // Friction against the back plate dissipates the sideways launch.
            // Gravity and impacts remain free to carry the coin through a gap.
            const vx = coin.body.getLinearVelocity().x;
            const mass = coin.body.getMass();
            let ax = -3.5 * vx;
            if (coin.releaseTime > 0) {
              // Sustain the tap briefly so a coin loaded by the next coins can
              // clear the crown of the pin rather than settling straight back.
              ax += coin.releaseSide * 2400 / BOARD_SCALE;
              coin.releaseTime -= sdt;
            }
            coin.body.applyForceToCenter(Vec2(ax * mass, 0), true);
          }
          continue;
        }
        const body = coin.body, v = body.getLinearVelocity();
        const vxPx = v.x * BOARD_SCALE, vyPx = v.y * BOARD_SCALE;
        const dx = coin.x-LAYOUT.W/2, dy = coin.y-LAYOUT.WIPER_PIVOT_Y;
        if (dy < 0 && coin.x > LAYOUT.RIGHT_RAMP_IN_X + coin.r * 0.85) {
          // 右上斜轨：保持稳定单向滑速（奖励吐币时更快），干脆滚入漏斗且不超速越界
          const ax = Math.max(-4400, Math.min(4400, (-385 - vxPx) * 22));
          body.applyForceToCenter(boardPoint(ax * body.getMass(), 0), true);
          continue;
        }
        const along = dx*sin + dy*cos;
        const across = dx*cos - dy*sin;
        const inGuide = dy >= 0 && along < LAYOUT.WIPER_LEN && Math.abs(across) < WIPER_PIVOT_OFFSET*cos;
        const atInlet = dy < 0 && coin.x <= LAYOUT.RIGHT_RAMP_IN_X + coin.r * 0.85;
        if (!atInlet && !inGuide) continue;
        let targetX, minTargetY;
        if (inGuide) {
          const effAngle = angle + (coin.angleJitter || 0);
          const eSin = Math.sin(effAngle), eCos = Math.cos(effAngle);
          const acrossErr = across - (coin.guideOffset || 0);
          const spd = coin.speedJitter || 520;
          targetX = eSin * spd - acrossErr * cos * 10;
          minTargetY = eCos * spd + acrossErr * sin * 8;
        } else if (throatLeader && coin !== throatLeader && Math.hypot(coin.x - throatLeader.x, coin.y - throatLeader.y) < coin.r * 2.5) {
          // 前币正在下咽咽喉时，后币略微候位半帧，彻底杜绝双币对顶架拱
          targetX = -90;
          minTargetY = vyPx;
        } else {
          // 精准向漏斗正中 (dx=0) 收拢并高速垂直下导，防止左冲越界滚上左侧斜轨
          targetX = Math.max(-380, Math.min(380, -dx * 17));
          minTargetY = Math.abs(dx) < WIPER_PIVOT_OFFSET * 0.95 ? 600 : vyPx;
        }
        const ax = Math.max(-4600,Math.min(4600,(targetX-vxPx)*24));
        const ay = vyPx < minTargetY ? Math.min(4800, (minTargetY - vyPx) * 20) : 0;
        body.applyForceToCenter(boardPoint(ax*body.getMass(),ay*body.getMass()),true);
      }
      this.world.step(sdt, velIters, posIters);
      if (this.pendingPegScatters.length > 0) {
        for (const item of this.pendingPegScatters) {
          const c = item.body.getUserData();
          if (!c || c.scatterCooldown > 0) continue;
          // 模拟真机硬币齿边与圆钉碰撞的横向随机弹跳偏转，使固定雨刷瞄准时既有方向倾向又有自然散落随机性
          let kickX = (Math.random() - 0.5) * 175;
          if (c.isRewardCoin && c.y <= item.peg.y) {
            const clearance = c.r * 2 + item.peg.r;
            let side = Math.sign(c.x - item.peg.x) || (c.id % 2 ? 1 : -1);
            if (item.peg.x - LAYOUT.BOARD_LEFT < clearance) side = 1;
            if (LAYOUT.BOARD_RIGHT - item.peg.x < clearance) side = -1;
            kickX = side * (100 + Math.abs(kickX));
          }
          const mass = item.body.getMass();
          item.body.applyLinearImpulse(boardPoint(kickX * mass, 0), item.body.getWorldCenter(), true);
          c.scatterCooldown = 0.045;
        }
        this.pendingPegScatters.length = 0;
      }
      this.wiperAngle = -this.arms[0].getAngle();
      for (let i = this.coins.length-1; i >= 0; i--) {
        const c = this.coins[i];
        if (c.scatterCooldown > 0) c.scatterCooldown = Math.max(0, c.scatterCooldown - sdt);
        const previousX = c.x, previousY = c.y;
        const p = c.body.getPosition();
        c.x = p.x*BOARD_SCALE;
        c.y = p.y*BOARD_SCALE;
        c.rot = -c.body.getAngle();
        c.vx = c.body.getLinearVelocity().x*BOARD_SCALE;
        if (c.y > c.progressY + c.r/2) {
          c.progressY = c.y;
          if (c.isRewardCoin) c.unjamCount = 0;
          c.stallTime = 0;
        } else {
          c.stallTime += sdt;
          const onPegboard = c.isRewardCoin && !c.inRewardGuide;
          if (c.stallTime > (onPegboard ? .22 + (c.id % 5) * .021 : .62 + (c.id % 7) * .045)) {
            if (onPegboard) {
              this.releaseFromPeg(c);
            } else {
              const side = (c.unjamCount % 3 === 1 ? -1 : 1) * (c.x < LAYOUT.W/2 ? 1 : -1);
              const lift = 135 + Math.min(5, c.unjamCount) * 18;
              const mass = c.body.getMass();
              c.body.applyLinearImpulse(boardPoint(side*mass*lift, -mass*lift*.75), c.body.getWorldCenter(), true);
            }
            c.unjamCount++;
            c.stallTime = 0;
          }
        }

        // 向下过洞时判定币心，用穿越时刻的盾牌位置计算。
        if (!c.hitSpin && !c.isFreeStacker && !c.isRewardCoin && !isRewardActive &&
            previousY < LAYOUT.SPIN_Y && c.y >= LAYOUT.SPIN_Y) {
          const t = (LAYOUT.SPIN_Y - previousY) / (c.y - previousY);
          const crossX = previousX + (c.x - previousX) * t;
          const gateX = previousSpinX + (this.spinX - previousSpinX) * (s + t) / subSteps;
          if (Math.abs(crossX - gateX) <= SPIN_OPENING_RADIUS) {
            c.hitSpin = true;
            this.spinFlash = 1;
            this.effects.burst(c.x, LAYOUT.SPIN_Y, '#38bdf8', 18);
            this.effects.floatText(c.x, LAYOUT.SPIN_Y - 18, '进洞 SPIN!', '#fde047', 15);
            audio.playBonusSpin();
            this.callbacks.onBonusSpin?.();
          }
        }

        // 8 个图案洞感应：奖励时图案不加 1，且正常命中 +1 后熄灭等待 0.2 秒再亮下一组图案！
        if (c.y >= LAYOUT.HOLE_Y + LAYOUT.HOLE_H - 3) {
          const boardW = LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT;
          const holeW = boardW / 8;
          let holeIdx = Math.floor((c.x - LAYOUT.BOARD_LEFT) / holeW);
          holeIdx = Math.max(0, Math.min(7, holeIdx));

          const duringReward = isRewardActive || c.isRewardCoin;
          const isLit = this.allHolesActive || (!duringReward && this.relightTimer <= 0 && this.litHoles.has(holeIdx));
          if (isLit) this.holeFlash[holeIdx] = 1;

          const isOutTriggered = !this.allHolesActive && !duringReward && !c.isFreeStacker && isLit && this.outDangerHoles.has(holeIdx);
          const holeCenterX = LAYOUT.BOARD_LEFT + (holeIdx + 0.5) * holeW;
          this.callbacks.onEnterHole?.(holeIdx, isLit, c, holeCenterX, LAYOUT.HOLE_Y + 20, isOutTriggered, duringReward);
          if (isLit && !this.allHolesActive && !duringReward && !c.isFreeStacker) {
            this.scheduleRelight(0.2);
          }
          this.world.destroyBody(c.body);
          this.coins.splice(i, 1);
        }
      }
    }
  }

}

export class PusherPhysics {
  constructor(callbacks) {
    this.callbacks = callbacks;

    // 盘面 x 为左右，y 为从背板到玩家的深度，z 为离台高度。
    // 硬币调小 10%，能动的推盘厚度 PUSHER_Z 约为硬币直径 (2 * R) 的 90%！
    this.R = BOARD_COIN_RADIUS;
    this.H = COIN_THICKNESS;
    this.PUSHER_HALF_W = (LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT) / 2;
    this.PUSHER_Z = PUSHER_THICKNESS; // 精确等于 (2 * R) * 0.9 ≈ 38.23

    // 推板前后行程同步加长 15%：缩到最里面 minY = 104，推到最外边 maxY = 175
    // 在活动区域 [0, 175] 内第一层推动盘与第二层底盘左右完全重合，推到最外边 y = 175 才开始直线向外扩展！
    this.PUSHER_MIN_Y = 104;
    this.PUSHER_MAX_Y = 175;
    // 外扩段侧挡片延伸终点：配合强化后的真实币间咬合摩擦，将推盘前出币占比重新校准至 ~22.5%（配合 ~300% 出奖率 -> 玩家总回报率 ~90%）
    this.SIDE_BAFFLE_END_Y = CABINET.deckFront - 235;
    this.pusherTime = 0;
    this.pusherY = 139.5;
    this.prevPusherY = 139.5;

    this.coins = [];
    this.fallingCoins = [];
    this.trayCoins = [];   // 掉落在下方不锈钢硬币槽中真实堆积的硬币
    this.basketCoins = []; // 从币槽收集进机前收币筐的硬币
    this.pickupCoins = []; // 玩家投币时从硬币槽取出塞入投币口的飞行动效
    this.sideLostCount = 0;

    this.intakeCoins = [];
    this.landingQueue = [];
    this.dispenserQueue = 0;
    this.dispenserTimer = 0;
    this.outletJammed = false;
    this.trayCellSize = this.R * 2;
    this.trayGridCols = Math.ceil((CABINET.trayHalfWidth * 2) / this.trayCellSize) + 2;
    this.trayGridRows = Math.ceil((CABINET.trayFront - CABINET.outletDepth) / this.trayCellSize) + 2;
    this.trayGrid = Array.from({ length: this.trayGridCols * this.trayGridRows }, () => []);

    this.trayRevision = 0;
    this.outletRevision = -1;
    this.levelRequested = false;
    this.nextLevelTime = 0;
    this.levelTrigger = (CABINET.outletHeight - CABINET.trayFloor) * 0.68;
    // Staggered sampling points span the usable tray, including its front corners.
    this.levelSites = [];
    const pitch = 2 * this.R + 1;
    for (let row = 0, y = CABINET.trayFront - this.R; y >= CABINET.outletDepth + this.R; row++, y -= pitch * Math.sqrt(3) / 2) {
      for (let x = -CABINET.trayHalfWidth + this.R + (row % 2) * pitch / 2; x <= CABINET.trayHalfWidth - this.R; x += pitch) {
        this.levelSites.push({ x, y });
      }
    }

    this.seedInitialCoins();
    this.seedInitialTrayCoins(200);
  }

  /**
   * 币槽内的币数量 === 玩家真实可用币数（每一枚币都是实体，投币从币堆顶取走，出币落入堆叠）
   */
  get trayCount() { return this.trayCoins.length; }

  _trayCell(x, y) {
    const gx = Math.max(0, Math.min(this.trayGridCols - 1, Math.floor((x + CABINET.trayHalfWidth) / this.trayCellSize)));
    const gy = Math.max(0, Math.min(this.trayGridRows - 1, Math.floor((y - CABINET.outletDepth) / this.trayCellSize)));
    return [gx, gy];
  }

  /**
   * 向币槽真实补充 count 枚实体币（带自然堆叠滑落，空间网格加速毫秒级完成）
   */
  seedInitialTrayCoins(count = 100) {
    for (let i = 0; i < count; i++) {
      this.addTrayCoin({
        x: (Math.random() * 2 - 1) * (CABINET.trayHalfWidth - this.R),
        y: CABINET.outletDepth + this.R + Math.random() * (CABINET.trayFront - CABINET.outletDepth - this.R * 2),
        rot: Math.random() * Math.PI * 2, tint: Math.random() < 0.14 ? 'silver' : 'gold',
      });
    }
  }

  trayStackHeight(x, y) {
    let height = 0;
    const lim = this.R * 2;
    const lim2 = lim * lim;
    const [gx, gy] = this._trayCell(x, y);
    const cols = this.trayGridCols;
    const rows = this.trayGridRows;
    const minX = Math.max(0, gx - 1), maxX = Math.min(cols - 1, gx + 1);
    const minY = Math.max(0, gy - 1), maxY = Math.min(rows - 1, gy + 1);
    for (let cy = minY; cy <= maxY; cy++) {
      const rowOff = cy * cols;
      for (let cx = minX; cx <= maxX; cx++) {
        const bucket = this.trayGrid[rowOff + cx];
        for (let i = bucket.length - 1; i >= 0; i--) {
          const other = bucket[i];
          if (other.z + this.H <= height) continue;
          const dx = x - other.x;
          if (dx > lim || dx < -lim) continue;
          const dy = y - other.y;
          if (dy > lim || dy < -lim) continue;
          if (dx * dx + dy * dy < lim2) {
            height = other.z + this.H;
          }
        }
      }
    }
    return height;
  }

  /**
   * 出币口正下方币堆的高度（相对槽底）。堆到出币口下沿时即堵住出币口。
   */
  outletPileHeight() {
    if (this.outletRevision !== this.trayRevision) {
      this.outletHeightCached = this.trayStackHeight(0, CABINET.outletDepth + this.R + 4);
      this.outletRevision = this.trayRevision;
    }
    return this.outletHeightCached;
  }

  outletBlocked() {
    return this.outletPileHeight() >= (CABINET.outletHeight - CABINET.trayFloor) - this.H * 2.5;
  }

  /**
   * 落到币堆上的币若比邻近落点高出 2 层以上，会像真币一样顺着斜坡滑向更低处（休止角约 25°）
   */
  settleTrayCoin(c) {
    const step = this.R * 0.9;
    const minX = -CABINET.trayHalfWidth + this.R, maxX = CABINET.trayHalfWidth - this.R;
    const minY = CABINET.outletDepth + this.R, maxY = CABINET.trayFront - this.R;
    for (let iter = 0; iter < 12; iter++) {
      const here = this.trayStackHeight(c.x, c.y);
      if (here < this.H * 1.5) break;
      let best = null, bestH = here;
      for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 4 + (iter % 2) * 0.39;
        const nx = Math.max(minX, Math.min(maxX, c.x + Math.cos(a) * step));
        const ny = Math.max(minY, Math.min(maxY, c.y + Math.sin(a) * step));
        const h = this.trayStackHeight(nx, ny);
        if (h < bestH) { bestH = h; best = [nx, ny]; }
      }
      if (!best || here - bestH < this.H * 2) break;
      c.x = best[0];
      c.y = best[1];
    }
  }

  addTrayCoin(c) {
    this.settleTrayCoin(c);
    c.z = this.trayStackHeight(c.x, c.y);
    this.indexTrayCoin(c);
    this.trayCoins.push(c);
    if (c.z + this.H >= this.levelTrigger) this.levelRequested = true;
  }

  indexTrayCoin(c) {
    const [gx, gy] = this._trayCell(c.x, c.y);
    c._cellIdx = gy * this.trayGridCols + gx;
    this.trayGrid[c._cellIdx].push(c);
    this.trayRevision++;
  }

  highestTrayCoinIndex() {
    let top = 0;
    for (let i = 1; i < this.trayCoins.length; i++) {
      if (this.trayCoins[i].z > this.trayCoins[top].z) top = i;
    }
    return top;
  }

  // Move only exposed coins, a few per pulse. Leave a genuinely full tray queued
  // until the next removal opens space, without repeatedly rescanning it.
  levelTray() {
    if (!this.levelRequested || this.pusherTime < this.nextLevelTime) return;
    this.nextLevelTime = this.pusherTime + 0.085;
    for (let n = 0; n < 3 && this.trayCount; n++) {
      const top = this.highestTrayCoinIndex();
      const c = this.trayCoins[top];
      if (c.z + this.H < this.levelTrigger) {
        this.levelRequested = false;
        break;
      }
      let low = c.z, target;
      const start = Math.floor(Math.random() * this.levelSites.length);
      for (let i = 0; i < this.levelSites.length; i++) {
        const site = this.levelSites[(start + i) % this.levelSites.length];
        const z = this.trayStackHeight(site.x, site.y);
        if (z < low) { low = z; target = site; }
        if (low === 0) break;
      }
      if (!target || c.z - low < this.H * 2) {
        this.levelRequested = false;
        break;
      }
      this._removeTrayCoinAt(top);
      c.slide = { x: c.x, y: c.y, z: c.z, start: this.pusherTime };
      Object.assign(c, target, { z: low });
      this.indexTrayCoin(c);
      this.trayCoins.push(c);
    }
  }

  _removeTrayCoinAt(index) {
    const [c] = this.trayCoins.splice(index, 1);
    if (c && c._cellIdx !== undefined) {
      const bucket = this.trayGrid[c._cellIdx];
      const bi = bucket.indexOf(c);
      if (bi >= 0) bucket.splice(bi, 1);
      this.trayRevision++;
      if (this.outletJammed) this.levelRequested = true;
    }
    return c;
  }

  /**
   * 玩家投币：从币堆最高处取走一枚实体币。币槽为空时返回 false。
   */
  takeCoinFromTray() {
    if (!this.trayCoins.length) return false;
    const c = this._removeTrayCoinAt(this.highestTrayCoinIndex());
    this.pickupCoins.push({ ...c, t: 0 });
    return true;
  }

  // ---------- 收币筐：把币槽里堆积的币一枚枚捡进筐里 ----------
  basketLayers() {
    return Math.max(1, Math.floor((CABINET.basketWall - CABINET.basketFloor - this.H) / this.H));
  }

  basketCapacity() {
    const W = CABINET.basketHalfW, back = CABINET.basketBackZ, front = CABINET.basketFrontZ;
    const pitch = this.R * 1.9;
    const cols = Math.max(1, Math.floor((W * 2 - this.R * 2) / pitch) + 1);
    const rows = Math.max(1, Math.floor((front - back - this.R * 2) / pitch) + 1);
    return cols * rows * this.basketLayers();
  }

  /** 把币槽里的币一枚枚捡进收币筐；返回本次拾取数量 */
  collectTrayToBasket(count) {
    const back = CABINET.basketBackZ, front = CABINET.basketFrontZ, W = CABINET.basketHalfW;
    const pitch = this.R * 1.9;
    const layers = this.basketLayers();
    const cols = Math.max(1, Math.floor((W * 2 - this.R * 2) / pitch) + 1);
    const rows = Math.max(1, Math.floor((front - back - this.R * 2) / pitch) + 1);
    let moved = 0;
    while (this.trayCoins.length && moved < count) {
      const slot = this.basketCoins.length;
      if (slot >= cols * rows * layers) break;
      const c = this._removeTrayCoinAt(this.highestTrayCoinIndex());
      const layer = Math.floor(slot / (cols * rows));
      const cell = slot % (cols * rows);
      const col = cell % cols, row = Math.floor(cell / cols);
      this.basketCoins.push({
        x: -W + this.R + col * pitch + (Math.random() - .5) * 6,
        y: back + this.R + row * pitch + (Math.random() - .5) * 6,
        z: CABINET.basketFloor + this.H + layer * this.H,
        rot: Math.random() * Math.PI * 2, tint: c.tint,
      });
      moved++;
    }
    // Only a highest coin was removed, so no remaining coin lost its support.
    return moved;
  }

  /** 从筐里倒出 count 枚币（供存币机数币），返回实际倒出的币 */
  takeFromBasket(count) {
    return this.basketCoins.splice(Math.max(0, this.basketCoins.length - count), count);
  }

  /** 币堆高度达到限高即判堵塞（带滞回，恢复需要多留出 2.5 枚币的空间） */
  outletJammedNow() {
    const limit = (CABINET.outletHeight - CABINET.trayFloor) - this.H * 2.5;
    const pile = this.outletPileHeight();
    return this.outletJammed ? pile >= limit - this.H * 2.5 : pile >= limit;
  }

  /**
   * 两侧镀铬不锈钢侧翼护栏内沿半宽（还原真机图二）：
   * - 在推动盘活动区域 (y <= PUSHER_MAX_Y) 内，与推动盘半宽 PUSHER_HALF_W 完全重合！
   * - 超过推到最外边位置 (y > PUSHER_MAX_Y) 后，纯直线向左右两侧斜向扩展至最前端！
   */
  railHalfWidth(y) {
    if (y <= this.PUSHER_MAX_Y) return this.PUSHER_HALF_W;
    const t = Math.min(1, (y - this.PUSHER_MAX_Y) / (CABINET.deckFront - this.PUSHER_MAX_Y));
    return this.PUSHER_HALF_W + t * (300 - this.PUSHER_HALF_W);
  }

  /**
   * 第二层底盘物理支撑半宽：
   * - 活动区域内与第一层重合；
   * - 外扩段延伸到镀铬悬挑护栏下方暗缝处 (+3.5)，硬币被横向挤进镀铬护栏底下暗缝即滑入机器内部回收（不外露侧洞）！
   */
  fanHalfWidth(y) {
    if (y <= this.PUSHER_MAX_Y) return this.PUSHER_HALF_W;
    return this.railHalfWidth(y) + 3.5;
  }

  /**
   * 机箱内部壁障半宽：活动区域内紧贴重合直壁，外扩段留出护台下方充足的隐藏回收暗槽空间
   */
  outerWallHalfWidth(y) {
    if (y <= this.PUSHER_MAX_Y) return this.PUSHER_HALF_W;
    return this.railHalfWidth(y) + 34;
  }

  /**
   * 开局预铺满盘厚重双层金币海（匹配真机图二宽阔盘面比例，含自然二层叠币）
   */
  seedInitialCoins() {
    this.coins = [];
    const R = this.R;

    // 1. 上层宽幅长方形推盘（适配加长 15% 后的行程）
    for (let row = 0; row < 4; row++) {
      const y = R + row * R * 1.48;
      const usableHalfW = this.PUSHER_HALF_W - R - 5;
      const cols = Math.floor(usableHalfW / R) + 1;
      for (let c = 0; c < cols; c++) {
        const base = -usableHalfW + (c / (cols - 1)) * (usableHalfW * 2);
        const stagger = (row % 2 === 0 ? -5 : 5) + (Math.random() - 0.5) * 6;
        const x = Math.max(-usableHalfW, Math.min(usableHalfW, base + stagger));
        this.coins.push(this.makeCoin(x, y + (Math.random() - 0.5) * 5, this.PUSHER_Z, null, true));
      }
    }
    // 上层推盘随机叠 14 枚二层币
    for (let i = 0; i < 14; i++) {
      const x = (Math.random() - 0.5) * (this.PUSHER_HALF_W * 1.65);
      const y = 26 + Math.random() * 98;
      this.coins.push(this.makeCoin(x, y, this.PUSHER_Z + this.H + 0.5, null, true));
    }

    // 2. 下层底盘从推板前立面外侧铺到加长 15% 后的前缘。
    for (let y = 164; y < CABINET.deckFront - R; y += R * 1.5) {
      const hw = this.railHalfWidth(y) - R * 0.92;
      const cols = Math.floor(hw / R);
      for (let c = 0; c < cols; c++) {
        const x = -hw + 8 + c * ((hw * 2 - 16) / Math.max(1, cols - 1)) + (Math.random() - 0.5) * 6;
        this.coins.push(this.makeCoin(x, y + (Math.random() - 0.5) * 5, 0));
      }
    }
    // 下层盘面随机叠放 24 枚二层/三层硬币
    for (let i = 0; i < 24; i++) {
      const y = 162 + Math.random() * (CABINET.deckFront - R - 162);
      const hw = this.railHalfWidth(y) * 0.82;
      const x = (Math.random() - 0.5) * hw * 2;
      this.coins.push(this.makeCoin(x, y, this.H + (i % 6 === 0 ? this.H : 0) + 0.5));
    }

    // 初始物理沉降与碰撞松弛，让叠层硬币自然贴合出真实的斜搭倾角
    for (let step = 0; step < 90; step++) {
      this.stepPhysics(0.016, 0);
    }
  }

  makeCoin(x, y, z, tint = null, onUpperDeck = false) {
    return {
      x,
      y,
      z,
      vx: 0,
      vy: 0,
      vz: 0,
      rot: Math.random() * Math.PI * 2,
      tiltX: 0,
      tiltY: 0,
      onUpperDeck,
      tint: tint || (Math.random() < 0.14 ? 'silver' : 'gold'),
    };
  }

  // 钉板与推盘共用横向世界尺度。
  dropCoinFromTop(canvasX, tint = 'gold', lateralSpeed = 0) {
    this.landingQueue.push({ x: canvasX-LAYOUT.W/2, tint, lateralSpeed });
    this.releaseLandings();
  }

  releaseLandings() {
    const z = CABINET.boardTop - LAYOUT.HOLE_Y - LAYOUT.HOLE_H;
    // The entry slot can contain only one upright disc per diameter. Other lanes may still discharge.
    for (let i = 0; i < this.landingQueue.length;) {
      const { x, tint, lateralSpeed } = this.landingQueue[i];
      if (this.coins.some(c => Math.hypot(c.x-x,c.y-this.R) < 2*this.R && c.z+this.H > z-this.R)) {
        i++;
        continue;
      }
      this.landingQueue.splice(i,1);
      const c = this.makeCoin(x,this.R,z,tint,true);
      c.entryHeight = z;
      c.vz = -245;
      // 降低落盘水平初速，让新落硬币稳稳落在上层推盘上随推盘推动，不再像冰球一样直接滑落到下层！
      c.vx = Math.max(-44,Math.min(44,lateralSpeed * 0.38));
      c.vy = 52;
      this.coins.push(c);
      audio.playCoinClink?.();
    }
  }

  triggerDropOut(idx, mode) {
    const c = this.coins[idx];
    c.removed = true;
    this.coins.splice(idx, 1);

    if (mode === 'front') {
      // 盘缘后的落币井留在玻璃内，硬币经过机内感应器才触发返币。
      c.y = Math.min(c.y, CABINET.glassFoot - this.R);
      c.vz = Math.min(c.vz, -60);
      this.intakeCoins.push(c);
    } else {
      // 滑入左右镀铬侧翼护台底下的隐藏暗缝：被机器内部回收，不进入硬币槛，不返还给玩家！
      this.sideLostCount++;
      this.callbacks.onCoinLostSide?.(1);
    }
  }

  /**
   * 判断硬币当前位置的台面高度：上层长方推板顶面 / 下层扇形盘面 / 悬空（-Infinity）
   */
  floorAt(c) {
    if (c.onUpperDeck && c.y <= this.pusherY) return this.PUSHER_Z;
    if (c.y <= CABINET.deckFront && Math.abs(c.x) <= this.fanHalfWidth(c.y)) {
      return 0;
    }
    return -Infinity;
  }

  /**
   * 基于位置约束（PBD）的真实 3D 圆柱硬币物理：
   * - 重力 + 台面/硬币摩擦（静止时会稳稳停住，被推时才移动）
   * - 圆柱体碰撞按「最小穿透轴」分离：水平挤开 或 竖直叠起（自然形成叠币/骑爬）
   * - 叠在别的硬币上若重心超出支撑范围，会真实地滑落下来（不会悬空卡死）
   */
  stepPhysics(dt, pusherDy, iterCount = 6) {
    const R = this.R;
    const H = this.H;
    const coins = this.coins;
    const n = coins.length;
    const G = 1400;
    const dropG = 2650;
    const pusherV = dt > 0 ? pusherDy / dt : 0;
    const hw = this.PUSHER_HALF_W;

    // 1. 预测阶段：摩擦 + 加快竖直重力 + 积分
    for (let i = 0; i < n; i++) {
      const c = coins[i];
      c.pz = c.z;

      const carrier = c.carrier && !c.carrier.removed ? c.carrier : null;
      if (c.grounded || carrier) {
        const surfaceX = carrier ? carrier.vx : 0;
        const surfaceY = carrier ? carrier.vy : (c.grounded === 'pusher' ? pusherV : 0);
        const slipX = surfaceX-c.vx, slipY = surfaceY-c.vy;
        const slip = Math.hypot(slipX,slipY);
        // 真实材质分区摩擦：
        // - 币叠币 (carrier) 金属齿边咬合摩擦大 (0.42)，新落币和叠币稳稳咬合不打滑；
        // - 上层推盘顶面 (pusher) 摩擦大 (0.45)，稳稳托住上层币随推盘同步前后移动；
        // - 下层镜面不锈钢底盘 (deck) 保持适中光滑 (0.34)，保证推板向前传力顺畅、不叠死山且维持校准返币率！
        const friction = carrier ? 0.42 : (c.grounded === 'pusher' ? 0.45 : 0.34);
        if (slip > 0) {
          const fraction = Math.min(1, friction*G*dt/slip);
          c.vx += slipX*fraction;
          c.vy += slipY*fraction;
        }
      }

      c.vz -= dropG * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;
      c.predictedX = c.x;
      c.predictedY = c.y;
    }

    // 2. 约束迭代，位置修正后更新沿盘面深度的排序。
    const minD = R * 2;
    const minD2 = minD * minD;
    for (let iter = 0; iter < iterCount; iter++) {
      // 2a. 台面、墙壁、推板前立面
      for (let i = 0; i < n; i++) {
        const c = coins[i];

        const f = this.floorAt(c);
        if (f > -Infinity && c.z < f) c.z = f;

        // 后方出币背墙：推板缩回时挡住硬币 -> 把前排刮下去
        if (c.y < R * 0.9) c.y = R * 0.9;

        // 上层推板两侧护栏
        if (c.onUpperDeck && c.y < this.pusherY + 2) {
          const lim = hw - R * 0.9;
          if (c.x < -lim) c.x = -lim;
          if (c.x > lim) c.x = lim;
        }

        // 两侧边界：活动区域内紧贴重合镀铬立壁；外扩段前部加装电玩城同款隐藏侧挡片 (y <= SIDE_BAFFLE_END_Y)，
        // 将推盘前出币占比校准至 ~22.5%（配合 ~300% 综合出奖率，使玩家总回报率 出币÷投币 ≈ 90%）！
        if (c.y <= this.PUSHER_MAX_Y) {
          const limWall = hw - R * 0.9;
          if (c.x < -limWall) c.x = -limWall;
          if (c.x > limWall) c.x = limWall;
        } else if (c.y <= this.SIDE_BAFFLE_END_Y) {
          const limBaffle = this.railHalfWidth(c.y) - R * 0.72;
          if (c.x < -limBaffle) c.x = -limBaffle;
          if (c.x > limBaffle) c.x = limBaffle;
        } else {
          const ow = this.outerWallHalfWidth(c.y);
          if (c.x < -ow) c.x = -ow;
          if (c.x > ow) c.x = ow;
        }

        // 推板前立面推动所有已落入下层的硬币（含下层叠币），绝不穿入推板底下
        const overlap = this.pusherY + R - c.y;
        if (!c.onUpperDeck && c.z < this.PUSHER_Z && Math.abs(c.x) < hw + R * 0.55 && overlap > 0) {
          c.y += Math.min(overlap, 2.5);
        }
      }

      // 2b. 硬币两两圆柱碰撞（带 y 轴排序剪枝）
      coins.sort((a, b) => a.y - b.y);
      for (let i = 0; i < n; i++) {
        const a = coins[i];
        for (let j = i + 1; j < n; j++) {
          const b = coins[j];
          const dy = b.y - a.y;
          if (dy > minD + 8) break;
          if (dy < -minD) continue;
          const dx = b.x - a.x;
          if (dx > minD || dx < -minD) continue;
          const d2 = dx * dx + dy * dy;
          if (d2 >= minD2) continue;
          const dz = b.z - a.z;
          const adz = dz < 0 ? -dz : dz;
          if (adz >= H) continue;

          const d = Math.sqrt(d2) || 0.0001;
          const penH = minD - d;
          const penV = H - adz;

          if (penV < penH) {
            // 竖直分离：上面那枚叠到下面那枚上（落币叠压 / 强挤压骑爬）
            let upper;
            if (adz > 0.05) upper = dz > 0 ? b : a;
            else upper = a.y < b.y ? a : b;
            upper.z += penV;
          } else {
            // 水平分离：同层硬币相互挤开传力
            const nx = dx / d;
            const ny = dy / d;
            const half = Math.min(1.25, penH * 0.5);
            a.x -= nx * half;
            a.y -= ny * half;
            b.x += nx * half;
            b.y += ny * half;
          }
        }
      }
    }

    // Sweep downward against the settled tops, in their previous vertical order.
    // A tall pile can transmit support through every layer in the same substep.
    coins.sort((a,b) => a.pz-b.pz || a.z-b.z);
    const columns = new Map();
    const contactRadius2 = (minD-.18)**2;
    for (const c of coins) {
      const gx = Math.floor(c.x/minD), gy = Math.floor(c.y/minD);
      let support = this.floorAt(c);
      for (let ix=gx-1; ix<=gx+1; ix++) {
        for (let iy=gy-1; iy<=gy+1; iy++) {
          const occupants = columns.get(ix+iy*1024);
          if (!occupants) continue;
          for (const b of occupants) {
            if ((c.x-b.x)**2+(c.y-b.y)**2 < contactRadius2) support = Math.max(support,b.z+H);
          }
        }
      }
      c.z = Math.max(c.z,support);
      c.clearance = c.z-support;
      const key = gx+gy*1024;
      if (!columns.has(key)) columns.set(key,[]);
      columns.get(key).push(c);
    }

    // Rebuild support and friction contacts after the final separation.
    coins.sort((a, b) => a.y - b.y);
    let supportStart = 0;
    for (let i = 0; i < n; i++) {
      const c = coins[i];
      if (c.y > this.pusherY) c.onUpperDeck = false;
      const f = this.floorAt(c);
      c.carrier = null;
      c.grounded = null;

      if (f > -Infinity && c.z <= f + 0.35) {
        c.grounded = f > 0 ? 'pusher' : 'deck';
        c.tiltX *= 0.7;
        c.tiltY *= 0.7;
        continue;
      }

      // 查找下方支撑硬币
      let sx = 0;
      let sy = 0;
      let cnt = 0;
      let best = null;
      let bestTop = -Infinity;
      while (supportStart < n && coins[supportStart].y <= c.y - minD) supportStart++;
      for (let j = supportStart; j < n && coins[j].y < c.y + minD; j++) {
        if (j === i) continue;
        const b = coins[j];
        const gap = c.z - (b.z + H);
        if (gap > 0.6 || gap < -1.2) continue;
        const dx = c.x - b.x;
        const dy = c.y - b.y;
        if (dx * dx + dy * dy >= minD2) continue;
        sx += b.x;
        sy += b.y;
        cnt++;
        if (b.z > bestTop) {
          bestTop = b.z;
          best = b;
        }
      }

      if (cnt > 0) {
        c.carrier = best;
        const ox = c.x - sx / cnt;
        const oy = c.y - sy / cnt;
        const od = Math.hypot(ox, oy);
        // 单点支撑且重心偏出时自然滑落，兼顾叠币稳重感与正常推币塌落流动性
        const limit = cnt === 1 ? R * 0.58 : R * 1.15;
        if (od > limit) {
          c.vx += (ox / od) * 92 * dt;
          c.vy += (oy / od) * 92 * dt;
          c.carrier = null;
        }
      }
    }

    // 4. 由位置变化反推速度（PBD），并抑制修正带来的弹飞
    const invDt = dt > 0 ? 1 / dt : 0;
    for (let i = 0; i < n; i++) {
      const c = coins[i];
      // 位置修正不是物理冲量。只用少量修正速度传递挤压，避免堆币瞬间飞散。
      const correctionLimit = 45;
      c.vx += Math.max(-correctionLimit, Math.min(correctionLimit, (c.x - c.predictedX) * invDt));
      c.vy += Math.max(-correctionLimit, Math.min(correctionLimit, (c.y - c.predictedY) * invDt));
      c.vz = (c.z - c.pz) * invDt;
      const vmax = 260;
      if (c.vx > vmax) c.vx = vmax;
      if (c.vx < -vmax) c.vx = -vmax;
      if (c.vy > vmax) c.vy = vmax;
      if (c.vy < -vmax) c.vy = -vmax;
      if (c.grounded || c.carrier) {
        if (c.entryHeight > 0) {
          // 落盘触底瞬间的金属非弹性碰撞吸能，防止硬币触地后继续向前滑行掉出上层推盘
          c.vx *= 0.32;
          c.vy *= 0.32;
        }
        c.entryHeight = 0;
        if (c.vz > 0) c.vz = 0;
        if (c.vz < -5) c.vz = 0;
      } else if (c.vz > 25) {
        c.vz = 25;
      }
    }
  }

  update(dt, compact = false) {
    this.releaseLandings();
    // 1. 长方形推板前后平滑往复运动（最里端保留约 3 行硬币）
    this.pusherTime += dt;
    this.prevPusherY = this.pusherY;
    const mid = (this.PUSHER_MIN_Y + this.PUSHER_MAX_Y) * 0.5;
    const amp = (this.PUSHER_MAX_Y - this.PUSHER_MIN_Y) * 0.5;
    const targetY = mid + Math.sin(this.pusherTime * 1.1) * amp;
    const pusherDeltaY = targetY - this.prevPusherY;

    // 2. 分子步执行三维叠币物理（移动端与云端采用 2×4 轻量约束；爆大奖极端堆币 >360 枚时自适应切至 1×5 防单步雪崩）
    const heavyPile = compact && this.coins.length > 360;
    const sub = heavyPile ? 1 : 2;
    const iters = heavyPile ? 5 : (compact ? 4 : 6);
    for (let s = 0; s < sub; s++) {
      this.pusherY = this.prevPusherY + pusherDeltaY * (s + 1) / sub;
      this.stepPhysics(dt / sub, pusherDeltaY / sub, iters);
    }

    // 正面落入回收井，侧面落币由机内回收。
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i];
      if (c.z < -8) {
        const sideEdge = this.fanHalfWidth(c.y);
        if (c.y >= CABINET.deckFront - 4 && Math.abs(c.x) <= sideEdge + 8) {
          this.triggerDropOut(i, 'front');
        } else {
          this.triggerDropOut(i, 'side');
        }
      }
    }

    for (let i = this.intakeCoins.length - 1; i >= 0; i--) {
      const c = this.intakeCoins[i];
      c.vz -= 2350 * dt;
      c.z += c.vz * dt;
      c.y = Math.min(CABINET.glassFoot - this.R, c.y + 56 * dt);
      c.tiltX += 4 * dt;
      if (c.z > CABINET.intakeSensorHeight) continue;
      this.intakeCoins.splice(i, 1);
      if (this.dispenserQueue === 0) this.dispenserTimer = Math.max(this.dispenserTimer, 0.22);
      this.dispenserQueue++;
    }

    this.dispenserTimer = Math.max(0, this.dispenserTimer - dt);
    // 币槽里的币堆到出币口时，出币口被真实币堆堵住：币留在机内排队，直到玩家取走一些币腾出空间
    this.levelTray();
    const jammed = this.outletJammedNow();
    if (jammed !== this.outletJammed) {
      this.outletJammed = jammed;
      this.callbacks.onOutletJam?.(jammed);
    }
    if (this.dispenserQueue > 0 && this.dispenserTimer === 0 && !jammed) {
      this.dispenserQueue--;
      this.dispenserTimer = 0.10;
      const depth = CABINET.trayFront - CABINET.outletDepth - 2 * this.R;
      const riseSpeed = 45 + Math.random() * 65;
      const airTime = (riseSpeed + Math.sqrt(riseSpeed ** 2 + 2 * 2350 *
        (CABINET.outletHeight - CABINET.trayFloor - this.H / 2))) / 2350;
      this.fallingCoins.push({
        x: (Math.random() - 0.5) * 16,
        y: CABINET.outletDepth + this.R,
        z: CABINET.outletHeight,
        vx: (Math.random() * 2 - 1) * (CABINET.trayHalfWidth - this.R) * 0.83 / airTime,
        vy: depth * (0.30 + Math.random() * 0.62) / airTime,
        vz: riseSpeed,
        tiltX: 0,
        tiltY: 0,
        rot: Math.random() * Math.PI * 2,
        tint: Math.random() < 0.14 ? 'silver' : 'gold',
      });
      audio.playCoinClink?.();
    }

    // 5. 更新出币口落下中的代币 -> 落在币堆顶部后顺坡滑落堆叠（币数 = 玩家真实币数）
    for (let i = this.fallingCoins.length - 1; i >= 0; i--) {
      const f = this.fallingCoins[i];
      f.vz -= 2350 * dt;
      f.z += f.vz * dt;
      f.y += f.vy * dt;
      f.x += f.vx * dt;
      if (f.y > CABINET.trayFront - this.R) {
        f.y = CABINET.trayFront - this.R;
        f.vy = -Math.abs(f.vy) * 0.35;
      } else if (f.y < CABINET.outletDepth + this.R) {
        f.y = CABINET.outletDepth + this.R;
        f.vy = Math.abs(f.vy) * 0.35;
      }
      if (f.x > CABINET.trayHalfWidth - this.R) {
        f.x = CABINET.trayHalfWidth - this.R;
        f.vx = -Math.abs(f.vx) * 0.4;
      } else if (f.x < -CABINET.trayHalfWidth + this.R) {
        f.x = -CABINET.trayHalfWidth + this.R;
        f.vx = Math.abs(f.vx) * 0.4;
      }
      const drop = CABINET.outletHeight - f.z;
      f.tiltX = Math.sin(Math.min(1, Math.max(0, drop / (CABINET.outletHeight - CABINET.trayFloor))) * Math.PI) * .55;
      const x = Math.max(-CABINET.trayHalfWidth + this.R, Math.min(CABINET.trayHalfWidth - this.R, f.x));
      const y = Math.max(CABINET.outletDepth + this.R, Math.min(CABINET.trayFront - this.R, f.y));
      if (f.z <= CABINET.trayFloor + this.trayStackHeight(x,y) + this.H/2) {
        this.addTrayCoin({ x, y, tint: f.tint, rot: f.rot });
        audio.playCoinCollected();
        this.callbacks.onCoinCollected?.(1);
        this.fallingCoins.splice(i, 1);
      }
    }

    // 6. 更新从硬币槛取币投币的飞入残影动画
    for (let i = this.pickupCoins.length - 1; i >= 0; i--) {
      const p = this.pickupCoins[i];
      p.t += dt * 4.5;
      if (p.t >= 1) this.pickupCoins.splice(i, 1);
    }
  }

}
