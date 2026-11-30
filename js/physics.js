import { CABINET, LAYOUT, SYMBOLS, BOARD_COIN_RADIUS, SPIN_OPENING_RADIUS } from './config.js';
import { audio } from './audio.js';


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

    this.chuteCoins = []; // 正在右侧斜轨滚向双雨刷入口的硬币
    this.wiperCoins = []; // 正在双摆臂雨刷通道内滑行的硬币
    this.coins = [];      // 自由下落与碰撞钉子的硬币
    this.pegs = [];
    this.bumpers = [];
    this.buildPegsAndBumpers();

    // 双摆臂雨刷状态：两个平行刷臂同步摆动，支持随时锁定固定
    this.wiperTime = 0;
    this.wiperLocked = false;
    this.wiperAngle = 0;
    this.wiperAngVel = 0;

    // 移动 BONUS-SPIN（调慢移速，沉稳易预判）
    this.spinX = LAYOUT.W / 2;
    this.spinDir = 1;
    this.spinSpeed = 125;
    this.spinFlash = 0;
    this.spinParked = false;
    this.ledPhase = 0;

    // 8 个图案圆洞：一次只亮 1 个，硬币穿过亮灯洞后才切换到下一个
    this.litHoles = new Set([Math.floor(Math.random() * 8)]);
    this.holeFlash = new Array(8).fill(0);
    this.allHolesActive = false;

    // 中奖奖励硬币吐出队列（统一从右上角出币口轨道吐出，且不参与 BONUS SPIN！）
    this.payoutQueue = 0;
    this.payoutTimer = 0;
  }

  queuePayout(amount) {
    if (amount <= 0) return;
    this.payoutQueue += Math.round(amount);
  }

  /**
   * 统计当前尚未发放并落入推盘完毕的奖励硬币总数（队列待吐 + 斜轨中 + 双刷中 + 钉板下落中）
   */
  remainingRewardCoins() {
    let count = this.payoutQueue;
    for (const c of this.chuteCoins) {
      if (c.isRewardCoin) count++;
    }
    for (const w of this.wiperCoins) {
      if (w.isRewardCoin) count++;
    }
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
    if (this.wiperLocked) this.wiperAngVel = 0;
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

    // 2. 屏幕左右两侧通道的镀铬分流钉（屏幕中间 100% 无钉子！）
    const sideRows = [196, 242, 288, 334, 380, 426];
    sideRows.forEach((y, rIdx) => {
      const even = rIdx % 2 === 0;
      addPeg(even ? LAYOUT.BOARD_LEFT + 15 : LAYOUT.BOARD_LEFT + 28, y, 5.0, 'chrome');
      addPeg(even ? LAYOUT.BOARD_RIGHT - 15 : LAYOUT.BOARD_RIGHT - 28, y, 5.0, 'chrome');
    });

    // 屏幕左右两侧圆角三角亚克力导流块
    this.bumpers = [
      {
        pts: [
          { x: LAYOUT.BOARD_LEFT + 2, y: 268 },
          { x: LAYOUT.BOARD_LEFT + 26, y: 311 },
          { x: LAYOUT.BOARD_LEFT + 2, y: 354 },
        ],
        cx: LAYOUT.BOARD_LEFT + 9,
        cy: 311,
        r: 17,
      },
      {
        pts: [
          { x: LAYOUT.BOARD_RIGHT - 2, y: 268 },
          { x: LAYOUT.BOARD_RIGHT - 26, y: 311 },
          { x: LAYOUT.BOARD_RIGHT - 2, y: 354 },
        ],
        cx: LAYOUT.BOARD_RIGHT - 9,
        cy: 311,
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
      addPeg(divX, LAYOUT.HOLE_Y + 29, 4.3, 'chrome');
      addPeg(divX, LAYOUT.HOLE_Y + 44, 4.3, 'chrome');
    }

    this.pegs = pegs;
  }

  rotateLitHoles() {
    const cur = [...this.litHoles][0];
    let next = cur;
    while (next === cur) {
      next = Math.floor(Math.random() * 8);
    }
    this.litHoles = new Set([next]);
  }

  /**
   * 投币 / 吐奖币：统一从右上角「出币口」出来，沿右侧斜向轨道滚到中间漏斗口，再进入下方双雨刷通道！
   * @param {'normal'|'reward'|'stacker'|boolean} mode
   */
  spawnCoin(mode = 'normal') {
    const coinType = mode === true ? 'stacker' : (mode === false ? 'normal' : mode);
    this.chuteCoins.push({
      progress: 0,
      speed: coinType === 'reward' ? 1.85 : 1.5,
      rot: 0,
      isFreeStacker: coinType === 'stacker',
      isRewardCoin: coinType === 'reward',
    });
    if (coinType === 'reward') {
      audio.playPayoutEject?.();
    } else {
      audio.playDrop();
    }
  }

  update(dt, isRewardActive = false) {
    this.ledPhase += dt;

    // 1. 双摆臂雨刷同步摆动（或固定）
    if (!this.wiperLocked) {
      this.wiperTime += dt;
      const prevAngle = this.wiperAngle;
      // 摆角扩大约 5%（0.86 -> 0.905 rad）
      this.wiperAngle = Math.sin(this.wiperTime * 1.55) * 0.905;
      this.wiperAngVel = (this.wiperAngle - prevAngle) / Math.max(dt, 0.001);
    } else {
      this.wiperAngVel = 0;
    }

    // 1b. 处理中奖奖励硬币队列：无任何停顿闸门，从第 1 枚到最后 1 枚恒定匀速连续吐出！
    if (this.payoutQueue > 0) {
      this.payoutTimer += dt;
      const ejectInterval = 0.135; // 恒定每秒约 7.4 枚连绵不绝匀速出币，绝不断流一波一波出
      while (this.payoutTimer >= ejectInterval && this.payoutQueue > 0) {
        this.payoutTimer -= ejectInterval;
        this.payoutQueue--;
        this.spawnCoin('reward');
      }
    }

    // 2. 更新右上斜轨上的硬币 -> 滑到轨道末端后转入下方的双雨刷通道
    for (let i = this.chuteCoins.length - 1; i >= 0; i--) {
      const cc = this.chuteCoins[i];
      cc.progress += cc.speed * dt;
      cc.rot -= 16 * dt;
      if (cc.progress >= 1) {
        this.wiperCoins.push({
          t: 0, // 0 (双刷顶部入口) -> 1 (双刷末端出口)
          speed: 2.6,
          rot: cc.rot,
          isFreeStacker: cc.isFreeStacker,
          isRewardCoin: cc.isRewardCoin,
        });
        this.chuteCoins.splice(i, 1);
      }
    }

    // 3. 更新正在两个雨刷摆臂之间滑落的硬币 -> 从雨刷末端射出
    const midPivotX = (LAYOUT.WIPER_LEFT_PIVOT_X + LAYOUT.WIPER_RIGHT_PIVOT_X) * 0.5;
    for (let i = this.wiperCoins.length - 1; i >= 0; i--) {
      const wc = this.wiperCoins[i];
      wc.t += wc.speed * dt;
      wc.rot += this.wiperAngVel * dt * 2;
      if (wc.t >= 1) {
        // 注意：canvas 中向下方向角度 a 的偏移为 (-sin(a), cos(a)) 或 (+sin(a), cos(a))，统一用 (+sin(a), cos(a))
        const dirX = Math.sin(this.wiperAngle);
        const dirY = Math.cos(this.wiperAngle);
        const exitX = midPivotX + dirX * (LAYOUT.WIPER_LEN + 4);
        const exitY = LAYOUT.WIPER_PIVOT_Y + dirY * (LAYOUT.WIPER_LEN + 4);

        const launchSpeed = 115;
        const swingTangentialVx = this.wiperAngVel * LAYOUT.WIPER_LEN * 0.7;
        const jitterVx = (Math.random() - 0.5) * 20;

        this.coins.push({
          x: Math.max(LAYOUT.BOARD_LEFT + 16, Math.min(LAYOUT.BOARD_RIGHT - 16, exitX)),
          y: exitY,
          vx: dirX * launchSpeed + swingTangentialVx + jitterVx,
          vy: Math.max(30, dirY * launchSpeed * 0.6),
          r: BOARD_COIN_RADIUS,
          rot: wc.rot,
          vrot: (Math.random() - 0.5) * 8,
          hitSpin: false,
          isFreeStacker: wc.isFreeStacker,
          isRewardCoin: wc.isRewardCoin,
        });
        this.wiperCoins.splice(i, 1);
      }
    }

    // 4. 更新移动 BONUS-SPIN（奖励期间自动移动到最右边停靠待命，结束奖励再重新启动！）
    const minSpinX = LAYOUT.BOARD_LEFT + LAYOUT.SPIN_W / 2 + 18;
    const maxSpinX = LAYOUT.BOARD_RIGHT - LAYOUT.SPIN_W / 2 - 18;
    const parkRight = isRewardActive || this.payoutQueue > 0;
    this.spinParked = parkRight;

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

    // 5. 亮灯闪烁衰减（亮灯切换只在硬币穿过亮灯洞时发生）
    for (let i = 0; i < 8; i++) {
      if (this.holeFlash[i] > 0) this.holeFlash[i] = Math.max(0, this.holeFlash[i] - dt * 2.8);
    }
    for (const peg of this.pegs) {
      if (peg.hit > 0) peg.hit = Math.max(0, peg.hit - dt * 4);
    }

    // 6. 更新钉板上的硬币物理
    const subSteps = 4;
    const sdt = dt / subSteps;
    // 真实微倾街机玻璃面板内的等效重力加速度（舒缓自然，弹跳清晰可见）
    const gravity = 380;

    for (let s = 0; s < subSteps; s++) {
      for (let i = this.coins.length - 1; i >= 0; i--) {
        const c = this.coins[i];
        const previousX = c.x;
        const previousY = c.y;
        c.vy += gravity * sdt;
        c.x += c.vx * sdt;
        c.y += c.vy * sdt;
        c.rot += c.vrot * sdt;

        c.vx *= 0.9985;
        if (c.vy > 300) c.vy = 300;

        if (c.x - c.r < LAYOUT.BOARD_LEFT) {
          c.x = LAYOUT.BOARD_LEFT + c.r;
          c.vx = Math.abs(c.vx) * 0.15 + 8;
        } else if (c.x + c.r > LAYOUT.BOARD_RIGHT) {
          c.x = LAYOUT.BOARD_RIGHT - c.r;
          c.vx = -Math.abs(c.vx) * 0.15 - 8;
        }

        for (const bmp of this.bumpers) {
          const dx = c.x - bmp.cx;
          const dy = c.y - bmp.cy;
          const minD = c.r + bmp.r;
          const d2 = dx * dx + dy * dy;
          if (d2 < minD * minD && d2 > 0.001) {
            const d = Math.sqrt(d2);
            const nx = dx / d;
            const ny = dy / d;
            c.x += nx * (minD - d);
            c.y += ny * (minD - d);
            const vn = c.vx * nx + c.vy * ny;
            if (vn < 0) {
              c.vx -= 1.12 * vn * nx;
              c.vy -= 1.12 * vn * ny;
              audio.playPegHit();
            }
          }
        }

        for (const peg of this.pegs) {
          const dx = c.x - peg.x;
          const dy = c.y - peg.y;
          const minDist = c.r + peg.r;
          const distSq = dx * dx + dy * dy;
          if (distSq < minDist * minDist && distSq > 0.0001) {
            const dist = Math.sqrt(distSq);
            const nx = dx / dist;
            const ny = dy / dist;
            const overlap = minDist - dist;
            c.x += nx * overlap;
            c.y += ny * overlap;

            const vn = c.vx * nx + c.vy * ny;
            if (vn < 0) {
              // 真实沉重游戏币撞钉：几乎不向上弹起（极低弹性恢复），磕碰后顺着钉子往左右自然滚落分流
              const restitution = 0.08 + Math.random() * 0.05;
              c.vx -= (1 + restitution) * vn * nx;
              c.vy -= (1 + restitution) * vn * ny;

              if (Math.abs(nx) < 0.22) {
                // 正顶钉子顶部中心时，柔和向左右偏转滑落，防止死顶在钉尖上
                c.vx += (Math.random() < 0.5 ? -1 : 1) * (28 + Math.random() * 14);
              } else {
                c.vx += nx * 8 + (Math.random() - 0.5) * 6;
              }
              c.vrot = c.vx * 0.04;
              peg.hit = 1;
              if (-vn > 28) audio.playPegHit();
            }
          }
        }

        // 硬币间空中碰撞（低弹性沉稳阻尼，不乱弹）
        for (let j = i - 1; j >= 0; j--) {
          const b = this.coins[j];
          const dx = c.x - b.x;
          const dy = c.y - b.y;
          const minD = c.r + b.r;
          const d2 = dx * dx + dy * dy;
          if (d2 < minD * minD && d2 > 0.001) {
            const d = Math.sqrt(d2);
            const nx = dx / d;
            const ny = dy / d;
            const ov = (minD - d) * 0.5;
            c.x += nx * ov;
            c.y += ny * ov;
            b.x -= nx * ov;
            b.y -= ny * ov;
            const rel = (c.vx - b.vx) * nx + (c.vy - b.vy) * ny;
            if (rel < 0) {
              if (-rel > 22) audio.playCoinClink?.();
              const imp = -rel * 0.55;
              c.vx += nx * imp;
              c.vy += ny * imp;
              b.vx -= nx * imp;
              b.vy -= ny * imp;
            }
            if (Math.abs(nx) < 0.25) {
              const sideNudge = (c.x >= b.x ? 1 : -1) * 18;
              c.vx += sideNudge;
              b.vx -= sideNudge;
            }
          }
        }

        // 单一隐藏洞口：在向下穿越洞心的瞬间，整枚硬币必须落在净开口内。
        if (!this.spinParked && !c.hitSpin && !c.isFreeStacker && !c.isRewardCoin &&
            previousY < LAYOUT.SPIN_Y && c.y >= LAYOUT.SPIN_Y) {
          const t = (LAYOUT.SPIN_Y - previousY) / (c.y - previousY);
          const crossX = previousX + (c.x - previousX) * t;
          const gateX = previousSpinX + (this.spinX - previousSpinX) * (s + t) / subSteps;
          if (Math.abs(crossX - gateX) + c.r <= SPIN_OPENING_RADIUS) {
            c.hitSpin = true;
            this.spinFlash = 1;
            this.effects.burst(c.x, LAYOUT.SPIN_Y, '#38bdf8', 18);
            this.effects.floatText(c.x, LAYOUT.SPIN_Y - 18, '进洞 SPIN!', '#fde047', 15);
            audio.playBonusSpin();
            this.callbacks.onBonusSpin?.();
          }
        }

        // 8 个图案洞感应
        if (c.y >= LAYOUT.HOLE_Y + LAYOUT.HOLE_H - 3) {
          const boardW = LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT;
          const holeW = boardW / 8;
          let holeIdx = Math.floor((c.x - LAYOUT.BOARD_LEFT) / holeW);
          holeIdx = Math.max(0, Math.min(7, holeIdx));

          const isLit = this.allHolesActive || this.litHoles.has(holeIdx);
          if (isLit) this.holeFlash[holeIdx] = 1;

          const holeCenterX = LAYOUT.BOARD_LEFT + (holeIdx + 0.5) * holeW;
          this.callbacks.onEnterHole?.(holeIdx, isLit, c, holeCenterX, LAYOUT.HOLE_Y + 20);
          // 主游戏硬币穿过当前亮灯洞 -> 切换到下一个亮灯
          if (isLit && !this.allHolesActive && !c.isFreeStacker) {
            this.rotateLitHoles();
          }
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
    this.R = BOARD_COIN_RADIUS;
    this.H = 4.4;
    this.PUSHER_HALF_W = (LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT) / 2;
    this.PUSHER_Z = 12.0;    // 上层长方形推板台阶高度

    // 推板前后行程：缩到最里面 minY = 90（约 3 行硬币），推到最外边 maxY = 152
    // 在活动区域 [0, 152] 内第一层推动盘与第二层底盘左右完全重合，推到最外边 y = 152 才开始直线向外扩展！
    this.PUSHER_MIN_Y = 90;
    this.PUSHER_MAX_Y = 152;
    this.pusherTime = 0;
    this.pusherY = 121;
    this.prevPusherY = 121;

    // 第二层固定底盘起止深度
    this.FAN_START_Y = 84;
    this.FAN_END_Y = 270;

    this.coins = [];
    this.fallingCoins = [];
    this.trayCoins = [];   // 掉落在下方不锈钢硬币槽中真实堆积的硬币
    this.pickupCoins = []; // 玩家投币时从硬币槽取出塞入投币口的飞行动效
    this.sideLostCount = 0;


    this.seedInitialCoins();
    this.seedInitialTrayCoins(72);
  }

  /**
   * 初始化或补充硬币槽内的可视硬币堆
   */
  seedInitialTrayCoins(count = 65) {
    for (let i = 0; i < count; i++) {
      if (this.trayCoins.length >= 150) break;
      this.addTrayCoin({
        x: (Math.random() - 0.5) * 508, y: 315 + Math.random() * 62,
        rot: Math.random() * Math.PI * 2, tint: Math.random() < 0.14 ? 'silver' : 'gold',
      });
    }
  }

  addTrayCoin(c) {
    // 找到该落点的上一枚币顶；槽里的可视堆满后循环使用最早的一枚。
    if (this.trayCoins.length >= 100) this.trayCoins.shift();
    const maxHeight = this.H * 4;
    let height = 0;
    for (let i = this.trayCoins.length - 1; i >= 0; i--) {
      const other = this.trayCoins[i];
      if (Math.hypot(c.x - other.x, c.y - other.y) >= this.R * 2) continue;
      // 可视堆达到槽沿时，替换同位置的顶层币，避免重叠面闪烁。
      if (other.z >= maxHeight) this.trayCoins.splice(i, 1);
      height = Math.max(height, other.z + this.H);
    }
    c.z = Math.min(height, maxHeight);
    this.trayCoins.push(c);
  }

  takeCoinFromTray() {
    const c = this.trayCoins.pop();
    if (c) this.pickupCoins.push({ ...c, t: 0 });
  }

  /**
   * 两侧镀铬不锈钢侧翼护栏内沿半宽（还原真机图二）：
   * - 在推动盘活动区域 (y <= PUSHER_MAX_Y) 内，与推动盘半宽 PUSHER_HALF_W 完全重合！
   * - 超过推到最外边位置 (y > PUSHER_MAX_Y) 后，纯直线向左右两侧斜向扩展至最前端！
   */
  railHalfWidth(y) {
    if (y <= this.PUSHER_MAX_Y) return this.PUSHER_HALF_W;
    const t = Math.max(0, Math.min(1.08, (y - this.PUSHER_MAX_Y) / (270 - this.PUSHER_MAX_Y)));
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
   * 下层大盘正前方的纯水平直线断崖边界 Y
   */
  fanFrontEdgeY() {
    return 270;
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

    // 1. 上层宽幅长方形推盘（y: 18 ~ 118，4 行 × 约 14 列金币 + 二层叠币）
    for (let row = 0; row < 3; row++) {
      const y = R + row * R * 1.5;
      const usableHalfW = this.PUSHER_HALF_W - R - 5;
      const cols = Math.floor(usableHalfW / R) + 1;
      for (let c = 0; c < cols; c++) {
        const base = -usableHalfW + (c / (cols - 1)) * (usableHalfW * 2);
        const stagger = (row % 2 === 0 ? -5 : 5) + (Math.random() - 0.5) * 6;
        const x = Math.max(-usableHalfW, Math.min(usableHalfW, base + stagger));
        this.coins.push(this.makeCoin(x, y + (Math.random() - 0.5) * 5, this.PUSHER_Z, null, true));
      }
    }
    // 上层推盘随机叠 12 枚二层币
    for (let i = 0; i < 12; i++) {
      const x = (Math.random() - 0.5) * (this.PUSHER_HALF_W * 1.65);
      const y = 26 + Math.random() * 82;
      this.coins.push(this.makeCoin(x, y, this.PUSHER_Z + this.H + 0.5, null, true));
    }

    // 2. 下层宽幅底盘（y: 138 ~ 258，5 行 × 约 15~16 列金币 + 二层叠币）
    for (let row = 0; row < 5; row++) {
      const y = 140 + row * R * 1.5;
      const hw = this.railHalfWidth(y) - R * 0.92;
      const cols = Math.floor(hw / R);
      for (let c = 0; c < cols; c++) {
        const x = -hw + 8 + c * ((hw * 2 - 16) / Math.max(1, cols - 1)) + (Math.random() - 0.5) * 6;
        if (y < this.fanFrontEdgeY() - 4) {
          this.coins.push(this.makeCoin(x, y + (Math.random() - 0.5) * 5, 0));
        }
      }
    }
    // 下层盘面随机叠放 24 枚二层/三层硬币
    for (let i = 0; i < 24; i++) {
      const y = 162 + Math.random() * 92;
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
  dropCoinFromTop(canvasX, tint = 'gold') {
    const y = this.R;
    const x = canvasX - LAYOUT.W / 2;
    const c = this.makeCoin(x, y, CABINET.boardTop - LAYOUT.HOLE_Y - LAYOUT.HOLE_H, tint, true);
    c.entryHeight = c.z;
    c.vz = -65;
    this.coins.push(c);
    audio.playCoinClink?.();
  }

  triggerDropOut(idx, mode) {
    const c = this.coins[idx];
    c.removed = true;
    this.coins.splice(idx, 1);

    if (mode === 'front') {
      // 从正前方扇形盘边缘推落掉出 -> 真实坠落并弹跳进入下方的不锈钢硬币槽！
      c.vy = Math.max(115, c.vy);
      c.vz = Math.min(-30, c.vz);
      this.fallingCoins.push(c);
    } else {
      // 滑入左右镀铬侧翼护台底下的隐藏暗缝：被机器内部回收，不进入硬币槽，不返还给玩家！
      this.sideLostCount++;
      this.callbacks.onCoinLostSide?.(1);
    }
  }

  /**
   * 判断硬币当前位置的台面高度：上层长方推板顶面 / 下层扇形盘面 / 悬空（-Infinity）
   */
  floorAt(c) {
    if (c.onUpperDeck) {
      if (Math.abs(c.x) <= this.PUSHER_HALF_W && c.y <= this.pusherY) {
        return this.PUSHER_Z;
      }
      // 越过上层长方推板前缘，单向跌入下层扇形盘，绝不再被吸回上层！
      c.onUpperDeck = false;
    }
    if (c.y <= this.fanFrontEdgeY(c.x) && Math.abs(c.x) <= this.fanHalfWidth(c.y)) {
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
  stepPhysics(dt, pusherDy) {
    const R = this.R;
    const H = this.H;
    const coins = this.coins;
    const n = coins.length;
    const G = 1400;
    const pusherV = dt > 0 ? pusherDy / dt : 0;
    const hw = this.PUSHER_HALF_W;

    // 1. 预测阶段：摩擦 + 重力 + 积分
    for (let i = 0; i < n; i++) {
      const c = coins[i];
      c.px = c.x;
      c.py = c.y;
      c.pz = c.z;

      if (c.grounded === 'pusher') {
        // 静摩擦：随推板同步移动
        c.vx *= 0.15;
        c.vy = pusherV + (c.vy - pusherV) * 0.15;
      } else if (c.grounded === 'deck') {
        c.vx *= 0.12;
        c.vy *= 0.12;
      } else if (c.carrier && !c.carrier.removed) {
        // 叠在其他硬币上：跟随下方硬币移动（层间摩擦）
        c.vx = c.carrier.vx + (c.vx - c.carrier.vx) * 0.25;
        c.vy = c.carrier.vy + (c.vy - c.carrier.vy) * 0.25;
      } else {
        c.vx *= 0.995;
        c.vy *= 0.995;
      }

      c.vz -= G * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;
    }

    // 2. 约束迭代（先按 y 排序启用 Sweep-and-Prune 剪枝，支持 JP 大奖连续吐几百枚硬币依然满帧丝滑！）
    coins.sort((a, b) => a.y - b.y);
    const minD = R * 2;
    const minD2 = minD * minD;
    for (let iter = 0; iter < 6; iter++) {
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

        // 两侧边界：活动区域内紧贴重合镀铬立壁；超过活动区域后外侧为悬挑镀铬护栏下的隐藏暗槽（不挡死硬币，挤入暗缝即滑落回收）
        if (c.y <= this.PUSHER_MAX_Y) {
          const limWall = hw - R * 0.9;
          if (c.x < -limWall) c.x = -limWall;
          if (c.x > limWall) c.x = limWall;
        } else {
          const ow = this.outerWallHalfWidth(c.y);
          if (c.x < -ow) c.x = -ow;
          if (c.x > ow) c.x = ow;
        }

        // 推板前立面推动所有已落入下层的硬币（含下层叠币），绝不穿入推板底下
        if (!c.onUpperDeck && Math.abs(c.x) < hw + R * 0.55 && c.y < this.pusherY + R) {
          const need = this.pusherY + R - c.y;
          c.y += c.z > this.PUSHER_Z - 3 ? Math.min(need, 3.5) : need;
          if (Math.abs(c.x) > 14 && pusherDy > 0) {
            c.x += Math.sign(c.x) * Math.min(need, 2.5) * 0.12;
          }
        }
      }

      // 2b. 硬币两两圆柱碰撞（带 y 轴排序剪枝）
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
            const half = penH * 0.5;
            a.x -= nx * half;
            a.y -= ny * half;
            b.x += nx * half;
            b.y += ny * half;
          }
        }
      }
    }

    // 3. 支撑判定、倾角、重心不稳时滑落
    for (let i = 0; i < n; i++) {
      const c = coins[i];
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
      for (let j = 0; j < n; j++) {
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
        // 同帧层间静摩擦同步携带：若支撑硬币在本步被约束推挤发生了位移，上层叠币直接跟随 88%，彻底杜绝底层流走而顶层原地不动！
        if (best) {
          const carrierDx = (best.x - best.px) - (c.x - c.px);
          const carrierDy = (best.y - best.py) - (c.y - c.py);
          c.x += carrierDx * 0.85;
          c.y += carrierDy * 0.85;
        }

        const ox = c.x - sx / cnt;
        const oy = c.y - sy / cnt;
        const od = Math.hypot(ox, oy);
        // 单点支撑且重心偏出 -> 向外顺滑滑落；多点支撑时更稳
        const limit = cnt === 1 ? R * 0.55 : R * 1.15;
        if (od > limit) {
          const k = (od - limit) * 7.5;
          c.x += (ox / od) * k * dt;
          c.y += (oy / od) * k * dt;
          c.vx += (ox / od) * 105 * dt;
          c.vy += (oy / od) * 105 * dt;
          c.carrier = null;
        }
        const tilt = Math.min(0.32, (od / minD) * 0.55);
        const tx = od > 0.01 ? (ox / od) * tilt : 0;
        const ty = od > 0.01 ? (oy / od) * tilt : 0;
        c.tiltX += (tx - c.tiltX) * 0.3;
        c.tiltY += (ty - c.tiltY) * 0.3;
      }
    }

    // 4. 由位置变化反推速度（PBD），并抑制修正带来的弹飞
    const invDt = dt > 0 ? 1 / dt : 0;
    for (let i = 0; i < n; i++) {
      const c = coins[i];
      c.vx = (c.x - c.px) * invDt;
      c.vy = (c.y - c.py) * invDt;
      c.vz = (c.z - c.pz) * invDt;
      const vmax = 260;
      if (c.vx > vmax) c.vx = vmax;
      if (c.vx < -vmax) c.vx = -vmax;
      if (c.vy > vmax) c.vy = vmax;
      if (c.vy < -vmax) c.vy = -vmax;
      if (c.grounded || c.carrier) {
        c.entryHeight = 0;
        if (c.vz > 0) c.vz = 0;
        if (c.vz < -5) c.vz = 0;
      } else if (c.vz > 25) {
        c.vz = 25;
      }
    }
  }

  update(dt) {
    // 1. 长方形推板前后平滑往复运动（最里端保留约 3 行硬币）
    this.pusherTime += dt;
    this.prevPusherY = this.pusherY;
    const mid = (this.PUSHER_MIN_Y + this.PUSHER_MAX_Y) * 0.5;
    const amp = (this.PUSHER_MAX_Y - this.PUSHER_MIN_Y) * 0.5;
    this.pusherY = mid + Math.sin(this.pusherTime * 1.1) * amp;
    const pusherDeltaY = this.pusherY - this.prevPusherY;

    // 2. 分子步执行三维叠币物理
    const sub = 2;
    for (let s = 0; s < sub; s++) {
      this.stepPhysics(dt / sub, pusherDeltaY / sub);
    }

    // 3. 掉落判定：正前扇弧 = 掉出进入下方硬币槽；左右侧洞 = 机器吃币
    for (let i = this.coins.length - 1; i >= 0; i--) {
      const c = this.coins[i];
      if (c.z < -8) {
        const frontEdge = this.fanFrontEdgeY(c.x);
        const sideEdge = this.fanHalfWidth(c.y);
        if (c.y >= frontEdge - 4 && Math.abs(c.x) <= sideEdge + 8) {
          this.triggerDropOut(i, 'front');
        } else {
          this.triggerDropOut(i, 'side');
        }
      }
    }

    // 4. 更新掉出中的硬币 -> 正前掉落硬币弹跳落入不锈钢硬币槽中堆积并结算！
    for (let i = this.fallingCoins.length - 1; i >= 0; i--) {
      const f = this.fallingCoins[i];
      f.vz -= 880 * dt;
      f.z += f.vz * dt;
      f.y += f.vy * dt;
      f.tiltX += 4 * dt;
      if (f.z <= CABINET.trayFloor) {
        this.addTrayCoin({
          x: Math.max(-278, Math.min(278, f.x)), y: Math.max(300, Math.min(383, f.y)),
          tint: f.tint, rot: f.rot,
        });
        audio.playCoinCollected();
        this.callbacks.onCoinCollected?.(1);
        this.fallingCoins.splice(i, 1);
      }
    }

    // 5. 更新从硬币槽取币投币的飞入残影动画
    for (let i = this.pickupCoins.length - 1; i >= 0; i--) {
      const p = this.pickupCoins[i];
      p.t += dt * 4.5;
      if (p.t >= 1) this.pickupCoins.splice(i, 1);
    }
  }

}
