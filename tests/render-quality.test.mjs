import assert from 'node:assert/strict';
import test from 'node:test';
import { clarityLimit, FrameBudget } from '../js/render-quality.js';

test('drawing buffer respects pixel and device limits on portrait, desktop and ultrawide screens', () => {
  assert.equal(clarityLimit(430, 850, 3, true, 4096), 2.5);
  assert.equal(clarityLimit(1440, 900, 1, false, 8192), 1.25);
  assert.ok(clarityLimit(3840, 2160, 3, false, 8192) ** 2 * 3840 * 2160 <= 10_000_001);
  assert.equal(clarityLimit(8192, 360, 2, false, 4096), .5);
});

test('sustained stalls lower resolution, recovery is gradual and hidden time is excluded', () => {
  const budget = new FrameBudget();
  budget.resize(2.5);
  let now = 0;
  budget.sample(now);
  const run = (frames, ms) => {
    for (let i = 0; i < frames; i++) budget.sample(now += ms);
  };
  run(25, 40);
  assert.equal(budget.ratio, 2.5);
  run(25, 40);
  const reduced = budget.ratio;
  assert.ok(reduced < 2.5);
  budget.sample(now += 10_000);
  run(1100, 10);
  assert.equal(budget.ratio, reduced);
  run(100, 10);
  assert.ok(budget.ratio > reduced && budget.ratio < 2.5);
});
