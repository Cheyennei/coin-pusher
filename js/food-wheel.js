export const FOOD_STAR_GOAL=30;
export const FOOD_FACE_GOAL=10;
export const FOOD_MINI_BALLS=5;
export const FOOD_TURN_MS=1800;
export const FOOD_HOLE_COUNT=7;
// Exit centre (height is measured from the flat token base). The moving
// shelf covers this landing lane even at the back of its stroke.
export const FOOD_OUTLET=Object.freeze({x:120,height:142,depth:68,slope:.76,speed:105});
export const FOOD_TUBE_SECONDS=1.42;
const launchInterval=.18;

const prizes=[
  ['coins',4],['star',0],['ice',3],['face',0],
  ['meal',7],['coins',2],['burger',5],['star',0],
  ['coins',8],['face',0],['ice',4],['star',0],
  ['coins',15],['burger',6],['meal',10],['star',0]
];
const names={coins:'奖励币',star:'幸运星',face:'厨师头像',ice:'冰淇淋',burger:'汉堡',meal:'甜点拼盘'};
export const FOOD_REWARDS=Object.freeze(prizes.map(([kind,value])=>Object.freeze({kind,value,name:names[kind]})));

export function foodRewardAt(clock,hole,mini=false) {
  const shift=Math.floor(Math.max(0,clock)/FOOD_TURN_MS);
  const reward=FOOD_REWARDS[(hole+shift)%FOOD_REWARDS.length];
  if(!mini) return reward;
  if(reward.kind==='star' || reward.kind==='face') return {kind:'coins',value:2,name:'欢乐奖励'};
  return reward.kind==='coins' ? reward : {...reward,value:reward.value*2};
}

export class FoodWheel {
  constructor() {
    this.clock=0;
    this.stars=0;
    this.faces=0;
    this.balls=0;
    this.free=0;
    this.inMini=0;
    this.last=null;
    this.queue=0;
    this.tube=[];
    this.cooldown=0;
  }

  get pending() {return this.queue+this.tube.length;}

  launch(free=false) {
    this.balls++;
    if(free) { this.free--;this.inMini++; }
  }

  settle(hole,mini=false) {
    const reward=foodRewardAt(this.clock,hole,this.free>0 || this.inMini>0);
    let amount=reward.value, started=false;
    if(reward.kind==='star' && ++this.stars>=FOOD_STAR_GOAL) {
      this.stars=0;
      amount=30;
    }
    if(reward.kind==='face' && ++this.faces>=FOOD_FACE_GOAL) {
      this.faces=0;
      this.free+=FOOD_MINI_BALLS;
      started=true;
    }
    if(mini) this.inMini=Math.max(0,this.inMini-1);
    this.queue+=amount;
    this.last={id:(this.last?.id ?? 0)+1,hole,kind:reward.kind,amount,started};
    return {reward,amount,started};
  }

  update(dt,emit) {
    this.advance(dt);
    this.cooldown=Math.max(0,this.cooldown-dt);
    if(this.queue>0 && this.cooldown===0 && (this.tube.at(-1) ?? Infinity)>=launchInterval) {
      this.queue--;
      this.tube.push(0);
      this.cooldown=launchInterval;
    }
    const shifted=[];
    for(const age of this.tube) {
      const limit=shifted.length ? shifted.at(-1)-launchInterval : FOOD_TUBE_SECONDS;
      const next=Math.max(0,Math.min(age+dt,limit));
      if(next<FOOD_TUBE_SECONDS || emit()===false) shifted.push(next);
    }
    this.tube=shifted;
  }

  advance(dt) {
    this.clock=(this.clock+dt*1000)%(FOOD_TURN_MS*FOOD_REWARDS.length);
  }

  snapshot() {
    const turn=Math.floor(this.clock/FOOD_TURN_MS)*FOOD_TURN_MS;
    return {clock:turn+Math.floor((this.clock-turn)/80)*80,stars:this.stars,faces:this.faces,balls:this.balls,
      free:this.free,inMini:this.inMini,last:this.last,queue:this.queue,
      tube:this.tube.map(age=>Math.round(age*20)/20)};
  }

  restore(saved) {
    if(saved) {
      Object.assign(this,saved);
      if(this.last?.hole>=FOOD_HOLE_COUNT) this.last=null;
    }
  }
}
