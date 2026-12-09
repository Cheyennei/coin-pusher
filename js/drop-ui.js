/**
 * 《超级落球大转盘 / Monster Drop · 幸运弹球王》客户端特写操控台、音效节拍与单机/云端同步控制器
 */

import {
  DROP_MULTIPLIERS,
  DROP_LETTERS,
  DROP_GEOM,
  DROP_SECTORS, wheelAngleAt, wrapAngle,
  MonsterDropEngine,
} from './monster-drop.js';
import { audio } from './audio.js';
import { RELAY, relayPosition, releaseAt } from './drop-relay.js';

const laneName=lane=>['左','中','右'][lane+1];

export class MonsterDropController {
  constructor(hall) {
    this.hall = hall;
    this.open = false;
    this.mult = 1;
    this.clockOffsetMs = 0; // serverNow - Date.now()，保证本地与云端转盘相位毫秒级对齐
    this.slapAnim = 0;
    this.freeBalls = 0;
    this.bounceStage = new Map(); // ballId -> 已播放弹跳阶段 (0/1/2)
    this.viewport = { x: 0, top: 0, w: 0, h: 0 };

    this.state = {
      epochMs: Date.now(),
      jackpot: 500,
      litLetters: [false, false, false, false],
      pendingFrenzy: 0,
      balls: [],
      relays: [],
      recentWins: [],
    };

    // 单机本地权威引擎（连接云端后自动切换到服务端实时流）
    this.soloEngine = new MonsterDropEngine({
      onRelay:run=>this.receiveRelay({...run,results:run.results?.slice(),mine:true}),
      epochMs: this.state.epochMs,
      getPlayerAssets: () => (
        (this.hall.cardCoins ?? 0) +
        (this.hall.carriedCoins ?? 0) +
        (this.hall.game?.active?.pusher?.trayCount ?? 0)
      ),
      onBallSettle: (res) => {
        if (res.coinsWon > 0) {
          this.hall.carriedCoins += res.coinsWon;
          this.hall.updateWallet();
        }
        this.freeBalls = res.freeBalls;
        this.onPersonalSettle(res);
      },
    });

    this._buildDOM();
  }

  _buildDOM() {
    this.root = document.getElementById('drop-hud');
    if (!this.root) return;

    const view = document.getElementById('drop-view');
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

    this.jackpotEl = document.getElementById('drop-jackpot-val');
    this.lettersEl = document.getElementById('drop-letters');
    this.recentEl = document.getElementById('drop-recent');
    this.carriedEl = document.getElementById('drop-carried');
    this.freeEl = document.getElementById('drop-free');
    this.slapBtn = document.getElementById('drop-slap-btn');
    this.slapSubEl = document.getElementById('drop-slap-sub');
    this.statusEl = document.getElementById('drop-status');
    this.soloFreeBtn = document.getElementById('drop-solo-free');
    this.routeEl=document.getElementById('drop-route');
    this.gateTime=document.getElementById('drop-gate-time');
    this.relayTitle=document.getElementById('drop-relay-title');
    this.laneBtns=[...document.querySelectorAll('#drop-lanes button')];
    for (const button of this.laneBtns) button.onclick=()=>this.control('steer',Number(button.dataset.lane));

    // D-R-O-P 顶栏四盏字母灯
    this.letterPills = DROP_LETTERS.map((ch) => {
      const span = document.createElement('span');
      span.className = 'drop-letter-pill';
      span.textContent = ch;
      this.lettersEl?.appendChild(span);
      return span;
    });

    // 倍率档位按钮 [1x(5币), 2x(10币), 5x(25币)]
    const multWrap = document.getElementById('drop-mults');
    this.multBtns = [];
    for (const m of DROP_MULTIPLIERS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'drop-mult-btn' + (m === this.mult ? ' active' : '');
      btn.textContent = `${m}× (${RELAY.cost * m}币)`;
      btn.addEventListener('click', () => {
        this.mult = m;
        this.multBtns.forEach((b, idx) => b.classList.toggle('active', DROP_MULTIPLIERS[idx] === m));
        audio.playBetChip();
        this.renderHUD();
      });
      multWrap?.appendChild(btn);
      this.multBtns.push(btn);
    }

    this.slapBtn?.addEventListener('click', () => this.triggerDrop());
    this.soloFreeBtn?.addEventListener('click', () => {
      if (this.hall.network?.cloud) return;
      this.hall.carriedCoins += 100;
      this.hall.updateWallet();
      audio.playWin();
      this.setStatus('已领取 100 枚体验币，可以开始接力。');
      this.renderHUD();
    });
    document.getElementById('drop-close')?.addEventListener('click', () => this.hall.closeDrop());
  }

