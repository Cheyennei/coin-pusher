import { TICKET_TYPES } from './lottery-tickets.js';
import { lotteryAction, ORDER_LIMIT } from './lottery.js';
import { COIN_FEED_TIME, PRINT_INTERVAL } from './lottery-world.js';
import { ScratchEngine } from './lottery-scratch.js';
import { audio } from './audio.js';

const byId = id => document.getElementById(id);
const types = new Map(TICKET_TYPES.map(type => [type.id, type]));

export class LotteryController {
  constructor(hall) {
    this.hall = hall;
    this.root = byId('lottery-hud');
    this.status = byId('lottery-status');
    this.result = byId('lottery-result');
    this.dialog = byId('lottery-dialog');
    this.face = byId('lottery-face');
    this.buy = byId('lottery-buy');
    this.retry = byId('lottery-retry');
    this.quick = byId('lottery-quick');
    this.products = byId('lottery-products');
    this.tickets = byId('lottery-tickets');
    this.quantity = byId('lottery-quantity');
    this.selection = TICKET_TYPES[0];
    this.pocket = [];
    this.open = false;
    this.printUntil = 0;
    for (let quantity=1; quantity<=ORDER_LIMIT; quantity++) this.quantity.add(new Option(String(quantity), String(quantity)));
    this.buttons = TICKET_TYPES.map(type => {
      const button = document.createElement('button');
      button.type = 'button';
      button.style.setProperty('--ticket-accent', type.accent);
      button.innerHTML = `<b>${type.icon} ${type.name}</b><span>${type.modeTag} · ${type.price} 币</span>`;
      button.addEventListener('click', () => { this.selection = type; this.renderControls(); });
      this.products.append(button);
      return button;
    });
    this.quantity.addEventListener('change', () => this.renderControls());
    this.buy.addEventListener('click', () => this.purchase());
    this.retry.addEventListener('click', () => this.send(this.retryAction));
    byId('lottery-shop').addEventListener('click', () => this.setTab(false));
    byId('lottery-pocket').addEventListener('click', () => this.setTab(true));
    byId('lottery-exit').addEventListener('click', () => this.hall.closeLottery());
    byId('lottery-ticket-close').addEventListener('click', () => this.dialog.close());
    this.quick.addEventListener('click', () => this.scratch?.revealAll());
    this.dialog.addEventListener('close', () => {
      if (!this.dialog.open) this.scratch?.setPlayable(false);
    });
  }

  inform(text) {
    this.status.textContent = text;
    this.notice = text;
    this.noticeUntil = performance.now() + 3400;
  }

  get hallMessage() {
    return performance.now() < this.noticeUntil ? this.notice : '';
  }

  setOpen(open, atTable = false) {
    this.open = open;
    this.root.hidden = !open;
    if (!open) {
      if (this.dialog.open) this.dialog.close();
      return;
    }
    this.atTable = atTable;
    byId('lottery-heading').textContent = atTable ? '咖啡桌 · 刮奖区' : '星光彩票售卖机';
    byId('lottery-shop').hidden = atTable;
    this.status.textContent = atTable ? '从票夹选一张彩票刮开。' : '请选择票种。';
    this.hall.network?.chat?.setOpen(false);
    this.setTab(atTable || this.pocket.length > 0);
    if (!this.pending && !this.retryAction) this.send({ action:'pocket' });
  }

  setTab(pocket) {
    this.pocketTab = pocket;
    this.products.hidden = pocket;
    this.tickets.hidden = !pocket;
    byId('lottery-payment').hidden = pocket;
    byId('lottery-shop').setAttribute('aria-pressed', String(!pocket));
    byId('lottery-pocket').setAttribute('aria-pressed', String(pocket));
    this.renderPocket();
    this.renderControls();
  }

  renderPocket() {
    byId('hall-lottery').firstChild.nodeValue = `票夹 ${this.pocket.length} / 批量购票 `;
    if (!this.open) return;
    byId('lottery-ticket-count').textContent = this.pocket.length;
    this.tickets.replaceChildren();
    if (!this.pocket.length) {
      this.tickets.textContent = '票夹是空的。购买的纸票会留在这里。';
      return;
    }
    for (const ticket of this.pocket) {
      const type = types.get(ticket.type);
      if (!type) continue;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = `${type.icon} ${type.name} #${ticket.id}`;
      button.addEventListener('click', () => {
        if (performance.now() >= this.printUntil) this.send({ action:'open', id:ticket.id });
      });
      this.tickets.append(button);
    }
  }

  renderControls() {
    if (!this.open) return;
    const printing = performance.now() < this.printUntil;
    const carried = this.hall.carriedCount();
    const cost = Number(this.quantity.value) * this.selection.price;
    byId('lottery-coins').textContent = carried;
    this.buy.textContent = printing ? '正在出票…' : `投币购票 · ${cost} 币`;
    this.buy.disabled = Boolean(this.pending || this.retryAction || printing || carried < cost);
    this.retry.hidden = !this.retryAction || Boolean(this.pending);
    this.buttons.forEach((button,i) => button.setAttribute('aria-pressed',String(TICKET_TYPES[i] === this.selection)));
  }

  buySample(id) {
    const type = types.get(id);
    if (!type || !this.hall.nearLottery || performance.now() < this.printUntil) return;
    if (this.retryAction) {
      this.inform('请打开票夹，重试上次未确认的操作。');
      return;
    }
    if (this.pending?.action === 'pocket') {
      this.waitingSample = id;
      return;
    }
    if (this.pending) return;
    this.selection = type;
    this.quantity.value = '1';
    this.setTab(false);
    this.purchase(type,1);
  }

