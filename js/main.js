import { ArcadeHall } from './hall.js?v=lobby1';
import { SYMBOLS, MAGICIAN_INDEX, POOL_MAX, MACHINE_COUNT, machineX } from './config.js?v=3d34';
import { MachineView } from './scene.js?v=mobile3';
import { audio } from './audio.js?v=3d34';
import { EffectsLayer, BoardPhysics, PusherPhysics } from './physics.js?v=mobile3';
import { CenterScreen } from './screen.js?v=3d34';

// JP 奖池位：每投一个币随机给其中一个奖池位累计 0.5 ± 0.2（内部小数累计，满 1 才对外显示，奖励只发整数）
const JP_KEYS = ['JP1', 'JP2', 'JP3', 'ALL'];
const JP_BASE = { JP1: 500, JP2: 1000, JP3: 3000, ALL: 3500 };

/**
 * 一台独立的推币机：独立的币槽/推盘/钉板/大屏/奖池/统计。三连机共三台。
 */
class MachineUnit {
  constructor(game, index) {
    this.game = game;
    this.index = index;
    this.x = machineX(index);

    this.totalInserted = 0;
    this.totalCollected = 0;
    this.totalRewarded = 0;
    this.totalSideLost = 0;
    this.spinQueue = 0;
    this.pools = SYMBOLS.map(s => s.initPool);
    this.jackpots = { JP1: 535, JP2: 1022, JP3: 3270, ALL: 3659 };
    this.bgTick = 0;
    this.idleAfterSeat = Infinity;

    this.effects = new EffectsLayer();

    this.pusher = new PusherPhysics({
      onCoinCollected: (n) => {
        this.totalCollected += n;
      },
      onCoinLostSide: (n) => {
        this.totalSideLost += n;
      },
      onOutletJam: (jam) => {
        this.toast(jam
          ? '⛔ 出币口被币堆堵住了！把币收进收币筐腾出空间'
          : '✅ 币堆已降下，出币口恢复出币');
        if (this.isActive) game.syncJamPanel();
      },
    });

    this.screen = new CenterScreen({
      onAwardPrize: (amount, title) => {
        // 中奖奖励硬币统一进入右上角出币口轨道队列吐出（且不参与 SPIN），并计入后台总奖励数
        this.totalRewarded += Math.round(amount);
        this.board.queuePayout(amount);
        this.toast(`🎉 ${title}！+${amount} 奖励币正从右上轨道吐出`);
      },
      onResetJackpot: (jpKey) => {
        this.jackpots[jpKey] = JP_BASE[jpKey] || 500;
      },
      onModeChange: (mode) => {
        this.board.allHolesActive = (mode === 'stacker');
        if (this.isActive) game.updateModeUI(mode);
      },
      onToast: (msg) => this.toast(msg),
    });

    this.board = new BoardPhysics(this.effects, {
      onBonusSpin: () => {
        this.spinQueue++;
      },
      onEnterHole: (holeIdx, isLit, coin, hx, hy, isOutTriggered = false, duringReward = false) => {
        // 穿过下方图案通道后，从哪落下去就精准垂直落到下方推盘完全对应的横坐标位置！
        this.pusher.dropCoinFromTop(coin.x, coin.isFreeStacker ? 'silver' : 'gold', coin.vx);

        if (this.screen.mode === 'stacker' && coin.isFreeStacker) {
          this.effects.burst(hx, hy, '#38f2ff', 14);
          this.effects.floatText(hx, hy - 14, `${SYMBOLS[holeIdx].name} 叠+1层`, '#67e8f9', 14);
          this.screen.onStackerHoleLand(holeIdx, this.pools);
        } else if (!duringReward && !coin.isRewardCoin && isLit) {
          if (isOutTriggered) {
            // 该图案已亮满 30 次并在第 31 次进入右侧 OUT 框，硬币通过后直接被 OUT 清零！
            this.pools[holeIdx] = 0;
            this.effects.burst(hx, hy, '#f43f5e', 18);
            this.effects.floatText(hx, hy - 14, `${SYMBOLS[holeIdx].name} OUT清零!`, '#fb7185', 15);
            this.toast(`⚠️ 命中 OUT 预警图案「${SYMBOLS[holeIdx].name}」，累积分数已清零！`);
            audio.playMaryOut();
          } else if (this.pools[holeIdx] < POOL_MAX) {
            this.pools[holeIdx] = Math.min(POOL_MAX, this.pools[holeIdx] + 1);
            this.effects.burst(hx, hy, '#fde047', 10);
            this.effects.floatText(hx, hy - 12, `${SYMBOLS[holeIdx].name}+1`, '#fef08a', 14);
            audio.playHoleScore();
          } else {
            this.effects.floatText(hx, hy - 12, 'MAX 100', '#fb7185', 13);
          }
        }
      },
    });
  }

