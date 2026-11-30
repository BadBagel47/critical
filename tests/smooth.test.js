// Drawing between two steps (found 2026-11-30): on a screen faster than the game's 60 steps a second, what moves is
// drawn part of the way between the last two steps, and put back right after.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSmoother, movers } from '../src/smooth.js';

const STEP = 1 / 60;
const pairs = (...list) => list.map((o, i) => [o.key || i, o]);

test('R-1292: what moves is drawn between the last two steps, turns the short way, and is put back after', () => {
  const s = createSmoother();
  const ship = { x: 0, y: 0, heading: 3.1 };
  const still = { x: 5, y: 5, heading: 0 };
  const jumped = { x: 0, y: 0, heading: 0 };
  s.remember(pairs(ship, still, jumped));
  Object.assign(ship, { x: 10, y: -4, heading: -3.1 });
  Object.assign(jumped, { x: 500, y: 0 });
  s.apply(pairs(ship, still, jumped), 0.5, STEP);
  assert.deepEqual([ship.x, ship.y], [5, -2]);
  assert.ok(Math.abs(Math.abs(ship.heading) - Math.PI) < 0.05, 'over the short way, past pi, not round through 0');
  assert.equal(jumped.x, 500, 'a jump is not drawn on the way');
  s.restore();
  assert.deepEqual([ship.x, ship.y, ship.heading], [10, -4, -3.1]);
  assert.deepEqual([still.x, still.y], [5, 5]);
});

test('R-1292 F-312: a new copy of the game is drawn between steps by the keys of what moves', () => {
  const s = createSmoother();
  const before = {
    ship: { x: 0, y: 0, heading: 0 },
    vessels: [{ id: 7, x: 100, y: 0, heading: 0 }],
    bolts: [],
    rockets: [],
    darts: [],
  };
  s.remember(movers(before, { x: 0, y: 0 }, null));
  // The guest's next copy: other objects, the same keys. A shot without a key is drawn back along its speed.
  const now = structuredClone(before);
  now.ship.x = 6;
  now.vessels[0].x = 104;
  now.bolts.push({ x: 50, y: 0, vx: 600, vy: 0 });
  s.apply(movers(now, { x: 0, y: 0 }, null), 0.5, STEP);
  assert.equal(now.ship.x, 3);
  assert.equal(now.vessels[0].x, 102);
  assert.equal(now.bolts[0].x, 45);
  s.restore();
  assert.deepEqual([now.ship.x, now.vessels[0].x, now.bolts[0].x], [6, 104, 50]);
});

test('R-1292 F-312: after two steps in one frame, the last of them is the one drawn across', () => {
  const s = createSmoother();
  const ship = { x: 0, y: 0, heading: 0 };
  s.remember([['ship', ship]]);
  ship.x = 20;
  s.apply([['ship', ship]], 0.5, STEP, 2);
  assert.equal(ship.x, 15);
  s.restore();
});