  setStatus(text) {
    if (this.statusEl) this.statusEl.textContent = text;
  }

  nowServerMs() {
    if (this.hall.network?.cloud) return Date.now() + this.clockOffsetMs;
    return Date.now();
  }

  receiveWelcomeState(snap) {
    if (!snap) return;
    if (typeof snap.serverNow === 'number') {
      this.clockOffsetMs = snap.serverNow - Date.now();
    }
    this.state = {
      epochMs: snap.epochMs,
      jackpot: snap.jackpot,
      litLetters: snap.litLetters || [false, false, false, false],
      pendingFrenzy: snap.pendingFrenzy || 0,
      balls: Array.isArray(snap.balls) ? [...snap.balls] : [],
      relays: snap.relays ?? [],
      recentWins: Array.isArray(snap.recentWins) ? [...snap.recentWins] : [],
    };
    if (typeof snap.freeBalls === 'number') this.freeBalls = snap.freeBalls;
    if (this.open) this.renderHUD();
  }

  receiveBallSpawn(msg) {
    if (typeof msg.serverNow === 'number') {
      // 柔性平滑校准时钟偏移，避免跳变
      const sampleOffset = msg.serverNow - Date.now();
      this.clockOffsetMs = this.clockOffsetMs * 0.7 + sampleOffset * 0.3;
    }
    if (typeof msg.jackpot === 'number') this.state.jackpot = msg.jackpot;
    if (typeof msg.freeBalls === 'number') this.freeBalls = msg.freeBalls;
    if (msg.ball) {
      if (!this.state.balls.some((b) => b.id === msg.ball.id)) {
        this.state.balls.push(msg.ball);
      }
      if (this.open || this.hall.nearDrop) {
        audio.playBallRelease();
      }
    }
    if (this.open) this.renderHUD();
  }

  receiveMeta(msg) {
    if (typeof msg.jackpot === 'number') this.state.jackpot = msg.jackpot;
    if (Array.isArray(msg.litLetters)) this.state.litLetters = msg.litLetters;
    if (typeof msg.pendingFrenzy === 'number') this.state.pendingFrenzy = msg.pendingFrenzy;
    if (Array.isArray(msg.recentWins)) this.state.recentWins = msg.recentWins;
    if (this.open) this.renderHUD();
  }

  receiveError(text) {
    this.pendingUntil=0;
    this.setStatus(`⚠️ ${text}`);
    if (this.open) this.renderHUD();
  }

  onPersonalSettle(res) {
    if (typeof res.freeBalls === 'number') this.freeBalls = res.freeBalls;
    if (typeof res.jackpot === 'number') this.state.jackpot = res.jackpot;
    if (Array.isArray(res.litLetters)) this.state.litLetters = res.litLetters;

    let msg;
    if (res.frenzyTriggered > 0) {
      msg = `🌋 ${res.title}！立得 +${res.coinsWon} 币，顶部倾泻 ${res.frenzyTriggered} 颗黄金球！`;
    } else if (res.freeAdded > 0) {
      msg = `⭐ ${res.title}！获赠 ${res.freeAdded} 颗免费搏奖球！`;
    } else if (res.coinsWon <= 0) {
      msg = `💀 ${res.title}！差一点点锁死靶心，再搏一发！`;
    } else {
      msg = `🎉 ${res.title}！赢得 +${res.coinsWon} 枚随身代币！`;
    }

    if (res.gatesHit!==undefined) {
      msg=`穿环 ${res.gatesHit}/3 · 环奖 ${res.gatePrize} 币 · ${res.title} · 合计 ${res.coinsWon} 币`;
    }
    if (this.open) this.setStatus(msg);
    if (res.kind === 'jackpot' || res.frenzyTriggered > 0) {
      this.hall.game?.showToast(msg);
      audio.playMonsterSiren();
    } else if (res.coinsWon >= 35 || res.freeAdded > 0) {
      if (this.open) audio.playWin();
      else this.hall.game?.showToast(msg);
    } else if (res.coinsWon > 0) {
      if (this.open) audio.playCoinCollected();
    } else if (this.open) {
      audio.playMissThud();
    }
    if (this.open) this.renderHUD();
  }

  setOpen(flag) {
    this.open = Boolean(flag);
    if (this.root) this.root.hidden = !this.open;
    if (this.open) {
      this.measureView?.();
      requestAnimationFrame(() => this.measureView?.());
      this.setStatus('跟着亮环切轨。穿过 1 / 2 / 3 环奖 1 / 3 / 6 币 × 倍率；全中可看准奖孔再放球。');
      this.renderHUD();
    }
  }

