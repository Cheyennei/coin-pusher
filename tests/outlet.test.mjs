import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.Image = class { decode() { return new Promise(() => {}); } };
globalThis.document = { createElement: () => ({}) };
globalThis.window = {};
const { PusherPhysics } = await import('../js/physics.js');
const { CABINET } = await import('../js/config.js');

function emptyMachine(callbacks = {}) {
  const p = new PusherPhysics(callbacks);
  p.coins.length = 0;
  while (p.trayCount) p._removeTrayCoinAt(p.trayCount - 1);
  return p;
}

function stackAt(p, site, layers) {
  for (let layer = 0; layer < layers; layer++) {
    const c = { ...site, z: p.trayStackHeight(site.x, site.y), tint: 'gold', rot: 0 };
    p.indexTrayCoin(c);
    p.trayCoins.push(c);
  }
  p.levelRequested = true;
}

test('payouts enter the tray with forward travel and land at different depths', () => {
  let credited = 0;
  const p = emptyMachine({ onCoinCollected: n => credited += n });
  const firstLandings = [];
  let collected = 0;
  // Drain after each delivery to measure the throw without interference from the pile.
  for (let i = 0; i < 40; i++) {
    p.dispenserQueue++;
    for (let f = 0; !p.trayCount && f < 90; f++) p.update(1/60);
    const c = p.trayCoins[0];
    assert.ok(c.y > CABINET.outletDepth + p.R + 35 && c.y <= CABINET.trayFront - p.R);
    assert.ok(Math.abs(c.x) <= CABINET.trayHalfWidth - p.R);
    firstLandings.push(c.y);
    const taken = p.takeCoinsFromTray(1);
    assert.equal(taken, 1);
    collected += taken;
  }
  assert.ok(Math.max(...firstLandings) - Math.min(...firstLandings) > 35);
  assert.equal(credited, 40);
  assert.equal(collected, 40);
});

test('a tall pile clears automatically and every queued coin arrives exactly once', () => {
  let credited = 0;
  const p = emptyMachine({ onCoinCollected: n => credited += n });
  stackAt(p, { x: 0, y: CABINET.outletDepth + p.R + 4 }, 40);
  const originals = new Set(p.trayCoins);
  const before = p.outletPileHeight();
  p.dispenserQueue = 25;
  for (let i = 0; i < 600; i++) p.update(1/60);
  assert.ok(p.outletPileHeight() < before);
  assert.equal(p.outletJammed, false);
  assert.equal(p.dispenserQueue, 0);
  assert.equal(p.trayCount, 65);
  assert.equal(credited, 25);
  assert.ok(p.trayCoins.every(c => p.trayGrid[c._cellIdx].includes(c)));
  assert.equal(new Set(p.trayGrid.flat()).size, 65);
  for (const c of originals) assert.ok(p.trayCoins.includes(c));
});

test('a full tray holds unpaid coins while time advances and resumes after collection', () => {
  let credited = 0;
  const p = emptyMachine({ onCoinCollected: n => credited += n });
  for (const site of p.levelSites) stackAt(p, site, 29);
  const starting = p.trayCount;
  p.dispenserQueue = 12;
  for (let i = 0; i < 120; i++) p.update(1/60);
  assert.ok(p.outletJammed && p.pusherTime > 1.9);
  assert.equal(p.dispenserQueue, 12);
  assert.equal(credited, 0);
  let carried = 0;
  for (let i = 0; i < 1500; i++) {
    if (i % 4 === 0 && p.trayCount > 0) carried += p.takeCoinsFromTray(3);
    p.update(1/60);
  }
  assert.equal(credited, 12);
  assert.equal(p.dispenserQueue, 0);
  assert.equal(p.trayCount + carried, starting + 12);
  assert.equal(p.trayGrid.flat().length, p.trayCount);
});
