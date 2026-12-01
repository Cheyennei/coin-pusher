import assert from 'node:assert/strict';
import test from 'node:test';

// The physics shares configuration with the browser's symbol painter.
globalThis.Image = class { decode() { return new Promise(() => {}); } };
globalThis.document = { createElement: () => ({}) };
globalThis.window = {};
const { BoardPhysics, EffectsLayer, PusherPhysics } = await import('../js/physics.js');
const { LAYOUT, WIPER_PIVOT_OFFSET, WIPER_RADIUS, WIPER_HUB_RADIUS } = await import('../js/config.js');

function armOverlap(coin, board, sign) {
  const x = coin.x - LAYOUT.W / 2 - sign * WIPER_PIVOT_OFFSET;
  const y = coin.y - LAYOUT.WIPER_PIVOT_Y;
  const dx = Math.sin(board.wiperAngle), dy = Math.cos(board.wiperAngle);
  const t = Math.max(0, Math.min(LAYOUT.WIPER_LEN, x * dx + y * dy));
  return Math.max(coin.r + WIPER_RADIUS - Math.hypot(x - dx*t, y - dy*t),
    coin.r + WIPER_HUB_RADIUS - Math.hypot(x,y));
}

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

test('fast rewards clear real pins at seated and background update rates', t => {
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
    assert.ok(issueTime > 0 && issueTime <= award / 7.2, 'sustain the fast payout');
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

test('repeated drops into one crowded deck lane preserve the thickness of the stack', () => {
  const p = new PusherPhysics({});
  for (let frame = 0; frame < 540; frame++) {
    if (frame % 9 === 0) p.dropCoinFromTop(300);
    p.update(1/60);
    for (let i = 0; i < p.coins.length; i++) {
      const a = p.coins[i];
      for (let j = i+1; j < p.coins.length; j++) {
        const b = p.coins[j];
        if (Math.hypot(a.x-b.x,a.y-b.y) < 2*p.R-.2) {
          assert.ok(Math.abs(a.z-b.z) >= p.H-1e-6);
        }
      }
    }
  }
});
