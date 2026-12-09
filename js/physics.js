import { RigidDeck, prepareDeckPhysics } from './rigid-deck.js';
import { deckSeed } from './deck-seed.js';
import {
  CABINET,
  LAYOUT,
  SYMBOLS,
  BOARD_COIN_RADIUS,
  COIN_THICKNESS,
  PUSHER_THICKNESS,
  SPIN_OPENING_RADIUS,
  FOOD_BOARD_BARS, FOOD_HOLE_DIVIDER_TOP,
  GUIDE_RAILS, RAIL_RADIUS, WIPER_RADIUS, WIPER_HUB_RADIUS, WIPER_PIVOT_OFFSET,
} from './config.js';
import { audio } from './audio.js';
import { FOOD_HOLE_COUNT, FOOD_OUTLET } from './food-wheel.js';


import { World, Vec2, Circle, Box, Polygon } from '../vendor/planck-1.4.2/planck.mjs';

// Online browsers receive authoritative poses and never load the WASM solver.
if (typeof location === 'undefined') await prepareDeckPhysics();

// Cabinet coordinates are in model units, Planck integrates in metres (positive Y down the board).
const BOARD_SCALE = 30;
export const OUT_WARNING_SECONDS = 1.5;
// 出币间隔沿用连续奖励的校准档位，单道轨道同时承接玩家投币。
const PAYOUT_INTERVAL = 0.07 / (0.72 * 0.9 * 0.85);
const PUSHER_STROKE = 71 * 1.1;
// Travel and linear speed both changed, so the cycle scales by their ratio.
const PUSHER_CYCLE = 3.7 * 1.1 / 1.2;
const PUSHER_RATE = 2 * Math.PI / PUSHER_CYCLE;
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
  constructor(effects, callbacks, foodBoard = false) {
    this.effects = effects;
    this.callbacks = callbacks;
    this.foodBoard = foodBoard;
    this.wiperLength = foodBoard ? LAYOUT.WIPER_LEN * 1.8 : LAYOUT.WIPER_LEN;
    this.holeCount = foodBoard ? FOOD_HOLE_COUNT : SYMBOLS.length;

    this.feedQueue = [];
    this.nextCoinId = 0;
    this.lastFeedWasReward = false;
    this.coins = [];
    this.pegs = [];
    this.bumpers = [];
    this.bars = foodBoard ? FOOD_BOARD_BARS : [];
    this.pendingPegScatters = [];
    if (!foodBoard) this.buildPegsAndBumpers();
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
    // 每个实际亮起的图案独立抽取 OUT。
    this.litSlots = [0, 0];
    this.litHoles = new Set();
    this.outRound = 0;
    this.outWarmup = 0;
    this.outPaused = false;
    this.outDangerHoles = new Set();
    this.currentOutSymbols = [];
    this.holeFlash = new Array(this.holeCount).fill(0);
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
   * 重合时灯只亮一次，因此只抽取一次 OUT。
   */
  rollTwoLitHoles() {
    this.setLitPair(Math.floor(Math.random() * this.holeCount), Math.floor(Math.random() * this.holeCount));
  }

  setLitPair(a, b, forcedOut = null) {
    this.relightTimer = 0;
    this.litSlots = [a,b];
    this.litHoles = new Set(this.litSlots);
    this.currentOutSymbols = forcedOut === null
      ? [...this.litHoles].filter(() => Math.random() < .15)
      : [forcedOut];
    this.outDangerHoles = new Set(this.currentOutSymbols);
    this.outRound++;
    this.outWarmup = this.currentOutSymbols.length ? OUT_WARNING_SECONDS : 0;

  }

  get outPhase() {
    if (!this.currentOutSymbols.length) return 'off';
    if (this.outPaused) return 'paused';
    return this.outWarmup > 0 ? 'warning' : 'armed';
  }

  canTriggerOut(coin, hole) {
    return !coin.isFreeStacker && !coin.isRewardCoin && this.outPhase === 'armed' &&
      coin.outRound === this.outRound && this.outDangerHoles.has(hole);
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
   * 调试辅助：指定某个图案亮起 OUT 预警（立即放入右侧 OUT 框验证）
   */
  triggerDebugOutWarning(symIdx = 0) {
    this.setLitPair(symIdx, Math.floor(Math.random()*this.holeCount), symIdx);
  }

  /**
   * 投币 / 吐奖币：统一从右上角「出币口」出来，沿右侧斜向轨道滚到中间漏斗口，再进入下方双雨刷通道！
   * @param {'normal'|'reward'|'stacker'|'food'|'food-free'|boolean} mode
   */
  spawnCoin(mode = 'normal', playId = null) {
    const coinType = mode === true ? 'stacker' : (mode === false ? 'normal' : mode);
    if (coinType === 'reward') this.queuePayout(1);
    else {
      const entry = { mode: coinType, playId,
        outRound: coinType === 'normal' && this.outPhase === 'armed' ? this.outRound : null };
      if (coinType === 'stacker') this.feedQueue.unshift(entry);
      else this.feedQueue.push(entry);
    }
  }

  buildBoardWorld() {
    // 大幅提升竖直钉板重力加速度（680 -> 2150），配合抛光镀铬钉低摩擦，还原金属硬币干脆利落的急速坠落感！
    this.world = new World(boardPoint(0, 2150));
    const frame = this.world.createBody();
    if (!this.foodBoard) {
      for (const [x1,y1,x2,y2] of GUIDE_RAILS) solidSegment(frame,x1,y1,x2,y2,RAIL_RADIUS);
    }
    for (const wallX of [LAYOUT.BOARD_LEFT-5,LAYOUT.BOARD_RIGHT+5]) {
      frame.createFixture(Box(5/BOARD_SCALE,460/BOARD_SCALE,boardPoint(wallX,340),0));
    }
    frame.createFixture(Box(10,3/BOARD_SCALE,boardPoint(LAYOUT.W/2,-30),0));
    for (const p of this.pegs) {
      const fixture = frame.createFixture(Circle(boardPoint(p.x,p.y),p.r/BOARD_SCALE), { friction: 0.04, restitution: 0.18 });
      fixture.setUserData(p);
    }
    for (const bumper of this.bumpers) frame.createFixture(Polygon(bumper.pts.map(p=>boardPoint(p.x,p.y))));
    for (const {x,top,bottom,radius} of this.bars) solidSegment(frame,x,top,x,bottom,radius);
    if (this.foodBoard) {
      const holeW = (LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT) / this.holeCount;
      const bottom = LAYOUT.HOLE_Y + LAYOUT.HOLE_H;
      for (let i = 1; i < this.holeCount; i++) {
        const x = LAYOUT.BOARD_LEFT + i * holeW;
        frame.createFixture(Box(2/BOARD_SCALE, (bottom-FOOD_HOLE_DIVIDER_TOP)/(2*BOARD_SCALE),
          boardPoint(x,(bottom+FOOD_HOLE_DIVIDER_TOP)/2),0));
      }
    }
    this.arms = [-WIPER_PIVOT_OFFSET,WIPER_PIVOT_OFFSET].map(offset => {
      const arm = this.world.createKinematicBody(boardPoint(LAYOUT.W/2+offset,LAYOUT.WIPER_PIVOT_Y));
      solidSegment(arm,0,0,0,this.wiperLength,WIPER_RADIUS);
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

  feedCoin() {
    const payoutDue = this.payoutQueue > 0 && this.payoutTimer >= PAYOUT_INTERVAL;
    const nextPlayer = this.feedQueue[0];
    if (!payoutDue && !nextPlayer) return;
    // Share the rail when both sources are ready. A due payout gets the next
    // opening after a player coin, and a free stacker coin keeps its priority.
    const isRewardCoin = payoutDue &&
      (!nextPlayer || (!this.lastFeedWasReward && nextPlayer.mode !== 'stacker'));
    if (this.foodBoard) {
      this.feedFoodBall(isRewardCoin);
      return;
    }
    const r = BOARD_COIN_RADIUS;
    const [x1,y1,x2,y2] = GUIDE_RAILS[1];
    const x = Math.min(LAYOUT.COIN_EXIT_X, LAYOUT.BOARD_RIGHT-r-2);
    const slope = (y2-y1)/(x2-x1);
    const y = y1+(x-x1)*slope - (r+RAIL_RADIUS+.6)*Math.hypot(1,slope);
    // Let a stalled guide drain before the rail compresses into a multi-coin arch.
    // Coins already on the pegboard do not limit the payout cadence.
    const beforeGuideExit = LAYOUT.WIPER_PIVOT_Y + LAYOUT.WIPER_LEN + r;
    const inGuideLimit = isRewardCoin ? 5 : 3;
    let inGuide = 0;
    for (const c of this.coins) {
      if (Math.hypot(c.x - x, c.y - y) < 2 * r + 0.5) return;
      const nearMouth = Math.abs(c.x - LAYOUT.W / 2) < WIPER_PIVOT_OFFSET + LAYOUT.WIPER_LEN + r;
      if (c.y < beforeGuideExit && (c.inRewardGuide || !isRewardCoin || nearMouth) && ++inGuide >= inGuideLimit) return;
    }
    const entry = isRewardCoin ? null : this.feedQueue.shift();
    this.lastFeedWasReward = isRewardCoin;
    const vx = -(isRewardCoin ? 403 : 390) + (Math.random() - 0.5) * 32;
    const spinJitter = (Math.random() - 0.5) * 14;
    // 每枚硬币携带真实的通道横向游隙、出射微偏角与初速微差，避免固定雨刷时 100% 机械落入同一固定洞口
    const coinObj = {
      x, y, rot: 0, r, id: this.nextCoinId++, outRound: entry?.outRound ?? null,
      progressY: y, stallTime: 0, unjamCount: 0,
      hitSpin: false, isFreeStacker: entry?.mode === 'stacker', isRewardCoin, playId: entry?.playId,
      foodBall:entry?.mode==='food' || entry?.mode==='food-free',
      foodBonus:entry?.mode==='food-free',
      guideOffset: (Math.random() - 0.5) * 26,
      angleJitter: (Math.random() - 0.5) * 0.24,
      speedJitter: 480 + Math.random() * 95,
      scatterCooldown: 0,
      inRewardGuide: this.payoutQueue > 0,
    };
    this.addCoinBody(coinObj, boardPoint(x, y), boardPoint(vx, vx * slope), vx / r + spinJitter);
    this.finishFeed(isRewardCoin);
  }

  feedFoodBall(isRewardCoin) {
    const r = BOARD_COIN_RADIUS;
    const y = LAYOUT.WIPER_PIVOT_Y - 50;
    if (this.coins.some(coin => coin.y < y + 2 * r)) return;
    const x = LAYOUT.W / 2;
    const entry = isRewardCoin ? null : this.feedQueue.shift();
    this.lastFeedWasReward = isRewardCoin;
    this.addCoinBody({
      x,y,r,rot:0,id:this.nextCoinId++,playId:entry?.playId,isRewardCoin,
      foodBall:entry?.mode==='food' || entry?.mode==='food-free',
      foodBonus:entry?.mode==='food-free',
      isFreeStacker:entry?.mode==='stacker',
      progressY:y,stallTime:0,unjamCount:0,scatterCooldown:0,
      guideOffset:(Math.random() - .5) * 26,
      angleJitter:(Math.random() - .5) * .24,
      speedJitter:480 + Math.random() * 95,
    },boardPoint(x,y),boardPoint(0,85),0);
    this.finishFeed(isRewardCoin);
  }

  finishFeed(isRewardCoin) {
    if (isRewardCoin) {
      this.payoutQueue--;
      this.payoutTimer = Math.max(0,this.payoutTimer-PAYOUT_INTERVAL);
      audio.playPayoutEject();
    } else audio.playDrop();
  }

  addCoinBody(coin, position, linearVelocity, angularVelocity, gravityScale = 1) {
    const body = this.world.createDynamicBody({
      position, linearVelocity, angularVelocity, gravityScale, angle: -coin.rot,
      bullet: true, allowSleep: false,
    });
    body.createFixture(Circle(coin.r / BOARD_SCALE), { density: 1, friction: .08, restitution: .14 });
    coin.body = body;
    body.setUserData(coin);
    this.coins.push(coin);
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
      if (coin.isRewardCoin) coin.body.setGravityScale(1.45);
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
    for (let i = 0; i < this.holeFlash.length; i++) {
      if (this.holeFlash[i] > 0) this.holeFlash[i] = Math.max(0, this.holeFlash[i] - dt * 2.8);
    }
    if (isRewardActive && !this.outPaused && this.currentOutSymbols.length) {
      this.outRound++;
      this.outWarmup = OUT_WARNING_SECONDS;
    }
    this.outPaused = isRewardActive;
    if (!this.outPaused) this.outWarmup = Math.max(0, this.outWarmup - dt);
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
      this.feedCoin();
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
        if (coin.inRewardGuide) {
          this.driveRewardGuide(coin, angle);
          continue;
        }
        if (coin.isRewardCoin) {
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
        const inGuide = dy >= 0 && along < this.wiperLength && Math.abs(across) < WIPER_PIVOT_OFFSET*cos;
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
      if (this.arms.length) this.wiperAngle = -this.arms[0].getAngle();
      for (let i = this.coins.length-1; i >= 0; i--) {
        const c = this.coins[i];
        if (c.scatterCooldown > 0) c.scatterCooldown = Math.max(0, c.scatterCooldown - sdt);
        const previousX = c.x, previousY = c.y;
        const p = c.body.getPosition();
        c.x = p.x*BOARD_SCALE;
        c.y = p.y*BOARD_SCALE;
        c.rot = -c.body.getAngle();
        const velocity = c.body.getLinearVelocity();
        c.vx = velocity.x*BOARD_SCALE;
        c.vy = velocity.y*BOARD_SCALE;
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
        if (!this.foodBoard && !c.hitSpin && !c.foodBall && !c.isFreeStacker && !c.isRewardCoin && !isRewardActive &&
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
            this.callbacks.onBonusSpin?.(c);
          }
        }

        // 8 个图案洞感应：奖励时图案不加 1，且正常命中 +1 后熄灭等待 0.2 秒再亮下一组图案！
        const sensorY = LAYOUT.HOLE_Y + LAYOUT.HOLE_H - 3;
        if (c.y >= sensorY) {
          const boardW = LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT;
          const holeW = boardW / this.holeCount;
          const crossX = this.foodBoard && previousY < sensorY
            ? previousX + (c.x-previousX) * (sensorY-previousY) / (c.y-previousY)
            : c.x;
          let holeIdx = Math.floor((crossX - LAYOUT.BOARD_LEFT) / holeW);
          holeIdx = Math.max(0, Math.min(this.holeCount - 1, holeIdx));

          const duringReward = isRewardActive || c.isRewardCoin;
          const isLit = c.foodBall || this.allHolesActive || (!duringReward && this.relightTimer <= 0 && this.litHoles.has(holeIdx));
          if (isLit) this.holeFlash[holeIdx] = 1;

          const isOutTriggered = !c.foodBall && !this.allHolesActive && !duringReward && isLit && this.canTriggerOut(c,holeIdx);
          const holeCenterX = LAYOUT.BOARD_LEFT + (holeIdx + 0.5) * holeW;
          this.callbacks.onEnterHole?.(holeIdx, isLit, c, holeCenterX, LAYOUT.HOLE_Y + 20, isOutTriggered, duringReward);
          if (isLit && !c.foodBall && !this.allHolesActive && !duringReward && !c.isFreeStacker) {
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
  constructor(callbacks, initialTrayCoins = 200) {
    this.callbacks = callbacks;

    // 盘面 x 为左右，y 为从背板到玩家的深度，z 为离台高度。
    // 硬币调小 10%，能动的推盘厚度 PUSHER_Z 约为硬币直径 (2 * R) 的 90%！
    this.R = BOARD_COIN_RADIUS;
    this.H = COIN_THICKNESS;
    this.PUSHER_HALF_W = (LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT) / 2;
    this.PUSHER_Z = PUSHER_THICKNESS; // 精确等于 (2 * R) * 0.9 ≈ 38.23

    // 后止点保持原位。下层盘和侧挡从推盘的前止点开始向外扩展。
    this.PUSHER_MIN_Y = 104;
    this.stripperDepth = this.PUSHER_MIN_Y * .25;
    this.PUSHER_MAX_Y = this.PUSHER_MIN_Y + PUSHER_STROKE;
    // Rebalance front returns and side recovery with the forward contact solver.
    this.SIDE_BAFFLE_END_Y = CABINET.deckFront - 225;
    this.pusherTime = 0;
    this.deckRemainder = 0;
    this.pusherY = 139.5;
    this.prevPusherY = 139.5;
    this.resumeStroke();

    this.coins = [];
    this.fallingCoins = [];
    this.trayCoins = [];   // 掉落在下方不锈钢硬币槽中真实堆积的硬币
    this.pickupCoins = []; // 玩家投币时从硬币槽取出塞入投币口的飞行动效
    this.sideLostCount = 0;

    this.intakeCoins = [];
    this.frontFallCount = 0;
    this.frontFallTime = 0;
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
    this.seedInitialTrayCoins(initialTrayCoins);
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

  /** 把币槽里的币从堆顶直接收到随身；返回本次实际收走数量 */
  takeCoinsFromTray(count) {
    let taken = 0;
    while (this.trayCoins.length && taken < count) {
      this._removeTrayCoinAt(this.highestTrayCoinIndex());
      taken++;
    }
    return taken;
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

  wingLip(sign) {
    return [[sign*this.PUSHER_HALF_W,0], [sign*(this.PUSHER_HALF_W-this.R),this.PUSHER_MAX_Y],
      [sign*(this.fanHalfWidth(CABINET.deckFront)-this.R),CABINET.deckFront]];
  }


  /**
   * 开局预铺满盘厚重双层金币海（匹配真机图二宽阔盘面比例，含自然二层叠币）
   */
  seedInitialCoins() {
    this.coins = deckSeed.map(([x,y,z,rot,qx,qy,qz,qw]) => {
      const coin = this.makeCoin(x,y,z);
      coin.rot = rot;
      coin.q = {x:qx,y:qy,z:qz,w:qw};
      return coin;
    });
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
  dropCoinFromTop(canvasX, tint = 'gold', lateralSpeed = 0, downSpeed = 230, faceAngle = null) {
    this.landingQueue.push({ x: canvasX-LAYOUT.W/2, tint, lateralSpeed, downSpeed, faceAngle,
      axis: (Math.random()-.5)*.21 });
    this.releaseLandings();
  }

  tryReleaseFoodReward() {
    const {x,depth,height,slope,speed}=FOOD_OUTLET;
    if (this.inletOccupied(x,depth,height,0,Math.PI/2)) return false;
    const coin=this.makeCoin(x,depth,height,'gold',true);
    coin.entryHeight=height;
    coin.q={x:Math.SQRT1_2,y:0,z:0,w:Math.SQRT1_2};
    coin.vx=-speed;
    coin.vz=-speed*slope;
    coin.angular={x:0,y:0,z:speed*Math.hypot(1,slope)/this.R};
    this.coins.push(coin);
    return true;
  }

  inletOccupied(x, depth, height, axis, tilt=1.1) {
    // Separate oriented cylinders along the machine axes and the incoming
    // coin normal. A low flat coin or a coin behind the slot leaves it clear.
    const nx = -Math.sin(axis)*Math.sin(tilt), nz = Math.cos(axis)*Math.sin(tilt), ny = Math.cos(tilt);
    const reach = dot => this.R*Math.sqrt(Math.max(0,1-dot*dot)) + this.H*.5*Math.abs(dot);
    const entryDepth = reach(nz), entryHeight = reach(ny);
    return this.coins.some(c => {
      const dx = c.x-x, dy = c.z-height, dz = c.y-depth;
      if (Math.abs(dx) > 2*this.R+1 || Math.abs(dz) > this.R+entryDepth+1 ||
          Math.abs(dy) > this.R+entryHeight+1) return false;
      const q = c.q;
      const bx = q ? 2*(q.x*q.y-q.z*q.w) : 0;
      const by = q ? 1-2*(q.x*q.x+q.z*q.z) : 1;
      const bz = q ? 2*(q.y*q.z+q.x*q.w) : 0;
      return Math.abs(dy) < entryHeight+reach(by)+.25 &&
        Math.abs(dz) < entryDepth+reach(bz)+.25 &&
        Math.abs(dx*nx+dy*ny+dz*nz) < this.H*.5+reach(nx*bx+ny*by+nz*bz)+.25;
    });
  }

  releaseLandings() {
    const z = CABINET.boardTop - LAYOUT.HOLE_Y - LAYOUT.HOLE_H;
    const entryY = this.PUSHER_MIN_Y * .515;
    // The entry slot can contain only one upright disc per diameter. Other lanes may still discharge.
    for (let i = 0; i < this.landingQueue.length;) {
      const { x, tint, lateralSpeed, downSpeed = 230, faceAngle, axis = 0 } = this.landingQueue[i];
      if (this.inletOccupied(x,entryY,z,axis)) {
        i++;
        continue;
      }
      this.landingQueue.splice(i,1);
      const c = this.makeCoin(x,entryY,z,tint,true);
      c.entryHeight = z;
      // Tilt the disc in the machine frame; spin the stamped face about its own normal.
      const halfTilt = .55, spin = (faceAngle ?? c.rot)/2;
      const tx = Math.cos(axis)*Math.sin(halfTilt), tz = Math.sin(axis)*Math.sin(halfTilt);
      c.q = {x: tx*Math.cos(spin)-tz*Math.sin(spin), y: Math.cos(halfTilt)*Math.sin(spin),
        z: tz*Math.cos(spin)+tx*Math.sin(spin), w: Math.cos(halfTilt)*Math.cos(spin)};
      c.angular = {x: .15+Math.random()*1.9, y: (Math.random()-.5)*4, z: (Math.random()-.5)*2.4};
      c.vz = -Math.max(115, Math.min(500, downSpeed));
      c.vx = Math.max(-90, Math.min(90, lateralSpeed));
      c.vy = 52.5;
      this.coins.push(c);
    }
  }

  resumeStroke() {
    // Retain the saved plate position and direction when a snapshot predates a stroke change.
    const lag = (this.deckRemainder || 0) * PUSHER_RATE;
    const sampledPhase = (this.pusherPhase ?? this.pusherTime * 1.1) - lag;
    const progress = (this.pusherY - this.PUSHER_MIN_Y) / PUSHER_STROKE;
    const angle = Math.asin(Math.max(-1, Math.min(1, progress * 2 - 1)));
    this.pusherPhase = (Math.cos(sampledPhase) < 0 ? Math.PI - angle : angle) + lag;
  }

  update(dt, compact = false) {
    this.releaseLandings();
    // 1. 长方形推板前后平滑往复运动（最里端保留约 3 行硬币）
    this.pusherPhase = (this.pusherPhase + dt * PUSHER_RATE) % (2 * Math.PI);
    this.pusherTime += dt;
    this.prevPusherY = this.pusherY;
    const plateAt = lag => this.PUSHER_MIN_Y + (1 + Math.sin(this.pusherPhase - lag * PUSHER_RATE)) * PUSHER_STROKE / 2;

    if (this.coins.length || this.deck) {
      this.deck ??= new RigidDeck(this, CABINET);
      // Accumulate elapsed time, so a heavy bed still travels the full stroke.
      // 云端 Worker / 移动端（compact=true）固定采用 30Hz/24Hz 步进，消除 <=200 枚时 60Hz 求解占满单核导致慢动作的问题
      const count = this.coins.length;
      const step = compact
        ? (count > 300 ? 1/24 : 1/30)
        : (count > 440 ? 1/24 : count > 300 ? 1/30 : count > 200 ? 1/40 : 1/60);
      this.deckRemainder = (this.deckRemainder || 0) + dt;
      while (this.deckRemainder >= step - 1e-9 && step > 0) {
        this.deckRemainder = Math.max(0,this.deckRemainder-step);
        this.pusherY = plateAt(this.deckRemainder);
        this.deck.step(step,this);
      }
      for (let i = this.coins.length - 1; i >= 0; i--) {
        const c = this.coins[i];
        if (c.z >= CABINET.intakeSensorHeight) continue;
        this.deck.remove(c);
        this.coins.splice(i, 1);
        if (c.y >= CABINET.deckFront - 4 && Math.abs(c.x) <= this.fanHalfWidth(c.y) + 8) {
          if (!this.dispenserQueue) this.dispenserTimer = Math.max(this.dispenserTimer, .22);
          this.dispenserQueue++;
          this.frontFallCount++;
        } else {
          this.sideLostCount++;
          this.callbacks.onCoinLostSide?.(1);
        }
      }
    }
    if (!this.deck) this.pusherY = plateAt(0);

    // Finish coins already inside the sensor well in a pre-Rapier snapshot.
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
      this.frontFallCount++;
    }

    // Group coins crossing the front sensor on adjacent physics steps.
    if (this.frontFallCount) {
      this.frontFallTime += dt;
      if (this.frontFallTime >= .14) {
        this.callbacks.onFrontFall?.(this.frontFallCount);
        this.frontFallCount = 0;
        this.frontFallTime = 0;
      }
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
        audio.playCoinCollected(true);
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
