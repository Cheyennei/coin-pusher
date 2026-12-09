import {
  LAYOUT,
  SYMBOLS,
  MAGICIAN_INDEX,
  REEL_SYMBOLS,
  PAYLINES,
  MARY_COLS,
  MARY_ROWS,
  MARY_RING,
  STACKER_MULTIPLIERS,
  drawSymbolIcon,
  drawNotchedTicketPlaque,
} from './config.js';
import { JACKPOT_BASE, jackpotOdds, wealthOddsMultiplier } from './jackpots.js';
import { audio } from './audio.js';

/**
 * 中央液晶大屏渲染与状态控制（高还原参考图一主界面 & 参考图二叠叠乐界面 & 小玛丽界面）
 */
export class CenterScreen {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.drawIcon=drawSymbolIcon;

    // 'slot' | 'mary' | 'stacker'
    this.mode = 'slot';

    // 3x3 九宫格（行优先 0..8：初始摆出参考图一同款展示图面！）
    // 图一展示：[帽(1), 水晶(4), 扇(0), 盒(2), 戒(6), 伞(5), 杯(7), 球(3), 帽(1)]
    this.grid = [1, 4, 0, 2, 6, 5, 7, 3, 1];
    this.displayGrid = [...this.grid];
    this.spinning = false;
    this.spinElapsed = 0;
    this.missHold = 0;
    this.colStopped = [true, true, true];
    this.reelStrips = [[], [], []];
    this.reelPos = [0, 0, 0];
    this.reelTarget = [0, 0, 0];
    this.reelBounce = [0, 0, 0];
    this.lastTickStep = 0;

    // 屏幕右侧数值记录
    this.lastWinAmount = 0;

    // 中奖高亮与弹窗
    this.winningLines = [];
    this.pendingReward = null; // 先展示连线 1.5s，再弹出奖励横幅并发放奖币
    this.banner = null;
    this.pendingMiniGame = null;
    this.pendingMiniTimer = 0;

    // 小玛丽状态
    this.mary = {
      active: false,
      phase: 'spin',
      cursor: 0,
      stepsLeft: 0,
      stepTimer: 0,
      totalWon: 0,
      rounds: 0,
      lastHitText: '',
      pauseTimer: 0,
    };

    // 叠叠乐状态
    this.stacker = {
      active: false,
      counts: new Array(8).fill(0),
      coinsLeftToDrop: 6,
      coinsLanded: 0,
      timeLeft: 30,
      finished: false,
      finishTimer: 0,
      finishReason: '',
      totalWon: 0,
    };

