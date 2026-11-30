// The light drawn by the graphics card (R-1272, F-294, F-295): what in space gives light, and when the old light is
// used instead. How it looks is seen in a browser; the screen tests always draw with the old light.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../src/sim/state.js';
import { spaceLights } from '../src/render/space.js';
import { glLightOn, setLightStill } from '../src/render/gl-light.js';

test('R-1272 F-295: shots, explosions and the engines give light in space, and only what is near is counted', () => {
  const s = createState(1);
  Object.assign(s.ship, { x: 0, y: 0, heading: 0, throttle: 1, docked: null });
  s.bolts.push({ x: 30, y: 0, vx: 0, vy: 0, side: 'crew', dmg: 1, life: 1 });
  s.bolts.push({ x: 90000, y: 0, vx: 0, vy: 0, side: 'crew', dmg: 1, life: 1 });
  s.fx.push({ type: 'boom', x: 0, y: 40, size: 20, t: 0.2, dur: 1 });
  const near = (o, m) => Math.abs(o.x) < 500 + m && Math.abs(o.y) < 300 + m;
  const lights = spaceLights(s, { state: s, arms: null }, near);
  assert.ok(
    lights.some((l) => l.x === 30 && l.y === 0),
    'the shot near by',
  );
  assert.ok(!lights.some((l) => l.x === 90000), 'not the one far off');
  assert.ok(
    lights.some((l) => l.x === 0 && l.y === 40 && l.r === 60),
    'the explosion, three times its size',
  );
  assert.ok(
    lights.some((l) => l.rgb && l.y > 40),
    'the engine behind the ship',
  );
  for (const l of lights) assert.ok(l.power > 0.01 && l.r > 0 && /^\d+,\d+,\d+$/.test(l.rgb));
});

test('R-1272: the screen tests always draw with the old light, so that their pictures stay the same', () => {
  setLightStill(true);
  assert.equal(glLightOn(), false);
  setLightStill(false);
});

test('R-1291: the turning lights of an alarm are lights that walls stop, and blasts and shots light a lit place too', async () => {
  const { beaconLights, movingLights } = await import('../src/render/inside-light.js');
  const it = {
    mood: 'lockdown',
    beacons: [{ x: 40, y: 40 }],
    w: 10,
    h: 10,
    tiles: Array(10).fill('.'.repeat(10)),
    flares: [],
    bolts: [{ x: 20, y: 20, owner: 'crew' }],
    grenades: [],
    fx: [{ type: 'boom', x: 30, y: 30, size: 10, t: 0, dur: 1 }],
  };
  assert.deepEqual(beaconLights(it, 0), [], 'none without an alarm');
  it.mood = 'alarm';
  const [beam] = beaconLights(it, 1);
  assert.ok(beam.solid && beam.half < 1 && beam.dir !== undefined, 'a cone that walls stop');
  assert.ok(Array.isArray(beam.areaOf()), 'its outline, worked out when the light map needs it');
  assert.notEqual(beaconLights(it, 2)[0].dir, beam.dir, 'and it goes round');
  const moving = movingLights({ time: 0 }, it);
  assert.ok(
    moving.some((l) => l.x === 30 && l.y === 30),
    'the blast',
  );
  assert.ok(
    moving.some((l) => l.x === 20 && l.y === 20),
    'the shot',
  );
});
