/**
 * 《黄金皇家赛马机》客户端状态同步、单机本地引擎驱动与街机押注台 UI
 */

import {
  DERBY_HORSES,
  QUINELLA_PAIRS,
  DERBY_CHIPS,
  DERBY_MAX_BET,
  DERBY_SPECIAL_LABELS,
  HorseDerbyEngine,
} from './horse-derby.js';
import { audio } from './audio.js';

export class HorseDerbyController {
  constructor(hall) {
    this.hall = hall;
    this.open = false;
    this.selectedChip = 5;
    this.mobileTab = 'win'; // 'win' | 'quinella'（窄屏切换，宽屏双栏并排）
    this.state = null;
    this.receivedAt = performance.now();
    this.mySlip = { total: 0, win: {}, quinella: {} };
    this.lastRoundSlip = null;
    this.lastSavedRoundId = 0;
    this.lastPhase = null;
    this.lastRoundId = 0;
    this.statusText = '';

    // 单机模式本地引擎（云端连接成功后自动以云端快照为准）
    this.soloEngine = new HorseDerbyEngine({
      getPlayerAssets: () => (
        (this.hall.cardCoins ?? 0) +
        (this.hall.carriedCoins ?? 0) +
        (this.hall.game?.active?.pusher?.trayCount ?? 0)
      ),
      onRoundChange: (phase, eng) => {
        this._ingestState(eng.publicState(Date.now(), 'solo'));
      },
      onSettle: ({ winner, payouts }) => {
        const mine = payouts.find((p) => p.playerId === 'solo');
        if (mine && mine.totalPayout > 0) {
          this.hall.carriedCoins += mine.totalPayout;
          this.hall.updateWallet();
          this.onPersonalResult({
            winner,
            totalBet: mine.totalBet,
            totalPayout: mine.totalPayout,
            hits: mine.hits,
          });
        } else if (mine && mine.totalBet > 0 && this.open) {
          this.setStatus(`本局开出 #${winner.first} 冠 · #${winner.second} 亚（连赢 ${winner.quinella}），差一点就中啦！`);
        }
      },
    });
    this._ingestState(this.soloEngine.publicState(Date.now(), 'solo'));

    this._buildDOM();
  }

  _buildDOM() {
    this.root = document.getElementById('derby-hud');
    if (!this.root) return;

    this.phaseBadgeEl = document.getElementById('derby-phase-badge');
    this.specialBadgeEl = document.getElementById('derby-special-badge');
    this.timerEl = document.getElementById('derby-timer');
    this.orderEl = document.getElementById('derby-order');
    this.rankNodes = DERBY_HORSES.map(() => {
      const node = document.createElement('li');
      node.append(document.createElement('small'), document.createElement('b'), document.createElement('span'));
      this.orderEl.querySelector('ol').appendChild(node);
      return node;
    });
    // Keep the WebGL viewport between the measured toolbar and betting slip.
    const view = document.getElementById('derby-view');
    const measure = () => {
      this.viewport = { x: view.offsetLeft, top: view.offsetTop, w: view.clientWidth, h: view.clientHeight };
    };
    new ResizeObserver(measure).observe(view);
    this.measureView = measure;
    this.historyEl = document.getElementById('derby-history');
    this.carriedEl = document.getElementById('derby-carried');
    this.myBetEl = document.getElementById('derby-my-bet');
    this.poolBetEl = document.getElementById('derby-pool-bet');
    this.statusEl = document.getElementById('derby-status');
    this.rebetBtn = document.getElementById('derby-rebet');
    this.soloFreeBtn = document.getElementById('derby-solo-free');

    // Tab 切换（窄屏下切换独赢/连赢）
    this.tabBtns = Array.from(this.root.querySelectorAll('[data-derby-tab]'));
    this.tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        this.mobileTab = btn.dataset.derbyTab;
        this.root.dataset.tab = this.mobileTab;
        this.tabBtns.forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    this.root.dataset.tab = this.mobileTab;

    // 构建 6 匹马「独赢 WIN」按钮
    const winGrid = document.getElementById('derby-win-grid');
    this.winCells = new Map();
    for (const h of DERBY_HORSES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'derby-cell win-cell';
      btn.style.setProperty('--horse-color', h.color);
      btn.innerHTML = `
        <span class="horse-tag"><i>#${h.id}</i><b>${h.name}</b></span>
        <strong class="cell-odds" data-odds>—</strong>
        <span class="cell-bet" data-bet hidden>0</span>
      `;
      btn.addEventListener('click', () => this.placeSingleBet('win', h.id));
      winGrid.appendChild(btn);
      this.winCells.set(h.id, {
        btn,
        oddsEl: btn.querySelector('[data-odds]'),
        betEl: btn.querySelector('[data-bet]'),
      });
    }

    // 构建 15 组「连赢 QUINELLA」按钮
    const qGrid = document.getElementById('derby-quinella-grid');
    this.qCells = new Map();
    for (const pair of QUINELLA_PAIRS) {
      const [a, b] = pair.split('-').map(Number);
      const ha = DERBY_HORSES[a - 1];
      const hb = DERBY_HORSES[b - 1];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'derby-cell q-cell';
      btn.innerHTML = `
        <span class="pair-tag"><em style="color:${ha.color}">${a}</em>-<em style="color:${hb.color}">${b}</em></span>
        <strong class="cell-odds" data-odds>—</strong>
        <span class="cell-bet" data-bet hidden>0</span>
      `;
      btn.addEventListener('click', () => this.placeSingleBet('quinella', pair));
      qGrid.appendChild(btn);
      this.qCells.set(pair, {
        btn,
        oddsEl: btn.querySelector('[data-odds]'),
        betEl: btn.querySelector('[data-bet]'),
      });
    }

    // 筹码选择按钮
    const chipRow = document.getElementById('derby-chips');
    this.chipBtns = [];
    for (const val of DERBY_CHIPS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'derby-chip' + (val === this.selectedChip ? ' active' : '');
      btn.textContent = `${val}币`;
      btn.addEventListener('click', () => {
        this.selectedChip = val;
        this.chipBtns.forEach((b, i) => b.classList.toggle('active', DERBY_CHIPS[i] === val));
        audio.playBetChip();
      });
      chipRow.appendChild(btn);
      this.chipBtns.push(btn);
    }

    this.rebetBtn?.addEventListener('click', () => this.repeatLastBet());
    this.soloFreeBtn?.addEventListener('click', () => {
      if (this.hall.network?.cloud) return;
      this.hall.carriedCoins += 100;
      this.hall.updateWallet();
      audio.playWin();
      this.setStatus('🪙 已领取 100 枚单机体验币到随身！');
      this.renderHUD();
    });
    document.getElementById('derby-close')?.addEventListener('click', () => this.hall.closeDerby());
  }