  triggerDrop() {
    if (!this.open) return;
    if (!this.hall.nearDrop) {
      this.setStatus('⚠️ 请走到落球大转盘前再拍球发射');
      return;
    }

    if (this.myRun) { this.control('release'); return; }
    if (this.pendingUntil>performance.now() || this.settlingUntil>this.nowServerMs()) return;
    const useFree = this.freeBalls > 0;
    const cost = useFree ? 0 : RELAY.cost * this.mult;
    const carried = this.hall.carriedCount();
    if (!useFree && carried < cost) {
      this.setStatus(
        this.hall.network?.cloud
          ? `⚠️ 随身代币不足（需 ${cost} 枚，当前 ${carried} 枚），请去右侧服务台取币`
          : `⚠️ 随身代币不足（需 ${cost} 枚），可点右下角「+100 体验币」补充`
      );
      return;
    }

    this.slapAnim = 1.0;

    if (this.hall.network?.cloud) {
      this.hall.network.move?.();
      if (this.hall.network.send({ type:'drop_ball', mode:'relay', mult:this.mult })) this.pendingUntil=performance.now()+5000;
      else this.receiveError('联机暂未连接');
      return;
    }

    // 单机本地扣币并发射
    const now = Date.now();
    const res = this.soloEngine.requestDrop('solo', {
      relay:true,
      mult: this.mult,
      name: '我',
      nowMs: now,
      funded: true,
    });
    if (!res.ok) {
      this.setStatus(`⚠️ ${res.error}`);
      return;
    }
    if (res.cost > 0) {
      this.hall.carriedCoins -= res.cost;
      this.hall.updateWallet();
    }
    this.freeBalls = res.freeBalls;
    this.state = this.soloEngine.publicState(now, 'solo');
    audio.playBallRelease();
    this.renderHUD();
  }

