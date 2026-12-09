import { TICKET_TYPES } from './lottery-tickets.js';
import { lotteryAction, ORDER_LIMIT } from './lottery.js';
import { COIN_FEED_TIME, PRINT_INTERVAL, SETTLE_TIME } from './lottery-world.js';
import { ScratchEngine } from './lottery-scratch.js';
import { audio } from './audio.js';

const byId = id => document.getElementById(id);
const types = new Map(TICKET_TYPES.map(type => [type.id,type]));
const mutating = new Set(['buy','reveal','redeem']);

const frostNumbers = Array.from({length:39}, (_,i)=>i+1).filter(number=>number!==7);
const frostNumberInk = ['LING','YI','ER','SAN','SI','WU','LIU','QI','BA','JIU'];
const frostAmountInk = {
  20:'ERSHI', 50:'WUSHI', 100:'YIBAI', 300:'SANBAI',
  500:'WUBAI', 1000:'YIQIAN', 10000:'YIWAN'
};

function formatFrostSpots(face,id) {
  // Older tickets store losing glyphs in their issued HTML. Keep their amounts
  // and win flags, and give each printed number a stable value across visits.
  for (const [index,cell] of [...face.querySelectorAll('.frost-cell')].entries()) {
    const [symbol,amount]=cell.children;
    const win=cell.dataset.win==='1';
    const size=frostNumbers.length;
    const number=win ? symbol.textContent : String(frostNumbers[(id%size*17+index*11)%size]).padStart(2,'0');
    symbol.textContent=number;
    const code=document.createElement('small');
    code.textContent=win ? 'QI'+' ×'+number.length : [...number].map(digit=>frostNumberInk[digit]).join('·');
    const prizeCode=document.createElement('small');
    prizeCode.textContent=frostAmountInk[Number(amount.textContent.replaceAll(',',''))] ?? '';
    amount.textContent+=' 币';
    symbol.after(code);
    amount.after(prizeCode);
  }
}

// Interleaved 2 of 5 prints each pair of digits as alternating bars and spaces.
function drawBarcode(id) {
  const digits=String(id).padStart(10,'0');
  const text=digits.length%2 ? '0'+digits : digits;
  const patterns=['11331','31113','13113','33111','11313','31311','13311','11133','31131','13131'];
  const widths=[1,1,1,1];
  for (let i=0;i<text.length;i+=2) {
    for (let j=0;j<5;j++) widths.push(Number(patterns[text[i]][j]),Number(patterns[text[i+1]][j]));
  }
  widths.push(3,1,1);
  const canvas=byId('lottery-barcode'), c=canvas.getContext('2d');
  canvas.width=(20+widths.reduce((sum,w)=>sum+w,0))*2;
  c.fillStyle='#fff'; c.fillRect(0,0,canvas.width,canvas.height);
  c.fillStyle='#21231e';
  let x=20;
  widths.forEach((width,i)=>{ if (i%2===0) c.fillRect(x,0,width*2,canvas.height); x+=width*2; });
  byId('lottery-serial').textContent='ST  '+text;
}

export class LotteryController {
  constructor(hall) {
    this.hall = hall;
    this.machine = hall.world.lotteryMachine;
    this.root = byId('lottery-hud');
    this.status = byId('lottery-status');
    this.dialog = byId('lottery-dialog');
    this.result = byId('lottery-result');
    this.face = byId('lottery-face');
    this.reverse = byId('lottery-reverse');
    this.flip = byId('lottery-flip');
    this.buy = byId('lottery-buy');
    this.retry = byId('lottery-retry');
    this.quick = byId('lottery-quick');
    this.quantity = byId('lottery-quantity');
    this.tickets = byId('lottery-tickets');
    this.products = byId('lottery-products');
    this.selection = null;
    this.pocket = [];
    this.printUntil = 0;
    this.sequence = 0;
    for (let n=1;n<=ORDER_LIMIT;n++) this.quantity.add(new Option(String(n),String(n)));
    this.buttons = TICKET_TYPES.map(type => {
      const button = document.createElement('button');
      button.style.setProperty('--ticket-accent',type.accent);
      button.innerHTML = `<b>${type.icon} ${type.name}</b><span>${type.modeTag} · ${type.price} 币</span>`;
      button.onclick = () => this.operate(type.id);
      this.products.append(button);
      return button;
    });
    this.quantity.onchange = () => this.render();
    this.buy.onclick = () => this.operate('pay');
    this.retry.onclick = () => this.send(this.retryAction);
    byId('lottery-shop').onclick = () => this.setTab(false);
    byId('lottery-pocket').onclick = () => this.setTab(true);
    byId('lottery-exit').onclick = () => this.hall.closeLottery();
    byId('lottery-ticket-close').onclick = () => this.dialog.close();
    this.flip.onclick = () => this.setTicketBack(this.reverse.hidden);
    this.quick.onclick = () => this.retryAction ? this.send(this.retryAction) : this.scratch?.revealAll();
    this.dialog.onclose = () => this.scratch?.setPlayable(false);
  }