  setStatus(text) {
    this.statusText = text;
    if (this.statusEl) this.statusEl.textContent = text;
  }

  _ingestState(next) {
    if (!next) return;
    // 在新局开始前，如果上一局本人下过注，保存为可「续押上局」模板
    if (this.state && next.roundId !== this.state.roundId && this.mySlip.total > 0) {
      this.lastRoundSlip = {
        total: this.mySlip.total,
        win: { ...this.mySlip.win },
        quinella: { ...this.mySlip.quinella },
      };
      this.lastSavedRoundId = this.state.roundId;
    }

    const phaseChanged = this.lastPhase !== next.phase || this.lastRoundId !== next.roundId;
    this.lastPhase = next.phase;
    this.lastRoundId = next.roundId;

    this.state = next;
    this.receivedAt = performance.now();
    if (next.mySlip) {
      this.mySlip = next.mySlip;
    } else if (phaseChanged && next.phase === 'betting') {
      this.mySlip = { total: 0, win: {}, quinella: {} };
    }

    if (phaseChanged) {
      if (next.phase === 'betting') {
        this.setStatus('点击上方「独赢」或「连赢」格即可投入随身代币下注');
      } else if (next.phase === 'racing') {
        if (this.open || this.hall.nearDerby) audio.playRaceHorn();
        this.setStatus('🐎 闸门已开！6 匹皇家赛马正在绕场 1.5 圈冲刺终点线…');
      }
    }

    if (this.open) this.renderHUD();
  }

  receiveServerState(derbyMsg) {
    this._ingestState(derbyMsg);
  }

  receiveBetAck(msg) {
    if (msg.mySlip) {
      this.mySlip = msg.mySlip;
      audio.playBetChip();
    }
    if (msg.poolTotals && this.state) {
      this.state.poolTotals = msg.poolTotals;
    }
    if (this.open) this.renderHUD();
  }

  receiveBetError(text) {
    this.setStatus(`⚠️ ${text}`);
    if (this.open) this.renderHUD();
  }

  onPersonalResult(msg) {
    const { winner, totalPayout, hits } = msg;
    if (totalPayout > 0) {
      const detail = hits.map((h) => (h.kind === 'win' ? `#${h.target}独赢` : `连赢${h.target}`)).join(' + ');
      const banner = `🏆 赛马命中 ${detail}！赢得 +${totalPayout} 枚随身代币！`;
      this.setStatus(banner);
      this.hall.game?.showToast(banner);
      if (totalPayout >= 80) audio.playJackpot();
      else audio.playWin();
    } else if (this.open && winner) {
      this.setStatus(`本场结果：冠军 #${winner.first} · 亚军 #${winner.second}（连赢 ${winner.quinella}）`);
    }
    if (this.open) this.renderHUD();
  }