  purchase(type = this.selection, quantity = Number(this.quantity.value)) {
    if (this.hall.carriedCount() < type.price * quantity) {
      this.inform('随身代币不足，可到服务台取币。');
      return;
    }
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    const order = Array.from(bytes, byte => byte.toString(16).padStart(2,'0')).join('');
    this.send({ action:'buy', ticket:type.id, quantity, unitPrice:type.price, order });
  }

  send(request) {
    if (!request || this.pending || (this.retryAction && request !== this.retryAction)) return;
    if (request.action === 'buy' && !this.hall.nearLottery) return;
    this.pending = request;
    this.retryAction = null;
    this.renderControls();
    const network = this.hall.network;
    const showError = text => {
      this.inform(text);
      if (this.dialog.open) {
        this.result.textContent = text;
        this.quick.textContent = '重试兑奖';
        this.quick.disabled = false;
      }
    };
    if (network.solo && !network.cloud) {
      const { next, reply } = lotteryAction({carried:this.hall.carriedCount(),lottery:this.soloLottery},request);
      if (next) {
        this.soloLottery = next.lottery;
        this.hall.carriedCoins = next.carried;
        this.hall.updateWallet();
      }
      this.receive(reply);
      return;
    }
    network.move();
    if (network.send({ type:'lottery_request', ...request })) {
      this.timer = setTimeout(() => {
        this.pending = null;
        this.waitingSample = null;
        if (request.action === 'buy' || request.action === 'redeem') this.retryAction = request;
        showError('连接等待超时。请在连接恢复后重试。');
        this.renderControls();
      },5000);
    } else {
      this.pending = null;
      if (request.action === 'buy' || request.action === 'redeem') this.retryAction = request;
      showError('联机暂未连接，请稍后重试。');
      this.renderControls();
    }
  }

  receive(message) {
    clearTimeout(this.timer);
    this.pending = this.retryAction = null;
    if (message.pocket) this.pocket = message.pocket;
    if (message.type === 'lottery_bought') {
      const now = performance.now();
      this.hall.world.lotteryMachine.print(message.ticket,message.quantity,now);
      this.printUntil = now + (COIN_FEED_TIME + message.quantity*PRINT_INTERVAL + .78)*1000;
      this.printed = 0;
      this.printStart = now + COIN_FEED_TIME*1000;
      this.printQty = message.quantity;
      this.inform(`已投 ${message.cost} 币，正在出票。`);
    } else if (message.type === 'lottery_opened' && this.open) {
      this.showTicket(message.ticket);
    } else if (message.type === 'lottery_redeemed') {
      const text = message.win ? `获得 ${message.win.toLocaleString('zh-CN')} 币，已存入随身代币。` : '这张票未中奖。';
      this.result.textContent = text;
      this.status.textContent = text;
      this.quick.disabled = true;
      this.quick.textContent = '已结算';
      if (message.win) audio.playWin();
    } else if (message.type === 'lottery_error') {
      this.inform(message.text);
      if (this.dialog.open) {
        this.result.textContent = message.text;
        this.quick.textContent = '收起后可重新打开';
      }
    }
    this.renderPocket();
    this.renderControls();
    if (this.waitingSample) {
      const id = this.waitingSample;
      this.waitingSample = null;
      if (message.type === 'lottery_pocket') this.buySample(id);
    }
  }

  showTicket(ticket) {
    const type = types.get(ticket.type);
    if (!type) return;
    byId('lottery-ticket-title').textContent = `${type.icon} ${type.name} #${ticket.id}`;
    byId('lottery-rule').textContent = ticket.ruleText ?? type.ruleText;
    this.face.innerHTML = ticket.html;
    this.dialog.style.setProperty('--ticket-accent',type.accent);
    this.quick.disabled = false;
    this.quick.textContent = '全部刮开';
    this.result.textContent = '拖动刮开银膜。';
    this.ticketId = ticket.id;
    this.quick.onclick = () => {
      if (this.retryAction?.action === 'redeem') this.send(this.retryAction);
    };
    this.dialog.showModal();
    this.scratch ??= new ScratchEngine({
      foilCanvas:byId('lottery-foil'),shavingsCanvas:byId('lottery-shavings'),
      container:byId('lottery-scratch-area'),
      onComplete: () => {
        this.quick.disabled = true;
        this.result.textContent = '正在结算…';
        for (const cell of this.face.querySelectorAll('[data-win="1"]')) cell.classList.add('win-cell');
        this.send({ action:'redeem',id:this.ticketId });
      },
    });
    this.scratch.resetFoil(type.foilTheme,true);
  }

  update(now) {
    this.hall.world.lotteryMachine.update(now);
    if (!this.printQty) return;
    if (now >= this.printUntil) {
      this.inform(`${this.printQty} 张票已放入票夹，可以开始刮奖。`);
      this.printQty = 0;
      if (this.open) this.setTab(true);
    } else if (Math.floor((now-this.printStart)/(PRINT_INTERVAL*1000)) >= this.printed && this.printed < this.printQty) {
      this.printed++;
      if (this.hall.nearLottery && !this.hall.playing) audio.playCoinClink();
    }
    this.renderControls();
  }
}
