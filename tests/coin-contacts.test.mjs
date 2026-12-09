import assert from 'node:assert/strict';
import test from 'node:test';

// The physics shares configuration with the browser's symbol painter.
globalThis.Image = class { decode() { return new Promise(() => {}); } };
globalThis.document = { createElement: () => ({}) };
globalThis.window = {};
const { CenterScreen } = await import('../js/screen.js');
const { BoardPhysics, EffectsLayer, PusherPhysics } = await import('../js/physics.js');
const {FoodWheel,FOOD_OUTLET,FOOD_TUBE_SECONDS} = await import('../js/food-wheel.js');
const { CABINET, LAYOUT, WIPER_PIVOT_OFFSET, WIPER_RADIUS, WIPER_HUB_RADIUS, machineShouldRun } = await import('../js/config.js');

function armOverlap(coin, board, sign) {
  const x = coin.x - LAYOUT.W / 2 - sign * WIPER_PIVOT_OFFSET;
  const y = coin.y - LAYOUT.WIPER_PIVOT_Y;
  const dx = Math.sin(board.wiperAngle), dy = Math.cos(board.wiperAngle);
  const t = Math.max(0, Math.min(LAYOUT.WIPER_LEN, x * dx + y * dy));
  return Math.max(coin.r + WIPER_RADIUS - Math.hypot(x - dx*t, y - dy*t),
    coin.r + WIPER_HUB_RADIUS - Math.hypot(x,y));
}

test('a blocked spiral retains every payout until a real deck coin takes its place',()=>{
  const p=new PusherPhysics({},0), wheel=new FoodWheel();
  assert.ok(p.tryReleaseFoodReward());
  const blocker=p.coins.at(-1);
  assert.deepEqual([blocker.x,blocker.y,blocker.z],[FOOD_OUTLET.x,FOOD_OUTLET.depth,FOOD_OUTLET.height]);
  assert.ok(Math.abs(1-2*blocker.q.x**2)<1e-6);
  assert.ok(blocker.angular.z>0 && blocker.vx<0);
  wheel.queue=60;
  for(let i=0;i<240;i++) wheel.update(1/60,()=>p.tryReleaseFoodReward());
  assert.equal(wheel.pending,60);
  assert.equal(wheel.tube[0],FOOD_TUBE_SECONDS);
  const arrivals=[];
  const landed=new Set();
  for(let i=0;i<1500 && landed.size<60;i++){
    wheel.update(1/60,()=>{
      if(!p.tryReleaseFoodReward()) return false;
      arrivals.push(p.coins.at(-1));
      return true;
    });
    p.update(1/60,true);
    for(const coin of arrivals) {
      if(!coin.deckContact || landed.has(coin)) continue;
      assert.ok(Math.abs(coin.x)+p.R<p.PUSHER_HALF_W && coin.y>0 && coin.y<p.pusherY);
      landed.add(coin);
    }
  }
  assert.equal(wheel.pending,0);
  assert.equal(arrivals.length,60);
  assert.equal(landed.size,60);
});

test('food balls drop from the center through two wipers and reach all seven holes', t => {
  let seed=24;
  t.mock.method(Math,'random',()=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  });
  const hits=[];
  const board=new BoardPhysics(new EffectsLayer(),{
    onBonusSpin:()=>assert.fail('a food ball must not trigger SPIN'),
    onEnterHole:(hole,lit,coin)=>{
      assert.ok(coin.foodBall && lit);
      hits.push(hole);
    },
  },true);
  assert.equal(board.arms.length,2);
  assert.equal(board.pegs.length,0);
  assert.equal(board.bumpers.length,0);
  assert.equal(board.bars.length,4);
  for(let i=0;i<98;i++) board.spawnCoin('food');
  board.feedCoin();
  assert.equal(board.coins[0].x,LAYOUT.W/2);
  assert.equal(board.coins[0].body.getLinearVelocity().x,0);
  for(let frame=0;frame<1800 && hits.length<98;frame++) board.update(1/60,false,true);
  assert.equal(hits.length,98);
  assert.deepEqual([...new Set(hits)].sort(),[0,1,2,3,4,5,6]);
});