  setOpen(flag) {
    const chat = this.hall.network?.chat;
    if (flag && !this.open && chat) {
      this.chatWasOpen = !chat.panel.hidden;
      chat.setOpen(false);
    } else if (!flag && this.open && this.chatWasOpen) {
      chat?.setOpen(true);
    }
    this.open = Boolean(flag);
    if (this.root) this.root.hidden = !this.open;
    if (this.open) {
      if (!this.statusText) {
        this.setStatus('点击「独赢」猜第1名，或点「连赢」猜前2名组合（不限先后）');
      }
      this.renderHUD();
      this.measureView();
    }
  }

  placeSingleBet(kind, target) {
    this.submitBets([{ kind, target, amount: this.selectedChip }]);
  }

  repeatLastBet() {
    if (!this.lastRoundSlip || this.lastRoundSlip.total <= 0) {
      this.setStatus('上一局没有押注记录可供续押');
      return;
    }
    const items = [];
    for (const [k, amt] of Object.entries(this.lastRoundSlip.win)) {
      if (amt > 0) items.push({ kind: 'win', target: Number(k), amount: amt });
    }
    for (const [k, amt] of Object.entries(this.lastRoundSlip.quinella)) {
      if (amt > 0) items.push({ kind: 'quinella', target: k, amount: amt });
    }
    if (items.length) this.submitBets(items);
  }

  submitBets(items) {
    if (!this.state || this.state.phase !== 'betting') {
      this.setStatus('⚠️ 当前已封盘跑马，请等待几秒后新局开启');
      return;
    }
    if (!this.hall.nearDerby) {
      this.setStatus('⚠️ 请先走到赛马沙盘旁再下注（右侧服务台可取随身代币）');
      return;
    }
    const totalCost = items.reduce((s, it) => s + (it.amount || 0), 0);
    if (totalCost <= 0) return;

    const carried = this.hall.carriedCount();
    if (carried < totalCost) {
      this.setStatus(
        this.hall.network?.cloud
          ? `⚠️ 随身代币不足（需 ${totalCost} 枚，当前 ${carried} 枚），请先去右侧服务台取币`
          : `⚠️ 随身代币不足（需 ${totalCost} 枚），可点右下角「+100 体验币」补充`
      );
      return;
    }
    if (this.mySlip.total + totalCost > DERBY_MAX_BET) {
      this.setStatus(`⚠️ 单局最多押注 ${DERBY_MAX_BET} 枚代币`);
      return;
    }

    if (this.hall.network?.cloud) {
      this.hall.network.move();
      this.hall.network.send({ type: 'derby_bet', bets: items });
      return;
    }

    // 单机模式本地原子下注
    for (const it of items) {
      const res = this.soloEngine.placeBet('solo', { ...it, name: '我' });
      if (!res.ok) {
        this.setStatus(`⚠️ ${res.error}`);
        return;
      }
      this.hall.carriedCoins -= it.amount;
      this.mySlip = res.slip;
    }
    this.state = this.soloEngine.publicState(Date.now(), 'solo');
    this.receivedAt = performance.now();
    this.hall.updateWallet();
    audio.playBetChip();
    this.renderHUD();
  }

  update(nowPerfMs) {
    if (this.hall.network?.solo && !this.hall.network?.cloud) {
      this.soloEngine.tick(Date.now());
    }

    if (!this.state) return;
    const delta = Math.max(0, nowPerfMs - this.receivedAt);
    const liveElapsedMs = Math.min(this.state.durationMs, this.state.elapsedMs + delta);
    const liveRemainingMs = Math.max(0, this.state.durationMs - liveElapsedMs);
    this.state.liveElapsedMs = liveElapsedMs;
    this.state.remainingMs = liveRemainingMs;

    // 只要在大厅可见时，每帧丝滑驱动 3D 沙盘骏马与中央皇冠屏幕
    if (!this.hall.playing && this.hall.world?.derbyTable) {
      const order = this.hall.world.derbyTable.update(this.state, nowPerfMs / 1000);
      if (this.open && order) this.renderOrder(order);
    }

    if (this.open) {
      const sec = Math.ceil(liveRemainingMs / 1000);
      if (this._lastShownSec !== sec) {
        this._lastShownSec = sec;
        this._renderTimerAndPhase(sec);
      }
      const carried = this.hall.carriedCount();
      if (this.carriedEl && this.carriedEl.textContent !== String(carried)) {
        this.carriedEl.textContent = carried;
      }
    }
  }

