export const STACK_COST=500;
export const STACK_RADII=Object.freeze([44,49,40,37,32,34,25,22]);
const basePrizes=[0,0,4,9,16,25,40,70,140];
const burgerMultiplier=20;
export const STACK_PRIZES=Object.freeze(basePrizes.map(value=>value*burgerMultiplier));
export const stackPrize=(round,level)=>basePrizes[level]*(round ? round.prizeMultiplier ?? 1 : burgerMultiplier);
export const STACK_FALL_MS=450;
export const STACK_IDLE_MS=30000;

export function stackX(round,now) {
  const level=round.blocks.length;
  return Math.sin(Math.max(0,now-round.readyAt)/1000*(1.65+level*.18)+round.phase)*158;
}

function balancedAt(x,r,blocks) {
  const chain=[...blocks,{x,r}];
  let weight=0,moment=0;
  for(let i=chain.length-1;i>=0;i--) {
    const upper=chain[i], lower=chain[i-1] ?? {x:0,r:69};
    const reach=Math.min(upper.r,lower.r)*.78;
    const left=Math.max(upper.x-upper.r*.84,lower.x-reach);
    const right=Math.min(upper.x+upper.r*.84,lower.x+reach);
    weight+=upper.r**2;
    moment+=upper.x*upper.r**2;
    const center=moment/weight;
    if (center<left || center>right) return false;
  }
  return true;
}

export function stackAction(account,message,now=Date.now(),rng=Math.random) {
  let round=account.stackRound ?? null;
  const reply=(error)=>({type:'stack_state',round,serverNow:now,...(error ? {error} : {})});
  const finish=(round,reason)=>({...round,finished:reason,payout:stackPrize(round,round.blocks.length)});
  if (round && !round.finished && now>=round.deadlineAt) {
    round=finish(round,'timeout');
    return {next:{...account,stackRound:round,carried:account.carried+round.payout},payout:round.payout,reply:reply()};
  }
  if (message.action==='status') return {reply:reply()};
  if (message.action==='start') {
    if (!Number.isSafeInteger(message.serial) || message.serial!==(round?.id ?? 0)) return {reply:reply()};
    if (round && !round.finished) return {reply:reply()};
    if (account.carried<STACK_COST) return {reply:reply(`随身代币不足，需要 ${STACK_COST} 币`)};
    round={id:message.serial+1,blocks:[],readyAt:now+500,deadlineAt:now+STACK_IDLE_MS,
      phase:rng()*Math.PI*2,prizeMultiplier:burgerMultiplier};
    return {next:{...account,stackRound:round,carried:account.carried-STACK_COST},cost:STACK_COST,reply:reply()};
  }
  if (message.action!=='drop' || !round || round.finished || message.id!==round.id ||
      message.level!==round.blocks.length || now<round.readyAt) return {reply:reply()};
  const r=STACK_RADII[round.blocks.length];
  const x=Math.round((stackX(round,now)+(rng()-.5)*2.8)*10)/10;
  const landed=balancedAt(x,r,round.blocks);
  const lastDrop={x,r,landed,at:now,level:round.blocks.length};
  const blocks=landed ? [...round.blocks,{x,r}] : round.blocks;
  round={...round,blocks,lastDrop,readyAt:now+STACK_FALL_MS+320,deadlineAt:now+STACK_IDLE_MS,phase:rng()*Math.PI*2};
  if (!landed || blocks.length===STACK_RADII.length) round=finish(round,landed ? 'clear' : 'miss');
  const payout=round.payout ?? 0;
  return {next:{...account,stackRound:round,carried:account.carried+payout},payout,reply:reply()};
}