test('mixed bursts drain without passing through neighbouring coins or the moving guide', () => {
  for (const angle of [null, 0, -.905, .905]) {
    const exits = [];
    const board = new BoardPhysics(new EffectsLayer(), { onEnterHole: (_, __, coin) => exits.push(coin) });
    if (angle !== null) {
      board.wiperAngle = angle;
      board.toggleWiperLock();
      for (const arm of board.arms) arm.setTransform(arm.getPosition(), -angle);
    }
    board.queuePayout(80);
    for (let i = 0; i < 10; i++) board.spawnCoin(i%2 ? 'normal' : 'stacker');
    for (let frame = 0; frame < 60*90 && exits.length < 90; frame++) {
      board.update(1/60);
      for (const [i,c] of board.coins.entries()) {
        assert.ok(Math.max(armOverlap(c,board,-1), armOverlap(c,board,1)) < 1.2);
        for (let j = 0; j < i; j++) {
          const b = board.coins[j];
          assert.ok(Math.hypot(c.x-b.x,c.y-b.y) > c.r+b.r-1.2);
        }
      }
    }
    assert.equal(exits.length,90);
    assert.equal(new Set(exits.map(c => c.id)).size,90);
    assert.equal(exits.filter(c => c.isRewardCoin).length,80);
    assert.equal(exits.filter(c => c.isFreeStacker).length,5);
    assert.ok(exits.every(c => !(c.isRewardCoin || c.isFreeStacker) || !c.hitSpin));
    assert.equal(board.remainingRewardCoins(),0);
  }
});

test('slower rewards keep the calibrated cadence and clear real pins', t => {
  let seed = 42;
  t.mock.method(Math, 'random', () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  });
  for (const [angle, hz] of [[null, 60], [0, 30], [-.905, 60], [.905, 30]]) {
    const landed = new Set();
    const board = new BoardPhysics(new EffectsLayer(), {
      onEnterHole: (hole, lit, coin) => {
        assert.ok(coin.isRewardCoin && !coin.hitSpin);
        assert.ok(!landed.has(coin.id));
        landed.add(coin.id);
      },
    });
    if (angle !== null) {
      board.wiperAngle = angle;
      board.toggleWiperLock();
      for (const arm of board.arms) arm.setTransform(arm.getPosition(), -angle);
    }
    const award = 160;
    board.queuePayout(award);
    let issueTime = 0;
    for (let frame = 1; frame <= 30 * hz && landed.size < award; frame++) {
      board.update(1 / hz, true);
      if (!board.payoutQueue && !issueTime) issueTime = frame / hz;
      for (const c of board.coins) {
        for (const peg of board.pegs) {
          assert.ok(Math.hypot(c.x - peg.x, c.y - peg.y) >= c.r + peg.r - 1.2);
        }
      }
    }
    assert.equal(landed.size, award);
    const expectedIssueTime = (award - 1) * .07 / (.72 * .9 * .85);
    assert.ok(issueTime >= expectedIssueTime - 1 / hz && issueTime <= expectedIssueTime + .25,
      `issue time: ${issueTime}s at ${hz}Hz`);
    assert.equal(board.remainingRewardCoins(), 0);
  }
});

test('fast side impact cannot cross a locked wiper within one frame', () => {
  const b = new BoardPhysics(new EffectsLayer(), {});
  b.toggleWiperLock();
  b.spawnCoin();
  b.update(1/240);
  const c = b.coins[0], pos = c.body.getPosition().clone();
  const scale = c.x/pos.x;
  pos.set(LAYOUT.W/2/scale, (LAYOUT.WIPER_PIVOT_Y+28)/scale);
  c.body.setPosition(pos);
  c.body.setLinearVelocity({ x: 18000/scale, y: 0 });
  b.update(1/60);
  assert.ok(c.x <= LAYOUT.W/2 + WIPER_PIVOT_OFFSET - WIPER_RADIUS - c.r + 1);
});

function inclination(coin) {
  const {x,z} = coin.q;
  return Math.acos(Math.min(1, Math.abs(1 - 2*(x*x + z*z))));
}

test('centred coins retain their thickness and a coin spanning two heights rests at an angle', () => {
  const p = new PusherPhysics({}, 0);
  const column = Array.from({length:5}, (_,i) => p.makeCoin(-100,320,i*(p.H+.8)));
  const base = p.makeCoin(0,320,0);
  const bridge = p.makeCoin(1.42*p.R,320,p.H+2);
  p.coins = [...column,base,bridge];
  for (let i=0; i<150; i++) p.update(1/60);
  for (let i=1; i<column.length; i++) {
    assert.ok(Math.abs(column[i].z-column[i-1].z-p.H) < .4);
    assert.ok(inclination(column[i]) < .09);
  }
  assert.ok(inclination(bridge) > .08 && inclination(bridge) < .24);
  assert.ok(bridge.z > 1 && bridge.z < p.H);
});

