/**
 * 《弹珠欢乐园 / 经典红灯打弹珠机》客户端特写操控台、蓄力拉杆与单机/云端同步控制器
 */

import {
  PINBALL_BETS,
  PINBALL_BOARD,
  simulatePinballShot,
  samplePinballPath,
  slotCenterX,
  PinballArcadeEngine,
} from './pinball-game.js';
import { audio } from './audio.js';

export class PinballController {
  constructor(hall) {
    this.hall = hall;
    this.open = false;
    this.selectedBet = 5;
    this.phase = 'idle'; // 'idle' | 'armed' | 'flying' | 'win' | 'miss'
    this.currentRound = null;
    this.lastWin = 0;
    this.winningSlot = -1;

    // 弹簧拉杆蓄力状态
    this.charging = false;
    this.chargeDir = 1;
    this.pullPower = 0;

    // 钢珠飞行动画状态
    this.flight = null;
    this.ballX = PINBALL_BOARD.laneCenterX;
    this.ballY = PINBALL_BOARD.launchY;
    this.springPower = 0;
    this.viewport = { x: 0, top: 0, w: 0, h: 0 };

    // 单机本地引擎
    this.soloEngine = new PinballArcadeEngine({
      getPlayerAssets: () => (
        (this.hall.cardCoins ?? 0) +
        (this.hall.carriedCoins ?? 0) +
        (this.hall.game?.active?.pusher?.trayCount ?? 0)
      ),
      onSettle: (res) => {
        if (res.payout > 0) {
          this.hall.carriedCoins += res.payout;
          this.hall.updateWallet();
        }
        this.onRoundResult(res);
      },
    });

    this._buildDOM();
  }