    this.animTime = 0;
  }

  weightedRandomSymbol() {
    const total = REEL_SYMBOLS.reduce((s, item) => s + item.weight, 0);
    let r = Math.random() * total;
    for (let i = 0; i < REEL_SYMBOLS.length; i++) {
      r -= REEL_SYMBOLS[i].weight;
      if (r <= 0) return i;
    }
    return 0;
  }

  /**
   * 构造无中奖连线的九宫格（保留真实二连听牌感，但避免意外串出大奖）
   */
  buildMissGrid() {
    const g = new Array(9).fill(0).map(() => this.weightedRandomSymbol());
    for (let pass = 0; pass < 8; pass++) {
      let fixed = true;
      for (const line of PAYLINES) {
        const [a, b, c] = line.indices;
        if (g[a] === g[b] && g[b] === g[c]) {
          g[c] = (g[c] + 1 + Math.floor(Math.random() * (REEL_SYMBOLS.length - 1))) % REEL_SYMBOLS.length;
          fixed = false;
        }
      }
      if (fixed) break;
    }
    return g;
  }

  /**
   * 构造指定 1~2 条目标连线的九宫格，并屏蔽其他未选中的意外连线，使综合出奖率稳定在 ~300% 左右
   */
  buildTargetGrid(targetLines, sym) {
    const locked = new Set();
    targetLines.forEach(line => line.indices.forEach(idx => locked.add(idx)));
    const g = new Array(9).fill(0).map(() => Math.floor(Math.random() * SYMBOLS.length));
    locked.forEach(idx => { g[idx] = sym; });
    for (let pass = 0; pass < 10; pass++) {
      let clean = true;
      for (const line of PAYLINES) {
        if (targetLines.includes(line)) continue;
        const [a, b, c] = line.indices;
        if (g[a] === g[b] && g[b] === g[c]) {
          const freeIdx = line.indices.find(idx => !locked.has(idx));
          if (freeIdx !== undefined) {
            g[freeIdx] = (g[freeIdx] + 1 + Math.floor(Math.random() * (SYMBOLS.length - 1))) % SYMBOLS.length;
            clean = false;
          }
        }
      }
      if (clean) break;
    }
    return g;
  }

  /**
   * 平衡摇奖模型：
   * - 普通连线与小游戏基准比例合计 7.7% / 次 SPIN
   * - JP1 / JP2 / JP3 / ALL 基准概率随当前奖池水位（累计投币数）线性增长至封顶；开出哪档仅该档重置回基础概率
   * - 全部中奖项统一乘以玩家总资产动态乘数 wealthOddsMultiplier（5000 币以下最高 1.30×，5000 币以上平滑衰减至 0.35×）
   */
  rollBalancedGrid(jackpots = null, totalAssets = null) {
    const odds = jackpotOdds(jackpots ?? this.callbacks?.getJackpots?.());
    const assets = totalAssets ?? this.callbacks?.getPlayerAssets?.();
    const mult = wealthOddsMultiplier(assets);
    const r = Math.random();
    let cursor = 0.051 * mult;
    if (r < cursor) {
      const line = PAYLINES[Math.floor(Math.random() * 3)];
      return this.buildTargetGrid([line], Math.floor(Math.random() * SYMBOLS.length));
    }
    cursor += 0.015 * mult;
    if (r < cursor) {
      const line = PAYLINES[3 + Math.floor(Math.random() * 2)];
      return this.buildTargetGrid([line], Math.floor(Math.random() * SYMBOLS.length));
    }
    cursor += 0.003 * mult;
    if (r < cursor) {
      const hLine = PAYLINES[Math.floor(Math.random() * 3)];
      const dLine = PAYLINES[3 + Math.floor(Math.random() * 2)];
      return this.buildTargetGrid([hLine, dLine], Math.floor(Math.random() * SYMBOLS.length));
    }
    cursor += 0.005 * mult;
    if (r < cursor) {
      return this.buildTargetGrid([PAYLINES[3]], MAGICIAN_INDEX); // 左上→右下魔术师 -> 小玛丽
    }
    cursor += 0.003 * mult;
    if (r < cursor) {
      return this.buildTargetGrid([PAYLINES[4]], MAGICIAN_INDEX); // 右上→左下魔术师 -> 叠叠乐
    }
    cursor += odds.JP1 * mult;
    if (r < cursor) {
      return this.buildTargetGrid([PAYLINES[1]], MAGICIAN_INDEX); // 中行魔术师 -> JP1
    }
    cursor += odds.JP2 * mult;
    if (r < cursor) {
      return this.buildTargetGrid([PAYLINES[0]], MAGICIAN_INDEX); // 上行魔术师 -> JP2
    }
    cursor += odds.JP3 * mult;
    if (r < cursor) {
      return this.buildTargetGrid([PAYLINES[2]], MAGICIAN_INDEX); // 下行魔术师 -> JP3
    }
    cursor += odds.ALL * mult;
    if (r < cursor) {
      const sym = Math.floor(Math.random() * SYMBOLS.length);
      return new Array(9).fill(sym); // 9 格同普通图案 -> 全盘奖 ALL
    }
    return this.buildMissGrid();
  }

  get isInRewardSequence() {
    return Boolean(
      this.pendingReward ||
      this.pendingMiniGame ||
      this.mode !== 'slot' ||
      (this.banner && this.banner.waitForPayout)
    );
  }

  startSpin(forcedGrid = null, jackpots = null) {
    if (this.spinning || this.missHold > 0 || this.isInRewardSequence || this.banner) {
      return false;
    }

    this.winningLines = [];
    this.pendingReward = null;
    this.banner = null;
    this.spinning = true;
    this.spinElapsed = 0;
    this.colStopped = [false, false, false];
    this.lastTickStep = 0;

    const prevGrid = [...this.displayGrid];

    if (forcedGrid && forcedGrid.length === 9) {
      this.grid = [...forcedGrid];
    } else {
      this.grid = this.rollBalancedGrid(jackpots);
    }

    // 为左、中、右三列构造自上而下滚动的连续图案带（分别向下滚过 18 / 28 / 38 个格子依次停稳）
    const targets = [18, 28, 38];
    this.reelTarget = [...targets];
    this.reelPos = [0, 0, 0];
    this.reelBounce = [0, 0, 0];
    this.reelStrips = [0, 1, 2].map(col => {
      const M = targets[col];
      const strip = new Array(M + 4);
      // 起点放置上一把停定的图案（无缝起步向下滑出）
      strip[0] = prevGrid[6 + col]; // 旧底行
      strip[1] = prevGrid[3 + col]; // 旧中行
      strip[2] = prevGrid[col];     // 旧顶行
      for (let k = 3; k < M; k++) {
        strip[k] = this.weightedRandomSymbol();
      }
      // 终点放置本把最终停定的目标图案（从列顶滑入落位）
      strip[M] = this.grid[6 + col];     // 新底行
      strip[M + 1] = this.grid[3 + col]; // 新中行
      strip[M + 2] = this.grid[col];     // 新顶行
      strip[M + 3] = this.weightedRandomSymbol();
      return strip;
    });
    return true;
  }

  /**
   * 严格执行中奖判定：
   * - 横向连线：奖励 = 该图案当前累积分数 × 1
   * - 斜向连线：奖励 = 该图案当前累积分数 × 2
   * - 多条连线同时命中：各自倍率独立计算，奖励直接相加！
   * - 魔术师横向：中行 JP1 / 上行 JP2 / 下行 JP3
   * - 魔术师斜向：不发 JP！左上→右下触发小玛丽，右上→左下触发叠叠乐
   */
  claimJackpot(key, jackpots) {
    if (this.callbacks.claimJackpot) return this.callbacks.claimJackpot(key);
    const prize = Math.floor(jackpots[key]);
    jackpots[key] = JACKPOT_BASE[key];
    return prize;
  }

  evaluateSlot(pools, jackpots) {
    const wins = [];
    let totalPrize = 0;
    let triggeredMini = null;
    let isBigJackpot = false;

    // 全盘同图案额外触发 ALL 全盘大奖
    const first = this.grid[0];
    if (this.grid.every(v => v === first)) {
      const jpAll = this.claimJackpot('ALL', jackpots);
      totalPrize += jpAll;
      isBigJackpot = true;
      wins.push({
        line: PAYLINES[1],
        symIdx: first,
        prize: jpAll,
        title: `全盘奖 ALL +${jpAll}`, kind: 'ALL',
      });
    }

    // 遍历全部 5 条连线（3 横 + 2 斜），每条线各自独立计算倍率并累加
    for (const line of PAYLINES) {
      const [a, b, c] = line.indices;
      const s = this.grid[a];
      if (s === this.grid[b] && s === this.grid[c]) {
        if (s === MAGICIAN_INDEX) {
          // 魔术师
          if (line.type === 'horizontal' && line.jp) {
            const jpVal = this.claimJackpot(line.jp, jackpots);
            totalPrize += jpVal;
            isBigJackpot = true;
            wins.push({
              line,
              symIdx: s,
              prize: jpVal,
              title: `${line.jp} 魔术师 +${jpVal}`, kind: line.jp,
            });
          } else if (line.type === 'diagonal' && line.miniGame) {
            // 斜向魔术师不发 JP，只触发对应小游戏
            if (!triggeredMini) triggeredMini = line.miniGame;
            wins.push({
              line,
              symIdx: s,
              prize: 0,
              title: line.miniGame === 'mary' ? '触发 小玛丽!' : '触发 叠叠乐!',
            });
          }
        } else {
          // 普通图案：横线 mult=1，斜线 mult=2，各自独立算完直接加到 totalPrize
          const mult = line.type === 'diagonal' ? 2 : 1;
          const linePrize = pools[s] * mult;
          totalPrize += linePrize;
          wins.push({
            line,
            symIdx: s,
            prize: linePrize,
            kind: 'line',
            title: `${SYMBOLS[s].name}${mult === 2 ? '×2' : '×1'}(+${linePrize})`,
          });
        }
      }
    }

    this.winningLines = wins;
    if (!wins.length) {
      this.missHold = 0.3;
      return;
    }

    // 命中连线时：第 1 阶段先纯展示连线高亮 1.5 秒，随后第 2 阶段再弹出奖励横幅并发币！
    if (isBigJackpot || triggeredMini) audio.playJackpot();
    else audio.playWin();

    const detailStr = wins
      .filter(w => w.prize > 0)
      .map(w => w.title)
      .join(' + ');

    this.pendingReward = {
      totalPrize,
      detailStr: detailStr || '恭喜中奖!',
      triggeredMini,
      parts: wins.filter(w => w.kind).map(({ kind, title, prize }) => ({ kind, title, amount: prize })),
      timer: 1.5,
    };
  }

  showBanner(title, subtitle, amount, duration = 2.6, waitForPayout = false) {
    this.banner = { title, subtitle, amount, timer: duration, maxTimer: duration, waitForPayout };
  }

  // ==================== 小玛丽小游戏（严格按图三 20 格排布，OUT 几率从 0% 起每轮提升 10%，最高 50%） ====================
  planMarySteps(fromCursor, roundIndex) {
    // 第 1 轮(roundIndex=0): 0%，第 2 轮: 10%，第 3 轮: 20%，第 4 轮: 30%，第 5 轮: 40%，第 6 轮起: 50%
    const outProb = Math.min(0.5, roundIndex * 0.1);
    const willHitOut = Math.random() < outProb;
    const candidates = [];
    MARY_RING.forEach((cell, idx) => {
      if ((cell.type === 'out') === willHitOut) candidates.push(idx);
    });
    const targetIdx = candidates[Math.floor(Math.random() * candidates.length)];
    const ringLen = MARY_RING.length;
    const delta = (targetIdx - fromCursor + ringLen) % ringLen;
    const fullLoops = (1 + Math.floor(Math.random() * 2)) * ringLen;
    return fullLoops + (delta === 0 ? ringLen : delta);
  }

  startMaryGame() {
    this.mode = 'mary';
    this.winningLines = [];
    this.banner = null;
    const startCursor = 1; // 默认从顶行第 2 格（扇子）亮灯起跑，贴合图三
    this.mary = {
      active: true,
      phase: 'spin',
      cursor: startCursor,
      stepsLeft: this.planMarySteps(startCursor, 0),
      stepTimer: 0,
      totalWon: 0,
      rounds: 0, // 已完成轮次数（0 表示第 1 轮，OUT 率 0%）
      outRate: 0,
      lastHitText: '第 1 轮 (OUT 0%)',
      pauseTimer: 0,
    };
    this.callbacks.onModeChange?.('mary');
  }

  updateMary(dt, pools) {
    const m = this.mary;
    if (!m.active) return;

    if (m.phase === 'spin') {
      m.stepTimer += dt;
      const interval = (m.stepsLeft > 14 ? 0.065
        : m.stepsLeft > 7 ? 0.12
        : m.stepsLeft > 3 ? 0.21
        : 0.34) * 0.7;
      if (m.stepTimer >= interval) {
        m.stepTimer -= interval;
        m.cursor = (m.cursor + 1) % MARY_RING.length;
        m.stepsLeft--;
        audio.playMaryTick();

        if (m.stepsLeft <= 0) {
          const cell = MARY_RING[m.cursor];
          if (cell.type === 'out') {
            m.phase = 'end';
            m.pauseTimer = 2.4;
            m.lastHitText = `OUT! 结算 ${m.totalWon}`;
            this.lastWinAmount = m.totalWon;
            audio.playMaryOut();
            const title = `小玛丽结算 +${m.totalWon}`;
            this.callbacks.onAwardPrize?.(m.totalWon, title, [{ kind: 'mary', title, amount: m.totalWon }]);
            this.callbacks.onToast?.(`小玛丽结束！共结算 ${m.totalWon} 枚代币`);
          } else {
            const sym = SYMBOLS[cell.idx];
            const gain = pools[cell.idx];
            m.totalWon += gain;
            this.lastWinAmount = m.totalWon;
            m.rounds++;
            m.outRate = Math.min(50, m.rounds * 10);
            m.phase = 'hit';
            m.pauseTimer = 1.5;
            m.lastHitText = `${sym.name} +${gain} (下轮OUT ${m.outRate}%)`;
            audio.playWin();
          }
        }
      }
    } else if (m.phase === 'hit') {
      m.pauseTimer -= dt;
      if (m.pauseTimer <= 0) {
        m.phase = 'spin';
        m.stepsLeft = this.planMarySteps(m.cursor, m.rounds);
        m.stepTimer = 0;
      }
    } else if (m.phase === 'end') {
      m.pauseTimer -= dt;
      if (m.pauseTimer <= 0) {
        m.active = false;
        this.mode = 'slot';
        if (m.totalWon > 0) {
          this.showBanner('CONGRATS', '小玛丽免费跑灯结算', m.totalWon, 0.4, true);
        }
        this.callbacks.onModeChange?.('slot');
      }
    }
  }

  // ==================== 叠叠乐小游戏 ====================
  startStackerGame() {
    this.mode = 'stacker';
    this.winningLines = [];
    this.banner = null;
    this.stacker = {
      active: true,
      counts: new Array(8).fill(0),
      coinsLeftToDrop: 6,
      coinsLanded: 0,
      timeLeft: 30.0,
      finished: false,
      finishTimer: 0,
      finishReason: '',
      totalWon: 0,
    };
    this.callbacks.onModeChange?.('stacker');
  }

  consumeStackerCoin() {
    if (this.mode !== 'stacker' || this.stacker.finished) return false;
    if (this.stacker.coinsLeftToDrop <= 0) return false;
    this.stacker.coinsLeftToDrop--;
    return true;
  }

  onStackerHoleLand(holeIdx, pools) {
    const st = this.stacker;
    if (this.mode !== 'stacker' || st.finished) return;

    st.coinsLanded++;
    if (st.counts[holeIdx] < 6) {
      st.counts[holeIdx]++;
    }
    const level = st.counts[holeIdx];
    audio.playStackAdd(level);
    this.lastWinAmount = this.computeStackerPreview(pools);

    if (level >= 6) {
      this.finishStacker(pools, `${SYMBOLS[holeIdx].name} 叠满 6 个提前 FINISH!`);
      return;
    }

    if (st.coinsLanded >= 6) {
      this.finishStacker(pools, '6 枚免费币全部完成!');
    }
  }

  computeStackerPreview(pools) {
    let total = 0;
    for (let i = 0; i < 8; i++) {
      const cnt = this.stacker.counts[i];
      if (cnt > 0) {
        const mult = STACKER_MULTIPLIERS[Math.min(6, cnt) - 1];
        total += pools[i] * mult;
      }
    }
    return total;
  }

  finishStacker(pools, reason) {
    const st = this.stacker;
    if (st.finished) return;
    st.finished = true;
    st.finishReason = reason;
    st.totalWon = this.computeStackerPreview(pools);
    this.lastWinAmount = st.totalWon;
    st.finishTimer = 2.8;

    if (st.totalWon > 0) {
      audio.playJackpot();
    } else {
      audio.playMaryOut();
    }
    const title = `叠叠乐结算 +${st.totalWon}`;
    this.callbacks.onAwardPrize?.(st.totalWon, title, [{ kind: 'stacker', title, amount: st.totalWon }]);
    this.callbacks.onToast?.(`叠叠乐结算：${reason} 获得 ${st.totalWon} 币`);
  }

  updateStacker(dt, pools) {
    const st = this.stacker;
    if (!st.active) return;

    if (!st.finished) {
      st.timeLeft -= dt;
      if (st.timeLeft <= 0) {
        st.timeLeft = 0;
        this.finishStacker(pools, '倒计时结束结算!');
      }
    } else {
      st.finishTimer -= dt;
      if (st.finishTimer <= 0) {
        st.active = false;
        this.mode = 'slot';
        if (st.totalWon > 0) {
          this.showBanner('CONGRATS', '叠叠乐小游戏结算', st.totalWon, 0.4, true);
        }
        this.callbacks.onModeChange?.('slot');
      }
    }
  }

  update(dt, pools, jackpots, remainingReward = 0) {
    this.animTime += dt;
    this.missHold = Math.max(0, this.missHold - dt);

    // 第 1 阶段：连线高亮展示期结束后 -> 进入第 2 阶段：显示奖励横幅并启动吐币（或切入小游戏）
    if (this.pendingReward) {
      this.pendingReward.timer -= dt;
      if (this.pendingReward.timer <= 0) {
        const { totalPrize, detailStr, triggeredMini, parts } = this.pendingReward;
        this.pendingReward = null;

        if (totalPrize > 0) {
          this.lastWinAmount = totalPrize;
          this.showBanner('CONGRATS', detailStr, totalPrize, 0.65, true);
          this.callbacks.onAwardPrize?.(totalPrize, detailStr, parts);
        }

        if (triggeredMini) {
          const msg = triggeredMini === 'mary'
            ? '左上→右下魔术师：进入小玛丽!'
            : '右上→左下魔术师：进入叠叠乐!';
          this.callbacks.onToast?.(msg);
          if (totalPrize === 0) {
            this.showBanner('BONUS GAME', msg, 0, 1.1, false);
            this.pendingMiniGame = triggeredMini;
            this.pendingMiniTimer = 1.1;
          } else {
            // 若同时命中了普通奖励线与斜向小游戏，等普通奖励币发完横幅结束后紧接着进入小游戏
            this.deferredMiniAfterPayout = triggeredMini;
          }
        }
      }
      return;
    }

    if (this.banner) {
      if (this.banner.waitForPayout && remainingReward > 0) {
        // 出币口仍在吐出奖励硬币（payoutQueue > 0），横幅保持锁定，每吐出一枚立即扣减 1！
        this.banner.timer = 0.65;
      } else {
        this.banner.timer -= dt;
        if (this.banner.timer <= 0) {
          this.banner = null;
          if (this.deferredMiniAfterPayout) {
            const nextMini = this.deferredMiniAfterPayout;
            this.deferredMiniAfterPayout = null;
            if (nextMini === 'mary') this.startMaryGame();
            else if (nextMini === 'stacker') this.startStackerGame();
            return;
          }
        }
      }
    }

    if (this.pendingMiniGame) {
      this.pendingMiniTimer -= dt;
      if (this.pendingMiniTimer <= 0) {
        const target = this.pendingMiniGame;
        this.pendingMiniGame = null;
        if (target === 'mary') this.startMaryGame();
        else if (target === 'stacker') this.startStackerGame();
      }
      return;
    }

    if (this.mode === 'slot') {
      if (this.spinning) {
        const spinDt = dt * 1.2;
        this.spinElapsed += spinDt;
        const stopTimes = [1.6, 2.5, 3.4];
        const step = Math.floor(this.spinElapsed / 0.09);
        if (step !== this.lastTickStep) {
          this.lastTickStep = step;
          audio.playReelTick();
        }

        let allDone = true;
        for (let col = 0; col < 3; col++) {
          const dur = stopTimes[col];
          const M = this.reelTarget[col] || 18;
          if (!this.colStopped[col]) {
            if (this.spinElapsed < dur) {
              // 平滑加速启动 -> 匀速向下高速飞转 -> 临近停轮前微减速对齐
              const u = this.spinElapsed / dur;
              const eased = u < 0.12
                ? (u * u) / 0.12 * 0.5 + u * 0.5
                : u;
              this.reelPos[col] = Math.min(M, eased * M);
              allDone = false;
            } else {
              this.colStopped[col] = true;
              this.reelPos[col] = M;
              this.reelBounce[col] = 1.0; // 触发向下过冲回弹特效
              for (let row = 0; row < 3; row++) {
                this.displayGrid[row * 3 + col] = this.grid[row * 3 + col];
              }
              audio.playReelStop(col);
              allDone = false;
            }
          } else if (this.reelBounce[col] > 0) {
            this.reelBounce[col] = Math.max(0, this.reelBounce[col] - spinDt * 6.5);
            if (this.reelBounce[col] > 0.02) allDone = false;
          }
        }

        if (allDone && this.colStopped.every(Boolean)) {
          this.spinning = false;
          this.reelBounce = [0, 0, 0];
          this.evaluateSlot(pools, jackpots);
        }
      }
    } else if (this.mode === 'mary') {
      this.updateMary(dt, pools);
    } else if (this.mode === 'stacker') {
      this.updateStacker(dt, pools);
    }
  }

  // ==================== 渲染中央液晶屏幕（高还原图一 & 图二 & 图三画框） ====================
  render(ctx, pools, jackpots, stats) {
    const sx = LAYOUT.SCREEN_X;
    const sy = LAYOUT.SCREEN_Y;
    const sw = LAYOUT.SCREEN_W;
    const sh = LAYOUT.SCREEN_H;

    ctx.save();

    // 1. 图三同款立体红金灯泡外相框 + 背板投射阴影
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.beginPath();
    ctx.roundRect(sx - 10, sy - 8, sw + 26, sh + 26, 10);
    ctx.fill();

    const frameG = ctx.createLinearGradient(sx - 12, sy - 12, sx + sw + 12, sy + sh + 12);
    const frameColors=stats.foodTheme ? ['#f885b3','#b73474','#fff1be','#924271','#f885b3']
      : ['#f59e0b','#b45309','#fde047','#9a3412','#f59e0b'];
    [0,.3,.55,.85,1].forEach((position,index)=>frameG.addColorStop(position,frameColors[index]));
    ctx.fillStyle = frameG;
    ctx.beginPath();
    ctx.roundRect(sx - 11, sy - 11, sw + 22, sh + 22, 8);
    ctx.fill();
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // 画框一圈细密灯泡圆点装饰（还原图三屏幕红金边框圆点）
    ctx.fillStyle = '#fef9c3';
    for (let x = sx - 4; x <= sx + sw + 4; x += 14) {
      ctx.beginPath();
      ctx.arc(x, sy - 5.5, 1.5, 0, Math.PI * 2);
      ctx.arc(x, sy + sh + 5.5, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let y = sy + 6; y <= sy + sh - 6; y += 14) {
      ctx.beginPath();
      ctx.arc(sx - 5.5, y, 1.5, 0, Math.PI * 2);
      ctx.arc(sx + sw + 5.5, y, 1.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. 屏幕内裁切区
    ctx.save();
    ctx.beginPath();
    ctx.rect(sx, sy, sw, sh);
    ctx.clip();

    // 舞台紫红色渐变底 + 两侧红色天鹅绒舞台大幕布（还原图一 & 图二背景）
    const stageG = ctx.createLinearGradient(sx, sy, sx, sy + sh);
    stageG.addColorStop(0, stats.foodTheme ? '#773650' : '#581c87');
    stageG.addColorStop(0.5, stats.foodTheme ? '#a83c6d' : '#7e22ce');
    stageG.addColorStop(1, stats.foodTheme ? '#3d284c' : '#3b0764');
    ctx.fillStyle = stageG;
    ctx.fillRect(sx, sy, sw, sh);

    // 顶部与右侧红色舞台帷幕褶皱
    ctx.fillStyle = stats.foodTheme ? '#762165' : '#991b1b';
    ctx.beginPath();
    ctx.moveTo(sx + sw - 95, sy);
    ctx.quadraticCurveTo(sx + sw - 50, sy + 42, sx + sw, sy + 28);
    ctx.lineTo(sx + sw, sy + sh);
    ctx.lineTo(sx + sw - 18, sy + sh);
    ctx.quadraticCurveTo(sx + sw - 30, sy + sh * 0.5, sx + sw - 12, sy + 26);
    ctx.closePath();
    ctx.fill();

    // A. 顶部 JP1 / JP2 / JP3 / ALL 金框灯牌（还原图一顶部）
    this.renderTopJackpotBar(ctx, sx, sy, sw, jackpots);

    // B. 主体区域（左侧主框 + 右侧信息牌；小玛丽模式按图三铺满主体宽幅 7×5 跑灯盘！）
    const ticketH = 58;
    const mainY = sy + 27;
    const mainH = sh - 27 - ticketH;
    const leftW = sw - 80;
    const rightX = sx + leftW + 3;
    const rightW = 74;

    if (this.mode === 'slot') {
      this.renderSlotReels(ctx, sx + 4, mainY + 2, leftW - 4, mainH - 4);
      this.renderRightHudColumn(ctx, rightX, mainY + 2, rightW, mainH - 4, stats, 'slot');
    } else if (this.mode === 'stacker') {
      this.renderStackerColumns(ctx, sx + 4, mainY + 2, leftW - 4, mainH - 4, pools);
      this.renderRightHudColumn(ctx, rightX, mainY + 2, rightW, mainH - 4, stats, 'stacker');
    } else if (this.mode === 'mary') {
      this.renderMaryBoard(ctx, sx + 4, mainY + 2, sw - 8, mainH - 4, pools);
    }

    // C. 底部 8 张金色马戏团门票计分牌（严格还原图二四角内凹切口金票外轮廓）
    this.renderBottomTicketPools(ctx, sx, sy + sh - ticketH, sw, ticketH, pools);

    // D. 中奖 CONGRATULATIONS 半透明奖励框（严格还原最新实拍图一：叠在九宫格中央，底下图案与红连线清晰透出！）
    if (this.banner && this.mode === 'slot') {
      const panelWidth = Math.round(leftW * 0.88);
      this.renderCongratsModal(ctx, sx + (leftW - panelWidth) / 2, mainY + (mainH - 108) / 2, panelWidth, 108, stats.payoutQueue);
    }

    // 液晶屏四周微弱内凹暗影（Inset Bezel Shadow）
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 4;
    ctx.strokeRect(sx, sy, sw, sh);

    ctx.restore(); // end screen clip

    // 四角立体双星徽章（还原图三屏幕四角飞星）
    this.drawCornerStarBadge(ctx, sx - 8, sy - 8, 15);
    this.drawCornerStarBadge(ctx, sx + sw + 8, sy - 8, 15);
    this.drawCornerStarBadge(ctx, sx - 7, sy + sh + 7, 12);
    this.drawCornerStarBadge(ctx, sx + sw + 7, sy + sh + 7, 12);

    ctx.restore();
  }

  renderTopJackpotBar(ctx, sx, sy, sw, jackpots) {
    ctx.fillStyle = '#27091d';
    ctx.fillRect(sx, sy, sw, 26);

    const items = [
      { label: 'JP1', val: Math.floor(jackpots.JP1), col: '#38bdf8' },
      { label: 'JP2', val: Math.floor(jackpots.JP2), col: '#4ade80' },
      { label: 'JP3', val: Math.floor(jackpots.JP3), col: '#ef4444' },
      { label: 'ALL', val: Math.floor(jackpots.ALL), col: '#facc15' },
    ];
    const starGap = 11;
    const boxW = (sw - 8 - starGap * 3) / 4;

    items.forEach((it, i) => {
      const bx = sx + 4 + i * (boxW + starGap);
      const by = sy + 3;
      const bh = 20;

      // 黑底金点框
      ctx.fillStyle = '#090d16';
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(bx, by, boxW, bh, 3);
      ctx.fill();
      ctx.stroke();

      ctx.textBaseline = 'middle';
      ctx.font = '900 10.5px "Arial Black", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = it.col;
      ctx.fillText(it.label, bx + 4, by + bh / 2 + 0.5);

      ctx.font = '900 11.5px monospace';
      ctx.textAlign = 'right';
      ctx.fillStyle = '#fef3c7';
      ctx.fillText(String(it.val).padStart(4, '0'), bx + boxW - 4, by + bh / 2 + 0.5);

      // 中间分隔金星 ★
      if (i < 3) {
        this.drawTinyStar(ctx, bx + boxW + starGap / 2, by + bh / 2, 5, '#facc15');
      }
    });
  }

  /**
   * 还原图一左侧 3 列放射星芒滚轮框 + 四角 X2 徽章 + 左右各 3 颗蓝宝石连线标
   */
  renderSlotReels(ctx, x, y, w, h) {
    const padX = 9;
    const padY = 7;
    const rx = x + padX;
    const ry = y + padY;
    const rw = w - padX * 2;
    const rh = h - padY * 2;

    // 棕金铆钉外框
    ctx.fillStyle = '#5c3409';
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(rx - 5, ry - 5, rw + 10, rh + 10, 4);
    ctx.fill();
    ctx.stroke();

    const colW = rw / 3;
    const rowH = rh / 3;

    // 绘制 3 列竖直滚轮（每列带独立银白放射光芒条纹背景，还原图一！）
    for (let col = 0; col < 3; col++) {
      const cx = rx + col * colW;
      ctx.save();
      ctx.beginPath();
      ctx.rect(cx + 1, ry + 1, colW - 2, rh - 2);
      ctx.clip();

      // 浅银白底色
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(cx, ry, colW, rh);

      // 中心放射状银灰条纹（还原图一滚轮放射线！）
      const midX = cx + colW / 2;
      const midY = ry + rh / 2;
      ctx.fillStyle = '#cbd5e1';
      for (let i = 0; i < 24; i += 2) {
        const a1 = (i * Math.PI * 2) / 24;
        const a2 = ((i + 1) * Math.PI * 2) / 24;
        ctx.beginPath();
        ctx.moveTo(midX, midY);
        ctx.arc(midX, midY, rh, a1, a2);
        ctx.closePath();
        ctx.fill();
      }

      // 绘制该列图案：旋转时呈现连续自上而下滚动的真实滚筒动画 + 停轮回弹特效！
      const iconSize = Math.min(colW, rowH) * 0.88;
      if (this.spinning && (!this.colStopped[col] || this.reelBounce[col] > 0)) {
        const strip = this.reelStrips[col];
        const pos = this.reelPos[col];
        const k = Math.floor(pos);
        const frac = pos - k;
        // 停轮瞬间向下过冲再回弹（sin 阻尼波）
        const bounceOffset = this.colStopped[col]
          ? Math.sin(this.reelBounce[col] * Math.PI) * 8
          : 0;

        for (let slot = -1; slot <= 2; slot++) {
          const stripIdx = Math.max(0, Math.min(strip.length - 1, k + (2 - slot)));
          const symIdx = strip[stripIdx];
          const py = ry + (slot + 0.5 + frac) * rowH + bounceOffset;
          this.drawIcon(ctx, symIdx, midX, py, iconSize);
        }
      } else {
        for (let row = 0; row < 3; row++) {
          const idx = row * 3 + col;
          const symIdx = this.displayGrid[idx];
          const py = ry + (row + 0.5) * rowH;
          this.drawIcon(ctx, symIdx, midX, py, iconSize);
        }
      }

      // 滚筒上下边缘微弱立体弧面暗影，增强竖向转轮圆柱立体感
      const topCyl = ctx.createLinearGradient(0, ry, 0, ry + 14);
      topCyl.addColorStop(0, 'rgba(15, 23, 42, 0.24)');
      topCyl.addColorStop(1, 'rgba(15, 23, 42, 0)');
      ctx.fillStyle = topCyl;
      ctx.fillRect(cx, ry, colW, 14);

      const botCyl = ctx.createLinearGradient(0, ry + rh - 14, 0, ry + rh);
      botCyl.addColorStop(0, 'rgba(15, 23, 42, 0)');
      botCyl.addColorStop(1, 'rgba(15, 23, 42, 0.24)');
      ctx.fillStyle = botCyl;
      ctx.fillRect(cx, ry + rh - 14, colW, 14);

      ctx.restore();

      // 列间深棕分隔竖条
      if (col > 0) {
        ctx.fillStyle = '#451a03';
        ctx.fillRect(cx - 2, ry, 4, rh);
      }
    }

    // 还原实拍图一：九宫格中奖鲜红实线（横线贯穿左右蓝宝石，斜线贯穿对角 X2 徽章；先展示连线，弹框后依然透过半透明框清晰可见！）
    if (this.winningLines.length > 0) {
      const flashAlpha = this.banner ? 0.92 : (0.78 + 0.22 * Math.sin(this.animTime * 16));

      this.winningLines.forEach((wl) => {
        let x1, y1, x2, y2;
        if (wl.line.id === 'row-top') {
          x1 = rx + 2; y1 = ry + 0.5 * rowH;
          x2 = rx + rw - 2; y2 = y1;
        } else if (wl.line.id === 'row-mid') {
          x1 = rx + 2; y1 = ry + 1.5 * rowH;
          x2 = rx + rw - 2; y2 = y1;
        } else if (wl.line.id === 'row-bot') {
          x1 = rx + 2; y1 = ry + 2.5 * rowH;
          x2 = rx + rw - 2; y2 = y1;
        } else if (wl.line.id === 'diag-lr') {
          x1 = rx + 3; y1 = ry + 3;
          x2 = rx + rw - 3; y2 = ry + rh - 3;
        } else {
          // diag-rl: 右上 -> 左下（与实拍图一对角红线完全一致！）
          x1 = rx + rw - 3; y1 = ry + 3;
          x2 = rx + 3; y2 = ry + rh - 3;
        }

        ctx.save();
        ctx.globalAlpha = flashAlpha;
        ctx.lineCap = 'round';

        // 深暗红外描边
        ctx.strokeStyle = '#5c0a0a';
        ctx.lineWidth = 6.2;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // 鲜红主连线
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 3.8;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // 细微亮红高光芯
        ctx.strokeStyle = '#f87171';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        ctx.restore();
      });
    }

    // 左右两侧各 3 颗蓝色菱形连线宝石（还原图一边框宝石！）
    for (let row = 0; row < 3; row++) {
      const gy = ry + (row + 0.5) * rowH;
      this.drawDiamondGem(ctx, rx - 3, gy, 5.5);
      this.drawDiamondGem(ctx, rx + rw + 3, gy, 5.5);
    }

    // 四角青绿色 X2 倍率徽章（还原图一四角 X2！）
    const corners = [
      [rx - 2, ry - 2],
      [rx + rw + 2, ry - 2],
      [rx - 2, ry + rh + 2],
      [rx + rw + 2, ry + rh + 2],
    ];
    corners.forEach(([bx, by]) => {
      ctx.fillStyle = '#10b981';
      ctx.strokeStyle = '#a7f3d0';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(bx - 10, by - 7, 20, 14, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.font = '900 8.5px "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('X2', bx, by + 0.5);
    });
  }

  /**
   * 还原图二：叠叠乐 8 列金色铆钉轨道 + 顶部红丝带 FINISH + 逐个往上堆叠图案图标
   */
  renderStackerColumns(ctx, x, y, w, h, pools) {
    const st = this.stacker;
    const rx = x + 4;
    const ry = y + 6;
    const rw = w - 8;
    const rh = h - 8;

    // 外层金色铆钉大框
    ctx.fillStyle = '#d97706';
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(rx - 3, ry - 3, rw + 6, rh + 6, 4);
    ctx.fill();
    ctx.stroke();

    // 米黄色舞台斜向彩虹星光背景（还原图二底板）
    ctx.save();
    ctx.beginPath();
    ctx.rect(rx, ry, rw, rh);
    ctx.clip();

    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(rx, ry, rw, rh);

    // 斜向浅彩带装饰
    ctx.save();
    ctx.translate(rx + rw / 2, ry + rh / 2);
    ctx.rotate(-0.48);
    ctx.fillStyle = 'rgba(251, 146, 60, 0.16)';
    ctx.fillRect(-rw, -28, rw * 2, 18);
    ctx.fillStyle = 'rgba(74, 222, 128, 0.14)';
    ctx.fillRect(-rw, -8, rw * 2, 16);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.18)';
    ctx.fillRect(-rw, 10, rw * 2, 16);
    ctx.restore();

    const colW = rw / 8;
    const baseBoxH = 34; // 底部固定图案格高度
    const trackH = rh - baseBoxH - 12; // 上方 6 层堆叠区高度
    const slotH = trackH / 6;

    for (let i = 0; i < 8; i++) {
      const cx = rx + i * colW;
      const cnt = st.counts[i];

      // 底部图案底座方格（还原图二每列底部棕色图案格）
      const baseY = ry + rh - baseBoxH;
      const baseG = ctx.createLinearGradient(cx, baseY, cx, baseY + baseBoxH);
      baseG.addColorStop(0, '#f59e0b');
      baseG.addColorStop(1, '#92400e');
      ctx.fillStyle = baseG;
      ctx.fillRect(cx + 1, baseY, colW - 2, baseBoxH);
      ctx.strokeStyle = '#78350f';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx + 1, baseY, colW - 2, baseBoxH);
      this.drawIcon(ctx, i, cx + colW / 2, baseY + baseBoxH / 2, Math.min(colW - 4, baseBoxH - 4));

      // 已叠放的图案图标（从下往上 1..cnt 个，还原图二垂直叠图案效果！）
      for (let lv = 0; lv < 6; lv++) {
        const iy = baseY - (lv + 0.5) * slotH;
        if (lv < cnt) {
          this.drawIcon(ctx, i, cx + colW / 2, iy, Math.min(colW - 4, slotH + 2));
        } else {
          // 淡淡的倍率虚影水印提示（×1, ×3, ×5, ×10, ×20, ×30）
          ctx.fillStyle = 'rgba(180, 83, 9, 0.24)';
          ctx.font = '800 8.5px monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(`×${STACKER_MULTIPLIERS[lv]}`, cx + colW / 2, iy);
        }
      }

      // 列间金色铆钉竖条（还原图二金色竖隔条）
      if (i > 0) {
        ctx.fillStyle = '#eab308';
        ctx.fillRect(cx - 1.5, ry, 3, rh);
        ctx.fillStyle = '#78350f';
        ctx.fillRect(cx - 0.5, ry, 1, rh);
      }
    }

    ctx.restore(); // end clip

    // 顶部中央红色丝带 FINISH 横幅（还原图二顶部 FINISH 丝带！）
    const finW = 108;
    const finH = 18;
    const finX = rx + rw / 2 - finW / 2;
    const finY = ry - 6;
    ctx.fillStyle = '#b91c1c';
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.roundRect(finX, finY, finW, finH, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#fde047';
    ctx.font = '900 10.5px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('FINISH (×30)', rx + rw / 2, finY + finH / 2 + 0.5);

    // 叠叠乐结算覆盖浮窗
    if (st.finished) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(rx + 22, ry + 48, rw - 44, 94, 10);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillStyle = '#fde047';
      ctx.font = '900 13px "Microsoft YaHei", sans-serif';
      ctx.fillText(st.finishReason, rx + rw / 2, ry + 74);

      ctx.fillStyle = '#ffffff';
      ctx.font = '900 24px monospace';
      ctx.fillText(`获得 ${st.totalWon}`, rx + rw / 2, ry + 112);
    }
  }

  /**
   * 1:1 还原参考图三的小玛丽跑灯主盘：
   * - 外圈 7 列 × 5 行共 20 格青蓝色立体方砖（四角为红字 OUT，其余 16 格严格按图三排列 8 种图案）
   * - 跑灯光标格呈现亮奶油黄发光底框
   * - 中央 5×3 紫色菱格舞台内窗：左上金色雕花 SCORE 0000 计分牌 + 右侧举右手致意的紫帽魔术师与红按钮
   */
  renderMaryBoard(ctx, x, y, w, h) {
    const m = this.mary;
    const pad = 5;

    ctx.save();
    // 1. 金色圆珠铆钉外大框
    const frameG = ctx.createLinearGradient(x, y, x, y + h);
    frameG.addColorStop(0, '#fef08a');
    frameG.addColorStop(0.5, '#eab308');
    frameG.addColorStop(1, '#a16207');
    ctx.fillStyle = frameG;
    ctx.strokeStyle = '#78350f';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 6);
    ctx.fill();
    ctx.stroke();

    // 外框一圈金色小圆珠装饰
    ctx.save();
    ctx.strokeStyle = '#fef9c3';
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.setLineDash([0.5, 4.5]);
    ctx.strokeRect(x + 2.5, y + 2.5, w - 5, h - 5);
    ctx.restore();

    const bx = x + pad;
    const by = y + pad;
    const bw = w - pad * 2;
    const bh = h - pad * 2;
    const cw = bw / MARY_COLS;
    const ch = bh / MARY_ROWS;

    // 深黑底槽
    ctx.fillStyle = '#091016';
    ctx.fillRect(bx, by, bw, bh);

    // 2. 中央 5×3 紫色菱格舞台内窗
    const inX = bx + cw;
    const inY = by + ch;
    const inW = cw * 5;
    const inH = ch * 3;

    const stageG = ctx.createLinearGradient(inX, inY, inX, inY + inH);
    stageG.addColorStop(0, '#581c87');
    stageG.addColorStop(0.55, '#4c1d95');
    stageG.addColorStop(1, '#2e1065');
    ctx.fillStyle = stageG;
    ctx.fillRect(inX + 2, inY + 2, inW - 4, inH - 4);

    // 紫色暗纹方格背景（还原图三内窗纹理）
    ctx.save();
    ctx.beginPath();
    ctx.rect(inX + 3, inY + 3, inW - 6, inH - 6);
    ctx.clip();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
    for (let gx = 0; gx < inW; gx += 14) {
      for (let gy = 0; gy < inH; gy += 14) {
        if (((gx + gy) / 14) % 2 === 0) {
          ctx.fillRect(inX + gx, inY + gy, 7, 7);
        }
      }
    }

    // 左上方 SCORE 标题 + 金色卷草雕花深褐椭圆计分牌（还原图三 `SCORE / 0000`）
    const scoreCx = inX + inW * 0.30;
    const scoreTopY = inY + 17;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 15px Georgia, "Times New Roman", serif';
    ctx.strokeStyle = '#1c0a00';
    ctx.lineWidth = 3.2;
    ctx.strokeText('SCORE', scoreCx, scoreTopY);
    ctx.fillStyle = '#fde047';
    ctx.fillText('SCORE', scoreCx, scoreTopY);

    // 雕花卷草顶饰
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(scoreCx - 10, scoreTopY + 13, 6, Math.PI * 0.8, Math.PI * 2.1);
    ctx.arc(scoreCx + 10, scoreTopY + 13, 6, Math.PI * 0.9, Math.PI * 2.2);
    ctx.stroke();

    // 椭圆深褐金边计分框
    const plaqueY = scoreTopY + 38;
    const plaqueRx = 54;
    const plaqueRy = 22;
    const pBg = ctx.createLinearGradient(0, plaqueY - plaqueRy, 0, plaqueY + plaqueRy);
    pBg.addColorStop(0, '#451a03');
    pBg.addColorStop(1, '#1c0a00');
    ctx.fillStyle = pBg;
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.ellipse(scoreCx, plaqueY, plaqueRx, plaqueRy, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(scoreCx, plaqueY, plaqueRx - 3, plaqueRy - 3, 0, 0, Math.PI * 2);
    ctx.stroke();

    // 4 位黄色大数字（如 0000）
    const scoreStr = String(Math.max(0, Math.floor(m.totalWon))).padStart(4, '0');
    ctx.font = '900 22px Georgia, "Arial Black", monospace';
    ctx.strokeStyle = '#090d16';
    ctx.lineWidth = 3.5;
    ctx.strokeText(scoreStr, scoreCx, plaqueY + 1);
    ctx.fillStyle = '#fef08a';
    ctx.fillText(scoreStr, scoreCx, plaqueY + 1);

    // 左下角低调显示本轮/下轮 OUT 概率与最近命中提示
    const curOutPct = Math.min(50, m.rounds * 10);
    const infoStr = m.phase === 'spin'
      ? `第 ${m.rounds + 1} 轮 · OUT几率 ${curOutPct}%`
      : m.lastHitText;
    ctx.font = '800 9.5px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = '#e0f2fe';
    ctx.fillText(infoStr, scoreCx, inY + inH - 12);

    // 右侧举起右手致意的 3D 卡通紫帽魔术师 + 桌前红圆按钮（1:1 还原图三右侧角色！）
    this.drawMaryMagicianCharacter(ctx, inX + inW * 0.74, inY + inH - 4);

    ctx.restore(); // end inner clip

    // 内窗金色圆珠镶边
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 2.2;
    ctx.strokeRect(inX + 1.5, inY + 1.5, inW - 3, inH - 3);
    ctx.save();
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.setLineDash([0.5, 3.6]);
    ctx.strokeRect(inX + 1.5, inY + 1.5, inW - 3, inH - 3);
    ctx.restore();

    // 3. 绘制外圈 20 格青蓝色方砖与发光跑灯框
    MARY_RING.forEach((cell, i) => {
      const gx = bx + cell.col * cw;
      const gy = by + cell.row * ch;
      const active = i === m.cursor;

      ctx.save();
      if (active) {
        // 图三同款：选中格整块亮奶油黄发光底框
        const actG = ctx.createLinearGradient(gx, gy, gx, gy + ch);
        actG.addColorStop(0, '#ffffff');
        actG.addColorStop(0.45, '#fef9c3');
        actG.addColorStop(1, '#fde047');
        ctx.fillStyle = actG;
        ctx.shadowColor = '#fef08a';
        ctx.shadowBlur = 10;
        ctx.fillRect(gx + 0.5, gy + 0.5, cw - 1, ch - 1);
        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#a16207';
        ctx.lineWidth = 1.6;
        ctx.strokeRect(gx + 1.2, gy + 1.2, cw - 2.4, ch - 2.4);
      } else {
        // 图三同款：青蓝色圆角立体方砖
        const tileG = ctx.createLinearGradient(gx, gy, gx, gy + ch);
        tileG.addColorStop(0, '#67e8f9');
        tileG.addColorStop(0.28, '#22d3ee');
        tileG.addColorStop(0.82, '#0891b2');
        tileG.addColorStop(1, '#0e7490');
        ctx.fillStyle = tileG;
        ctx.strokeStyle = '#083344';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.roundRect(gx + 1.5, gy + 1.5, cw - 3, ch - 3, 5);
        ctx.fill();
        ctx.stroke();

        // 顶部立体高光边
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(gx + 5, gy + 3);
        ctx.lineTo(gx + cw - 5, gy + 3);
        ctx.stroke();
      }

      if (cell.type === 'out') {
        // 图三四角珊瑚红粗黑边立体 `OUT`
        ctx.font = '900 14px "Arial Black", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#1f0707';
        ctx.lineWidth = 3.8;
        ctx.strokeText('OUT', gx + cw / 2, gy + ch / 2 + 1);
        const outG = ctx.createLinearGradient(0, gy + ch * 0.25, 0, gy + ch * 0.75);
        outG.addColorStop(0, '#fca5a5');
        outG.addColorStop(0.45, '#ef4444');
        outG.addColorStop(1, '#b91c1c');
        ctx.fillStyle = outG;
        ctx.fillText('OUT', gx + cw / 2, gy + ch / 2 + 1);
      } else {
        this.drawIcon(ctx, cell.idx, gx + cw / 2, gy + ch / 2 + 0.5, Math.min(cw, ch) * 0.88);
      }
      ctx.restore();
    });

    ctx.restore();
  }

  /**
   * 绘制参考图三小玛丽内窗右侧：举起右手的紫金星礼帽魔术师 + 红色大圆按钮
   */
  drawMaryMagicianCharacter(ctx, baseX, bottomY) {
    ctx.save();
    ctx.translate(baseX, bottomY);

    // 左侧桌台上的红色立体大按钮（图三魔术师右侧/身前红按钮）
    ctx.fillStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.ellipse(-44, -6, 12, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();
    const btnG = ctx.createRadialGradient(-46, -12, 1, -44, -9, 10);
    btnG.addColorStop(0, '#fda4af');
    btnG.addColorStop(0.5, '#e11d48');
    btnG.addColorStop(1, '#881337');
    ctx.fillStyle = btnG;
    ctx.beginPath();
    ctx.ellipse(-44, -9.5, 9.5, 5.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // 举起的右手臂（蓝色衣袖 + 白袖口 + 张开的五指手掌，还原图三经典挥手姿势！）
    ctx.strokeStyle = '#0ea5e9';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(-18, -28);
    ctx.lineTo(-34, -34);
    ctx.lineTo(-42, -52);
    ctx.stroke();

    // 白色袖口
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.ellipse(-42, -53, 5.5, 3, -0.3, 0, Math.PI * 2);
    ctx.fill();

    // 张开的手掌
    ctx.fillStyle = '#fed7aa';
    ctx.strokeStyle = '#9a3412';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(-43, -62, 6.2, 7.5, -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    for (let f = -2; f <= 1; f++) {
      ctx.beginPath();
      ctx.roundRect(-44.5 + f * 2.6, -73, 2.2, 8, 1);
      ctx.fill();
    }

    // 躯干：天蓝色魔术礼服 + 白色纽扣衬衫
    const coatG = ctx.createLinearGradient(-22, -38, 22, 0);
    coatG.addColorStop(0, '#38bdf8');
    coatG.addColorStop(1, '#0284c7');
    ctx.fillStyle = coatG;
    ctx.beginPath();
    ctx.moveTo(-20, 0);
    ctx.lineTo(-18, -34);
    ctx.quadraticCurveTo(0, -40, 18, -34);
    ctx.lineTo(22, 0);
    ctx.closePath();
    ctx.fill();

    // 白衬衫与纽扣
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(-7, -34, 14, 34);
    ctx.fillStyle = '#475569';
    for (let k = 0; k < 3; k++) {
      ctx.beginPath();
      ctx.arc(0, -21 + k * 7, 1.3, 0, Math.PI * 2);
      ctx.fill();
    }

    // 红色蝴蝶领结
    ctx.fillStyle = '#ef4444';
    ctx.strokeStyle = '#991b1b';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, -33);
    ctx.lineTo(-10, -38);
    ctx.lineTo(-10, -28);
    ctx.closePath();
    ctx.moveTo(0, -33);
    ctx.lineTo(10, -38);
    ctx.lineTo(10, -28);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -33, 2.8, 0, Math.PI * 2);
    ctx.fill();

    // 圆润头部、耳朵、大眼睛、圆鼻头与棕色翘八字胡
    ctx.fillStyle = '#fed7aa';
    ctx.beginPath();
    ctx.arc(-18, -54, 4, 0, Math.PI * 2);
    ctx.arc(18, -54, 4, 0, Math.PI * 2);
    ctx.fill();

    const faceG = ctx.createRadialGradient(-3, -58, 2, 0, -54, 19);
    faceG.addColorStop(0, '#ffedd5');
    faceG.addColorStop(1, '#fdba74');
    ctx.fillStyle = faceG;
    ctx.strokeStyle = '#9a3412';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.ellipse(0, -54, 17.5, 16, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 眼睛
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(-6, -57, 3.3, 3.8, 0, 0, Math.PI * 2);
    ctx.ellipse(6, -57, 3.3, 3.8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(-5.6, -57, 1.9, 0, Math.PI * 2);
    ctx.arc(5.6, -57, 1.9, 0, Math.PI * 2);
    ctx.fill();

    // 大圆鼻头 + 翘胡子
    ctx.fillStyle = '#fb923c';
    ctx.beginPath();
    ctx.ellipse(0, -52, 4.6, 3.4, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#78350f';
    ctx.beginPath();
    ctx.moveTo(0, -48);
    ctx.quadraticCurveTo(-8, -45, -12, -50);
    ctx.quadraticCurveTo(-8, -42, 0, -45);
    ctx.quadraticCurveTo(8, -42, 12, -50);
    ctx.quadraticCurveTo(8, -45, 0, -48);
    ctx.fill();

    // 紫色金星高顶魔术礼帽（还原图三标志性紫礼帽！）
    const hatG = ctx.createLinearGradient(-22, -96, 22, -68);
    hatG.addColorStop(0, '#c084fc');
    hatG.addColorStop(0.5, '#9333ea');
    hatG.addColorStop(1, '#6b21a8');
    ctx.fillStyle = hatG;
    ctx.strokeStyle = '#4c1d95';
    ctx.lineWidth = 1.3;

    // 帽筒
    ctx.beginPath();
    ctx.moveTo(-16, -68);
    ctx.lineTo(-20, -94);
    ctx.quadraticCurveTo(0, -98, 20, -94);
    ctx.lineTo(16, -68);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 粉色帽带
    ctx.fillStyle = '#e879f9';
    ctx.fillRect(-16.5, -74, 33, 4.5);

    // 宽帽檐
    ctx.fillStyle = hatG;
    ctx.beginPath();
    ctx.ellipse(0, -68, 27, 5.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 帽身金色五角星
    ctx.fillStyle = '#fde047';
    ctx.font = 'bold 9px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('★  ★', 0, -82);

    ctx.restore();
  }

  /**
   * 还原图一 & 图二屏幕右侧信息栏：
   * 上半部固定三块青色牌：CREDIT / WIN / PAID
   * 下半部：主模式显示 OUT [?] + SPIN [4灯珠]；叠叠乐模式显示金色 TIME + PLAY！
   */
  renderRightHudColumn(ctx, x, y, w, h, stats, mode) {
    const drawCyanPlate = (py, label, num) => {
      const ph = 30;
      const g = ctx.createLinearGradient(x, py, x, py + ph);
      g.addColorStop(0, '#67e8f9');
      g.addColorStop(0.5, '#22d3ee');
      g.addColorStop(1, '#0891b2');
      ctx.fillStyle = g;
      ctx.strokeStyle = '#eab308';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(x, py, w, ph, 5);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#78350f';
      ctx.font = '900 8.5px "Arial Black", sans-serif';
      ctx.fillText(label, x + w / 2, py + 8.5);

      ctx.fillStyle = '#0f172a';
      ctx.font = '900 11.5px monospace';
      const formatted = String(Math.max(0, Math.floor(num))).padStart(6, '0').slice(-6);
      ctx.fillText(formatted, x + w / 2, py + 21.5);
    };

    drawCyanPlate(y + 1, 'CREDIT', stats.credits);
    drawCyanPlate(y + 34, 'WIN', this.lastWinAmount);
    drawCyanPlate(y + 67, 'PAID', stats.totalCollected);

    if (mode === 'stacker') {
      // 还原图二右侧下部的两块金色牌：TIME & PLAY
      const drawGoldPlate = (py, label, val) => {
        const ph = 42;
        const g = ctx.createLinearGradient(x, py, x, py + ph);
        g.addColorStop(0, '#fef08a');
        g.addColorStop(0.5, '#eab308');
        g.addColorStop(1, '#a16207');
        ctx.fillStyle = g;
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.roundRect(x + 2, py, w - 4, ph, 6);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#451a03';
        ctx.font = '900 9.5px "Arial Black", sans-serif';
        ctx.fillText(label, x + w / 2, py + 12);

        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2.5;
        ctx.font = '900 15.5px monospace';
        const txt = String(Math.max(0, Math.ceil(val))).padStart(2, '0');
        ctx.strokeText(txt, x + w / 2, py + 29);
        ctx.fillText(txt, x + w / 2, py + 29);
      };

      drawGoldPlate(y + 104, 'TIME', this.stacker.timeLeft);
      drawGoldPlate(y + 151, 'PLAY', this.stacker.coinsLeftToDrop);
    } else {
      // 还原图一右侧下部的 OUT 框（平时显示百叶窗与 ?；亮灯抽中 OUT 时，打开框显示该待 OUT 图案！）
      const outY = y + 104;
      const outH = 50;
      const activeOuts = stats.outSymbols || [];
      const hasOutTarget = activeOuts.length > 0;
      const blink = Math.sin(this.animTime * 12) > 0;

      const outTitle = {warning:'OUT 预警', armed:'OUT 生效', paused:'OUT 暂停'}[stats.outPhase] || 'OUT';
      ctx.fillStyle = hasOutTarget && stats.outPhase === 'armed' ? (blink ? '#dc2626' : '#991b1b') : '#facc15';
      ctx.strokeStyle = hasOutTarget ? '#fef08a' : '#78350f';
      ctx.lineWidth = hasOutTarget ? 2.0 : 1.5;
      ctx.beginPath();
      ctx.roundRect(x + 6, outY + 7, w - 12, outH - 7, 3);
      ctx.fill();
      ctx.stroke();

      // OUT 标题
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 9.5px "Arial Black", serif';
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 2.5;
      ctx.strokeText(outTitle, x + w / 2, outY + 3.5);
      ctx.fillStyle = hasOutTarget && blink ? '#fde047' : '#ef4444';
      ctx.fillText(outTitle, x + w / 2, outY + 3.5);

      if (hasOutTarget) {
        // 打开百叶窗，在右侧 OUT 框正中央显示当前亮起且若通过即被 OUT 清零的图案！
        ctx.fillStyle = '#fffbeb';
        ctx.beginPath();
        ctx.roundRect(x + 9, outY + 10, w - 18, outH - 13, 2);
        ctx.fill();

        if (activeOuts.length === 1) {
          this.drawIcon(ctx, activeOuts[0], x + w / 2, outY + 29, 32);
        } else {
          this.drawIcon(ctx, activeOuts[0], x + w / 2 - 13, outY + 29, 24);
          this.drawIcon(ctx, activeOuts[1], x + w / 2 + 13, outY + 29, 24);
        }
      } else {
        // 平时闭合百叶窗横纹 + 中央金色大问号 ?
        ctx.fillStyle = '#cbd5e1';
        for (let i = 0; i < 5; i++) {
          ctx.fillRect(x + 10, outY + 11.5 + i * 7, w - 20, 4);
        }
        ctx.font = '900 26px Georgia, serif';
        ctx.strokeStyle = '#451a03';
        ctx.lineWidth = 3;
        ctx.strokeText('?', x + w / 2, outY + 31);
        ctx.fillStyle = '#facc15';
        ctx.fillText('?', x + w / 2, outY + 31);
      }

      // 最下方 SPIN 椭圆灯座（4 颗圆灯珠）
      const spY = y + 161;
      ctx.textAlign = 'center';
      ctx.font = '900 9px "Arial Black", serif';
      ctx.strokeStyle = '#451a03';
      ctx.lineWidth = 2.5;
      ctx.strokeText('SPIN', x + w / 2, spY + 4);
      ctx.fillStyle = '#fde047';
      ctx.fillText('SPIN', x + w / 2, spY + 4);

      ctx.fillStyle = '#0ea5e9';
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x + 2, spY + 10, w - 4, 17, 8.5);
      ctx.fill();
      ctx.stroke();

      for (let d = 0; d < 4; d++) {
        const dx = x + 14 + d * ((w - 28) / 3);
        const lit = d < stats.spinQueue;
        ctx.fillStyle = lit ? '#fef08a' : '#1e3a8a';
        ctx.beginPath();
        ctx.arc(dx, spY + 18.5, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      if (stats.spinQueue > 4) {
        ctx.fillStyle = '#fde047';
        ctx.font = '900 9px monospace';
        ctx.fillText(`+${stats.spinQueue - 4}`, x + w - 10, spY + 4);
      }
    }
  }

  /**
   * 1:1 还原参考图二：屏幕底部 8 张「四角圆弧内凹切口 + 金珠点阵内边 + 冰蓝粗黑边大数字」门票计分牌
   */
  renderBottomTicketPools(ctx, sx, sy, sw, sh, pools) {
    // 顶部细银白舞台灯珠底衬（还原图二上方浅灰白边缘）
    const barG = ctx.createLinearGradient(sx, sy, sx, sy + sh);
    barG.addColorStop(0, '#cbd5e1');
    barG.addColorStop(0.18, '#475569');
    barG.addColorStop(1, '#1e1b4b');
    ctx.fillStyle = barG;
    ctx.fillRect(sx, sy, sw, sh);

    const w = sw / 8;
    for (let i = 0; i < 8; i++) {
      const tx = sx + i * w + 1.0;
      const ty = sy + 2;
      const tw = w - 2.0;
      const th = sh - 3.5;

      // 四角圆弧内凹切口金票框 + 一整圈明黄金珠点阵内边
      drawNotchedTicketPlaque(ctx, tx, ty, tw, th, { notchR: 5.8 });

      // 下半部立体图案
      this.drawIcon(ctx, i, tx + tw / 2, ty + th - 17, 30);

      // 上半部图二同款冰蓝色厚黑描边立体数字（如 `99`）
      const valStr = String(pools[i]);
      ctx.save();
      ctx.font = '900 16px "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#05080f';
      ctx.lineWidth = 3.8;
      ctx.strokeText(valStr, tx + tw / 2, ty + 14);

      const numG = ctx.createLinearGradient(0, ty + 6, 0, ty + 22);
      if (pools[i] >= 100) {
        numG.addColorStop(0, '#fffbeb');
        numG.addColorStop(1, '#facc15');
      } else {
        numG.addColorStop(0, '#e0f2fe');
        numG.addColorStop(0.5, '#7dd3fc');
        numG.addColorStop(1, '#38bdf8');
      }
      ctx.fillStyle = numG;
      ctx.fillText(valStr, tx + tw / 2, ty + 14);
      ctx.restore();
    }
  }

  /**
   * 1:1 还原最新上传实拍图一的奖励横幅：
   * - 半透明深灰矩形底框（底下九宫格图案与鲜红中奖线清晰透出）
   * - 上边线正中央压着金橙黑边立体字 `★CONGRATULATIONS★`
   * - 第一行：左写金色立体大字 `獲得`，右对齐等宽黄金立体衬线大数字（总奖励数，如 `3 4 0`）
   * - 第二行：左画一枚竖立旋转 3D 金币图标，右对齐等宽黄金立体衬线大数字（实时剩余待吐币数，如 `2 7 2`）
   */
  renderCongratsModal(ctx, x, y, w, h, payoutQueue) {
    const b = this.banner;
    ctx.save();

    // 1. 半透明深灰矩形底框（透出下方图案与红线）
    ctx.fillStyle = 'rgba(22, 26, 32, 0.55)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(226, 232, 240, 0.24)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);

    // 2. 压在上边线正中央的 `★CONGRATULATIONS★`
    const headerY = y + 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 13px Georgia, "Times New Roman", serif';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#180902';
    ctx.lineWidth = 4.0;
    ctx.strokeText('★CONGRATULATIONS★', x + w * 0.5, headerY);

    const headG = ctx.createLinearGradient(0, headerY - 7, 0, headerY + 7);
    headG.addColorStop(0, '#fef08a');
    headG.addColorStop(0.5, '#fb923c');
    headG.addColorStop(1, '#ea580c');
    ctx.fillStyle = headG;
    ctx.fillText('★CONGRATULATIONS★', x + w * 0.5, headerY);

    if (b.amount > 0) {
      const leftColCx = x + w * 0.18;
      const rightEdgeX = x + w - 18;
      const row1Y = y + 34;
      const row2Y = y + 80;

      // 3. 第一行左侧：金色黑边立体汉字 `獲得`
      ctx.font = '900 24px "Microsoft YaHei", "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.fillText('獲得', leftColCx + 2, row1Y + 2.5);
      ctx.strokeStyle = '#090d16';
      ctx.lineWidth = 4.5;
      ctx.strokeText('獲得', leftColCx, row1Y);

      const labelG = ctx.createLinearGradient(0, row1Y - 12, 0, row1Y + 12);
      labelG.addColorStop(0, '#fffbeb');
      labelG.addColorStop(0.45, '#fde047');
      labelG.addColorStop(1, '#ca8a04');
      ctx.fillStyle = labelG;
      ctx.fillText('獲得', leftColCx, row1Y);

      // 4. 第二行左侧：一枚竖立旋转的立体椭圆金币图标（还原图一左下竖立金币）
      this.drawStandingSpinCoinIcon(ctx, leftColCx, row2Y);

      // 5. 右侧上下两行严格按数位右对齐的黄金立体衬线大数字（如上 3 4 0，下 2 7 2）
      this.drawSpacedArcadeNumber(ctx, b.amount, rightEdgeX, row1Y);
      this.drawSpacedArcadeNumber(ctx, Math.max(0, payoutQueue), rightEdgeX, row2Y);
    } else {
      // 小玛丽 / 叠叠乐进入前的简短提示
      ctx.fillStyle = '#fef08a';
      ctx.font = '900 18px "Microsoft YaHei", sans-serif';
      ctx.strokeStyle = '#090d16';
      ctx.lineWidth = 4;
      ctx.strokeText(b.subtitle || b.title, x + w * 0.5, y + h * 0.55);
      ctx.fillText(b.subtitle || b.title, x + w * 0.5, y + h * 0.55);
    }

    ctx.restore();
  }

  /**
   * 从右往左按固定位宽绘制街机黄金立体衬线数字（确保上下两行个/十/百/千位严格对齐，还原图一 `3 4 0` / `2 7 2`）
   */
  drawSpacedArcadeNumber(ctx, value, rightX, centerY) {
    const digits = String(Math.max(0, Math.floor(value))).split('');
    const stepX = 25;

    ctx.save();
    ctx.font = '900 34px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    const numG = ctx.createLinearGradient(0, centerY - 15, 0, centerY + 15);
    numG.addColorStop(0, '#ffffff');
    numG.addColorStop(0.35, '#fef08a');
    numG.addColorStop(0.75, '#eab308');
    numG.addColorStop(1, '#a16207');

    for (let i = 0; i < digits.length; i++) {
      const ch = digits[digits.length - 1 - i];
      const dx = rightX - 10 - i * stepX;

      // 底部厚立体黑影
      ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      ctx.fillText(ch, dx + 2.2, centerY + 3);

      // 纯黑硬朗外描边
      ctx.strokeStyle = '#0b0f19';
      ctx.lineWidth = 5.0;
      ctx.strokeText(ch, dx, centerY);

      // 黄金金属渐变字面
      ctx.fillStyle = numG;
      ctx.fillText(ch, dx, centerY);
    }
    ctx.restore();
  }

  /**
   * 绘制奖励框左下角的竖立旋转 3D 金币图标（还原图一 `獲得` 正下方的立式代币）
   */
  drawStandingSpinCoinIcon(ctx, cx, cy) {
    const spinPhase = this.animTime * 4.2;
    const faceRx = Math.max(3.2, Math.abs(Math.cos(spinPhase)) * 10.5);
    const faceRy = 14.5;
    const rimThick = 4.2;
    const dir = Math.cos(spinPhase) >= 0 ? 1 : -1;

    ctx.save();
    ctx.translate(cx, cy);

    // 底部暗影
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.beginPath();
    ctx.ellipse(2, 3, faceRx + 2.5, faceRy, 0, 0, Math.PI * 2);
    ctx.fill();

    // 竖立金币侧边齿厚
    ctx.fillStyle = '#78350f';
    ctx.strokeStyle = '#1c1917';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(dir * rimThick * 0.65, 0, faceRx, faceRy, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // 竖立金币正面高光渐变
    const cg = ctx.createLinearGradient(-faceRx, -faceRy, faceRx, faceRy);
    cg.addColorStop(0, '#fef9c3');
    cg.addColorStop(0.4, '#eab308');
    cg.addColorStop(0.6, '#fffbeb');
    cg.addColorStop(1, '#92400e');
    ctx.fillStyle = cg;
    ctx.strokeStyle = '#fef08a';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(-dir * 1.2, 0, faceRx, faceRy, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (faceRx > 5.5) {
      ctx.strokeStyle = 'rgba(120, 53, 15, 0.65)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.ellipse(-dir * 1.2, 0, faceRx * 0.65, faceRy * 0.72, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  drawDiamondGem(ctx, x, y, r) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r, y);
    ctx.closePath();
    ctx.fillStyle = '#38bdf8';
    ctx.fill();
    ctx.strokeStyle = '#e0f2fe';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }

  drawTinyStar(ctx, x, y, r, color) {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 === 0 ? r : r * 0.45;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = x + Math.cos(a) * rr;
      const py = y + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  drawCornerStarBadge(ctx, x, y, r) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 4;
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const rr = i % 2 === 0 ? r : r * 0.46;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = x + Math.cos(a) * rr;
      const py = y + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    const g = ctx.createRadialGradient(x - 2, y - 2, 1, x, y, r);
    g.addColorStop(0, '#fef9c3');
    g.addColorStop(0.6, '#f59e0b');
    g.addColorStop(1, '#9a3412');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }
}
