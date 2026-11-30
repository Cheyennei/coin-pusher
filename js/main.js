import { SYMBOLS, MAGICIAN_INDEX, POOL_MAX, LAYOUT } from './config.js?v=14';
import { audio } from './audio.js?v=14';
import { EffectsLayer, BoardPhysics, PusherPhysics } from './physics.js?v=14';
import { CenterScreen } from './screen.js?v=14';

class CoinPusherGame {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.ctx = this.canvas.getContext('2d');

    // 玩家与奖池初始状态（贴合参考图三数值风格）
    this.credits = 200;
    this.totalCollected = 0;
    this.totalSideLost = 0;
    this.spinQueue = 0;
    this.pools = SYMBOLS.map(s => s.initPool);
    this.jackpots = {
      JP1: 535,
      JP2: 1022,
      JP3: 3270,
      ALL: 3659,
    };

    this.autoDrop = false;
    this.autoTimer = 0;
    this.burstQueue = 0;
    this.burstTimer = 0;
    this.lastTime = performance.now();

    this.effects = new EffectsLayer();

    this.pusher = new PusherPhysics(this.effects, {
      onCoinCollected: (n) => {
        this.credits += n;
        this.totalCollected += n;
      },
      onCoinLostSide: (n) => {
        this.totalSideLost += n;
      },
    });

    this.screen = new CenterScreen({
      onAwardPrize: (amount, title) => {
        // 中奖奖励硬币统一进入右上角出币口轨道队列吐出（且不参与 SPIN）
        this.board.queuePayout(amount);
        this.showToast(`🎉 ${title}！+${amount} 奖励币正从右上轨道吐出`);
      },
      onResetJackpot: (jpKey) => {
        const base = { JP1: 500, JP2: 1000, JP3: 3000, ALL: 3500 };
        this.jackpots[jpKey] = base[jpKey] || 500;
      },
      onModeChange: (mode) => {
        this.board.allHolesActive = (mode === 'stacker');
        this.updateModeUI(mode);
      },
      onToast: (msg) => this.showToast(msg),
    });

