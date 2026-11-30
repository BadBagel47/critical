// Drawing between two steps (found 2026-11-30): on a screen faster than the game's 60 steps a second, what moves is
// drawn part of the way between the last two steps, and put back right after.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSmoother } from '../src/smooth.js';

test('R-1292: what moves is drawn between the last two steps, turns the short way, and is put back after', () => {
  const s = createSmoother();
  const ship = { x: 0, y: 0, heading: 3.1 };
  const still = { x: 5, y: 5, heading: 0 };
  const jumped = { x: 0, y: 0, heading: 0 };
  s.remember([ship, still, jumped]);
  Object.assign(ship, { x: 10, y: -4, heading: -3.1 });
  Object.assign(jumped, { x: 500, y: 0 });
  s.apply([ship, still, jumped], 0.5);
  assert.deepEqual([ship.x, ship.y], [5, -2]);
  assert.ok(Math.abs(Math.abs(ship.heading) - Math.PI) < 0.05, 'over the short way, past pi, not round through 0');
  assert.equal(jumped.x, 500, 'a jump is not drawn on the way');
  s.restore();
  assert.deepEqual([ship.x, ship.y, ship.heading], [10, -4, -3.1]);
  assert.deepEqual([still.x, still.y], [5, 5]);
});