test('a supported overhang stays put and an unsupported coin tips into the front sensor once', () => {
  const p = new PusherPhysics({}, 0);
  const safe = p.makeCoin(85,CABINET.deckFront-5,0);
  const tipping = p.makeCoin(0,CABINET.deckFront+3,0);
  p.coins = [safe,tipping];
  let leaning = false, vertical = false;
  for (let i=0; i<150; i++) {
    p.update(1/60);
    if (p.coins.includes(tipping)) {
      leaning ||= tipping.z > -4 && inclination(tipping) > .25;
      vertical ||= inclination(tipping) > 1.1;
    }
  }
  assert.ok(leaning && vertical);
  assert.ok(inclination(safe) < .06);
  assert.deepEqual(p.coins,[safe]);
  assert.equal(p.trayCount,1);
  assert.equal(p.sideLostCount,0);
});

test('an angled token rests at an exact pose until its supporting token moves away', () => {
  for (const compact of [false, true]) {
    const p = new PusherPhysics({}, 0);
    const base = p.makeCoin(0,320,0);
    const bridge = p.makeCoin(1.42*p.R,320,p.H+2);
    base.rot = .37;
    bridge.rot = 1.13;
    p.coins = [base,bridge];
    const advance = frames => { for (let i=0; i<frames; i++) p.update(1/60,compact); };
    const pose = () => [bridge.x,bridge.y,bridge.z,...Object.values(bridge.q)];
    advance(180);
    assert.ok(bridge.sleeping && inclination(bridge) > .08);
    const resting = pose();
    for (let i=0; i<240; i++) {
      advance(1);
      assert.deepEqual(pose(),resting);
    }
    // Remove the actual supporting body through the normal deck update.
    p.coins = [bridge];
    advance(120);
    assert.ok(inclination(bridge) < .05 && bridge.z < .3);
    p.deck.world.free();
  }
});

test('a fresh impact wakes a resting coin and carries it along the deck', () => {
  for (const compact of [false, true]) {
    const p = new PusherPhysics({},0);
    const target = p.makeCoin(0,310,0);
    p.coins = [target];
    for (let i=0;i<120;i++) p.update(1/60,compact);
    assert.ok(target.sleeping);
    const incoming = p.makeCoin(0,310-2*p.R-3,0);
    incoming.vy = 140;
    p.coins.push(incoming);
    for (let i=0;i<28;i++) p.update(1/60,compact);
    assert.ok(target.y > 312);
    p.deck.world.free();
  }
});

test('repeated drops into one crowded deck lane conserve every coin and produce finite rigid poses', () => {
  const p = new PusherPhysics({},0);
  const count = p.coins.length;
  for (let frame=0; frame<540; frame++) {
    if (frame%9 === 0) p.dropCoinFromTop(300);
    p.update(1/60);
    for (const c of p.coins) {
      assert.ok(Number.isFinite(c.x+c.y+c.z));
      assert.ok(Math.abs(Math.hypot(c.q.x,c.q.y,c.q.z,c.q.w)-1) < .001);
    }
    assert.equal(p.coins.length+p.landingQueue.length+p.fallingCoins.length+
      p.dispenserQueue+p.trayCount+p.sideLostCount,count+1+Math.floor(frame/9));
  }
});

test('a forward stroke pushes a packed row through to its front coin', () => {
  for (const compact of [false, true]) {
    const p = new PusherPhysics({}, 0);
    const row = Array.from({ length: 6 }, (_, i) =>
      p.makeCoin(0, p.pusherY + p.R + i * 2 * p.R, 0));
    p.coins = [...row];
    const front = row.at(-1);
    const startY = front.y;
    for (let frame = 0; frame < 60; frame++) {
      p.update(1 / 60, compact);
      assert.ok(row.every(c => c.z < .01), 'same-layer coins stay flat when compressed');
    }
    assert.ok(front.y - startY > 28, 'the leading coin receives most of the 32-unit stroke');
  }
});

test('sleep is based on the last accepted drop, with pending play taking precedence', () => {
  assert.equal(machineShouldRun(false, true, -Infinity, 1500), false);
  assert.equal(machineShouldRun(false, true, 1500, 61499), true);
  assert.equal(machineShouldRun(false, true, 1500, 61500), false);
  assert.equal(machineShouldRun(false, false, 1500, 1501), false);
  assert.equal(machineShouldRun(true, false, 1500, 95000), true);
});


