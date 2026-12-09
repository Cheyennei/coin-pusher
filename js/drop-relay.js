// A relay uses the server clock for both the ball path and the instant each hoop is crossed.
export const RELAY = Object.freeze({
  cost:15, gates:Object.freeze([1100,2050,3000]), finish:3250, hold:1800,
  laneWidth:108, laneMs:230, startY:1360, endY:850, radius:206,
  prizes:Object.freeze([0,1,3,6]),
});

export function createRelay(id,now,rng) {
  const route=[Math.floor(rng()*3)-1];
  while (route.length<3) {
    const choices=[-1,0,1].filter(lane=>lane!==route.at(-1));
    route.push(choices[Math.floor(rng()*2)]);
  }
  return {id,start:now,route,results:[],from:0,lane:0,moved:now};
}

export function relayPosition(run,now) {
  const distance=Math.abs(run.from-run.lane);
  const t=distance ? Math.min(1,Math.max(0,(now-run.moved)/(distance*RELAY.laneMs))) : 1;
  const lane=run.from+(run.lane-run.from)*t*t*(3-2*t);
  const elapsed=Math.min(1,Math.max(0,(now-run.start)/RELAY.finish));
  const x=lane*RELAY.laneWidth;
  return {lane,x,y:RELAY.startY+(RELAY.endY-RELAY.startY)*elapsed,z:Math.sqrt(RELAY.radius**2-x*x)};
}

export function judgeGates(run,now) {
  const previous=run.results.length;
  for (let i=previous;i<3;i++) {
    const crossing=run.start+RELAY.gates[i];
    if (crossing>now) break;
    run.results.push(Math.abs(relayPosition(run,crossing).lane-run.route[i])<=.26);
  }
  return run.results.length!==previous;
}

export function releaseAt(run) {
  const perfect=run.results.length===3 && run.results.every(Boolean);
  return run.start+RELAY.finish+(perfect ? RELAY.hold : 0);
}