  update(dt) {
    if (this.slapAnim > 0) {
      this.slapAnim = Math.max(0, this.slapAnim - dt * 6.5);
    }

    if (this.hall.network?.solo && !this.hall.network?.cloud) {
      const now = Date.now();
      const prevCount = this.soloEngine.activeBalls.length;
      const changed = this.soloEngine.tick(now);
      if (changed) {
        if (this.soloEngine.activeBalls.length > prevCount && (this.open || this.hall.nearDrop)) {
          audio.playBallRelease();
        }
        this.state = this.soloEngine.publicState(now, 'solo');
        if (this.open) this.renderHUD();
      }
    }

    const nowMs = this.nowServerMs();
    if (this.open) this.renderRelay(nowMs);

    // 清理联机客户端已超过生命周期的本地球缓存，并触发橡胶双段弹跳音效
    const hearBounce = this.open || this.hall.nearDrop;
    for (let i = this.state.balls.length - 1; i >= 0; i--) {
      const b = this.state.balls[i];
      const age = nowMs - b.spawnAt;
      if (age >= DROP_GEOM.totalMs + 60) {
        this.bounceStage.delete(b.id);
        this.state.balls.splice(i, 1);
        continue;
      }
      if (hearBounce) {
        const st = this.bounceStage.get(b.id) || 0;
        if (st < 1 && age >= DROP_GEOM.fallMs) {
          this.bounceStage.set(b.id, 1);
          audio.playBallBounce(0);
        } else if (st < 2 && age >= DROP_GEOM.fallMs + DROP_GEOM.bounce1Ms) {
          this.bounceStage.set(b.id, 2);
          if (!b.isGold) audio.playBallBounce(1);
        } else if (st === 2 && age >= DROP_GEOM.totalMs - DROP_GEOM.sinkMs + 28) {
          this.bounceStage.set(b.id, 3);
          if (!b.isGold) audio.playBallPocket();
        }
      }
    }

    if (!this.hall.playing && this.hall.world?.dropMachine) {
      this.hall.world.dropMachine.update(this.state, nowMs, this.slapAnim);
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

    if (this.jackpotEl) this.jackpotEl.textContent = this.state.jackpot ?? 500;
    for (let i = 0; i < 4; i++) {
      this.letterPills[i]?.classList.toggle('lit', Boolean(this.state.litLetters?.[i]));
    }

    if (this.carriedEl) this.carriedEl.textContent = this.hall.carriedCount();
    if (this.freeEl) this.freeEl.textContent = this.freeBalls;

    this.renderRelay(this.nowServerMs());

    if (this.recentEl && Array.isArray(this.state.recentWins)) {
      const wins = this.state.recentWins;
      const rKey = wins.map((w) => w.id).join(',');
      if (this._lastWinKey !== rKey) {
        this._lastWinKey = rKey;
        this.recentEl.innerHTML = wins.length
          ? wins.slice(0, 3).map((w) => `<span class="drop-win-pill">${w.title}${w.coins ? ` +${w.coins}` : ''}</span>`).join('')
          : '<span class="drop-win-empty">高倍险滩 · 集齐4灯爆15球瀑布</span>';
      }
    }
  }

  get myRun() { return this.state.relays.find(run=>run.mine); }

  receiveRelay(run) {
    const list=this.state.relays;
    const index=list.findIndex(item=>item.id===run.id);
    const prior=list[index];
    if (run.mine) {
      this.pendingUntil=0;
      if (!prior && !run.done && this.open) this.setStatus('操控金色球，按顺序穿过三道亮环。');
      if (run.done) this.settlingUntil=this.nowServerMs()+DROP_GEOM.totalMs;
      else if (this.open && prior && run.results.length>prior.results.length) {
        if (run.results.at(-1)) audio.playBetChip(); else audio.playMissThud();
      }
    }
    if (index>=0) list.splice(index,1);
    if (!run.done) list.push(run);
    if (this.open) this.renderRelay(this.nowServerMs());
  }

  control(command,lane) {
    const run=this.myRun;
    if (!this.open || !this.hall.nearDrop || !run) return;
    if (command==='release' && !(run.results.length===3 && run.results.every(Boolean) && this.nowServerMs()>=run.start+RELAY.finish)) return;
    if (command==='steer' && (run.results.length===3 || lane===run.lane)) return;
    if (this.hall.network?.cloud) this.hall.network.send({type:'drop_control',id:run.id,command,lane});
    else {
      this.soloEngine.controlRelay('solo',run.id,command,lane,Date.now());
      this.state=this.soloEngine.publicState(Date.now(),'solo');
    }
  }

  renderRelay(now) {
    const run=this.myRun;
    const hits=run?.results ?? [];
    const perfect=hits.length===3 && hits.every(Boolean);
    const held=perfect && now>=run.start+RELAY.finish;
    if (run) {
      const start=held ? run.start+RELAY.finish : run.start+(RELAY.gates[hits.length-1] ?? 0);
      const end=held ? releaseAt(run) : run.start+(RELAY.gates[hits.length] ?? RELAY.finish);
      this.gateTime.value=Math.min(1,Math.max(0,(end-now)/(end-start)));
    } else if (this.gateTime.value) this.gateTime.value=0;
    const settling=this.settlingUntil>now;
    const pending=this.pendingUntil>performance.now();
    let aim='';
    if (held) {
      const p=relayPosition(run,now);
      const a=Math.atan2(p.x,p.z)-wheelAngleAt(this.state.epochMs,now+DROP_GEOM.fallMs);
      aim=DROP_SECTORS[Math.round(wrapAngle(a)*16/(Math.PI*2))%16].label;
    }
    const key=[run?.id,run?.lane,hits.join(','),held,aim,settling,pending,this.mult,this.freeBalls].join('/');
    if (this.relayKey===key) return;
    this.relayKey=key;
    this.relayTitle.textContent=run ? (perfect ? '全环命中' : `穿环 ${hits.filter(Boolean).length}/3`) : '三环接力';
    this.routeEl.replaceChildren();
    for (let i=0;i<3;i++) {
      const chip=document.createElement('span');
      chip.textContent=(i<hits.length ? (hits[i]?'✓ ':'× ') : '')+(run ? laneName(run.route[i]) : '◇');
      chip.className=i<hits.length ? (hits[i]?'hit':'miss') : run && i===hits.length ? 'next' : '';
      this.routeEl.append(chip);
    }
    for (const button of this.laneBtns) {
      button.disabled=!run || hits.length===3;
      button.setAttribute('aria-pressed',String(run?.lane===Number(button.dataset.lane)));
    }
    this.multBtns.forEach(b=>{ b.disabled=!!run || pending || settling; });
    this.slapBtn.disabled=!!(run && !held) || !!settling || !!pending;
    this.slapBtn.querySelector('.slap-main').textContent=held ? '立即放球' : run ? (hits.length<3 ? '切轨穿环' : '准备落盘') : settling ? '落盘中' : '开始接力';
    this.slapSubEl.textContent=held ? `预计落点 ${aim} · 空格释放` : run ? (hits.length<3 ? `下一环：${laneName(run.route[hits.length])}轨` : '导轨已锁定') :
      this.freeBalls ? '免费球 · 空格发球' : `${RELAY.cost*this.mult} 币 · 空格发球`;
  }
}