  _buildDOM() {
    this.root = document.getElementById('pinball-hud');
    if (!this.root) return;

    const view = document.getElementById('pinball-view');
    const measure = () => {
      this.viewport = {
        x: view.offsetLeft,
        top: view.offsetTop,
        w: view.clientWidth,
        h: view.clientHeight,
      };
    };
    if (typeof ResizeObserver !== 'undefined' && view) {
      new ResizeObserver(measure).observe(view);
    }
    this.measureView = measure;

    this.multBadgeEl = document.getElementById('pinball-mult-badge');
    this.lightsBadgeEl = document.getElementById('pinball-lights-badge');
    this.carriedEl = document.getElementById('pinball-carried');
    this.betRowEl = document.getElementById('pinball-bets');
    this.actionBtn = document.getElementById('pinball-action-btn');
    this.actionMainEl = document.getElementById('pinball-action-main');
    this.actionSubEl = document.getElementById('pinball-action-sub');
    this.powerFillEl = document.getElementById('pinball-power-fill');
    this.powerBarEl = document.getElementById('pinball-power-bar');
    this.statusEl = document.getElementById('pinball-status');
    this.soloFreeBtn = document.getElementById('pinball-solo-free');

    // 投币档位按钮 [1, 2, 5, 10, 20, 50]
    this.betBtns = [];
    for (const val of PINBALL_BETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pinball-bet-btn' + (val === this.selectedBet ? ' active' : '');
      btn.textContent = `${val}币`;
      btn.addEventListener('click', () => {
        if (this.phase === 'armed' || this.phase === 'flying') return;
        this.selectedBet = val;
        this.betBtns.forEach((b, i) => b.classList.toggle('active', PINBALL_BETS[i] === val));
        audio.playBetChip();
        this.renderHUD();
      });
      this.betRowEl?.appendChild(btn);
      this.betBtns.push(btn);
    }

    // 主按钮：空闲/结算时点按投币摇倍率；已摇倍 (armed) 时按住蓄力、松手弹射！
    this.actionBtn?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.phase === 'armed') {
        this.beginCharge();
      } else if (this.phase === 'idle' || this.phase === 'win' || this.phase === 'miss') {
        this.startNewRound();
      }
    });
    const endPointer = () => {
      if (this.charging) this.releaseCharge();
    };
    window.addEventListener('pointerup', endPointer);
    window.addEventListener('pointercancel', endPointer);

    this.soloFreeBtn?.addEventListener('click', () => {
      if (this.hall.network?.cloud) return;
      this.hall.carriedCoins += 100;
      this.hall.updateWallet();
      audio.playWin();
      this.setStatus('🪙 已领取 100 枚单机体验币到随身！选好币数投币摇倍率吧！');
      this.renderHUD();
    });

    document.getElementById('pinball-close')?.addEventListener('click', () => this.hall.closePinball());
  }

  setStatus(text) {
    if (this.statusEl) this.statusEl.textContent = text;
  }

  setOpen(flag) {
    this.open = Boolean(flag);
    if (this.root) this.root.hidden = !this.open;
    if (!this.open) {
      this.charging = false;
      this.pullPower = 0;
    } else {
      this.measureView?.();
      requestAnimationFrame(() => this.measureView?.());
      if (this.phase === 'idle') {
        this.setStatus('① 选好投入币数并投币 → 机器随机摇倍率点亮红灯 → ② 按住蓄力松手把钢珠打进红灯！');
      }
      this.renderHUD();
    }
  }

  /** 键盘空格键支持：idle 时按下投币；armed 时按住蓄力、松开发射！ */
  onKeyDownSpace() {
    if (!this.open) return;
    if (this.phase === 'armed') {
      if (!this.charging) this.beginCharge();
    } else if (this.phase === 'idle' || this.phase === 'win' || this.phase === 'miss') {
      this.startNewRound();
    }
  }

  onKeyUpSpace() {
    if (!this.open) return;
    if (this.charging) this.releaseCharge();
  }

  startNewRound() {
    if (this.phase === 'armed' || this.phase === 'flying') return;
    if (!this.hall.nearPinball) {
      this.setStatus('⚠️ 请走到弹珠欢乐园机台前再投币');
      return;
    }
    const bet = this.selectedBet;
    const carried = this.hall.carriedCount();
    if (carried < bet) {
      this.setStatus(
        this.hall.network?.cloud
          ? `⚠️ 随身代币不足（需 ${bet} 枚，当前 ${carried} 枚），请去服务台取币`
          : `⚠️ 随身代币不足（需 ${bet} 枚），可点右下角「+100 体验币」补充`
      );
      return;
    }

    this.winningSlot = -1;
    this.lastWin = 0;
    this.ballX = PINBALL_BOARD.laneCenterX;
    this.ballY = PINBALL_BOARD.launchY;

    if (this.hall.network?.cloud) {
      this.hall.network.move?.();
      this.hall.network.send({ type: 'pinball_start', bet });
      return;
    }

    const res = this.soloEngine.startRound('solo', { bet, name: '我' });
    if (!res.ok) {
      this.setStatus(`⚠️ ${res.error}`);
      return;
    }
    this.hall.carriedCoins -= bet;
    this.hall.updateWallet();
    this.receiveArmedRound(res.round);
  }

  receiveArmedRound(round) {
    if (!round) return;
    this.currentRound = round;
    this.phase = 'armed';
    this.winningSlot = -1;
    this.pullPower = 0;
    this.charging = false;
    this.ballX = PINBALL_BOARD.laneCenterX;
    this.ballY = PINBALL_BOARD.launchY;
    audio.playBonusSpin();
    const slotsLabel = round.litSlots.map((i) => `${i + 1}号`).join('、');
    this.setStatus(
      `🎲 摇出【${round.mult}× ${round.tag}】！红灯点亮 ${round.lights} 盏（${slotsLabel}槽），命中赢 ${round.bet * round.mult} 币！按住按钮或空格蓄力发射！`
    );
    this.renderHUD();
  }

  beginCharge() {
    if (this.phase !== 'armed' || this.charging) return;
    this.charging = true;
    this.chargeDir = 1;
    this.pullPower = 0.22;
    this.renderHUD();
  }

  releaseCharge() {
    if (!this.charging || this.phase !== 'armed') return;
    const power = Math.max(0.2, Math.min(1.0, this.pullPower));
    this.charging = false;
    this.pullPower = 0;

    if (this.hall.network?.cloud) {
      this.hall.network.send({ type: 'pinball_launch', power });
      return;
    }

    const res = this.soloEngine.launchBall('solo', { power, nowMs: Date.now() });
    if (!res.ok) {
      this.setStatus(`⚠️ ${res.error}`);
      return;
    }
    this.receiveLaunch(res.launch);
  }

  receiveLaunch(launch) {
    if (!launch) return;
    this.phase = 'flying';
    this.charging = false;
    this.pullPower = 0;
    this.springPower = launch.power;
    const sim = simulatePinballShot({ power: launch.power, seed: launch.seed });
    this.flight = {
      path: sim.path,
      pegHitsMs: sim.pegHitsMs,
      pegStrengths: sim.pegStrengths,
      nextPegIdx: 0,
      startedAt: performance.now(),
      durationMs: sim.durationMs,
      landingSlot: sim.landingSlot,
    };
    audio.playPlungerShoot(launch.power);
    this.setStatus(`⚡ 钢珠发射（力度 ${Math.round(launch.power * 100)}%）！正在穿过钉阵…`);
    this.renderHUD();
  }

  onRoundResult(res) {
    this.flight = null;
    this.ballX = slotCenterX(res.landingSlot);
    this.ballY = PINBALL_BOARD.slotFloorY + PINBALL_BOARD.ballRadius;
    this.winningSlot = res.hitRed ? res.landingSlot : -1;
    this.lastWin = res.payout || 0;
    this.phase = res.hitRed ? 'win' : 'miss';
    this.currentRound = {
      ...this.currentRound,
      bet: res.bet,
      mult: res.mult,
      lights: res.lights,
      litSlots: res.litSlots,
    };

    const slotNo = res.landingSlot + 1;
    if (res.hitRed) {
      const msg = `🎉 钢珠落入 ${slotNo} 号红灯槽！命中 ${res.mult}× 赢得 +${res.payout} 枚随身代币！`;
      this.setStatus(msg);
      if (res.payout >= 40 || res.mult >= 8) {
        this.hall.game?.showToast(msg);
        audio.playJackpot();
      } else {
        audio.playWin();
      }
    } else {
      this.setStatus(`钢珠落入 ${slotNo} 号暗槽未中奖，调整蓄力力度再来一发！`);
      audio.playPinballSeat();
    }
    this.renderHUD();
  }

  receiveError(text) {
    this.charging = false;
    this.pullPower = 0;
    this.setStatus(`⚠️ ${text}`);
    if (this.open) this.renderHUD();
  }

  receiveWelcomeState(snap) {
    if (!snap) return;
    if (snap.phase === 'armed') {
      this.receiveArmedRound(snap);
    }
  }

  update(dt, nowPerfMs) {
    if (this.hall.network?.solo && !this.hall.network?.cloud) {
      this.soloEngine.tick(Date.now());
    }

    // 蓄力条与拉杆往复摆动（约 1.1s 拉满再回弹，方便玩家精准挑轻/中/重力度！）
    if (this.charging && this.phase === 'armed') {
      this.pullPower += this.chargeDir * dt * 1.18;
      if (this.pullPower >= 1.0) {
        this.pullPower = 1.0;
        this.chargeDir = -1;
      } else if (this.pullPower <= 0.2) {
        this.pullPower = 0.2;
        this.chargeDir = 1;
      }
      if (this.powerFillEl) {
        this.powerFillEl.style.width = `${Math.round(this.pullPower * 100)}%`;
      }
    } else if (this.powerFillEl && this.phase !== 'armed') {
      this.powerFillEl.style.width = '0%';
    }

    let springTravel = this.pullPower;
    if (this.flight) {
      const elapsed = nowPerfMs - this.flight.startedAt;
      const recoil = Math.max(0, 1 - elapsed / 105);
      springTravel = this.springPower * recoil ** 2;
      while (
        this.flight.nextPegIdx < this.flight.pegHitsMs.length &&
        elapsed >= this.flight.pegHitsMs[this.flight.nextPegIdx]
      ) {
        const index = this.flight.nextPegIdx++;
        if (this.open) audio.playPinballPeg(this.flight.pegStrengths[index]);
      }
      const pos = samplePinballPath(this.flight.path, elapsed);
      this.ballX = pos.x;
      this.ballY = pos.y;
    }

    // 驱动 3D 弹珠机台红灯、拉杆、钢珠与数码管
    if (!this.hall.playing && this.hall.world?.pinballMachine) {
      const viewState = {
        phase: this.phase,
        bet: this.currentRound?.bet ?? this.selectedBet,
        mult: this.currentRound?.mult ?? 0,
        lights: this.currentRound?.lights ?? 0,
        rare: Boolean(this.currentRound?.rare),
        litSlots: this.currentRound?.litSlots ?? [],
        winningSlot: this.winningSlot,
        lastWin: this.lastWin,
        pullPower: springTravel,
        ballX: this.ballX,
        ballY: this.ballY,
      };
      this.hall.world.pinballMachine.update(viewState, nowPerfMs / 1000);
    }

    if (this.open && this.carriedEl) {
      const carried = this.hall.carriedCount();
      if (this.carriedEl.textContent !== String(carried)) this.carriedEl.textContent = carried;
    }
  }

  renderHUD() {
    if (!this.root) return;
    const isOnline = Boolean(this.hall.network?.cloud);
    if (this.soloFreeBtn) this.soloFreeBtn.hidden = isOnline;
    if (this.carriedEl) this.carriedEl.textContent = this.hall.carriedCount();

    const r = this.currentRound;
    if (this.multBadgeEl) {
      this.multBadgeEl.textContent = r?.mult ? `本局倍率 ${r.mult}×` : '待投币摇倍';
      this.multBadgeEl.dataset.rare = r?.rare ? '1' : '0';
    }
    if (this.lightsBadgeEl) {
      this.lightsBadgeEl.textContent = r?.lights ? `红灯 ${r.lights} / 14 槽` : '共 14 槽';
    }

    const lockedBets = this.phase === 'armed' || this.phase === 'flying';
    this.betBtns.forEach((b) => { b.disabled = lockedBets; });

    if (this.powerBarEl) {
      this.powerBarEl.classList.toggle('active', this.phase === 'armed');
    }

    if (this.actionBtn && this.actionMainEl && this.actionSubEl) {
      this.actionBtn.disabled = this.phase === 'flying';
      this.actionBtn.dataset.mode = this.phase;
      if (this.phase === 'armed') {
        this.actionMainEl.textContent = this.charging ? '⚡ 松手弹射钢珠！' : '🎯 按住蓄力 · 弹珠发射';
        this.actionSubEl.textContent = '长按按钮或空格键控力度，松手进红灯赢大奖';
      } else if (this.phase === 'flying') {
        this.actionMainEl.textContent = '🎱 钢珠滚落中…';
        this.actionSubEl.textContent = '叮当穿钉阵，准备进槽开奖！';
      } else {
        this.actionMainEl.textContent = `🪙 投币摇倍率 (${this.selectedBet}币)`;
        this.actionSubEl.textContent = '按空格键或点击，随机倍率点亮对应红灯';
      }
    }
  }
}
