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
import { analyzeDerbyTrend, TREND_HORSE_PALETTE } from './derby-trend.js';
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

    // 彩票店风格走势图 UI 状态
    this.trendSideOpen = typeof window === 'undefined' ? true : window.innerWidth >= 960;
    this.trendModalOpen = false;
    this.trendShowLine = true;
    this.trendShowMiss = true;
    this.trendShowRunner = true;
    this.trendModalLimit = 30;
    this.highlightedHorse = null;
    this.highlightedQuinella = null;
    this._highlightTimer = null;

    // 单机模式本地引擎（云端连接成功后自动以云端快照为准；默认带 16 期历史供走势图直接参考）
    this.soloEngine = new HorseDerbyEngine({
      seedHistoryCount: 16,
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
    // Keep the WebGL viewport between the measured toolbar, side trend panel, and betting slip.
    const view = document.getElementById('derby-view');
    const measure = () => {
      const canvas = this.hall?.game?.canvas;
      if (canvas) {
        const vr = view.getBoundingClientRect();
        const cr = canvas.getBoundingClientRect();
        this.viewport = {
          x: Math.round(vr.left - cr.left),
          top: Math.round(vr.top - cr.top),
          w: Math.round(vr.width),
          h: Math.round(vr.height),
        };
      } else {
        this.viewport = { x: view.offsetLeft, top: view.offsetTop, w: view.clientWidth, h: view.clientHeight };
      }
    };
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => {
        measure();
        if (this.open && this.trendSideOpen && this.trendSideSheetEl) {
          this._drawTrendPolyline(this.trendSideSheetEl);
        }
      }).observe(view);
    }
    this.measureView = measure;
    this.historyEl = document.getElementById('derby-history');
    this.trendToggleBtn = document.getElementById('derby-trend-toggle');
    this.trendSideEl = document.getElementById('derby-trend-side');
    this.trendSideCountEl = document.getElementById('dt-side-count');
    this.trendSideHotbarEl = document.getElementById('dt-side-hotbar');
    this.trendSideScrollEl = document.getElementById('dt-side-scroll');
    this.trendSideSheetEl = document.getElementById('dt-side-sheet');
    this.trendSideLineBtn = document.getElementById('dt-side-line');
    this.trendSideMissBtn = document.getElementById('dt-side-miss');

    this.trendModalEl = document.getElementById('derby-trend-modal');
    this.trendModalRoundEl = document.getElementById('dtm-round-info');
    this.trendModalSummaryEl = document.getElementById('dtm-summary');
    this.trendModalSheetEl = document.getElementById('dtm-sheet');
    this.trendModalLineBtn = document.getElementById('dtm-toggle-line');
    this.trendModalMissBtn = document.getElementById('dtm-toggle-miss');
    this.trendModalRunnerBtn = document.getElementById('dtm-toggle-runner');
    this.trendModalGotoBtn = document.getElementById('dtm-goto-bet');
    this.trendRangeBtns = Array.from(document.querySelectorAll('[data-trend-limit]'));

    this._bindTrendUI();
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

    if (this.open || this.trendModalOpen) this.renderHUD();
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
    if (this.open || this.trendModalOpen) this.renderHUD();
  }

  receiveBetError(text) {
    this.setStatus(`⚠️ ${text}`);
    if (this.open || this.trendModalOpen) this.renderHUD();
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
    if (this.open || this.trendModalOpen) this.renderHUD();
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
    if (this.hall.network?.cloud) {
      this.hall.network.send({ type: 'derby_sit', seated: this.open });
    } else {
      this.soloEngine.setActiveViewers(this.open ? 1 : 0, Date.now());
    }
    if (!this.open && this.trendModalOpen) {
      this.setTrendModalOpen(false);
    }
    if (this.open) {
      if (!this.statusText) {
        this.setStatus('点击「独赢」猜第1名，或点「连赢」猜前2名组合（不限先后）');
      }
      this._syncTrendSideVisibility();
      this.renderHUD();
      this.measureView();
      requestAnimationFrame(() => {
        this.measureView();
        if (this.trendSideOpen && this.trendSideSheetEl) {
          this._drawTrendPolyline(this.trendSideSheetEl);
        }
      });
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
    if (phase === 'idle') {
      this.phaseBadgeEl.textContent = `第 #${roundId} 场 · 休眠待机中`;
      this.timerEl.textContent = '--';
    } else if (phase === 'betting') {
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

    this._renderTrendViews();
  }

  // ==================== 彩票店风格赛马走势图（侧栏 + 30 期完整大图） ====================
  _bindTrendUI() {
    this.trendToggleBtn?.addEventListener('click', () => this.toggleTrendPanel());
    document.getElementById('dt-expand-btn')?.addEventListener('click', () => this.setTrendModalOpen(true));
    document.getElementById('dtm-close')?.addEventListener('click', () => this.setTrendModalOpen(false));
    this.trendModalEl?.addEventListener('click', (e) => {
      if (e.target === this.trendModalEl) this.setTrendModalOpen(false);
    });

    const toggleLine = () => {
      this.trendShowLine = !this.trendShowLine;
      this._lastTrendRenderKey = '';
      this._syncTrendOptionButtons();
      this._renderTrendViews();
    };
    const toggleMiss = () => {
      this.trendShowMiss = !this.trendShowMiss;
      this._lastTrendRenderKey = '';
      this._syncTrendOptionButtons();
      this._renderTrendViews();
    };
    const toggleRunner = () => {
      this.trendShowRunner = !this.trendShowRunner;
      this._lastTrendRenderKey = '';
      this._syncTrendOptionButtons();
      this._renderTrendViews();
    };

    this.trendSideLineBtn?.addEventListener('click', toggleLine);
    this.trendModalLineBtn?.addEventListener('click', toggleLine);
    this.trendSideMissBtn?.addEventListener('click', toggleMiss);
    this.trendModalMissBtn?.addEventListener('click', toggleMiss);
    this.trendModalRunnerBtn?.addEventListener('click', toggleRunner);

    this.trendRangeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const limit = Number(btn.dataset.trendLimit) || 30;
        this.trendModalLimit = limit;
        this.trendRangeBtns.forEach((b) => b.classList.toggle('active', b === btn));
        this._lastTrendRenderKey = '';
        this._renderTrendViews();
      });
    });

    this.trendModalGotoBtn?.addEventListener('click', () => {
      this.setTrendModalOpen(false);
      if (!this.open) this.hall.openDerby(true);
    });

    // 侧栏与大图内交互联动：点选马号列头 / 热马 / 冷马 / 热门连赢 -> 高亮下方对应下注格
    const handleTrendPick = (e) => {
      const horseBtn = e.target.closest?.('[data-pick-horse]');
      if (horseBtn) {
        const id = Number(horseBtn.dataset.pickHorse);
        if (id >= 1 && id <= 6) this.highlightTargetHorse(id);
        return;
      }
      const pairBtn = e.target.closest?.('[data-pick-pair]');
      if (pairBtn) {
        const pair = pairBtn.dataset.pickPair;
        if (pair) this.highlightTargetQuinella(pair);
      }
    };
    this.trendSideEl?.addEventListener('click', handleTrendPick);
    this.trendModalEl?.addEventListener('click', handleTrendPick);

    if (typeof ResizeObserver !== 'undefined' && this.trendModalSheetEl) {
      new ResizeObserver(() => {
        if (this.trendModalOpen) this._drawTrendPolyline(this.trendModalSheetEl);
      }).observe(this.trendModalSheetEl);
    }

    this._syncTrendOptionButtons();
    this._syncTrendSideVisibility();
  }

  _syncTrendOptionButtons() {
    for (const btn of [this.trendSideLineBtn, this.trendModalLineBtn]) {
      if (!btn) continue;
      btn.classList.toggle('active', this.trendShowLine);
      btn.setAttribute('aria-pressed', String(this.trendShowLine));
    }
    for (const btn of [this.trendSideMissBtn, this.trendModalMissBtn]) {
      if (!btn) continue;
      btn.classList.toggle('active', this.trendShowMiss);
      btn.setAttribute('aria-pressed', String(this.trendShowMiss));
    }
    if (this.trendModalRunnerBtn) {
      this.trendModalRunnerBtn.classList.toggle('active', this.trendShowRunner);
      this.trendModalRunnerBtn.setAttribute('aria-pressed', String(this.trendShowRunner));
    }
  }

  _syncTrendSideVisibility() {
    const isNarrow = typeof window !== 'undefined' && window.innerWidth < 960;
    const showSide = this.trendSideOpen && !isNarrow;
    if (this.trendSideEl) this.trendSideEl.hidden = !showSide;
    if (this.trendToggleBtn) {
      const active = isNarrow ? this.trendModalOpen : showSide;
      this.trendToggleBtn.classList.toggle('active', active);
      this.trendToggleBtn.setAttribute('aria-pressed', String(active));
    }
  }

  toggleTrendPanel() {
    const isNarrow = typeof window !== 'undefined' && window.innerWidth < 960;
    if (isNarrow) {
      this.setTrendModalOpen(!this.trendModalOpen);
      return;
    }
    this.trendSideOpen = !this.trendSideOpen;
    this._syncTrendSideVisibility();
    this.measureView?.();
    if (this.trendSideOpen) {
      this._lastTrendRenderKey = '';
      this._renderTrendViews();
      requestAnimationFrame(() => {
        this.measureView?.();
        if (this.trendSideSheetEl) this._drawTrendPolyline(this.trendSideSheetEl);
      });
    }
  }

  setTrendModalOpen(flag) {
    this.trendModalOpen = Boolean(flag);
    if (this.trendModalEl) this.trendModalEl.hidden = !this.trendModalOpen;
    if (this.trendModalGotoBtn) this.trendModalGotoBtn.hidden = this.open;
    if (this.trendModalOpen) {
      this.hall.clearInput?.();
      this._lastTrendRenderKey = '';
      this._renderTrendViews();
      if (this.trendModalSheetEl) {
        this._drawTrendPolyline(this.trendModalSheetEl);
      }
      requestAnimationFrame(() => {
        if (this.trendModalSheetEl) {
          this._drawTrendPolyline(this.trendModalSheetEl);
          const body = this.trendModalSheetEl.closest('.dtm-body');
          if (body) body.scrollTop = body.scrollHeight;
        }
      });
    }
    this._syncTrendSideVisibility();
  }

  highlightTargetHorse(horseId) {
    this.highlightedHorse = horseId;
    this.highlightedQuinella = null;
    clearTimeout(this._highlightTimer);
    if (this.trendModalOpen && this.open) this.setTrendModalOpen(false);
    const horse = DERBY_HORSES[horseId - 1];
    this._applyHighlightClasses();
    if (this.open && horse) {
      this.setStatus(`📌 已定位 #${horseId} ${horse.name}！下方独赢及含 ${horseId} 号的连赢格已高亮，点击即可下注`);
      audio.playBetChip();
    }
    this._highlightTimer = setTimeout(() => {
      this.highlightedHorse = null;
      this._applyHighlightClasses();
    }, 4500);
  }

  highlightTargetQuinella(pair) {
    this.highlightedHorse = null;
    this.highlightedQuinella = pair;
    clearTimeout(this._highlightTimer);
    if (this.trendModalOpen && this.open) this.setTrendModalOpen(false);
    this._applyHighlightClasses();
    if (this.open) {
      if (this.mobileTab === 'win' && typeof window !== 'undefined' && window.innerWidth <= 820) {
        this.mobileTab = 'quinella';
        this.root.dataset.tab = 'quinella';
        this.tabBtns?.forEach((b) => b.classList.toggle('active', b.dataset.derbyTab === 'quinella'));
      }
      this.setStatus(`📌 已定位热门连赢 [${pair}]！下方对应连赢格已高亮，点击即可下注`);
      audio.playBetChip();
    }
    this._highlightTimer = setTimeout(() => {
      this.highlightedQuinella = null;
      this._applyHighlightClasses();
    }, 4500);
  }

  _applyHighlightClasses() {
    for (const [id, cell] of this.winCells.entries()) {
      cell.btn.classList.toggle('trend-focus', this.highlightedHorse === id);
    }
    for (const [pair, cell] of this.qCells.entries()) {
      const parts = pair.split('-').map(Number);
      const hit =
        this.highlightedQuinella === pair ||
        (this.highlightedHorse !== null && parts.includes(this.highlightedHorse));
      cell.btn.classList.toggle('trend-focus', hit);
    }
  }

  _renderTrendViews() {
    if (!this.state) return;
    const needSide = this.open && this.trendSideOpen && this.trendSideEl && !this.trendSideEl.hidden;
    const needModal = this.trendModalOpen && this.trendModalEl && !this.trendModalEl.hidden;
    if (!needSide && !needModal) return;

    const history = Array.isArray(this.state.history) ? this.state.history : [];
    const latest = history[0];
    const renderKey = [
      this.state.roundId,
      this.state.phase,
      history.length,
      latest?.roundId ?? 0,
      latest?.quinella ?? '',
      this.trendShowLine ? 1 : 0,
      this.trendShowMiss ? 1 : 0,
      this.trendShowRunner ? 1 : 0,
      this.trendModalLimit,
      needSide ? 1 : 0,
      needModal ? 1 : 0,
    ].join('|');
    if (this._lastTrendRenderKey === renderKey) return;
    this._lastTrendRenderKey = renderKey;

    if (needSide) {
      const sideTrend = analyzeDerbyTrend(history, 15);
      if (this.trendSideCountEl) this.trendSideCountEl.textContent = `近 ${sideTrend.total} 期`;
      if (this.trendSideHotbarEl) {
        this.trendSideHotbarEl.innerHTML = this._buildHotbarHTML(sideTrend, true);
      }
      if (this.trendSideSheetEl) {
        this.trendSideSheetEl.innerHTML = this._buildTrendSheetHTML(sideTrend, { compact: true });
        requestAnimationFrame(() => {
          this._drawTrendPolyline(this.trendSideSheetEl);
          if (this.trendSideScrollEl) this.trendSideScrollEl.scrollTop = this.trendSideScrollEl.scrollHeight;
        });
      }
    }

    if (needModal) {
      const fullTrend = analyzeDerbyTrend(history, this.trendModalLimit);
      if (this.trendModalRoundEl) {
        const phaseTxt =
          this.state.phase === 'idle' ? '休眠待机'
            : this.state.phase === 'racing' ? '跑马中'
              : this.state.phase === 'result' ? '已开奖' : '押注中';
        this.trendModalRoundEl.textContent = `当前第 #${this.state.roundId} 场 · ${phaseTxt} · 统计近 ${fullTrend.total} 期`;
      }
      if (this.trendModalSummaryEl) {
        this.trendModalSummaryEl.innerHTML = this._buildHotbarHTML(fullTrend, false);
      }
      if (this.trendModalSheetEl) {
        this.trendModalSheetEl.innerHTML = this._buildTrendSheetHTML(fullTrend, { compact: false });
        requestAnimationFrame(() => this._drawTrendPolyline(this.trendModalSheetEl));
      }
    }
  }

  _buildHotbarHTML(trend, compact) {
    if (!trend.total) {
      return '<span class="dt-empty-tip">等待首场赛事开奖后自动生成冷热走势…</span>';
    }
    const hot = trend.hotHorse;
    const cold = trend.coldHorse;
    const topQs = trend.topQuinellas.slice(0, compact ? 2 : 4);
    const items = [];
    if (hot) {
      items.push(
        `<button type="button" class="dt-pill hot" data-pick-horse="${hot.id}" title="点击高亮 #${hot.id} 号马押注格">` +
        `🔥热马 <b>#${hot.id}</b> ${compact ? '' : hot.name}<em>${hot.wins}冠</em></button>`
      );
    }
    if (cold) {
      items.push(
        `<button type="button" class="dt-pill cold" data-pick-horse="${cold.id}" title="点击高亮 #${cold.id} 号冷马押注格">` +
        `❄️冷马 <b>#${cold.id}</b> <em>遗${cold.currentMiss}期</em></button>`
      );
    }
    for (const q of topQs) {
      items.push(
        `<button type="button" class="dt-pill pair" data-pick-pair="${q.pair}" title="点击高亮连赢 ${q.pair}">` +
        `⚡连赢 <b>${q.pair}</b><em>${q.count}次</em></button>`
      );
    }
    if (!compact) {
      items.push(
        `<span class="dt-meta-chip">单 ${trend.parityCounts.odd} : 双 ${trend.parityCounts.even}</span>`,
        `<span class="dt-meta-chip">小(1-3) ${trend.sizeCounts.small} : 大(4-6) ${trend.sizeCounts.big}</span>`,
        `<span class="dt-meta-chip">双倍场 ${trend.doubleCount} · 黑马场 ${trend.darkCount}</span>`
      );
    }
    return items.join('');
  }

  _buildTrendSheetHTML(trend, { compact }) {
    const horseHeaders = DERBY_HORSES.map(
      (h, idx) =>
        `<th class="dt-col-horse">` +
        `<button type="button" class="dt-horse-th" data-pick-horse="${h.id}" style="--hc:${TREND_HORSE_PALETTE[idx]}" title="点击定位 #${h.id} ${h.name}">${h.id}</button>` +
        `</th>`
    ).join('');

    const extraHead = compact
      ? `<th class="dt-col-q">连赢</th><th class="dt-col-sm">和/单</th>`
      : `<th class="dt-col-q">连赢</th><th class="dt-col-sm">和值</th><th class="dt-col-sm">跨度</th><th class="dt-col-sm">单双</th><th class="dt-col-sm">大小</th><th class="dt-col-odds">连赢赔</th>`;

    let bodyHTML = '';
    if (!trend.rows.length) {
      const colSpan = compact ? 9 : 13;
      bodyHTML = `<tr><td colspan="${colSpan}" class="dt-no-data">暂无开奖记录，首局赛果即将揭晓</td></tr>`;
    } else {
      bodyHTML = trend.rows
        .map((row, idx) => {
          const isGroupEnd = (idx + 1) % 5 === 0 && idx < trend.rows.length - 1;
          const isLatest = idx === trend.rows.length - 1;
          const trClass = [
            isGroupEnd ? 'dt-sep-5' : '',
            isLatest ? 'dt-latest' : '',
          ]
            .filter(Boolean)
            .join(' ');

          const horseCells = [1, 2, 3, 4, 5, 6]
            .map((hNum) => {
              const color = TREND_HORSE_PALETTE[hNum - 1];
              if (row.first === hNum) {
                return (
                  `<td class="dt-cell-h">` +
                  `<span class="dt-ball dt-champ${row.isRepeat ? ' repeat' : ''}" style="--hc:${color}" title="第#${row.roundId}场冠军 #${hNum} (${row.winOdds}×)">${hNum}</span>` +
                  `</td>`
                );
              }
              if (this.trendShowRunner && row.second === hNum) {
                return (
                  `<td class="dt-cell-h">` +
                  `<span class="dt-ball dt-runner" title="第#${row.roundId}场亚军 #${hNum}">${hNum}<em>亚</em></span>` +
                  `</td>`
                );
              }
              const miss = row.misses[hNum - 1];
              return (
                `<td class="dt-cell-h">` +
                (this.trendShowMiss
                  ? `<span class="dt-miss${miss >= 8 ? ' cold-high' : ''}">${miss}</span>`
                  : '') +
                `</td>`
              );
            })
            .join('');

          const spBadge =
            row.special === 'double'
              ? '<i class="dt-sp double">×2</i>'
              : row.special === 'dark'
                ? '<i class="dt-sp dark">★</i>'
                : '';

          const extraCells = compact
            ? `<td class="dt-cell-q"><button type="button" class="dt-q-link" data-pick-pair="${row.quinella}">${row.quinella}${spBadge}</button></td>` +
              `<td class="dt-cell-meta">${row.sum}<b class="dt-oe ${row.parity === '单' ? 'odd' : 'even'}">${row.parity}</b></td>`
            : `<td class="dt-cell-q"><button type="button" class="dt-q-link" data-pick-pair="${row.quinella}">${row.quinella}${spBadge}</button></td>` +
              `<td class="dt-cell-num">${row.sum}</td>` +
              `<td class="dt-cell-num">${row.span}</td>` +
              `<td class="dt-cell-oe"><b class="dt-oe ${row.parity === '单' ? 'odd' : 'even'}">${row.parity}</b></td>` +
              `<td class="dt-cell-oe"><b class="dt-sz ${row.size === '大' ? 'big' : 'small'}">${row.size}</b></td>` +
              `<td class="dt-cell-odds">${row.quinellaOdds ? `${row.quinellaOdds}×` : '—'}</td>`;

          return (
            `<tr class="${trClass}">` +
            `<td class="dt-cell-round">#${String(row.roundId).padStart(3, '0')}</td>` +
            horseCells +
            extraCells +
            `</tr>`
          );
        })
        .join('');
    }

    const maxCurMiss = trend.horseStats.reduce((m, s) => Math.max(m, s.currentMiss), 0);
    const maxWins = trend.horseStats.reduce((m, s) => Math.max(m, s.wins), 0);
    const tailColSpan = compact ? 2 : 6;
    const summaryDefs = [
      { label: '出现次', key: 'wins', cls: 'st-wins', note: `共 ${trend.total} 期` },
      { label: '现遗漏', key: 'currentMiss', cls: 'st-miss', note: trend.coldHorse ? `最冷 #${trend.coldHorse.id}` : '—' },
      { label: '最大遗', key: 'maxMiss', cls: 'st-maxm', note: `单${trend.parityCounts.odd} 双${trend.parityCounts.even}` },
      { label: '最大连', key: 'maxStreak', cls: 'st-strk', note: `小${trend.sizeCounts.small} 大${trend.sizeCounts.big}` },
    ];

    const footHTML = summaryDefs
      .map((sd) => {
        const vals = trend.horseStats
          .map((st) => {
            const v = st[sd.key];
            const isMaxCold = sd.key === 'currentMiss' && v > 0 && v === maxCurMiss;
            const isMaxWin = sd.key === 'wins' && v > 0 && v === maxWins;
            return `<td class="${isMaxCold ? 'hi-cold' : isMaxWin ? 'hi-hot' : ''}">${v}</td>`;
          })
          .join('');
        return `<tr class="dt-stat-row ${sd.cls}"><th>${sd.label}</th>${vals}<td colspan="${tailColSpan}" class="dt-stat-note">${sd.note}</td></tr>`;
      })
      .join('');

    return (
      `<div class="dt-table-stage">` +
      `<svg class="dt-line-svg" aria-hidden="true"></svg>` +
      `<table class="dt-table${compact ? ' compact' : ''}">` +
      `<thead><tr><th class="dt-col-round">期号</th>${horseHeaders}${extraHead}</tr></thead>` +
      `<tbody>${bodyHTML}</tbody>` +
      `<tfoot>${footHTML}</tfoot>` +
      `</table>` +
      `</div>`
    );
  }

  /**
   * 精准读取表格中每期冠军彩球中心点，用 SVG 绘制 0 误差红色走势折线
   */
  _drawTrendPolyline(sheetEl) {
    if (!sheetEl) return;
    const stage = sheetEl.querySelector('.dt-table-stage');
    const svg = sheetEl.querySelector('.dt-line-svg');
    if (!stage || !svg) return;
    if (!this.trendShowLine) {
      svg.innerHTML = '';
      return;
    }
    const balls = stage.querySelectorAll('.dt-champ');
    if (balls.length < 2) {
      svg.innerHTML = '';
      return;
    }
    const sr = stage.getBoundingClientRect();
    if (!sr.width || !sr.height) return;
    svg.setAttribute('viewBox', `0 0 ${sr.width} ${sr.height}`);
    svg.setAttribute('width', String(sr.width));
    svg.setAttribute('height', String(sr.height));

    const pts = [];
    balls.forEach((ball) => {
      const br = ball.getBoundingClientRect();
      const x = br.left - sr.left + br.width / 2;
      const y = br.top - sr.top + br.height / 2;
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    });
    svg.innerHTML = `<polyline points="${pts.join(' ')}" fill="none" stroke="#dc2626" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" />`;
  }
}
