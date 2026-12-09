import { STACK_COST, STACK_RADII, STACK_FALL_MS, stackAction, stackPrize } from './stack-game.js';
import { paintStack } from './stack-world.js';
import { audio } from './audio.js';

export class StackController {
  constructor(hall) {
    this.hall=hall;
    this.dialog=document.getElementById('stack-dialog');
    this.button=document.getElementById('stack-action');
    this.level=document.getElementById('stack-level');
    this.status=document.getElementById('stack-status');
    this.balance=document.getElementById('stack-balance');
    this.ctx=document.getElementById('stack-screen').getContext('2d');
    this.round=null;
    this.offset=0;
    this.pending=0;
    this.button.onclick=()=>this.press();
    document.getElementById('stack-close').onclick=()=>this.dialog.close();
    window.addEventListener('keydown',event=>{
      if(!this.open) return;
      if(event.code!=='Space' || event.repeat || event.target.closest('#stack-close')) return;
      event.preventDefault();
      this.press();
    });
    const tiers=document.getElementById('stack-prizes');
    this.prizeLabels=Array.from({length:STACK_RADII.length},()=>{
      const cell=document.createElement('span');
      tiers.append(cell);
      return cell;
    });
  }

  get open() { return this.dialog.open; }
  get now() { return Date.now()+this.offset; }

  show() {
    if(this.open) return;
    this.hall.releaseMouseLook();
    this.hall.clearInput();
    this.dialog.showModal();
    this.button.focus();
    this.send({action:'status'});
    this.update();
  }

  press() {
    if(!this.open || this.button.disabled) return;
    const round=this.round;
    if(!round || round.finished) this.send({action:'start',serial:round?.id ?? 0});
    else this.send({action:'drop',id:round.id,level:round.blocks.length});
  }

  send(message) {
    if(this.pending>Date.now()) return;
    const network=this.hall.network;
    this.statusError='';
    if (network.solo && !network.cloud) {
      const {next,reply}=stackAction({carried:this.hall.carriedCount(),stackRound:this.soloRound},message);
      if(next) {
        this.soloRound=next.stackRound;
        this.hall.carriedCoins=next.carried;
        this.hall.updateWallet();
      }
      this.receive(reply);
      return;
    }
    network.move();
    this.sentAt=Date.now();
    if(network.send({type:'stack_request',...message})) this.pending=this.sentAt+3700;
    else {
      this.pending=this.sentAt+1500;
      this.statusError='连接未就绪，请稍候再试。';
    }
  }

  receive(message) {
    const prior=this.round?.lastDrop?.at;
    if(typeof message.serverNow==='number') {
      const travel=this.sentAt ? Math.min(180,(Date.now()-this.sentAt)/2) : 0;
      this.offset=message.serverNow+travel-Date.now();
    }
    this.sentAt=0;
    this.pending=0;
    this.statusError=message.error ?? '';
    if('round' in message) this.round=message.round;
    const drop=this.round?.lastDrop;
    if(this.open && drop && drop.at!==prior) {
      clearTimeout(this.sound);
      this.sound=setTimeout(()=>{
        if(this.open) drop.landed ? audio.playCoinClink() : audio.playMissThud();
      },Math.max(0,drop.at+STACK_FALL_MS-this.now));
    }
    if(this.open) this.update();
  }

  update() {
    if(!this.open) return;
    const {round,now}=this;
    const netWaiting=this.pending>Date.now();
    const falling=round?.lastDrop && now<round.lastDrop.at+STACK_FALL_MS;
    const active=round && !round.finished;
    if(active && now>=round.deadlineAt && !netWaiting) { this.send({action:'status'}); return; }
    const level=round?.blocks.length ?? 0;
    const text=falling ? '汉堡下落中…' : this.statusError || (active
      ? '看准塔顶，按空格落下汉堡。'
      : round ? `${round.finished==='clear'?'八关全通！':round.finished==='timeout'?'本局已到时。':'汉堡滑落。'} 通过 ${level} 关，获得 ${round.payout} 币。`
        : '将汉堡对准底座，叠稳一个就过一关。');
    if(this.status.textContent!==text) this.status.textContent=text;
    const balance=String(this.hall.carriedCount());
    if(this.balance.textContent!==balance) this.balance.textContent=balance;
    const levelText=`${falling ? round.lastDrop.level : level} / ${STACK_RADII.length} 关`;
    if(this.level.textContent!==levelText) this.level.textContent=levelText;
    const label=active || falling ? '落下 · 空格' : `投入 ${STACK_COST} 币 · 开始`;
    if(this.button.textContent!==label) this.button.textContent=label;
    this.prizeLabels.forEach((cell,i)=>{
      const text=`${i+1} 关 · ${stackPrize(active ? round : null,i+1)} 币`;
      if(cell.textContent!==text) cell.textContent=text;
    });
    this.button.disabled=Boolean(netWaiting || falling || (active && now<round.readyAt));
    paintStack(this.ctx,round,now);
  }
}