  _renderTimerAndPhase(sec) {
    if (!this.state || !this.phaseBadgeEl || !this.timerEl) return;
    const { phase, roundId } = this.state;
    this.phaseBadgeEl.dataset.phase = phase;
    if (phase === 'betting') {
      this.phaseBadgeEl.textContent = `第 #${roundId} 场 · 开放下注`;
      this.timerEl.textContent = `${sec}s`;
    } else if (phase === 'racing') {
      this.phaseBadgeEl.textContent = `第 #${roundId} 场 · 骏马冲刺中`;
      this.timerEl.textContent = `${sec}s`;
    } else {
      const w = this.state.winner;
      this.phaseBadgeEl.textContent = w
        ? `第 #${roundId} 场 · 🏆 #${w.first} 冠 #${w.second} 亚`
        : `第 #${roundId} 场 · 派彩结算`;
      this.timerEl.textContent = `${sec}s`;
    }
  }

  renderOrder(order) {
    const key = order.map(entry => entry.id).join(',');
    if (this.orderKey === key) return;
    this.orderKey = key;
    order.forEach(({id}, i) => {
      const horse = DERBY_HORSES[id - 1];
      const node = this.rankNodes[i];
      node.style.setProperty('--silk', horse.color);
      node.children[0].textContent = String(i + 1).padStart(2, '0');
      node.children[1].textContent = id + '号';
      node.children[2].textContent = horse.name;
    });
  }

  renderHUD() {
    if (!this.root || !this.state) return;
    const s = this.state;
    this.root.dataset.phase = s.phase;
    this.orderEl.hidden = s.phase === 'betting';
    document.getElementById('derby-order-title').textContent = s.phase === 'result' ? '冲线名次' : '即时排名';
    const isOnline = Boolean(this.hall.network?.cloud);
    if (this.soloFreeBtn) this.soloFreeBtn.hidden = isOnline;

    const sec = Math.ceil((s.remainingMs ?? 0) / 1000);
    this._lastShownSec = sec;
    this._renderTimerAndPhase(sec);

    if (this.specialBadgeEl) {
      this.specialBadgeEl.textContent = DERBY_SPECIAL_LABELS[s.special] || '皇家常规杯';
      this.specialBadgeEl.dataset.special = s.special || 'normal';
    }

    if (this.carriedEl) this.carriedEl.textContent = this.hall.carriedCount();
    if (this.myBetEl) this.myBetEl.textContent = this.mySlip.total || 0;
    if (this.poolBetEl) this.poolBetEl.textContent = s.poolTotals?.total ?? this.mySlip.total ?? 0;
    if (this.rebetBtn) {
      this.rebetBtn.disabled = s.phase !== 'betting' || !this.lastRoundSlip || this.lastRoundSlip.total <= 0;
    }

    // 渲染最近开奖历史珠路
    if (this.historyEl && Array.isArray(s.history)) {
      const histKey = s.history.map((h) => `${h.roundId}:${h.quinella}`).join(',');
      if (this._lastHistKey !== histKey) {
        this._lastHistKey = histKey;
        if (!s.history.length) {
          this.historyEl.innerHTML = '<span class="derby-hist-empty">首局即将揭晓</span>';
        } else {
          this.historyEl.innerHTML = s.history.slice(0, 7).map((h) => (
            `<span class="derby-hist-pill" title="第#${h.roundId}场 冠军#${h.first} 亚军#${h.second} 连赢${h.quinellaOdds}倍">` +
            `#${h.first}冠·[${h.quinella}]` +
            `</span>`
          )).join('');
        }
      }
    }

    const canBet = s.phase === 'betting';
    const winFirst = s.phase === 'result' ? s.winner?.first : null;
    const winQuin = s.phase === 'result' ? s.winner?.quinella : null;

    for (const [id, cell] of this.winCells.entries()) {
      const odds = s.winOdds?.[id];
      cell.oddsEl.textContent = odds ? `${odds}×` : '—';
      const myAmt = this.mySlip.win?.[id] || 0;
      cell.betEl.hidden = myAmt <= 0;
      if (myAmt > 0) cell.betEl.textContent = `🪙${myAmt}`;
      cell.btn.classList.toggle('has-bet', myAmt > 0);
      cell.btn.classList.toggle('winner', winFirst === id);
      cell.btn.disabled = !canBet;
    }

    for (const [pair, cell] of this.qCells.entries()) {
      const odds = s.quinellaOdds?.[pair];
      cell.oddsEl.textContent = odds ? `${odds}×` : '—';
      const myAmt = this.mySlip.quinella?.[pair] || 0;
      cell.betEl.hidden = myAmt <= 0;
      if (myAmt > 0) cell.betEl.textContent = `🪙${myAmt}`;
      cell.btn.classList.toggle('has-bet', myAmt > 0);
      cell.btn.classList.toggle('winner', winQuin === pair);
      cell.btn.disabled = !canBet;
    }
  }
}