test('stacker coins keep priority when ordinary coins are queued', () => {
  const board = new BoardPhysics(new EffectsLayer(), {});
  board.spawnCoin('normal', 'normal-play');
  board.queuePayout(5);
  board.spawnCoin('stacker', 'bonus-play');
  board.update(1 / 60, true);
  assert.equal(board.coins[0].isFreeStacker, true);
  assert.equal(board.coins[0].playId, 'bonus-play');
  assert.equal(board.feedQueue[0].mode, 'normal');
});

test('SPIN requires the coin to fit inside the opening at the crossing', () => {
  for (const [offset, expected] of [[0, 1], [34, 0]]) {
    let hits = 0;
    const board = new BoardPhysics(new EffectsLayer(), { onBonusSpin: () => hits++ });
    board.spinSpeed = 0;
    board.spawnCoin();
    board.feedCoin();
    const coin = board.coins[0];
    const scale = coin.body.getPosition().x / coin.x;
    for (let body = board.world.getBodyList(); body;) {
      const next = body.getNext();
      if (body.isStatic()) board.world.destroyBody(body);
      body = next;
    }
    coin.x = board.spinX + offset;
    coin.y = LAYOUT.SPIN_Y - 3;
    coin.body.setPosition({ x: coin.x * scale, y: coin.y * scale });
    coin.body.setLinearVelocity({ x: 0, y: 800 * scale });
    board.update(1 / 60);
    assert.ok(coin.y > LAYOUT.SPIN_Y);
    assert.equal(hits, expected);
  }
});


test('ordinary coins run through the board while a long payout is still issuing', () => {
  const landed = [];
  const board = new BoardPhysics(new EffectsLayer(), {
    onEnterHole: (_, __, coin) => {
      if (!coin.isRewardCoin) landed.push([coin.playId, board.payoutQueue]);
    },
  });
  board.queuePayout(180);
  for (let i = 0; i < 6; i++) board.spawnCoin('normal', i);
  for (let frame = 0; frame < 600 && landed.length < 6; frame++) board.update(1 / 60, true);
  assert.deepEqual(landed.map(([id]) => id).sort(), [0, 1, 2, 3, 4, 5]);
  assert.ok(landed.every(([, remaining]) => remaining > 0));
});


test('a Little Mary draw runs for approximately 70 percent of its original duration', () => {
  const screen = new CenterScreen({});
  screen.startMaryGame();
  screen.mary.stepsLeft = 20;
  const pools = new Array(8).fill(12);
  let duration = 0;
  while (screen.mary.phase === 'spin' && duration < 5) {
    screen.updateMary(1 / 40, pools);
    duration += 1 / 40;
  }
  const original = 6 * .065 + 7 * .12 + 4 * .21 + 3 * .34;
  assert.ok(Math.abs(duration - original * .7) <= 1 / 40 + .0001);
});

test('OUT protects coins already inserted across warning, payout and reroll', () => {
  const board = new BoardPhysics(new EffectsLayer(), {});
  const insert = () => { board.spawnCoin(); return board.feedQueue.at(-1); };
  const before = insert();
  board.setLitPair(3,4,3);
  assert.equal(board.litHoles.size,2);
  assert.deepEqual(board.currentOutSymbols,[3]);
  const during = insert();
  const advance = (frames, reward=false) => {
    for (let i=0;i<frames;i++) board.update(1/60,reward);
  };
  // Hold the original entries aside to exercise the admission time independently of rail congestion.
  board.feedQueue = [];
  advance(89);
  assert.equal(board.outPhase,'warning');
  advance(2);
  assert.equal(board.outPhase,'armed');
  const armed = insert();
  assert.ok(!board.canTriggerOut(before,3) && !board.canTriggerOut(during,3));
  assert.ok(board.canTriggerOut(armed,3));
  assert.ok(!board.canTriggerOut(armed,board.litSlots[1]));
  board.feedCoin();
  assert.ok(board.canTriggerOut(board.coins[0],3));
  assert.ok(!board.canTriggerOut({...armed,isRewardCoin:true},3));
  assert.ok(!board.canTriggerOut({...armed,isFreeStacker:true},3));
  advance(1,true);
  assert.equal(board.outPhase,'paused');
  advance(1);
  assert.equal(board.outPhase,'warning');
  advance(90);
  assert.ok(!board.canTriggerOut(armed,3));
  const fromLastRound = insert();
  board.setLitPair(3,4,3);
  assert.deepEqual(board.currentOutSymbols,[3]);
  assert.ok(!board.canTriggerOut(fromLastRound,3));
});