  resetConnection() {
    clearTimeout(this.timer);
    this.pending = this.retryAction = this.selection = this.printing = null;
    this.queuedSale=null;
    this.printUntil = 0;
    this.scanningUntil=0;
    this.machine.scanning(false);
    this.pocket = [];
    this.near = false;
    this.notice = '';
    this.machine.update(Infinity);
    this.hall.closeLottery();
    this.render();
  }

  get hallMessage() {
    if (performance.now() < this.noticeUntil) return this.notice;
    if (this.pocket.some(ticket => ticket.scratched)) return '有已刮彩票 · 点击左侧扫码窗验奖';
    return '';
  }

  inform(text) {
    this.notice = this.status.textContent = text;
    this.noticeUntil = performance.now()+4200;
  }

  setOpen(open, atTable=false) {
    this.open=open;
    this.root.hidden=!open;
    if (!open) { if (this.dialog.open) this.dialog.close(); return; }
    this.atTable=atTable;
    byId('lottery-heading').textContent = atTable ? '咖啡桌 · 刮奖区' : '星光彩票售卖机';
    byId('lottery-shop').hidden=atTable;
    this.status.textContent=atTable ? '选一张票，用硬币刮开银膜。' : this.hallMessage || '点击票样直接购买，纸票自动入夹。';
    this.hall.network?.chat?.setOpen(false);
    this.setTab(atTable || this.pocket.length>0);
    if (!this.pending && !this.retryAction) this.send({action:'pocket'});
  }

  setTab(pocket) {
    this.pocketTab=pocket;
    this.products.hidden=pocket;
    this.tickets.hidden=!pocket;
    byId('lottery-payment').hidden=pocket;
    byId('lottery-shop').setAttribute('aria-pressed',String(!pocket));
    byId('lottery-pocket').setAttribute('aria-pressed',String(pocket));
    this.renderPocket();
    this.render();
  }

  renderPocket() {
    byId('hall-lottery').firstChild.nodeValue = `票夹 ${this.pocket.length} / 购票 `;
    if (!this.open) return;
    byId('lottery-ticket-count').textContent=this.pocket.length;
    this.tickets.replaceChildren();
    if (!this.pocket.length) this.tickets.textContent='票夹是空的。';
    for (const ticket of this.pocket) {
      const type = types.get(ticket.type);
      if (!type) continue;
      const button=document.createElement('button');
      button.textContent=`${type.icon} ${type.name} #${ticket.id} · ${ticket.scratched ? (this.atTable ? '已刮开' : '扫码验奖') : '刮开'}`;
      button.onclick=() => ticket.scratched && !this.atTable ? this.operate('scan',undefined,ticket.id) : this.send({action:'open',id:ticket.id});
      this.tickets.append(button);
    }
  }

  render() {
    const printing=this.printUntil>performance.now();
    const busy=!!(this.pending && this.pending.action!=='pocket');
    let title='点击票样直接购买', detail=`每单 ${this.quantity.value} 张 · 两侧 − / + 调张数`;
    if (printing) { title='卷纸输送中…'; detail=`${types.get(this.printing.ticket)?.name} × ${this.printing.quantity} · 自动入夹`; }
    if (!printing && this.scanResult && performance.now()<this.noticeUntil) { title=this.scanResult; detail='验奖完成 · 可继续购票或扫码'; }
    this.machine.display(title,detail);
    if (!this.open) return;
    byId('lottery-coins').textContent=this.hall.carriedCount();
    this.buy.textContent=printing ? '正在出票…' : (this.selection ? '再购 · '+this.selection.price*Number(this.quantity.value)+' 币' : '点击上方票样购票');
    this.buy.disabled=busy || !!this.retryAction || printing || !this.selection;
    this.quantity.disabled=busy || printing;
    this.retry.hidden=!this.retryAction || busy;
    this.buttons.forEach((button,i) => button.setAttribute('aria-pressed',String(TICKET_TYPES[i]===this.selection)));
  }