  get isActive() {
    return this.game.active === this && this.game.hall?.playing;
  }

  toast(text) {
    if (this.isActive) this.game.showToast(text);
  }

  get rewardActive() {
    return this.board.isRewardPayoutBusy() || this.screen.isInRewardSequence || this.screen.mode !== 'slot';
  }

  get hasPendingPlay() {
    const { board, pusher } = this;
    return this.spinQueue > 0 || this.screen.spinning || this.rewardActive ||
      board.feedQueue.length > 0 || board.coins.length > 0 || pusher.landingQueue.length > 0 ||
      pusher.intakeCoins.length > 0 || pusher.fallingCoins.length > 0 ||
      pusher.dispenserQueue > 0 && !pusher.outletJammed;
  }

  /** 每投一个币：随机给一个 JP 位累计 0.5 ± 0.2（不对外显示小数，满 1 才显示） */
  accrueJackpot() {
    const key = JP_KEYS[Math.floor(Math.random() * JP_KEYS.length)];
    this.jackpots[key] += 0.5 + (Math.random() * 2 - 1) * 0.2;
  }

  update(dt, compact = false) {
    // 判断当前是否处于奖励流程（连线展示、横幅吐币、钉板奖励币下落或小游戏局 -> 奖励期间图案不 +1，且 BONUS SPIN 停靠最右边！）
    const rewardActive = this.rewardActive;
    this.board.update(dt, rewardActive, compact);
    // 奖励币从右上角出币口出来时立即扣除（直接绑定 payoutQueue）
    this.screen.update(dt, this.pools, this.jackpots, this.board.payoutQueue);

    // startSpin 同时检查未中奖停留、中奖展示、吐币和小游戏状态。
    if (this.spinQueue > 0 && !rewardActive && this.screen.startSpin()) {
      this.spinQueue--;
    }

    this.pusher.update(dt, compact);
    this.effects.update(dt);
  }
}

class CoinPusherGame {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.accumulator = 0;

    this.autoDrop = false;
    this.autoTimer = 0;
    this.burstQueue = 0;
    this.burstTimer = 0;
    this.collecting = false;
    this.collectTimer = 0;
    this.lastTime = performance.now();
    this.nextHUDUpdate = 0;

    // 三连机：三台机器各自独立运行，当前入座的那一台为 active
    this.units = Array.from({ length: MACHINE_COUNT }, (_, i) => new MachineUnit(this, i));
    this.active = this.units[Math.floor(MACHINE_COUNT / 2)];