test('a dense bed keeps elapsed time, tips a front coin, and retains all payouts', () => {
  const p = new PusherPhysics({},0);
  const seed = p.coins.filter(c => Math.abs(c.x) > p.R*2 || c.y < CABINET.deckFront-p.R*3);
  p.coins = Array.from({length:4}, (_,layer) => seed.map(c => ({
    ...c,z:c.z+layer*(p.H+1.5),
  }))).flat();
  const lip = p.makeCoin(0,CABINET.deckFront+4,0);
  p.coins.push(lip);
  const total = p.coins.length;
  assert.ok(total > 440);
  let tipped = false;
  for (let tick=0; tick<80; tick++) {
    p.update(1/40);
    if (p.coins.includes(lip) && lip.q) tipped ||= inclination(lip) > .6;
  }
  assert.ok(tipped && !p.coins.includes(lip));
  assert.ok(Math.abs(p.pusherTime-2) < 1e-8 && p.deckRemainder < 1/24);
  assert.equal(total,p.coins.length+p.dispenserQueue+p.fallingCoins.length+p.trayCount+p.sideLostCount);
});

test('OUT samples each physical lamp once with an exact 15-percent cutoff', t => {
  const board = new BoardPhysics(new EffectsLayer(), {});
  const rolls = [.14999, .15, 0, .149, .16, 0];
  t.mock.method(Math,'random',() => { assert.ok(rolls.length); return rolls.shift(); });
  board.setLitPair(2,5);
  assert.deepEqual(board.currentOutSymbols,[2]);
  board.setLitPair(2,5);
  assert.deepEqual(board.currentOutSymbols,[2,5]);
  board.setLitPair(3,3);
  assert.deepEqual(board.currentOutSymbols,[]);
  board.setLitPair(3,3);
  assert.deepEqual(board.currentOutSymbols,[3]);
  assert.equal(rolls.length,0);
});

test('front sensor groups a falling pile once and excludes side returns', () => {
  const groups=[];
  const p=new PusherPhysics({onFrontFall: count=>groups.push(count)},0);
  p.coins=[];
  const step=()=>p.update(1/30,true);
  const frontCoin=x=>p.makeCoin(x,CABINET.deckFront+12,CABINET.intakeSensorHeight-5);
  p.coins.push(frontCoin(0));
  for(let i=0;i<6;i++) step();
  assert.deepEqual(groups,[1]);
  for(let i=0;i<5;i++) p.coins.push(frontCoin((i-2)*50));
  step();
  for(let i=0;i<3;i++) p.coins.push(frontCoin((i-1)*50));
  p.coins.push(p.makeCoin(p.PUSHER_HALF_W+90,100,CABINET.intakeSensorHeight-5));
  for(let i=0;i<25;i++) step();
  assert.deepEqual(groups,[1,8]);
  assert.equal(p.sideLostCount,1);
});

test('the deck receives board momentum and plays impact on support contact', () => {
  let impacts=0;
  const p = new PusherPhysics({onDeckContact:()=>impacts++},0);
  p.coins=[];
  p.dropCoinFromTop(280,'silver',-60,350,1);
  const coin=p.coins[0];
  assert.equal(coin.vx,-60);
  assert.equal(coin.vz,-350);
  assert.equal(impacts,0);
  for (let i=0;i<120;i++) p.update(1/60);
  assert.equal(impacts,1);
  assert.equal(coin.entryHeight,0);
  assert.ok(Number.isFinite(coin.q.w));
});

test('the plate travels ten percent farther at twenty percent higher linear speed', () => {
  const p = new PusherPhysics({}, 0);
  p.coins = [];
  p.pusherY = 139.5;
  p.pusherPhase = 0;
  p.resumeStroke();
  p.update(0);
  assert.ok(Math.abs(p.pusherY - 139.5) < 1e-8);

  p.pusherPhase = -Math.PI / 2;
  p.update(0);
  const back = p.pusherY;
  const forwardDuration = 3.7 / 2 * 1.1 / 1.2;
  for (let i = 0; i < 120; i++) p.update(forwardDuration / 120);
  const travel = p.pusherY - back;
  assert.ok(Math.abs(travel / 71 - 1.1) < 1e-8);
  assert.ok(Math.abs((travel / forwardDuration) / (71 / (3.7 / 2)) - 1.2) < 1e-8);

  p.pusherY = 175;
  p.pusherPhase = 2;
  p.resumeStroke();
  p.update(1 / 60);
  assert.ok(p.pusherY < 175 && p.pusherY > 174, 'restored plate retracts smoothly');
});
