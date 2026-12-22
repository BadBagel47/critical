// Panels that are closed with the keys every other panel uses (R-1239), whatever sends them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../src/sim/state.js';
import { createView, playerInput } from '../src/screens.js';
import { withWreck } from './helpers.js';
import { thingsOf } from '../src/sim/things.js';
import { createInterior } from '../src/sim/boarding.js';

function keysFor(codes = []) {
  const on = new Set(codes);
  return {
    mouse: { x: 320, y: 180, clicked: false, rightClicked: false, wheel: 0 },
    pad: { used: false, lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 },
    down: (...c) => c.some((x) => on.has(x)),
    hit: (...c) => c.some((x) => on.has(x)),
    pressed: new Set(codes),
    take: () => {},
  };
}
const fakeFont = { width: (t) => String(t).length * 6, height: 8, draw: () => {} };

test('B-337: E closes the stores, also docked, so CLOSE on a touch screen and B on a pad close them', () => {
  for (const docked of [false, true]) {
    const s = withWreck(createState(1));
    if (docked) s.ship.docked = thingsOf(s, 'wreck')[0].id;
    const view = createView({ mouse: { x: 0, y: 0 } });
    Object.assign(view, { started: true, storySeen: 0, panel: 'stores' });
    const game = { state: s, view, keys: keysFor(['KeyE']), assets: { font: fakeFont }, actions: {} };
    const out = playerInput(game);
    assert.equal(view.panel, null, 'the stores are closed');
    assert.ok(!out.board, 'and nobody goes aboard with the same press');
  }
});

test('B-350: closing the boarding radar with E or Escape neither boards nor pauses', async () => {
  const { viewKeys } = await import('../src/screens.js');
  const { radarPlace } = await import('../src/render/radar.js');
  for (const code of ['KeyE', 'Escape']) {
    const s = withWreck(createState(1));
    const wreck = thingsOf(s, 'wreck')[0];
    s.ship.docked = wreck.id;
    wreck.interior = createInterior(s, wreck);
    const view = createView({ mouse: { x: 0, y: 0 } });
    Object.assign(view, { started: true, storySeen: 0, panel: 'radar' });
    const keys = keysFor([code]);
    keys.hit = (...c) => c.some((x) => keys.pressed.has(x));
    const game = { state: s, view, keys, assets: { font: fakeFont }, actions: {} };
    assert.ok(radarPlace(s), 'docked at a wreck, there is a radar to close');
    viewKeys(game, 'radar');
    assert.equal(view.panel, null, `${code} closes the radar`);
    const out = playerInput(game);
    assert.ok(!out.board && !out.pause, `and ${code} does nothing more`);
  }
});