  operate(action, aim, id) {
    if (!this.hall.nearLottery || this.hall.playing) return;
    if (this.retryAction) { this.send(this.retryAction); return; }
    if (this.pending?.action==='pocket' && types.has(action)) {
      this.queuedSale ??= {action,aim};
      return;
    }
    if (this.pending || this.printUntil>performance.now()) return;
    this.scanResult=null;
    const gesture = kind => this.hall.hand.use(kind,aim);
    if (action==='scan') {
      const ticket=this.pocket.find(t => t.scratched && (!id || t.id===id));
      if (!ticket) { this.inform('先从票夹刮开彩票，再将票面条码对准这里。'); return; }
      gesture('scan');
      this.machine.scanning(true);
      this.scanningUntil=performance.now()+950;
      this.send({action:'redeem',id:ticket.id});
    } else if (action==='more' || action==='less') {
      gesture('press');
      this.quantity.value=String(Math.max(1,Math.min(ORDER_LIMIT,Number(this.quantity.value)+(action==='more'?1:-1))));
      this.inform(`每次点击购买 ${this.quantity.value} 张。`);
    } else if (action==='pay' || types.has(action)) {
      if (types.has(action)) this.selection=types.get(action);
      if (!this.selection) { this.inform('请先点击上方票样。'); return; }
      const quantity=Number(this.quantity.value);
      if (this.hall.carriedCount()<this.selection.price*quantity) { this.inform('随身代币不足，可减少张数或到服务台取币。'); return; }
      gesture('pay');
      const order=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
      this.send({action:'buy',autoCollect:true,ticket:this.selection.id,quantity,unitPrice:this.selection.price,order});
    }
    this.render();
  }

  send(request) {
    if (!request || this.pending || (this.retryAction && request!==this.retryAction)) return;
    if (['buy','redeem'].includes(request.action) && !this.hall.nearLottery) {
      this.inform('请到彩票机前操作。'); return;
    }
    if (request.action==='pocket') request.autoCollect=true;
    this.pending=request;
    this.retryAction=null;
    this.render();
    const network=this.hall.network;
    if (network.solo && !network.cloud) {
      const {next,reply}=lotteryAction({carried:this.hall.carriedCount(),lottery:this.soloLottery},request);
      if (next) { this.soloLottery=next.lottery; this.hall.carriedCoins=next.carried; this.hall.updateWallet(); }
      this.receive(reply);
      return;
    }
    const fail=() => {
      this.pending=null;
      this.queuedSale=null;
      if (mutating.has(request.action)) this.retryAction=request;
      this.inform('连接中断，请重试上次操作。');
      if (this.dialog.open) { this.result.textContent=this.notice; this.quick.textContent='重试'; this.quick.disabled=false; }
      this.render();
    };
    network.move();
    request.requestId ??= String(++this.sequence);
    if (network.send({type:'lottery_request',...request})) this.timer=setTimeout(fail,5000);
    else fail();
  }

  receive(message) {
    if (message.requestId && message.requestId!==(this.pending ?? this.retryAction)?.requestId) return;
    clearTimeout(this.timer);
    this.pending=this.retryAction=null;
    if (message.pocket) this.pocket=message.pocket;
    if (message.type==='lottery_bought') {
      const now=performance.now();
      this.printing=message;
      this.machine.print(message.ticket,message.quantity,now);
      this.printStart=now+COIN_FEED_TIME*1000;
      this.printUntil=this.printStart+(message.quantity*PRINT_INTERVAL+SETTLE_TIME)*1000;
      this.printed=0;
      this.inform(`已付 ${message.cost} 币，出票后自动收入票夹。`);
    } else if (message.type==='lottery_opened' && this.open) {
      this.showTicket(message.ticket);
    } else if (message.type==='lottery_revealed') {
      this.result.textContent='票面已刮开，请拿到售票机左侧扫码验奖。';
      this.quick.disabled=true;
      this.quick.textContent='已刮开';
    } else if (message.type==='lottery_redeemed') {
      this.scanResult=message.win ? `兑奖成功 · ${message.win} 币` : '验奖完成 · 本票未中奖';
      this.inform(this.scanResult);
      if (message.win) audio.playWin();
    } else if (message.type==='lottery_error') {
      this.inform(message.text);
      if (this.dialog.open) this.result.textContent=message.text;
    }
    this.renderPocket();
    this.render();
    if (message.type==='lottery_pocket' && this.queuedSale) {
      const {action,aim}=this.queuedSale;
      this.queuedSale=null;
      this.operate(action,aim);
    }
  }

