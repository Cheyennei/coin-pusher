import { LAYOUT, SYMBOLS, BOARD_COIN_RADIUS, SPIN_OPENING_RADIUS, drawSymbolIcon } from './config.js?v=14';
import { audio } from './audio.js?v=14';

const cabinetPhoto = new Image();
cabinetPhoto.src = new URL('../assets/cabinet-sides.png', import.meta.url).href;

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

  renderBackdrop(ctx, pools, stackerCounts) {
    const W = LAYOUT.W;
    const BTM = LAYOUT.PLAQUE_Y + LAYOUT.PLAQUE_H;

    ctx.save();
    ctx.beginPath();
    ctx.rect(LAYOUT.BOARD_LEFT, 0, LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT, BTM);
    ctx.clip();

    const bgGrad = ctx.createRadialGradient(W / 2, 190, 30, W / 2, 270, 440);
    bgGrad.addColorStop(0, '#3f9142');
    bgGrad.addColorStop(0.55, '#1d6335');
    bgGrad.addColorStop(1, '#0d3b22');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(LAYOUT.BOARD_LEFT, 0, LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT, BTM);

    const rayCenterX = W / 2;
    const rayCenterY = 190;
    ctx.fillStyle = 'rgba(163, 230, 53, 0.15)';
    for (let i = 0; i < 24; i += 2) {
      const a1 = (i * Math.PI * 2) / 24;
      const a2 = ((i + 1) * Math.PI * 2) / 24;
      ctx.beginPath();
      ctx.moveTo(rayCenterX, rayCenterY);
      ctx.arc(rayCenterX, rayCenterY, 560, a1, a2);
      ctx.closePath();
      ctx.fill();
    }

    // 顶部大魔术帽背板插画
    this.drawBackboardTopHatArt(ctx, W / 2, 92);

    // 顶部机箱深阴影
    const topShade = ctx.createLinearGradient(0, 0, 0, 52);
    topShade.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
    topShade.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = topShade;
    ctx.fillRect(LAYOUT.BOARD_LEFT, 0, LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT, 52);

    // 左右内壁 AO 暗影
    const leftAO = ctx.createLinearGradient(LAYOUT.BOARD_LEFT, 0, LAYOUT.BOARD_LEFT + 26, 0);
    leftAO.addColorStop(0, 'rgba(0,0,0,0.65)');
    leftAO.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = leftAO;
    ctx.fillRect(LAYOUT.BOARD_LEFT, 0, 26, BTM);

    const rightAO = ctx.createLinearGradient(LAYOUT.BOARD_RIGHT, 0, LAYOUT.BOARD_RIGHT - 26, 0);
    rightAO.addColorStop(0, 'rgba(0,0,0,0.65)');
    rightAO.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rightAO;
    ctx.fillRect(LAYOUT.BOARD_RIGHT - 26, 0, 26, BTM);

    // BONUS-SPIN 黑色滑槽
    const slotLeft = LAYOUT.BOARD_LEFT + 34;
    const slotW = LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT - 68;
    ctx.fillStyle = '#050b0e';
    ctx.beginPath();
    ctx.roundRect(slotLeft, LAYOUT.SPIN_Y - 5, slotW, 10, 5);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 8 个圆形背光图案灯洞
    this.renderEightPatternHoles(ctx, pools, stackerCounts);

    ctx.restore();

    this.renderCabinetSideWalls(ctx, BTM);
    this.renderBrassPlaque(ctx);
  }

  drawBackboardTopHatArt(ctx, cx, cy) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.32)';
    ctx.beginPath();
    ctx.moveTo(-125, 48);
    ctx.quadraticCurveTo(-60, 16, -22, 42);
    ctx.lineTo(22, 42);
    ctx.quadraticCurveTo(60, 16, 125, 48);
    ctx.lineTo(95, 60);
    ctx.lineTo(-95, 60);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#140f0b';
    ctx.strokeStyle = '#ca8a04';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(0, -12, 54, 14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-34, -10);
    ctx.lineTo(-28, 34);
    ctx.quadraticCurveTo(0, 44, 28, 34);
    ctx.lineTo(34, -10);
    ctx.closePath();
    const hg = ctx.createLinearGradient(-32, 0, 32, 0);
    hg.addColorStop(0, '#090706');
    hg.addColorStop(0.5, '#422006');
    hg.addColorStop(1, '#090706');
    ctx.fillStyle = hg;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  renderEightPatternHoles(ctx, pools, stackerCounts) {
    const boardW = LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT;
    const holeW = boardW / 8;

    ctx.fillStyle = 'rgba(10, 36, 24, 0.78)';
    ctx.strokeStyle = '#ca8a04';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(LAYOUT.BOARD_LEFT + 6, LAYOUT.HOLE_Y - 4, boardW - 12, LAYOUT.HOLE_H + 8, 10);
    ctx.fill();
    ctx.stroke();

    for (let i = 0; i < 8; i++) {
      const cx = LAYOUT.BOARD_LEFT + (i + 0.5) * holeW;
      const cy = LAYOUT.HOLE_Y + LAYOUT.HOLE_H / 2;
      const rad = 22;
      const isLit = this.allHolesActive || this.litHoles.has(i);
      const hf = this.holeFlash[i];

      ctx.save();
      if (isLit) {
        const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad * 1.55);
        glow.addColorStop(0, '#ffffff');
        glow.addColorStop(0.45, this.allHolesActive ? 'rgba(74, 222, 128, 0.9)' : 'rgba(96, 165, 250, 0.95)');
        glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(cx, cy, rad * 1.55, 0, Math.PI * 2);
        ctx.fill();
      }

      const bowlG = ctx.createRadialGradient(cx, cy - 3, 2, cx, cy, rad);
      if (isLit) {
        bowlG.addColorStop(0, '#ffffff');
        bowlG.addColorStop(0.65, hf > 0.1 ? '#fef08a' : '#bae6fd');
        bowlG.addColorStop(1, '#2563eb');
      } else {
        bowlG.addColorStop(0, '#1e3a2f');
        bowlG.addColorStop(0.7, '#0f241c');
        bowlG.addColorStop(1, '#06110d');
      }
      ctx.fillStyle = bowlG;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = isLit ? '#e0f2fe' : '#64748b';
      ctx.lineWidth = isLit ? 2.4 : 1.5;
      ctx.stroke();

      ctx.globalAlpha = isLit ? 1.0 : 0.48;
      drawSymbolIcon(ctx, i, cx, cy - 2, 30);
      ctx.globalAlpha = 1.0;

      const badgeText = (this.allHolesActive && stackerCounts)
        ? `${stackerCounts[i]}/6`
        : String(pools[i]);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.beginPath();
      ctx.roundRect(cx - 14, cy + 10.5, 28, 12, 4);
      ctx.fill();
      ctx.fillStyle = isLit ? '#fef08a' : '#94a3b8';
      ctx.font = '800 9.5px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeText, cx, cy + 17);

      ctx.restore();
    }
  }

  renderCabinetSideWalls(ctx, bottomY) {
    const leftG = ctx.createLinearGradient(0, 0, LAYOUT.BOARD_LEFT, 0);
    leftG.addColorStop(0, '#041418');
    leftG.addColorStop(0.65, '#134e4a');
    leftG.addColorStop(1, '#062825');
    ctx.fillStyle = leftG;
    ctx.fillRect(0, 0, LAYOUT.BOARD_LEFT, bottomY);

    const rightG = ctx.createLinearGradient(LAYOUT.W, 0, LAYOUT.BOARD_RIGHT, 0);
    rightG.addColorStop(0, '#041418');
    rightG.addColorStop(0.65, '#134e4a');
    rightG.addColorStop(1, '#062825');
    ctx.fillStyle = rightG;
    ctx.fillRect(LAYOUT.BOARD_RIGHT, 0, LAYOUT.W - LAYOUT.BOARD_RIGHT, bottomY);

    ctx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(LAYOUT.BOARD_LEFT, 0);
    ctx.lineTo(LAYOUT.BOARD_LEFT, bottomY);
    ctx.moveTo(LAYOUT.BOARD_RIGHT, 0);
    ctx.lineTo(LAYOUT.BOARD_RIGHT, bottomY);
    ctx.stroke();
  }

  renderBrassPlaque(ctx) {
    const y = LAYOUT.PLAQUE_Y;
    const h = LAYOUT.PLAQUE_H;
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, '#fde047');
    g.addColorStop(0.3, '#eab308');
    g.addColorStop(0.85, '#a16207');
    g.addColorStop(1, '#422006');
    ctx.fillStyle = g;
    ctx.fillRect(LAYOUT.BOARD_LEFT, y, LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT, h);

    ctx.strokeStyle = '#fef9c3';
    ctx.lineWidth = 1.1;
    ctx.strokeRect(LAYOUT.BOARD_LEFT + 3, y + 2.5, LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT - 6, h - 5);

    ctx.font = '900 13px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fillText('★  HAPPINESS & FUNNY  ★', LAYOUT.W / 2, y + h / 2 + 1);
    ctx.fillStyle = '#3b1806';
    ctx.fillText('★  HAPPINESS & FUNNY  ★', LAYOUT.W / 2, y + h / 2);
  }

  renderForeground(ctx) {
    // 1. 先绘制正在斜轨与双刷内滑行的硬币（位于透明轨道内/下方）
    this.renderChuteAndWiperCoins(ctx);

    // 2. 手绘图一：顶部左右三角导流挡板 + 右上出币口轨道
    this.renderTopFunnelRamps(ctx);

    // 3. 手绘图一：轨道正下方的两个同步摆臂雨刷（双刷子）
    this.renderDualWipers(ctx);

    // 4. 两侧透明导流块 + 镀铬立体钉阵
    this.renderAcrylicBumpers(ctx);
    this.renderPegs3D(ctx);

    // 5. 钉板上自由下落的立体硬币（对准中间穿过时从 BONUS SPIN 盾牌后方的过币洞钻过！）
    for (const c of this.coins) {
      this.drawVerticalCoin3D(ctx, c.x, c.y, c.r, c.rot, c.isFreeStacker, c.isRewardCoin);
    }

    // 6. BONUS-SPIN 经典蓝紫发光盾牌（样式保持以前原样，盖在穿洞硬币正上方！）
    this.renderBonusSpinShield(ctx);
  }

  /**
   * 还原手绘图一：顶部左右对称三角导流挡板 + 右上角出币口斜向导币轨道
   */
  renderTopFunnelRamps(ctx) {
    ctx.save();

    // 左侧立体三角亚克力/金属导流护板（从左上角斜向左雨刷枢轴上方）
    ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
    ctx.beginPath();
    ctx.moveTo(LAYOUT.LEFT_RAMP_OUT_X, 12);
    ctx.lineTo(LAYOUT.LEFT_RAMP_OUT_X + 108, 12);
    ctx.lineTo(LAYOUT.LEFT_RAMP_IN_X, LAYOUT.LEFT_RAMP_IN_Y + 5);
    ctx.lineTo(LAYOUT.LEFT_RAMP_OUT_X, 92);
    ctx.closePath();
    ctx.fill();

    const leftPlateG = ctx.createLinearGradient(LAYOUT.LEFT_RAMP_OUT_X, 12, LAYOUT.LEFT_RAMP_IN_X, 88);
    leftPlateG.addColorStop(0, 'rgba(30, 64, 58, 0.82)');
    leftPlateG.addColorStop(1, 'rgba(186, 230, 253, 0.24)');
    ctx.fillStyle = leftPlateG;
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.7)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(LAYOUT.LEFT_RAMP_OUT_X, 10);
    ctx.lineTo(LAYOUT.LEFT_RAMP_OUT_X + 105, 10);
    ctx.lineTo(LAYOUT.LEFT_RAMP_IN_X, LAYOUT.LEFT_RAMP_IN_Y);
    ctx.lineTo(LAYOUT.LEFT_RAMP_OUT_X, 88);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 右侧立体三角导币轨道台（上沿就是右上出币口通往双刷入口的滚币滑轨！）
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath();
    ctx.moveTo(LAYOUT.RIGHT_RAMP_OUT_X, LAYOUT.RIGHT_RAMP_OUT_Y + 5);
    ctx.lineTo(LAYOUT.RIGHT_RAMP_IN_X, LAYOUT.RIGHT_RAMP_IN_Y + 5);
    ctx.lineTo(LAYOUT.RIGHT_RAMP_OUT_X, 92);
    ctx.closePath();
    ctx.fill();

    const rightPlateG = ctx.createLinearGradient(LAYOUT.RIGHT_RAMP_OUT_X, 36, LAYOUT.RIGHT_RAMP_IN_X, 88);
    rightPlateG.addColorStop(0, 'rgba(30, 64, 58, 0.84)');
    rightPlateG.addColorStop(1, 'rgba(186, 230, 253, 0.26)');
    ctx.fillStyle = rightPlateG;
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(LAYOUT.RIGHT_RAMP_OUT_X, LAYOUT.RIGHT_RAMP_OUT_Y);
    ctx.lineTo(LAYOUT.RIGHT_RAMP_IN_X, LAYOUT.RIGHT_RAMP_IN_Y);
    ctx.lineTo(LAYOUT.RIGHT_RAMP_OUT_X, 88);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 右侧上沿镀铬导币轨道条（承托硬币从右上出币口滚到双刷口）
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(LAYOUT.RIGHT_RAMP_OUT_X, LAYOUT.RIGHT_RAMP_OUT_Y);
    ctx.lineTo(LAYOUT.RIGHT_RAMP_IN_X, LAYOUT.RIGHT_RAMP_IN_Y);
    ctx.stroke();

    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(LAYOUT.RIGHT_RAMP_OUT_X, LAYOUT.RIGHT_RAMP_OUT_Y - 1);
    ctx.lineTo(LAYOUT.RIGHT_RAMP_IN_X, LAYOUT.RIGHT_RAMP_IN_Y - 1);
    ctx.stroke();

    // 右上角立体「出币口」金属吐币座（吐奖币时亮起闪烁信号灯与剩余吐币数）
    const ejecting = this.payoutQueue > 0;
    ctx.fillStyle = '#090d16';
    ctx.strokeStyle = ejecting ? '#4ade80' : '#fde047';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(LAYOUT.COIN_EXIT_X - 14, LAYOUT.COIN_EXIT_Y - 15, 22, 28, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = ejecting && Math.floor(this.ledPhase * 10) % 2 === 0 ? '#4ade80' : '#1e293b';
    ctx.beginPath();
    ctx.arc(LAYOUT.COIN_EXIT_X - 6, LAYOUT.COIN_EXIT_Y - 1, 8.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = ejecting ? '#86efac' : '#fde047';
    ctx.font = '800 9.5px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(
      ejecting ? `吐奖币(${this.payoutQueue}) ↙` : '出币口 ↙',
      LAYOUT.COIN_EXIT_X - 20,
      LAYOUT.COIN_EXIT_Y - 12
    );

    ctx.restore();
  }

  /**
   * 还原手绘图一：轨道出口正下方的两个平行同步摆动雨刷！
   */
  renderDualWipers(ctx) {
    const pivots = [LAYOUT.WIPER_LEFT_PIVOT_X, LAYOUT.WIPER_RIGHT_PIVOT_X];
    const py = LAYOUT.WIPER_PIVOT_Y;
    const len = LAYOUT.WIPER_LEN;

    for (const px of pivots) {
      ctx.save();
      ctx.translate(px, py);

      // 投影（Canvas rotate(-angle) 使正 angle 摆向右侧 +sin(angle)）
      ctx.save();
      ctx.translate(4, 6);
      ctx.rotate(-this.wiperAngle);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.beginPath();
      ctx.roundRect(-5.5, -4, 11, len + 6, 5.5);
      ctx.fill();
      ctx.restore();

      // 黑色橡胶/金属刷杆
      ctx.save();
      ctx.rotate(-this.wiperAngle);
      const armG = ctx.createLinearGradient(-6, 0, 6, 0);
      armG.addColorStop(0, '#090d16');
      armG.addColorStop(0.5, '#334155');
      armG.addColorStop(1, '#020617');
      ctx.fillStyle = armG;
      ctx.strokeStyle = this.wiperLocked ? '#fb7185' : '#cbd5e1';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(-5.5, -4, 11, len + 5, 5.5);
      ctx.fill();
      ctx.stroke();

      // 刷尖指示点
      ctx.fillStyle = this.wiperLocked ? '#f43f5e' : '#4ade80';
      ctx.beginPath();
      ctx.arc(0, len - 3, 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 顶部圆形镀铬转轴头（手绘图一刷子顶端的圆轴）
      const capG = ctx.createRadialGradient(-2, -2, 1, 0, 0, 8.5);
      capG.addColorStop(0, '#ffffff');
      capG.addColorStop(0.55, '#cbd5e1');
      capG.addColorStop(1, '#334155');
      ctx.fillStyle = capG;
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.restore();
    }

    // 双刷上方居中状态小提示
    ctx.save();
    ctx.fillStyle = this.wiperLocked ? '#fda4af' : '#bbf7d0';
    ctx.font = '800 9.5px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(this.wiperLocked ? '🔒 双刷已固定' : '↔ 双刷摇摆', LAYOUT.W / 2, 24);
    ctx.restore();
  }

  renderChuteAndWiperCoins(ctx) {
    // 1. 沿右侧轨道上沿滚动的硬币（圆心贴在轨道线上方一个硬币半径处）
    const x1 = LAYOUT.COIN_EXIT_X - 8;
    const y1 = Math.max(BOARD_COIN_RADIUS + 1, LAYOUT.RIGHT_RAMP_OUT_Y - BOARD_COIN_RADIUS);
    const x2 = (LAYOUT.WIPER_LEFT_PIVOT_X + LAYOUT.WIPER_RIGHT_PIVOT_X) * 0.5;
    const y2 = LAYOUT.RIGHT_RAMP_IN_Y - BOARD_COIN_RADIUS;

    for (const cc of this.chuteCoins) {
      const x = x1 + (x2 - x1) * cc.progress;
      const y = y1 + (y2 - y1) * cc.progress;
      this.drawVerticalCoin3D(ctx, x, y, BOARD_COIN_RADIUS, cc.rot, cc.isFreeStacker, cc.isRewardCoin);
    }

    // 2. 正在双雨刷摆臂中间滑落的硬币
    const midX = (LAYOUT.WIPER_LEFT_PIVOT_X + LAYOUT.WIPER_RIGHT_PIVOT_X) * 0.5;
    const dirX = Math.sin(this.wiperAngle);
    const dirY = Math.cos(this.wiperAngle);
    for (const wc of this.wiperCoins) {
      const dist = wc.t * LAYOUT.WIPER_LEN;
      const x = midX + dirX * dist;
      const y = LAYOUT.WIPER_PIVOT_Y + dirY * dist;
      this.drawVerticalCoin3D(ctx, x, y, BOARD_COIN_RADIUS, wc.rot, wc.isFreeStacker, wc.isRewardCoin);
    }
  }

  renderAcrylicBumpers(ctx) {
    for (const bmp of this.bumpers) {
      ctx.save();
      const [p0, p1, p2] = bmp.pts;
      ctx.fillStyle = 'rgba(224, 242, 254, 0.16)';
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.quadraticCurveTo(p1.x, p1.y, p2.x, p2.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.arc((p0.x + p1.x) * 0.5, (p0.y + p1.y) * 0.5, 3.3, 0, Math.PI * 2);
      ctx.arc((p2.x + p1.x) * 0.5, (p2.y + p1.y) * 0.5, 3.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  /**
   * 保持以前经典的蓝紫波浪发光盾牌 BONUS SPIN 外观样式（物理逻辑为内部中央过币洞）
   */
  renderBonusSpinShield(ctx) {
    ctx.save();
    ctx.translate(this.spinX, LAYOUT.SPIN_Y);
    const sw = LAYOUT.SPIN_W;
    const sh = LAYOUT.SPIN_H;
    const flash = this.spinFlash;

    // 盾牌底部投射阴影
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.beginPath();
    ctx.roundRect(-sw / 2 + 4, -sh / 2 + 5, sw, sh, 16);
    ctx.fill();

    // 经典蓝紫色发光波浪圆角盾牌主体
    ctx.shadowColor = flash > 0.1 ? '#facc15' : '#3b82f6';
    ctx.shadowBlur = 14 + flash * 16;

    const g = ctx.createLinearGradient(0, -sh / 2, 0, sh / 2);
    g.addColorStop(0, flash > 0.1 ? '#fef08a' : '#93c5fd');
    g.addColorStop(0.35, flash > 0.1 ? '#f59e0b' : '#2563eb');
    g.addColorStop(0.75, '#1d4ed8');
    g.addColorStop(1, '#1e1b4b');
    ctx.fillStyle = g;
    ctx.strokeStyle = flash > 0.1 ? '#fef9c3' : '#e0f2fe';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(-sw / 2, -sh / 2, sw, sh, 16);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    // 盾牌内圈深蓝凹面装饰框
    const innerG = ctx.createLinearGradient(0, -sh / 2 + 4, 0, sh / 2 - 4);
    innerG.addColorStop(0, '#1e3a8a');
    innerG.addColorStop(0.5, '#172554');
    innerG.addColorStop(1, '#0f172a');
    ctx.fillStyle = innerG;
    ctx.strokeStyle = 'rgba(147, 197, 253, 0.55)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(-sw / 2 + 6, -sh / 2 + 4.5, sw - 12, sh - 9, 12);
    ctx.fill();
    ctx.stroke();

    // 外圈一圈 12 颗闪烁白/冰蓝 LED 灯珠
    const ledCount = 12;
    for (let i = 0; i < ledCount; i++) {
      const a = (i / ledCount) * Math.PI * 2;
      const lx = Math.cos(a) * (sw * 0.43);
      const ly = Math.sin(a) * (sh * 0.39);
      const on = (Math.floor(this.ledPhase * 8) + i) % 2 === 0;
      ctx.fillStyle = on ? '#ffffff' : '#38bdf8';
      ctx.beginPath();
      ctx.arc(lx, ly, on ? 2.0 : 1.4, 0, Math.PI * 2);
      ctx.fill();
    }

    // 中央金色立体双行字 BONUS / SPIN（与以前样式完全一致）
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = '#090d16';
    ctx.lineWidth = 2.8;

    ctx.font = '900 9.5px "Arial Black", sans-serif';
    ctx.strokeText('BONUS', 0, -5.2);
    ctx.fillStyle = '#fde047';
    ctx.fillText('BONUS', 0, -5.2);

    ctx.font = '900 10.5px "Arial Black", sans-serif';
    ctx.strokeText('SPIN', 0, 6.2);
    ctx.fillStyle = flash > 0.1 ? '#ffffff' : '#fef08a';
    ctx.fillText('SPIN', 0, 6.2);

    ctx.restore();
  }

  renderPegs3D(ctx) {
    for (const peg of this.pegs) {
      if (peg.material === 'divider') continue;
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
      ctx.beginPath();
      ctx.arc(peg.x + 3.2, peg.y + 4.2, peg.r * 1.05, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.arc(peg.x + 1.2, peg.y + 1.6, peg.r, 0, Math.PI * 2);
      ctx.fill();

      if (peg.hit > 0.08) {
        ctx.shadowColor = '#fde047';
        ctx.shadowBlur = 10 * peg.hit;
      }
      const g = ctx.createRadialGradient(peg.x - 1.8, peg.y - 1.8, 0.8, peg.x, peg.y, peg.r);
      g.addColorStop(0, '#ffffff');
      g.addColorStop(0.45, peg.hit > 0.2 ? '#fef08a' : '#e2e8f0');
      g.addColorStop(0.85, '#64748b');
      g.addColorStop(1, '#1e293b');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(peg.x, peg.y, peg.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;

      ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(peg.x, peg.y, peg.r * 0.45, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  drawVerticalCoin3D(ctx, x, y, r, rot, isFreeStacker, isRewardCoin = false) {
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath();
    ctx.arc(x + 4.5, y + 6, r * 1.02, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(x, y);

    // 侧边金属齿圈厚度
    ctx.fillStyle = isFreeStacker ? '#0e7490' : (isRewardCoin ? '#9a3412' : '#78350f');
    ctx.beginPath();
    ctx.arc(1.5, 1.8, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.rotate(rot);

    const cg = ctx.createLinearGradient(-r, -r, r, r);
    if (isFreeStacker) {
      cg.addColorStop(0, '#ecfeff');
      cg.addColorStop(0.35, '#67e8f9');
      cg.addColorStop(0.55, '#ffffff');
      cg.addColorStop(1, '#0891b2');
    } else if (isRewardCoin) {
      // 奖励硬币带璀璨暖金光泽，清晰辨识不触发 SPIN
      cg.addColorStop(0, '#fffbeb');
      cg.addColorStop(0.3, '#fde047');
      cg.addColorStop(0.55, '#ffffff');
      cg.addColorStop(0.8, '#f97316');
      cg.addColorStop(1, '#9a3412');
    } else {
      cg.addColorStop(0, '#fef9c3');
      cg.addColorStop(0.32, '#f59e0b');
      cg.addColorStop(0.52, '#fffbeb');
      cg.addColorStop(0.78, '#d97706');
      cg.addColorStop(1, '#78350f');
    }
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = isFreeStacker ? '#cffafe' : (isRewardCoin ? '#fef08a' : '#fde68a');
    ctx.lineWidth = 1.3;
    ctx.stroke();

    ctx.strokeStyle = isFreeStacker ? 'rgba(14,116,144,0.55)' : 'rgba(120,53,15,0.58)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = isFreeStacker ? '#0e7490' : (isRewardCoin ? '#dc2626' : '#92400e');
    ctx.font = `bold ${r * 0.95}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★', 0.5, 1);
    ctx.fillStyle = isRewardCoin ? '#fef08a' : '#fffbeb';
    ctx.fillText('★', 0, 0.5);

    ctx.restore();
  }
}

/**
 * 下半部：真实三维可叠币推盘物理引擎（严格还原手绘图二）
 * - 上层活动盘为长方形（缩回到最里面时仍保留约 3 行硬币深度！）
 * - 下层固定盘向外展开为扇形大盘
 * - 扇形盘左右两侧斜边设有吃币黑洞（掉进侧洞不返还给玩家！）
 * - 硬币具有真实三维 (x, y, z) 坐标、厚度 H、层间摩擦、半搭斜倾角与挤压爬叠（鱼鳞叠起）物理！
 */
export class PusherPhysics {
  constructor(effects, callbacks) {
    this.effects = effects;
    this.callbacks = callbacks;

    // 3D 逻辑尺寸：使 y=0 处推动盘投影宽度精确等于上方整个 8 图案区宽度 (BOARD_RIGHT - BOARD_LEFT = 472px)！
    this.PERSP_NEAR_SCALE = 0.85;
    this.PERSP_DELTA_SCALE = 0.11;
    this.R = BOARD_COIN_RADIUS / this.PERSP_NEAR_SCALE;
    this.H = 4.4;            // 硬币真实物理厚度
    this.PUSHER_HALF_W = ((LAYOUT.BOARD_RIGHT - LAYOUT.BOARD_LEFT) * 0.5) / this.PERSP_NEAR_SCALE; // ~277.65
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
    this.cowlArtwork = new Map();

    this.seedInitialCoins();
    this.seedInitialTrayCoins(72);
  }

  /**
   * 初始化或补充硬币槽内的可视硬币堆
   */
  seedInitialTrayCoins(count = 65) {
    for (let i = 0; i < count; i++) {
      if (this.trayCoins.length >= 150) break;
      const tx = LAYOUT.TRAY_LEFT + 30 + Math.random() * (LAYOUT.TRAY_RIGHT - LAYOUT.TRAY_LEFT - 60);
      const ty = LAYOUT.TRAY_TOP_Y + 22 + Math.random() * (LAYOUT.TRAY_BOTTOM_Y - LAYOUT.TRAY_TOP_Y - 38);
      this.trayCoins.push({
        x: tx,
        y: ty,
        rot: Math.random() * Math.PI * 2,
        tilt: (Math.random() - 0.5) * 0.26,
        tint: Math.random() < 0.14 ? 'silver' : 'gold',
      });
    }
    this.trayCoins.sort((a, b) => a.y - b.y);
  }

  /**
   * 玩家投币时从下方硬币槽取出一枚硬币
   */
  takeCoinFromTray() {
    if (this.trayCoins.length > 0) {
      const idx = this.trayCoins.length - 1;
      const c = this.trayCoins.splice(idx, 1)[0];
      this.pickupCoins.push({
        x: c.x,
        y: c.y,
        tx: LAYOUT.TRAY_RIGHT - 18,
        ty: LAYOUT.TRAY_TOP_Y - 8,
        t: 0,
        tint: c.tint,
      });
    }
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

  /**
   * 硬币从上方 8 个图案区落下 -> 1:1 精确反解透视横坐标，从哪落下去就垂直落到推盘完全对应的位置！
   */
  dropCoinFromTop(canvasX, tint = 'gold') {
    const y = 20 + Math.random() * 24;
    const scale = this.project3D(0, y).scale;
    const x = (canvasX - LAYOUT.W / 2) / scale;
    const c = this.makeCoin(x, y, this.PUSHER_Z + 18, tint, true);
    c.vz = -65;
    this.coins.push(c);
    audio.playCoinClink?.();
  }

  triggerDropOut(idx, mode) {
    const c = this.coins[idx];
    c.removed = true;
    const pt = this.project3D(c.x, c.y, c.z);
    this.coins.splice(idx, 1);

    if (mode === 'front') {
      // 从正前方扇形盘边缘推落掉出 -> 真实坠落并弹跳进入下方的不锈钢硬币槽！
      const clampedX = Math.max(LAYOUT.TRAY_LEFT + 28, Math.min(LAYOUT.TRAY_RIGHT - 28, pt.x));
      const targetY = LAYOUT.TRAY_TOP_Y + 22 + Math.random() * (LAYOUT.TRAY_BOTTOM_Y - LAYOUT.TRAY_TOP_Y - 38);
      this.fallingCoins.push({
        x: pt.x,
        y: pt.y,
        vx: (clampedX - pt.x) * 1.8 + (Math.random() - 0.5) * 26,
        vy: 55 + Math.random() * 25,
        targetY,
        scale: pt.scale,
        tint: c.tint,
        spin: 0,
      });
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
      f.vy += 680 * dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.spin += 10 * dt;

      // 限制在硬币槽左右侧壁之内
      if (f.x < LAYOUT.TRAY_LEFT + 22) {
        f.x = LAYOUT.TRAY_LEFT + 22;
        f.vx = Math.abs(f.vx) * 0.5;
      } else if (f.x > LAYOUT.TRAY_RIGHT - 22) {
        f.x = LAYOUT.TRAY_RIGHT - 22;
        f.vx = -Math.abs(f.vx) * 0.5;
      }

      if (f.y >= f.targetY) {
        f.y = f.targetY;
        // 沉稳落入不锈钢硬币槽底（几乎不弹跳），直接入槽堆积并结算！
        this.effects.burst(f.x, f.y - 2, '#ffd452', 5);
        audio.playCoinCollected();
        this.trayCoins.push({
          x: f.x,
          y: f.y,
          rot: Math.random() * Math.PI * 2,
          tilt: (Math.random() - 0.5) * 0.26,
          tint: f.tint,
        });
        if (this.trayCoins.length > 160) {
          this.trayCoins.shift();
        }
        this.effects.floatText(f.x, f.y - 12, '+1 入槽', '#fef08a', 12);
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

  /**
   * 真实 3D 俯视透视投影：将物理坐标 (x, y, z) 投射到画布像素坐标
   * 在 y = 0 处：PUSHER_HALF_W * PERSP_NEAR_SCALE = 236px，精确对齐上方整个 8 图案区 [BOARD_LEFT, BOARD_RIGHT]！
   */
  project3D(x, y, z = 0) {
    const depthT = y / this.FAN_END_Y;
    // 推板全行程与图案区等宽，只有下层前沿的透视向外展开。
    const frontT = Math.max(0, (y - this.PUSHER_MAX_Y) / (this.FAN_END_Y - this.PUSHER_MAX_Y));
    const perspScale = this.PERSP_NEAR_SCALE + frontT * this.PERSP_DELTA_SCALE;
    const screenX = LAYOUT.W * 0.5 + x * perspScale;
    const baseY = LAYOUT.BED_TOP_Y + 6 + Math.pow(Math.max(0, depthT), 1.05) * (LAYOUT.BED_BOTTOM_Y - LAYOUT.BED_TOP_Y - 10);
    const screenY = baseY - z * perspScale * 0.92;
    return { x: screenX, y: screenY, scale: perspScale };
  }

  render(ctx, creditsCount = 0) {
    const topY = LAYOUT.BED_TOP_Y - 4;

    ctx.save();
    // 严格裁剪在铭牌底沿以下，使新币真实从铭牌底下的黑槽里吐出，绝不越过 HAPPINESS & FUNNY 铭牌！
    ctx.beginPath();
    ctx.rect(0, topY, LAYOUT.W, LAYOUT.H - topY);
    ctx.clip();

    // 1. 最底层深渊暗舱
    ctx.fillStyle = '#030712';
    ctx.fillRect(0, topY, LAYOUT.W, LAYOUT.H - topY);

    // 2. 绘制最底部真实 3D 不锈钢硬币槽（接币盘）及槽内堆积的硬币
    this.renderCoinTray(ctx, creditsCount);

    // 3. 绘制第二层固定金属底盘（活动区与第一层重合，推到最外边后纯直线外扩，前端纯水平直线）
    this.renderFanLowerDeck(ctx);

    // 4. 先渲染下层底盘上的硬币（!onUpperDeck），按深度 y 从里到外、高度 z 从低到高严格排序
    const lowerCoins = this.coins
      .filter(c => !c.onUpperDeck)
      .sort((a, b) => (a.y - b.y) || (a.z - b.z));

    const behindPusherLower = lowerCoins.filter(c => c.y <= this.pusherY + 2);
    const frontOfPusherLower = lowerCoins.filter(c => c.y > this.pusherY + 2);

    for (const c of behindPusherLower) {
      this.drawCoin3DRealistic(ctx, c, 0);
    }

    // 5. 绘制上层长方形活动推盘（还原真机图二深灰黑金属铆钉厚立板）
    this.renderRectangularPusher(ctx);

    // 6. 绘制长方形推盘前方的下层硬币堆
    for (const c of frontOfPusherLower) {
      this.drawCoin3DRealistic(ctx, c, 0);
    }

    // 7. 绘制上层长方形推盘上的硬币堆（onUpperDeck）
    const upperCoins = this.coins
      .filter(c => c.onUpperDeck)
      .sort((a, b) => (a.y - b.y) || (a.z - b.z));

    for (const c of upperCoins) {
      this.drawCoin3DRealistic(ctx, c, this.PUSHER_Z);
    }

    // 两侧封闭护台覆盖盘边和进入回收口的硬币。
    this.renderSideMagicCowls(ctx);

    // 10. 绘制从正前水平断崖推落掉入下方硬币槽的赢币动画
    for (const f of this.fallingCoins) {
      ctx.save();
      this.drawSimpleFallingCoin(ctx, f.x, f.y, f.scale * 0.96, f.tint, f.spin);
      ctx.restore();
    }

    // 11. 绘制硬币槽前唇立体挡边
    this.renderCoinTrayFrontLip(ctx, creditsCount);

    // 12. 绘制玩家投币时从硬币槽飞出的取币残影
    for (const p of this.pickupCoins) {
      const px = p.x + (p.tx - p.x) * p.t;
      const py = p.y + (p.ty - p.y) * p.t - Math.sin(p.t * Math.PI) * 26;
      ctx.save();
      ctx.globalAlpha = 1 - p.t * 0.75;
      this.drawSimpleFallingCoin(ctx, px, py, 0.88, p.tint, p.t * 4);
      ctx.restore();
    }

    // 13. 前挡钢化玻璃微反光
    ctx.save();
    const glassG = ctx.createLinearGradient(0, 0, LAYOUT.W, LAYOUT.BED_TOP_Y);
    glassG.addColorStop(0, 'rgba(255,255,255,0.035)');
    glassG.addColorStop(0.3, 'rgba(255,255,255,0)');
    glassG.addColorStop(0.35, 'rgba(255,255,255,0.05)');
    glassG.addColorStop(0.4, 'rgba(255,255,255,0)');
    ctx.fillStyle = glassG;
    ctx.fillRect(0, 0, LAYOUT.W, LAYOUT.BED_TOP_Y);
    ctx.restore();

    ctx.restore();
  }

  /**
   * 绘制真实街机底部的 3D 不锈钢硬币槽（接币盘内胆 + 槽内堆积硬币）
   */
  renderCoinTray(ctx) {
    const tl = LAYOUT.TRAY_LEFT;
    const tr = LAYOUT.TRAY_RIGHT;
    const tt = LAYOUT.TRAY_TOP_Y;
    const tb = LAYOUT.TRAY_BOTTOM_Y;

    ctx.save();
    // 槽外框金属斜壁底座
    const rimG = ctx.createLinearGradient(tl - 14, tt, tr + 14, tb + 6);
    rimG.addColorStop(0, '#334155');
    rimG.addColorStop(0.25, '#94a3b8');
    rimG.addColorStop(0.5, '#e2e8f0');
    rimG.addColorStop(0.75, '#64748b');
    rimG.addColorStop(1, '#1e293b');
    ctx.fillStyle = rimG;
    ctx.beginPath();
    ctx.moveTo(tl + 8, tt - 4);
    ctx.lineTo(tr - 8, tt - 4);
    ctx.lineTo(tr + 12, tb + 4);
    ctx.lineTo(tl - 12, tb + 4);
    ctx.closePath();
    ctx.fill();

    // 槽内深凹不锈钢内胆
    const wellG = ctx.createLinearGradient(0, tt, 0, tb);
    wellG.addColorStop(0, '#020617');
    wellG.addColorStop(0.35, '#0f172a');
    wellG.addColorStop(0.78, '#1e293b');
    wellG.addColorStop(1, '#090d16');
    ctx.fillStyle = wellG;
    ctx.beginPath();
    ctx.moveTo(tl + 16, tt + 3);
    ctx.lineTo(tr - 16, tt + 3);
    ctx.lineTo(tr + 2, tb - 10);
    ctx.lineTo(tl - 2, tb - 10);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 裁剪在槽内绘制堆积的硬币群
    ctx.save();
    ctx.clip();
    for (const tc of this.trayCoins) {
      this.drawTrayStackCoin(ctx, tc.x, tc.y, tc.tilt, tc.tint);
    }
    ctx.restore();

    ctx.restore();
  }

  /**
   * 硬币槽前唇立体金属护边（包裹住槽内硬币前缘，呈现真实接币盆深度感）
   */
  renderCoinTrayFrontLip(ctx, creditsCount) {
    const tl = LAYOUT.TRAY_LEFT - 12;
    const tr = LAYOUT.TRAY_RIGHT + 12;
    const lipTop = LAYOUT.TRAY_BOTTOM_Y - 14;
    const lipH = 20;

    ctx.save();
    const lipG = ctx.createLinearGradient(0, lipTop, 0, lipTop + lipH);
    lipG.addColorStop(0, '#f1f5f9');
    lipG.addColorStop(0.3, '#94a3b8');
    lipG.addColorStop(0.75, '#334155');
    lipG.addColorStop(1, '#0f172a');
    ctx.fillStyle = lipG;
    ctx.beginPath();
    ctx.roundRect(tl, lipTop, tr - tl, lipH, 6);
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 中央硬币槽黄铜铭牌
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(LAYOUT.W / 2 - 142, lipTop + 2.5, 284, 15, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fde047';
    ctx.font = '800 10px "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`🪙 硬币槽 COIN TRAY · 推落入槽可用币: ${creditsCount}`, LAYOUT.W / 2, lipTop + 10.5);
    ctx.restore();
  }

  drawTrayStackCoin(ctx, x, y, tilt, tint) {
    const rx = BOARD_COIN_RADIUS;
    const ry = rx * 0.58;
    const rim = 3.4;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(tilt);

    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.ellipse(1.5, rim + 1.8, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = tint === 'silver' ? '#475569' : '#92400e';
    ctx.beginPath();
    ctx.moveTo(-rx, 0);
    ctx.lineTo(-rx, rim);
    ctx.ellipse(0, rim, rx, ry, 0, Math.PI, 0, true);
    ctx.lineTo(rx, 0);
    ctx.closePath();
    ctx.fill();

    const g = ctx.createLinearGradient(-rx, -ry, rx, ry);
    if (tint === 'silver') {
      g.addColorStop(0, '#f8fafc');
      g.addColorStop(0.5, '#cbd5e1');
      g.addColorStop(1, '#64748b');
    } else {
      g.addColorStop(0, '#fef9c3');
      g.addColorStop(0.45, '#f59e0b');
      g.addColorStop(1, '#b45309');
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = tint === 'silver' ? '#e2e8f0' : '#fde68a';
    ctx.lineWidth = 0.9;
    ctx.stroke();

    ctx.restore();
  }

  /**
   * 1:1 还原真机实拍图二：左右两侧立体「镀铬双轨不锈钢包边 + 橙黄马戏团魔术师侧翼护台」
   * - 活动区 [0, PUSHER_MAX_Y] 紧贴第一层推盘边缘；
   * - 超过 PUSHER_MAX_Y 后呈纯直线斜向外侧张开至机箱前角；
   * - 镀铬立边悬挑在第二层盘面上方一点点，底下是一道隐蔽的暗影吃币缝，正面完全看不到外露的侧漏洞！
   */
  renderSideMagicCowls(ctx) {
    const hw = this.PUSHER_HALF_W;
    const yKnee = this.PUSHER_MAX_Y;
    const yFront = this.fanFrontEdgeY();
    // 在下层台面上悬挑一个币半径，挡住盘边与回收空间。
    const lipKnee = hw - this.R;
    const maxRailW = this.railHalfWidth(yFront) - this.R;

    [-1, 1].forEach(sign => {
      const outerX = sign < 0 ? 0 : LAYOUT.W;

      // 关键 3D 锚点：上层护台顶面 (z = 22) 与悬挑镀铬护栏底边 (z = 6.5) 及底盘面 (z = 0)
      const topBack  = this.project3D(sign * hw, 0, 22);
      const topKnee  = this.project3D(sign * lipKnee, yKnee, 20);
      const topFront = this.project3D(sign * maxRailW, yFront, 16);

      const botBack  = this.project3D(sign * hw, 0, this.PUSHER_Z);
      const botKnee  = this.project3D(sign * lipKnee, yKnee, 6.5);
      const botFront = this.project3D(sign * maxRailW, yFront, 6.0);

      const floorKneeIn  = this.project3D(sign * (lipKnee - 5), yKnee, 0);
      const floorFrontIn = this.project3D(sign * (maxRailW - 10), yFront, 0);
      const floorKneeOut = this.project3D(sign * (lipKnee + 5), yKnee, 0);
      const floorFrontOut = this.project3D(sign * (maxRailW + 10), yFront, 0);

      ctx.save();

      // 1. 悬挑镀铬护栏下方投射在第二层底盘与边缘硬币上的深邃内凹暗槽阴影（隐蔽吃币缝！）
      const slotShade = ctx.createLinearGradient(floorKneeIn.x, 0, floorKneeOut.x, 0);
      slotShade.addColorStop(0, 'rgba(0, 0, 0, 0)');
      slotShade.addColorStop(0.55, 'rgba(2, 6, 23, 0.78)');
      slotShade.addColorStop(1, 'rgba(0, 0, 0, 0.96)');
      ctx.fillStyle = slotShade;
      ctx.beginPath();
      ctx.moveTo(floorKneeIn.x, floorKneeIn.y);
      ctx.lineTo(floorFrontIn.x, floorFrontIn.y);
      ctx.lineTo(floorFrontOut.x, floorFrontOut.y);
      ctx.lineTo(floorKneeOut.x, floorKneeOut.y);
      ctx.closePath();
      ctx.fill();

      // 2. 机箱前下角深色金属基座（衔接护台前端到底部硬币槽两侧）
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.moveTo(outerX, topFront.y);
      ctx.lineTo(topFront.x, topFront.y);
      ctx.lineTo(botFront.x, botFront.y + 18);
      ctx.lineTo(outerX, botFront.y + 18);
      ctx.closePath();
      ctx.fill();

      // 3. 镀铬不锈钢折弯立体侧壁（图二护台内侧厚实的镜面金属双导轨立面！）
      const drawChromeFace = (p1, p2, p3, p4) => {
        const cg = ctx.createLinearGradient(p1.x, p1.y, p3.x, p3.y);
        cg.addColorStop(0, '#f8fafc');
        cg.addColorStop(0.28, '#94a3b8');
        cg.addColorStop(0.52, '#0f172a');
        cg.addColorStop(0.76, '#e2e8f0');
        cg.addColorStop(1, '#475569');
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.moveTo(p1.x, p1.y);
        ctx.lineTo(p2.x, p2.y);
        ctx.lineTo(p3.x, p3.y);
        ctx.lineTo(p4.x, p4.y);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#f1f5f9';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      };

      // 上半段活动区重合镀铬直立壁 + 下半段纯直线外扩悬挑镀铬斜护梁
      drawChromeFace(topBack, topKnee, botKnee, botBack);
      drawChromeFace(topKnee, topFront, botFront, botKnee);

      // 镀铬斜护梁中间的立体凹槽腰线（还原图二双层不锈钢折边质感）
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo((topKnee.x + botKnee.x) * 0.5, (topKnee.y + botKnee.y) * 0.5);
      ctx.lineTo((topFront.x + botFront.x) * 0.5, (topFront.y + botFront.y) * 0.5);
      ctx.stroke();

      // 图二拐角处（y = PUSHER_MAX_Y）与前端角部的镀铬阶梯连接扣件与十字螺丝铆钉
      [topKnee, topFront].forEach((joint, jIdx) => {
        const bw = 9;
        const bh = jIdx === 0 ? 15 : 13;
        ctx.fillStyle = '#e2e8f0';
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(joint.x - bw * 0.5, joint.y - 2, bw, bh, 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#475569';
        ctx.beginPath();
        ctx.arc(joint.x, joint.y + 4, 2, 0, Math.PI * 2);
        ctx.arc(joint.x, joint.y + bh - 4, 2, 0, Math.PI * 2);
        ctx.fill();
      });

      // 4. 侧翼护台顶面（橙黄放射马戏团彩绘面板 + 镀铬折边内衬）
      const cowlPoly = () => {
        ctx.beginPath();
        ctx.moveTo(outerX, LAYOUT.BED_TOP_Y - 4);
        ctx.lineTo(topBack.x - sign * 3, topBack.y);
        ctx.lineTo(topKnee.x - sign * 3, topKnee.y);
        ctx.lineTo(topFront.x - sign * 3, topFront.y);
        ctx.lineTo(outerX, topFront.y + 6);
        ctx.closePath();
      };

      ctx.save();
      cowlPoly();
      ctx.clip();

      ctx.fillStyle = '#ae701f';
      ctx.fillRect(0, topBack.y, LAYOUT.W, topFront.y - topBack.y + 6);
      if (cabinetPhoto.complete && cabinetPhoto.naturalWidth) {
        if (!this.cowlArtwork.has(sign)) {
          this.cowlArtwork.set(sign, this.buildCowlArtwork(sign, topBack, topKnee, topFront));
        }
        const texture = this.cowlArtwork.get(sign);
        ctx.drawImage(texture, sign < 0 ? 0 : LAYOUT.W - texture.width, topBack.y);
      }

      ctx.restore(); // end cowl clip

      // 侧翼护台内沿亮银镀铬包边条与一排细密铆钉高光
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(topBack.x - sign * 2, topBack.y);
      ctx.lineTo(topKnee.x - sign * 2, topKnee.y);
      ctx.lineTo(topFront.x - sign * 2, topFront.y);
      ctx.stroke();

      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.0;
      ctx.stroke();

      ctx.restore();
    });
  }

  // 从实拍照片两侧逐行取顶面彩绘，贴合护台轮廓。仅在图片加载后生成一次。
  buildCowlArtwork(sign, back, knee, front) {
    const left = sign < 0;
    const outerX = left ? 0 : LAYOUT.W;
    const widthAt = pt => Math.abs(pt.x - outerX) + 4;
    const height = Math.ceil(front.y - back.y + 6);
    const texture = document.createElement('canvas');
    texture.width = Math.ceil(Math.max(widthAt(back), widthAt(knee), widthAt(front)));
    texture.height = height;
    const ctx = texture.getContext('2d');
    // 两段内沿的折点对应照片里彩绘面板转向前角的位置。
    const photoRim = left ? [[166, 1], [160, 47], [17, 141]]
                         : [[534, 1], [537, 75], [650, 199]];
    const kneeRow = knee.y - back.y;
    for (let row = 0; row < height; row++) {
      const rear = row < kneeRow;
      const t = rear ? row / kneeRow : (row - kneeRow) / (height - kneeRow);
      const a = photoRim[rear ? 0 : 1];
      const b = photoRim[rear ? 1 : 2];
      const rimX = a[0] + (b[0] - a[0]) * t;
      const photoY = a[1] + (b[1] - a[1]) * t;
      const fromWidth = widthAt(rear ? back : knee);
      const width = fromWidth + (widthAt(rear ? knee : front) - fromWidth) * t;
      ctx.drawImage(cabinetPhoto, left ? 0 : rimX, photoY,
        left ? rimX : cabinetPhoto.width - rimX, 1,
        left ? 0 : texture.width - width, row, width, 1);
    }
    return texture;
  }

  renderFanLowerDeck(ctx) {
    // 第二层底盘轮廓：[yStart ~ PUSHER_MAX_Y] 与第一层等宽重合 -> [PUSHER_MAX_Y ~ yFront] 纯直线斜向外扩 -> 最前端纯水平直线
    const yStart = 84;
    const yExpand = this.PUSHER_MAX_Y;
    const yFront = this.fanFrontEdgeY();
    const maxW = this.railHalfWidth(yFront) + 12; // 延伸进两侧悬挑镀铬护栏下方一点，无缝衔接暗槽

    const pBackR = this.project3D(this.PUSHER_HALF_W, yStart, 0);
    const pKneeR = this.project3D(this.PUSHER_HALF_W, yExpand, 0);
    const pFrontR = this.project3D(maxW, yFront, 0);
    const pFrontL = this.project3D(-maxW, yFront, 0);
    const pKneeL = this.project3D(-this.PUSHER_HALF_W, yExpand, 0);
    const pBackL = this.project3D(-this.PUSHER_HALF_W, yStart, 0);
    const ptsTop = [pBackR, pKneeR, pFrontR, pFrontL, pKneeL, pBackL];

    ctx.save();
    // 1. 最前端纯水平直线深黑金属断崖立面 + 银白亮面金属压条（1:1 还原图二最下方横贯左右的黑色前唇与银白金属条！）
    const pFrontR_low = this.project3D(maxW, yFront, -15);
    const pFrontL_low = this.project3D(-maxW, yFront, -15);
    ctx.beginPath();
    ctx.moveTo(pFrontR.x, pFrontR.y);
    ctx.lineTo(pFrontL.x, pFrontL.y);
    ctx.lineTo(pFrontL_low.x, pFrontL_low.y);
    ctx.lineTo(pFrontR_low.x, pFrontR_low.y);
    ctx.closePath();
    const cliffG = ctx.createLinearGradient(0, pFrontL.y, 0, pFrontL_low.y);
    cliffG.addColorStop(0, '#0f172a');
    cliffG.addColorStop(0.55, '#1e293b');
    cliffG.addColorStop(1, '#020617');
    ctx.fillStyle = cliffG;
    ctx.fill();

    // 图二断崖下方标志性的纯水平银白色金属亮条
    const stripY = (pFrontL.y + pFrontL_low.y) * 0.52;
    const stripG = ctx.createLinearGradient(60, 0, LAYOUT.W - 60, 0);
    stripG.addColorStop(0, '#64748b');
    stripG.addColorStop(0.2, '#e2e8f0');
    stripG.addColorStop(0.5, '#ffffff');
    stripG.addColorStop(0.8, '#e2e8f0');
    stripG.addColorStop(1, '#64748b');
    ctx.fillStyle = stripG;
    ctx.fillRect(pFrontL.x + 10, stripY, pFrontR.x - pFrontL.x - 20, 4.2);

    // 2. 第二层深色镜面不锈钢拉丝顶面（还原图二深钢灰反射底板质感）
    ctx.beginPath();
    ptsTop.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();

    const deckG = ctx.createLinearGradient(60, LAYOUT.BED_TOP_Y + 50, LAYOUT.W - 60, LAYOUT.BED_BOTTOM_Y);
    deckG.addColorStop(0, '#1e293b');
    deckG.addColorStop(0.32, '#334155');
    deckG.addColorStop(0.52, '#64748b');
    deckG.addColorStop(0.72, '#334155');
    deckG.addColorStop(1, '#1e293b');
    ctx.fillStyle = deckG;
    ctx.fill();

    // 纵向金属拉丝微反光纹
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1.1;
    for (let k = -5; k <= 5; k++) {
      const p1 = this.project3D(k * 46, 100, 0);
      const p2 = this.project3D(k * 52, yFront, 0);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    }

    // 前端纯水平断崖亮边线
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(pFrontL.x, pFrontL.y);
    ctx.lineTo(pFrontR.x, pFrontR.y);
    ctx.stroke();

    ctx.restore();
  }

  /**
   * 绘制上层长方形活动推盘（宽度与上方 8 图案总宽完全一致，前立面还原真机图二的深灰黑铆钉厚金属推板！）
   */
  renderRectangularPusher(ctx) {
    const hw = this.PUSHER_HALF_W;
    const py = this.pusherY;
    const pz = this.PUSHER_Z;

    const bL = this.project3D(-hw, 0, pz);
    const bR = this.project3D(hw, 0, pz);
    const fR = this.project3D(hw, py, pz);
    const fL = this.project3D(-hw, py, pz);

    const fL_bot = this.project3D(-hw, py, 0);
    const fR_bot = this.project3D(hw, py, 0);

    ctx.save();

    // 1. 推盘前缘投射在第二层底盘上的深邃动态阴影
    const shL = this.project3D(-hw, py + 18, 0);
    const shR = this.project3D(hw, py + 18, 0);
    const shG = ctx.createLinearGradient(0, fL_bot.y, 0, shL.y);
    shG.addColorStop(0, 'rgba(0, 0, 0, 0.76)');
    shG.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = shG;
    ctx.beginPath();
    ctx.moveTo(fL_bot.x, fL_bot.y);
    ctx.lineTo(fR_bot.x, fR_bot.y);
    ctx.lineTo(shR.x, shR.y);
    ctx.lineTo(shL.x, shL.y);
    ctx.closePath();
    ctx.fill();

    // 2. 长方形推盘不锈钢顶面
    const topG = ctx.createLinearGradient(bL.x, bL.y, fR.x, fR.y);
    topG.addColorStop(0, '#1e293b');
    topG.addColorStop(0.45, '#475569');
    topG.addColorStop(0.72, '#64748b');
    topG.addColorStop(1, '#334155');
    ctx.fillStyle = topG;
    ctx.beginPath();
    ctx.moveTo(bL.x, bL.y);
    ctx.lineTo(bR.x, bR.y);
    ctx.lineTo(fR.x, fR.y);
    ctx.lineTo(fL.x, fL.y);
    ctx.closePath();
    ctx.fill();

    // 推盘后沿（紧接 8 个图案与铭牌下方）的出币暗缝阴影
    const backShade = ctx.createLinearGradient(0, bL.y, 0, bL.y + 22);
    backShade.addColorStop(0, 'rgba(0,0,0,0.88)');
    backShade.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = backShade;
    ctx.fill();

    // 3. 还原真机图二：深黑灰色厚金属推板前立面 + 一横排银亮圆铆钉 + 底部防卡币齿槽！
    const faceG = ctx.createLinearGradient(0, fL.y, 0, fL_bot.y);
    faceG.addColorStop(0, '#475569');
    faceG.addColorStop(0.22, '#1e293b');
    faceG.addColorStop(0.85, '#0f172a');
    faceG.addColorStop(1, '#020617');
    ctx.fillStyle = faceG;
    ctx.beginPath();
    ctx.moveTo(fL.x, fL.y);
    ctx.lineTo(fR.x, fR.y);
    ctx.lineTo(fR_bot.x, fR_bot.y);
    ctx.lineTo(fL_bot.x, fL_bot.y);
    ctx.closePath();
    ctx.fill();

    // 推板前上沿亮金属倒角线
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(fL.x, fL.y);
    ctx.lineTo(fR.x, fR.y);
    ctx.stroke();

    // 图二标志性细节：推板立面中央一横排银白色金属圆铆钉 & 底沿导槽齿口
    const rivetCount = 13;
    const rivetY = (fL.y + fL_bot.y) * 0.46;
    for (let i = 1; i <= rivetCount; i++) {
      const rx = fL.x + (i / (rivetCount + 1)) * (fR.x - fL.x);
      ctx.fillStyle = '#cbd5e1';
      ctx.beginPath();
      ctx.arc(rx, rivetY, 1.5, 0, Math.PI * 2);
      ctx.fill();

      // 底沿细小导轨防卡齿槽
      ctx.fillStyle = '#020617';
      ctx.fillRect(rx - 3, fL_bot.y - 2.6, 6, 2.6);
    }

    ctx.restore();
  }

  /**
   * 超写实 3D 硬币绘制（支持真实叠层高度投影、斜搭倾角与侧边金属齿轮刻纹！）
   */
  drawCoin3DRealistic(ctx, c, refFloorZ) {
    const pt = this.project3D(c.x, c.y, c.z + this.H); // 币顶面中心
    const ptBot = this.project3D(c.x, c.y, c.z);       // 币底面中心
    const rx = this.R * pt.scale * 1.02;
    const ry = this.R * pt.scale * 0.56;
    const rimH = Math.max(2.5, ptBot.y - pt.y);

    // 计算这枚硬币相对所属台面的悬浮/叠压层高，用于拉大阴影偏移凸显“叠在别的硬币上”！
    const stackLift = Math.max(0, c.z - refFloorZ);
    const shadowOffX = 1.6 + stackLift * 0.28;
    const shadowOffY = 2.0 + stackLift * 0.36;

    ctx.save();

    // 1. 投射在下层硬币或底盘上的立体接触软阴影
    ctx.fillStyle = stackLift > 1.5 ? 'rgba(0, 0, 0, 0.52)' : 'rgba(0, 0, 0, 0.38)';
    ctx.beginPath();
    ctx.ellipse(ptBot.x + shadowOffX, ptBot.y + shadowOffY, rx * 1.03, ry * 0.96, c.tiltX * 0.5, 0, Math.PI * 2);
    ctx.fill();

    // 斜搭旋转与视角微调
    ctx.translate(pt.x, pt.y);
    ctx.rotate(c.tiltX * 0.65);
    const tiltRy = Math.max(ry * 0.55, ry * (1 - c.tiltY * 0.45));

    // 2. 硬币圆柱体侧边壁厚 + 真实防滑齿轮刻纹（Milled Rim）
    const edgeG = ctx.createLinearGradient(-rx, 0, rx, 0);
    if (c.tint === 'silver') {
      edgeG.addColorStop(0, '#1e293b');
      edgeG.addColorStop(0.3, '#cbd5e1');
      edgeG.addColorStop(0.55, '#f8fafc');
      edgeG.addColorStop(0.8, '#64748b');
      edgeG.addColorStop(1, '#0f172a');
    } else {
      edgeG.addColorStop(0, '#451a03');
      edgeG.addColorStop(0.28, '#d97706');
      edgeG.addColorStop(0.52, '#fef08a');
      edgeG.addColorStop(0.78, '#b45309');
      edgeG.addColorStop(1, '#451a03');
    }
    ctx.fillStyle = edgeG;
    ctx.beginPath();
    ctx.moveTo(-rx, 0);
    ctx.lineTo(-rx, rimH);
    ctx.ellipse(0, rimH, rx, tiltRy, 0, Math.PI, 0, true);
    ctx.lineTo(rx, 0);
    ctx.closePath();
    ctx.fill();

    // 侧边精细金属竖向齿纹
    ctx.strokeStyle = c.tint === 'silver' ? 'rgba(15,23,42,0.32)' : 'rgba(69,26,3,0.36)';
    ctx.lineWidth = 0.85;
    for (let k = -5; k <= 5; k++) {
      const gx = (k / 6) * rx * 0.92;
      const arcDrop = Math.sqrt(Math.max(0, 1 - (gx / rx) * (gx / rx))) * tiltRy;
      ctx.beginPath();
      ctx.moveTo(gx, arcDrop * 0.85);
      ctx.lineTo(gx, rimH + arcDrop * 0.85);
      ctx.stroke();
    }

    // 3. 硬币顶面（高光随斜搭倾角动态流动！）
    const lightShiftX = c.tiltX * rx * 1.4;
    const topG = ctx.createLinearGradient(-rx * 0.85 + lightShiftX, -tiltRy, rx * 0.85 + lightShiftX, tiltRy);
    if (c.tint === 'silver') {
      topG.addColorStop(0, '#f8fafc');
      topG.addColorStop(0.38, '#cbd5e1');
      topG.addColorStop(0.56, '#ffffff');
      topG.addColorStop(0.85, '#94a3b8');
      topG.addColorStop(1, '#475569');
    } else {
      topG.addColorStop(0, '#fef9c3');
      topG.addColorStop(0.35, '#f59e0b');
      topG.addColorStop(0.54, '#ffffff');
      topG.addColorStop(0.82, '#d97706');
      topG.addColorStop(1, '#92400e');
    }
    ctx.fillStyle = topG;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, tiltRy, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = c.tint === 'silver' ? '#f1f5f9' : '#fef08a';
    ctx.lineWidth = 1.05;
    ctx.stroke();

    // 4. 顶面内凹浮雕压纹圆环 + 皇冠五角星图案
    ctx.strokeStyle = c.tint === 'silver' ? 'rgba(51,65,85,0.48)' : 'rgba(120,53,15,0.52)';
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 0.72, tiltRy * 0.72, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.save();
    ctx.scale(1, tiltRy / Math.max(1, rx));
    ctx.rotate(c.rot);
    ctx.fillStyle = c.tint === 'silver' ? 'rgba(71,85,105,0.65)' : 'rgba(146,64,14,0.65)';
    ctx.font = `900 ${Math.round(rx * 0.72)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('★', 0, 0.5);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillText('★', -0.6, -0.4);
    ctx.restore();

    ctx.restore();
  }

  drawSimpleFallingCoin(ctx, x, y, scale, tint, spin = 0.3) {
    const rx = this.R * scale;
    const ry = Math.max(3.5, Math.abs(Math.cos(spin)) * this.R * scale * 0.72);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.sin(spin) * 0.35);
    const g = ctx.createLinearGradient(-rx, -ry, rx, ry);
    if (tint === 'silver') {
      g.addColorStop(0, '#f8fafc');
      g.addColorStop(1, '#64748b');
    } else {
      g.addColorStop(0, '#fef08a');
      g.addColorStop(0.5, '#f59e0b');
      g.addColorStop(1, '#92400e');
    }
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fef9c3';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.restore();
  }
}