    this.view = new MachineView(this.canvas, this);
    this.hall = new ArcadeHall(this);
    this.bindUI();
    this.updateModeUI('slot');
    requestAnimationFrame((t) => this.loop(t));
  }

  /** 入座后切换到对应机台：HUD、模式提示、雨刷按钮、3D 视图都跟随该机台 */
  setActiveUnit(index) {
    this.active = this.units[index];
    this.collecting = false;
    this.collectTimer = 0;
    this.autoDrop = false;
    this.autoTimer = 0;
    this.burstQueue = 0;
    document.getElementById('btn-auto').classList.remove('active');
    document.getElementById('auto-status').textContent = '关闭';
    this.updateModeUI(this.screen.mode);
    this.syncWiperButton();
    this.syncJamPanel();
    this.view.setActiveUnit(index);
  }

  syncWiperButton() {
    const locked = this.board.wiperLocked;
    document.getElementById('btn-wiper').classList.toggle('locked', locked);
    document.getElementById('wiper-title').textContent = locked ? '🔒 刷子固定' : '↔ 刷子摇摆';
    document.getElementById('wiper-sub').textContent = locked ? '按 W 恢复摇摆' : '按 W 键固定';
  }

  /** 币槽里的实体币数 === 玩家真实可用币数 */
  get credits() {
    return this.active.pusher.trayCount;
  }

  toggleWiper() {
    const locked = this.board.toggleWiperLock();
    this.syncWiperButton();
    this.showToast(locked ? '🔒 雨刷已固定在当前角度' : '↔ 雨刷已恢复左右摇摆');
  }

  syncJamPanel() {
    const panel = document.getElementById('jam-panel');
    panel.hidden = !this.hall.playing;
    if (panel.hidden) {
      this.collecting = false;
      this.collectTimer = 0;
      this.collectPanelState = '';
      return;
    }
    const p = this.pusher;
    const full = p.basketCoins.length >= p.basketCapacity();
    const status = p.outletJammed ? '出币口受阻' : full ? '收币筐已满' : '机前收币槽';
    const state = [p.trayCount, p.basketCoins.length, this.collecting, status].join('/');
    if (state === this.collectPanelState) return;
    this.collectPanelState = state;
    panel.classList.toggle('blocked', p.outletJammed);
    panel.querySelector('.jam-title').textContent = status;
    document.getElementById('collect-progress').textContent = `槽内 ${p.trayCount} · 筐内 ${p.basketCoins.length}`;
    const btn = document.getElementById('btn-collect');
    btn.disabled = !this.collecting && (!p.trayCount || full);
    btn.classList.toggle('collecting', this.collecting);
    btn.setAttribute('aria-pressed', String(this.collecting));
    btn.querySelector('span').textContent = this.collecting ? '暂停收币' : '收币进筐';
  }

  /** 开始/停止自动收币：每 0.06 秒把币槽顶上的币捡进筐 */
  toggleCollect() {
    if (!this.hall.playing) return;
    this.collecting = !this.collecting;
    this.collectTimer = 0;
    this.showToast(this.collecting ? '🧺 正在把币槽里的币收进收币筐…' : '🧺 已停止收币');
    this.syncJamPanel();
  }

  updateCollect(dt) {
    if (!this.collecting) return;
    const p = this.pusher;
    this.collectTimer += dt;
    const step = 0.06;
    while (this.collectTimer >= step) {
      this.collectTimer -= step;
      const free = p.basketCapacity() - p.basketCoins.length;
      if (free <= 0 || !p.trayCoins.length) {
        this.collecting = false;
        this.showToast(free <= 0 ? '🧺 收币筐已装满，请先到存币机存币' : '🧺 币槽里的币已全部收进筐中');
        this.syncJamPanel();
        break;
      }
      p.collectTrayToBasket(3);
      audio.playCoinCollected();
    }
    this.syncJamPanel();
  }

  bindUI() {
    const btnDrop = document.getElementById('btn-drop');
    const btnWiper = document.getElementById('btn-wiper');
    const btnAuto = document.getElementById('btn-auto');
    const btnBurst = document.getElementById('btn-burst');
    const btnRefill = document.getElementById('btn-refill');
    const btnSound = document.getElementById('btn-sound');
    const btnRules = document.getElementById('btn-rules');
    const btnCloseRules = document.getElementById('btn-close-rules');
    const rulesModal = document.getElementById('rules-modal');
    const btnDebugToggle = document.getElementById('btn-debug-toggle');
    const debugCard = document.getElementById('debug-card');

    btnDrop.addEventListener('click', () => this.tryDropCoin());
    btnWiper.addEventListener('click', () => this.toggleWiper());
    document.getElementById('btn-collect')?.addEventListener('click', () => this.toggleCollect());

    btnAuto.addEventListener('click', () => {
      this.autoDrop = !this.autoDrop;
      btnAuto.classList.toggle('active', this.autoDrop);
      document.getElementById('auto-status').textContent = this.autoDrop ? '运行中' : '关闭';
    });

    btnBurst.addEventListener('click', () => {
      this.burstQueue += 5;
    });

    btnRefill.addEventListener('click', () => {
      if (this.pusher.trayCount > 1500) {
        this.showToast('币槽已经堆满了，没法再补币');
        return;
      }
      // 币槽是真实实体币：补 100 枚就是真的往币槽里再堆 100 枚
      this.pusher.seedInitialTrayCoins(100);
      this.showToast('🪙 已向硬币槽补充 100 枚代币！');
      audio.playWin();
    });

    btnSound.addEventListener('click', () => {
      const on = audio.toggle();
      btnSound.textContent = on ? '🔊 音效' : '🔇 静音';
    });

    btnRules.addEventListener('click', () => rulesModal.classList.remove('hidden'));
    btnCloseRules.addEventListener('click', () => rulesModal.classList.add('hidden'));
    rulesModal.addEventListener('click', (e) => {
      if (e.target === rulesModal) rulesModal.classList.add('hidden');
    });

    btnDebugToggle.addEventListener('click', () => {
      debugCard.classList.toggle('collapsed');
    });

    const btnResetStats = document.getElementById('btn-reset-stats');
    if (btnResetStats) {
      btnResetStats.addEventListener('click', () => {
        this.totalInserted = 0;
        this.totalCollected = 0;
        this.totalRewarded = 0;
        this.totalSideLost = 0;
        this.showToast('📊 后台运营统计已清零');
      });
    }

    window.addEventListener('keydown', (e) => {
      if (!this.hall.playing || document.getElementById('plate-dialog').open) return;
      if (e.code === 'Space' && e.target.closest?.('#btn-collect')) return;
      if (e.code === 'Space' && !e.repeat) {
        e.preventDefault();
        this.tryDropCoin();
      } else if (e.code === 'KeyW' && !e.repeat) {
        e.preventDefault();
        this.toggleWiper();
      }
    });

    document.querySelectorAll('.dbg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.handleDebugAction(btn.dataset.action);
      });
    });
  }

  handleDebugAction(act) {
    if (act === 'boost-pools') {
      for (let i = 0; i < 8; i++) {
        this.pools[i] = Math.min(POOL_MAX, this.pools[i] + 20);
      }
      this.showToast('✨ 全部 8 个图案池 +20（上限100）');
      audio.playHoleScore();
      return;
    }

    if (act === 'out-warn') {
      // 挑选当前分数最高的一个图案直接模拟其已亮满 30 次并进入第 31 次亮灯预警（放入屏幕右侧 OUT 框）
      let bestIdx = 0;
      for (let i = 1; i < 8; i++) {
        if (this.pools[i] > this.pools[bestIdx]) bestIdx = i;
      }
      this.board.triggerDebugOutWarning(bestIdx);
      this.showToast(`⚠️ 「${SYMBOLS[bestIdx].name}」已亮满30次进入右侧 OUT 框！若硬币穿过该亮灯图案将被清零`);
      return;
    }

    if (this.screen.mode !== 'slot') {
      this.showToast('当前正在小游戏中，请等待本轮结算');
      return;
    }

    if (act === 'spin') {
      this.spinQueue++;
      return;
    }

    // 强制测试各种中奖组合
    const forced = {
      // 上横线扇子 (×1)
      'win-line':  [0, 0, 0, 2, 4, 6, 3, 5, 7],
      // 左上→右下水晶球斜线 (×2)
      'win-diag':  [3, 2, 5, 6, 3, 7, 4, 0, 3],
      // 复刻实拍图一盘面：中横线钻戒(×1) + 下横线钻戒(×1) + 右上→左下钻戒斜线(×2) = 4 倍钻戒池！
      'win-multi': [4, 1, 6, 6, 6, 6, 6, 6, 6],
      // 中行 3 魔术师 -> JP1
      'jp1':       [0, 2, 3, MAGICIAN_INDEX, MAGICIAN_INDEX, MAGICIAN_INDEX, 4, 5, 6],
      // 上行 3 魔术师 -> JP2
      'jp2':       [MAGICIAN_INDEX, MAGICIAN_INDEX, MAGICIAN_INDEX, 2, 4, 5, 6, 7, 0],
      // 下行 3 魔术师 -> JP3
      'jp3':       [2, 3, 4, 5, 6, 7, MAGICIAN_INDEX, MAGICIAN_INDEX, MAGICIAN_INDEX],
      // 左上→右下 3 魔术师 -> 小玛丽
      'mary':      [MAGICIAN_INDEX, 2, 3, 4, MAGICIAN_INDEX, 5, 6, 7, MAGICIAN_INDEX],
      // 右上→左下 3 魔术师 -> 叠叠乐
      'stacker':   [2, 3, MAGICIAN_INDEX, 4, MAGICIAN_INDEX, 5, MAGICIAN_INDEX, 6, 7],
    }[act];

    if (forced) {
      if (this.board.payoutQueue > 0 || this.screen.isInRewardSequence) {
        this.showToast('上一轮奖励流程尚未结束，结束后才能开始下一次抽奖');
        return;
      }
      if (!this.screen.startSpin(forced)) {
        this.showToast('滚轮正在旋转中，请稍候');
      }
    }
  }

  tryDropCoin() {
    if (!this.hall.playing) return;
    if (this.screen.mode === 'stacker') {
      if (this.screen.consumeStackerCoin()) {
        this.board.spawnCoin('stacker');
      }
      return;
    }

    if (this.pusher.trayCount <= 0) {
      this.showToast('硬币槽已空！点击左下角「+100 补币」补充硬币槽');
      this.autoDrop = false;
      document.getElementById('btn-auto').classList.remove('active');
      document.getElementById('auto-status').textContent = '关闭';
      return;
    }

    // 从币槽币堆顶取走一枚实体币投入；每投一个币随机给一个 JP 位累计 0.5±0.2（不显示小数）
    this.pusher.takeCoinFromTray();
    this.totalInserted++;
    this.active.accrueJackpot();

    this.board.spawnCoin('normal');
  }

  updateModeUI(mode) {
    const badge = document.getElementById('ui-mode-badge');
    const tip = document.getElementById('ui-mode-tip');
    const dropBtnTitle = document.querySelector('#btn-drop .btn-title');
    if (!badge || !tip) return;

    badge.className = 'mode-badge';
    if (mode === 'slot') {
      badge.textContent = '主游戏 · 推币抽奖';
      tip.textContent = '硬币从右上轨道滚入双刷（按 W 键切换摇摆/固定）；下方每次随机亮 2 个灯（可相同），命中图案 +1 后间隔 0.2 秒再亮起下一组图案（奖励期间图案不 +1）；单个图案每亮满 30 次后下次亮起进入右侧 OUT 框，若硬币通过该亮灯图案则清零！';
      dropBtnTitle.textContent = '🪙 投入代币';
    } else if (mode === 'mary') {
      badge.classList.add('mary');
      badge.textContent = '🎰 小玛丽小游戏 (免费跑灯)';
      tip.textContent = '灯光循环跑动：停在图案拿到当前累积分数，停在 OUT 结束并结算已得奖励到推盘（无倍数）。';
      dropBtnTitle.textContent = '🪙 投入代币';
    } else if (mode === 'stacker') {
      badge.classList.add('stacker');
      badge.textContent = '🏗️ 叠叠乐小游戏 (6枚免费币)';
      tip.textContent = '点击投币从右上轨道发射免费币！落入 8 列图案洞向上叠图案（倍率 1/3/5/10/20/30），任一列叠满 6 个触达 FINISH 提前结算！';
      dropBtnTitle.textContent = '✨ 发射免费币 (叠叠乐)';
    }
  }

  showToast(text) {
    const layer = document.getElementById('toast-layer');
    if (!layer) return;
    const el = document.createElement('div');
    el.className = 'toast-msg';
    el.textContent = text;
    layer.appendChild(el);
    setTimeout(() => el.remove(), 1850);
  }

  updateHUD() {
    document.getElementById('ui-credits').textContent = this.credits;
    document.getElementById('ui-won').textContent = this.totalCollected;
    const lostEl = document.getElementById('ui-lost');
    if (lostEl) lostEl.textContent = this.totalSideLost;
    document.getElementById('ui-payout').textContent = this.board.payoutQueue;
    document.getElementById('ui-spins').textContent = this.spinQueue;
    const jamEl = document.getElementById('ui-jam');
    if (jamEl) {
      // 机内已出币但还没能掉进币槽的币（出币口被币堆堵住时会在这里排队）
      jamEl.textContent = this.pusher.dispenserQueue;
      jamEl.classList.toggle('pink', this.pusher.outletJammed);
      jamEl.classList.toggle('muted', !this.pusher.outletJammed);
    }

    document.getElementById('side-jp1').textContent = Math.floor(this.jackpots.JP1);
    document.getElementById('side-jp2').textContent = Math.floor(this.jackpots.JP2);
    document.getElementById('side-jp3').textContent = Math.floor(this.jackpots.JP3);
    document.getElementById('side-jpall').textContent = Math.floor(this.jackpots.ALL);

    this.syncJamPanel();

    // 更新后台运营统计指标（投币数、出币数、奖励数、侧方回收数、总的回报率）
    const insEl = document.getElementById('stat-inserted');
    if (insEl) {
      insEl.textContent = this.totalInserted;
      document.getElementById('stat-collected').textContent = this.totalCollected;
      document.getElementById('stat-rewarded').textContent = this.totalRewarded;
      document.getElementById('stat-sidelost').textContent = this.totalSideLost;
      const awardRateEl = document.getElementById('stat-award-rate');
      if (awardRateEl) {
        awardRateEl.textContent = this.totalInserted > 0
          ? ((this.totalRewarded / this.totalInserted) * 100).toFixed(1) + '%'
          : '0.0%';
      }
      const rtp = this.totalInserted > 0
        ? ((this.totalCollected / this.totalInserted) * 100).toFixed(1) + '%'
        : '0.0%';
      document.getElementById('stat-rtp').textContent = rtp;
    }
  }

  update(dt) {
    this.hall.update(dt);
    const playing = this.hall.playing;
    if (playing) {
      this.updateCollect(dt);
      if (this.burstQueue > 0) {
        this.burstTimer += dt;
        if (this.burstTimer >= 0.16) {
          this.burstTimer = 0;
          this.burstQueue--;
          this.tryDropCoin();
        }
      }

      if (this.autoDrop) {
        this.autoTimer += dt;
        const interval = this.screen.mode === 'stacker' ? 0.55 : 0.42;
        if (this.autoTimer >= interval) {
          this.autoTimer = 0;
          this.tryDropCoin();
        }
      }
    }

    // 三台机器各自独立运行：当前入座的机器全速，其余机器在后台隔帧运行并静音
    const compact = this.view.compact;
    for (const unit of this.units) {
      const isActive = playing && unit === this.active;
      if (isActive) {
        unit.idleAfterSeat = 0;
        unit.update(dt, compact);
        continue;
      }
      // Rest unoccupied mobile machines after their pending play has settled.
      if (compact) {
        unit.idleAfterSeat += dt;
        if (unit.idleAfterSeat > 5 && !unit.hasPendingPlay) continue;
      }
      unit.bgTick = (unit.bgTick + 1) % 2;
      if (unit.bgTick) continue;
      audio.quiet = true;
      unit.update(dt * 2, compact);
      audio.quiet = false;
    }
  }

  loop(now) {
    requestAnimationFrame((t) => this.loop(t));
    // 固定物理步长使碰撞和摇臂不依赖渲染帧率；返回后台标签时舍弃长暂停。
    const backlogLimit = this.view.compact ? 0.05 : 0.12;
    this.accumulator = Math.min(backlogLimit, this.accumulator + Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    const step = 1 / 60;
    while (this.accumulator >= step) {
      this.update(step);
      this.accumulator -= step;
    }
    if (this.hall.playing && now >= this.nextHUDUpdate) {
      this.updateHUD();
      this.nextHUDUpdate = now + 100;
    }
    this.view.render();
  }
}

// 当前入座机台的状态以属性形式透传，原有 UI / 调试按钮代码无需关心是哪一台
for (const key of ['totalInserted', 'totalCollected', 'totalRewarded', 'totalSideLost', 'spinQueue',
  'pools', 'jackpots', 'effects', 'pusher', 'screen', 'board']) {
  Object.defineProperty(CoinPusherGame.prototype, key, {
    get() { return this.active[key]; },
    set(value) { this.active[key] = value; },
  });
}

window.addEventListener('DOMContentLoaded', () => {
  try {
    window.__game = new CoinPusherGame();
  } catch (error) {
    console.error(error);
    const status = document.getElementById('scene-error');
    status.hidden = false;
    status.textContent = '3D 场景启动失败。请使用支持 WebGL 2 的浏览器并开启硬件加速，然后刷新。';
  }
});