    this.board = new BoardPhysics(this.effects, {
      canEjectReward: () => this.pusher.coins.length < 182,
      onBonusSpin: () => {
        this.spinQueue++;
      },
      onEnterHole: (holeIdx, isLit, coin, hx, hy) => {
        // 穿过下方图案通道后，从哪落下去就精准垂直落到下方推盘完全对应的横坐标位置！
        this.pusher.dropCoinFromTop(coin.x, coin.isFreeStacker ? 'silver' : 'gold');

        if (this.screen.mode === 'stacker' && coin.isFreeStacker) {
          this.effects.burst(hx, hy, '#38f2ff', 14);
          this.effects.floatText(hx, hy - 14, `${SYMBOLS[holeIdx].name}+1`, '#67e8f9', 14);
          this.screen.onStackerHoleLand(holeIdx, this.pools);
        } else if (isLit) {
          if (this.pools[holeIdx] < POOL_MAX) {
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

    this.initMarquee();
    this.bindUI();
    this.updateModeUI('slot');
    requestAnimationFrame((t) => this.loop(t));
  }

  initMarquee() {
    const container = document.getElementById('marquee-lights');
    if (!container) return;
    container.innerHTML = '';
    this.bulbs = [];
    for (let i = 0; i < 24; i++) {
      const b = document.createElement('span');
      b.className = 'bulb' + (i % 2 === 1 ? ' alt' : '');
      container.appendChild(b);
      this.bulbs.push(b);
    }
    this.bulbTick = 0;
  }

  toggleWiper() {
    const locked = this.board.toggleWiperLock();
    const btn = document.getElementById('btn-wiper');
    const title = document.getElementById('wiper-title');
    const sub = document.getElementById('wiper-sub');
    btn.classList.toggle('locked', locked);
    title.textContent = locked ? '🔒 刷子固定' : '↔ 刷子摇摆';
    sub.textContent = locked ? '按 W 恢复摇摆' : '按 W 键固定';
    this.showToast(locked ? '🔒 雨刷已固定在当前角度' : '↔ 雨刷已恢复左右摇摆');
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

    btnAuto.addEventListener('click', () => {
      this.autoDrop = !this.autoDrop;
      btnAuto.classList.toggle('active', this.autoDrop);
      document.getElementById('auto-status').textContent = this.autoDrop ? '运行中' : '关闭';
    });

    btnBurst.addEventListener('click', () => {
      this.burstQueue += 5;
    });

    btnRefill.addEventListener('click', () => {
      this.credits += 100;
      this.pusher.seedInitialTrayCoins(35);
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

    this.canvas.addEventListener('pointerdown', () => {
      this.tryDropCoin();
    });

    window.addEventListener('keydown', (e) => {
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
    if (this.screen.mode === 'stacker') {
      if (this.screen.consumeStackerCoin()) {
        this.board.spawnCoin('stacker');
      }
      return;
    }

    if (this.credits <= 0) {
      this.showToast('硬币槽已空！点击左下角「+100 补币」补充硬币槽');
      this.autoDrop = false;
      document.getElementById('btn-auto').classList.remove('active');
      document.getElementById('auto-status').textContent = '关闭';
      return;
    }

    this.credits--;
    this.pusher.takeCoinFromTray();
    this.jackpots.JP1 += 0.25;
    this.jackpots.JP2 += 0.35;
    this.jackpots.JP3 += 0.5;
    this.jackpots.ALL += 0.65;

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
      tip.textContent = '硬币从右上轨道滚入双刷（按 W 键随时切换摇摆/固定），撞钉弹跳穿过 BONUS SPIN 触发抽奖；下方一次亮 1 个洞，穿过亮灯洞 +1 分并切换下一个亮灯。';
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

    document.getElementById('side-jp1').textContent = Math.floor(this.jackpots.JP1);
    document.getElementById('side-jp2').textContent = Math.floor(this.jackpots.JP2);
    document.getElementById('side-jp3').textContent = Math.floor(this.jackpots.JP3);
    document.getElementById('side-jpall').textContent = Math.floor(this.jackpots.ALL);
  }

  update(dt) {
    this.bulbTick += dt;
    if (this.bulbTick >= 0.28 && this.bulbs) {
      this.bulbTick = 0;
      const phase = Math.floor(performance.now() / 280) % 2;
      this.bulbs.forEach((b, i) => {
        b.classList.toggle('dim', i % 2 === phase);
      });
    }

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

    // 判断当前是否处于奖励流程（连线展示、横幅吐币或小游戏奖励局 -> BONUS SPIN 自动停靠最右边！）
    const rewardActive =
      this.board.payoutQueue > 0 ||
      this.screen.isInRewardSequence;

    this.board.update(dt, rewardActive);
    // 奖励币从右上角出币口出来时立即扣除（直接绑定 payoutQueue）
    const ejectLeft = this.board.payoutQueue;
    this.screen.update(dt, this.pools, this.jackpots, ejectLeft);

    // startSpin 同时检查未中奖停留、中奖展示、吐币和小游戏状态。
    if (this.spinQueue > 0 && ejectLeft === 0 && this.screen.startSpin()) {
      this.spinQueue--;
    }

    this.pusher.update(dt);
    this.effects.update(dt);
    this.updateHUD();
  }

  render() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, LAYOUT.W, LAYOUT.H);

    // 1. 立体机箱背板、放射绿光、8圆洞背光与黄铜铭牌
    const stackerCounts = this.screen.mode === 'stacker' ? this.screen.stacker.counts : null;
    this.board.renderBackdrop(ctx, this.pools, stackerCounts);

    // 2. 中央液晶屏幕（高还原图一主界面 / 图二叠叠乐 / 小玛丽）
    this.screen.render(ctx, this.pools, this.jackpots, {
      credits: this.credits,
      totalCollected: this.totalCollected,
      payoutQueue: this.board.payoutQueue,
      spinQueue: this.spinQueue,
    });

    // 3. 前景立体五金层（右上导币轨 + 雨刷 + 全板镀铬/亚克力钉阵 + 蓝盾 BONUS SPIN + 下落硬币投影）
    this.board.renderForeground(ctx);

    // 4. 下方 3D 立体透视推币台、厚边金币堆与底部不锈钢硬币槽
    this.pusher.render(ctx, this.credits);

    // 5. 粒子与飘字特效
    this.effects.render(ctx);
  }

  loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.update(dt);
    this.render();
    requestAnimationFrame((t) => this.loop(t));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.__game = new CoinPusherGame();
});
