// The players stay in step online (D-331). A short run of tools/onlinestress.mjs, with network-kit's own room and
// clients over a bad network, and what makes the game count the same way in every browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { runSession } from '../tools/onlinestress.mjs';
import { sin, cos, atan2, hypot, exp } from '../src/sim/maths.js';
import { createState } from '../src/sim/state.js';
import { step } from '../src/sim/step.js';
import { arrive } from '../src/sim/sectors.js';
import { currentStep } from '../src/sim/questline.js';
import { hurtVessel } from '../src/sim/vessels.js';

test('D-331: three players over a bad network, with the host lost and someone coming late, stay in step', async () => {
  const bad = {
    players: 3,
    ms: 60,
    jitter: 60,
    loss: 0.02,
    bps: 150_000,
    stall: { every: 25, secs: [0.5, 3] },
    cut: { every: 25, secs: [0.5, 12] },
    aim: { every: 30, secs: [2, 14] },
  };
  const r = await runSession({ seed: 3, profile: bad, minutes: 1.3 });
  assert.deepEqual(r.crashes, []);
  assert.deepEqual(r.parted, []);
  assert.equal(r.outOfStep, 0);
  assert.deepEqual(r.stuck, []);
  assert.equal(r.doubles, 0);
  assert.ok(r.hostChanges > 0, 'the host was lost');
  assert.ok(r.compared > 40, `the games were compared (${r.compared})`);
});

test('D-331 R-1313: two browsers that count sines a little differently stay in step', async () => {
  const r = await runSession({ seed: 2, profile: 'engines', minutes: 0.5 });
  assert.deepEqual(r.crashes, []);
  assert.deepEqual(r.parted, []);
  assert.ok(r.compared > 15);
});

test('D-331: the game logic takes sines and the like from maths.js, which counts the same in every browser', () => {
  const banned =
    /Math\.(sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|exp|expm1|log|log2|log10|log1p|pow|cbrt|hypot)\b|\*\*/;
  for (const dir of ['../src/sim/', '../src/quest/']) {
    const url = new URL(dir, import.meta.url);
    for (const file of readdirSync(url).filter((f) => f.endsWith('.js'))) {
      readFileSync(new URL(file, url), 'utf8')
        .split('\n')
        .forEach((line, n) => {
          const code = line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '');
          assert.ok(!banned.test(code), `${dir}${file}:${n + 1} is counted differently in different browsers: ${line}`);
        });
    }
  }
});

test('D-331: maths.js is right to the last digit or the one before it', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) <= 4e-16 * Math.max(1, Math.abs(b)), `${a} and ${b}`);
  for (let i = -4000; i < 4000; i++) {
    const a = i * 0.01237;
    near(sin(a), Math.sin(a));
    near(cos(a), Math.cos(a));
    near(atan2(a, 7 - a / 3), Math.atan2(a, 7 - a / 3));
    near(hypot(a, 3), Math.hypot(a, 3));
    near(exp(-Math.abs(a) / 10), Math.exp(-Math.abs(a) / 10));
  }
  for (const y of [0, -0, 1, -1])
    for (const x of [0, -0, 1, -1]) assert.ok(Object.is(atan2(y, x), Math.atan2(y, x)), `atan2(${y}, ${x})`);
  // The very same answers in every browser: these were the same in Chrome's engine and Safari's.
  let sum = 0;
  const bits = new Uint32Array(2);
  const seen = new Float64Array(bits.buffer);
  for (let i = 1; i < 5000; i++) {
    for (const v of [sin(i / 7), cos(i / 3), atan2(i, 1000 - i), hypot(i, 0.3), exp(-i / 90)]) {
      seen[0] = v;
      sum = (Math.imul(sum, 31) + bits[0] + bits[1]) | 0;
    }
  }
  assert.equal(sum, 326479112);
});

test('D-331: a story target shot down after the story has had its turn counts, however often the screen looks', () => {
  for (const emptied of [true, false]) {
    let s = null;
    const target = () => s && currentStep(s) && ['fight', 'board'].includes(currentStep(s).sort);
    for (let seed = 1; seed < 20 && !target(); seed++) {
      s = createState(seed);
      while (currentStep(s) && !target()) s.story.at++;
    }
    const st = currentStep(s);
    assert.ok(st, 'a story has a ship to shoot down');
    if (s.sector !== st.system) arrive(s, st.system);
    s.spawn.timer = s.raidTimer = s.traffic.timer = s.siegeTimer = 1e9;
    step(s, {}, 1 / 60);
    const ship = s.vessels.find((v) => v.id === s.story.spawned);
    // By a Dart, which has its turn after the story's, and between two frames or in the middle of one.
    hurtVessel(s, ship, 1e6);
    if (emptied) s.events.length = 0;
    step(s, {}, 1 / 60);
    assert.ok(s.story.done.includes(st.index), `done, emptied ${emptied}`);
  }
});