  showTicket(ticket) {
    const type=types.get(ticket.type);
    byId('lottery-ticket-title').textContent=`${type.name} #${ticket.id}`;
    byId('lottery-rule').textContent=ticket.ruleText ?? type.ruleText;
    this.face.innerHTML=ticket.html;
    drawBarcode(ticket.id);
    this.dialog.style.setProperty('--ticket-accent',type.accent);
    const frost = type.id === 'frost-seven';
    this.dialog.classList.toggle('is-frost',frost);
    this.face.classList.toggle('frost-revealed',frost && !!ticket.scratched);
    this.flip.hidden=!frost;
    this.finishedTicket=!!ticket.scratched;
    this.setTicketBack(false);
    if (frost) {
      formatFrostSpots(this.face,ticket.id);
      this.reverse.innerHTML=`<div class="frost-back-brand"><span>✦</span><div><small>星光游戏厅 · 即开票</small><h3>霜火七号</h3></div></div>
        <section><h4>购票与验奖</h4><p>每张 20 币。取票后，在刮奖桌刮开正面的 20 格。完成刮奖后，将票交给售票机左侧的扫码窗验奖。有效奖金记入随身余额。</p></section>
        <section><h4>中奖规则</h4>
        <table><thead><tr><th scope="col">刮出符号</th><th scope="col">该格奖金</th></tr></thead>
          <tbody><tr><td>7</td><td>金额 × 1</td></tr><tr><td>77</td><td>金额 × 2</td></tr>
          <tr><td>777</td><td>金额 × 3</td></tr><tr><td>其他符号</td><td>0 币</td></tr></tbody></table>
        <p>各格奖金相加，单张最高 <b>10,000 币</b>。</p></section>
        <div class="frost-back-stub"><div class="frost-back-id"></div><canvas height="35" aria-hidden="true"></canvas></div>`;
      this.reverse.querySelector('.frost-back-id').textContent=byId('lottery-serial').textContent;
      const source=byId('lottery-barcode'), backCode=this.reverse.querySelector('canvas');
      backCode.width=source.width;
      backCode.getContext('2d').drawImage(source,0,0);
    }
    this.ticketId=ticket.id;
    this.quick.disabled=!!ticket.scratched;
    this.quick.textContent=ticket.scratched ? '已刮开' : '全部刮开';
    this.result.textContent=ticket.scratched ? '请到彩票机左侧扫码验奖。' : '用硬币边缘拖刮银膜。';
    this.dialog.showModal();
    this.scratch ??= new ScratchEngine({foilCanvas:byId('lottery-foil'),shavingsCanvas:byId('lottery-shavings'),
      container:byId('lottery-scratch-area'),coinCursor:byId('scratch-hand'),
      onComplete:() => {
        this.finishedTicket=true;
        this.quick.disabled=true;
        if (this.dialog.classList.contains('is-frost')) this.face.classList.add('frost-revealed');
        this.send({action:'reveal',id:this.ticketId});
      }});
    if (ticket.scratched) this.scratch.showRevealedState();
    else this.scratch.resetFoil(type.foilTheme,true);
  }

  setTicketBack(back) {
    this.reverse.hidden=!back;
    this.flip.textContent=back ? '翻到正面' : '翻到背面';
    this.face.style.visibility=back ? 'hidden' : '';
    this.dialog.classList.toggle('show-ticket-back',back);
    this.quick.hidden=back;
    this.scratch?.setPlayable(!back && !this.finishedTicket);
  }

  update(now) {
    const near=(this.hall.nearLottery || this.hall.nearScratch) && !this.hall.playing &&
      (this.hall.network.ready || this.hall.network.solo);
    if (near && !this.near && !this.pending && !this.retryAction) this.send({action:'pocket'});
    this.near=near;
    if (this.scanningUntil && now>=this.scanningUntil) { this.scanningUntil=0; this.machine.scanning(false); }
    if (this.scanResult && now>=this.noticeUntil) { this.scanResult=null; this.render(); }
    if (!this.printUntil) return;
    this.machine.update(now);
    if (now>=this.printUntil) {
      this.printUntil=0;
      this.inform(`已自动收入票夹 · ${this.printing.quantity} 张`);
      this.printing=null;
      this.render();
    } else if (this.printed<this.printing.quantity && now>=this.printStart+this.printed*PRINT_INTERVAL*1000) {
      this.printed++;
      if (near) audio.playCoinClink();
    }
  }
}
