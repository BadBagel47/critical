// What lies over the game, the story's card and log, the card of a won game and the table of jobs, can be closed with
// the mouse and by touch as well as with its key (R-1293).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../src/sim/state.js';
import { createView, viewKeys, playerInput, claimPresses } from '../src/screens.js';
import { actionsOf } from '../src/actions.js';

const click = () => ({ hit: () => false, mouse: { x: 300, y: 150, clicked: true }, pressed: new Set() });
function game() {
  const state = createState(1);
  const view = createView({ mouse: { x: 0, y: 0 } });
  view.started = true;
  return { state, view };
}

test('R-1293: a click goes on from a card of the story, and is not also a shot or a button', () => {
  const g = game();
  g.state.story.done.push(0);
  g.view.storySeen = 0;
  const keys = click();
  viewKeys({ ...g, keys }, 'captain');
  assert.equal(g.view.storySeen, 1);
  assert.equal(keys.mouse.clicked, false);
});

test('R-1293: a click closes the log', () => {
  const g = game();
  g.view.storySeen = 0;
  g.view.log = true;
  const keys = click();
  viewKeys({ ...g, keys }, 'captain');
  assert.equal(g.view.log, false);
  assert.equal(keys.mouse.clicked, false);
});

test('R-1293: a click closes the card of a won game', () => {
  const g = game();
  g.view.storySeen = 0;
  g.state.won = true;
  const keys = click();
  viewKeys({ ...g, keys }, 'captain');
  assert.equal(g.view.wonSeen, true);
});

test('R-1293: the table of jobs has a CLOSE button, the same as E', () => {
  const s = createState(1);
  const [close] = actionsOf({ state: s, me: s.players[0] }, 'jobs');
  assert.equal(close.label, 'CLOSE');
  assert.equal(close.code, 'KeyE');
});

test('R-1295 B-313: a click closes the help, and goes on from the pause', () => {
  const g = game();
  g.view.storySeen = 0;
  g.view.help = true;
  const keys = click();
  viewKeys({ ...g, keys }, 'captain');
  assert.equal(g.view.help, false);
  g.state.paused = true;
  const out = playerInput({ ...g, keys: click() });
  assert.equal(out.pause, true);
});

test('R-1295 B-313: the map, the star map, the radar and the stores have a CLOSE button for the mouse', () => {
  const s = createState(1);
  const want = { map: 'KeyM', stars: 'KeyJ', radar: 'KeyE', stores: 'KeyI' };
  for (const [mode, code] of Object.entries(want)) {
    const [close] = actionsOf({ state: s, me: s.players[0] }, mode);
    assert.equal(close.label, 'CLOSE', mode);
    assert.equal(close.code, code, mode);
  }
  // A touch screen has its own button for them.
  assert.deepEqual(actionsOf({ state: s, me: s.players[0], keys: { touch: true } }, 'map'), []);
});

test('R-1294 B-314: a press that a menu, a card or a button took is not a shot while it is held', () => {
  const g = game();
  const taken = new Set();
  const keys = { mouse: { taken: false }, take: (...c) => c.forEach((x) => taken.add(x)) };
  claimPresses({ ...g, keys, overCard: false, overAction: false }, 'menu', true);
  assert.equal(keys.mouse.taken, true);
  assert.ok(taken.has('Space'));
  keys.mouse.taken = false;
  taken.clear();
  claimPresses({ ...g, keys, overCard: true, overAction: false }, 'captain', true);
  assert.equal(keys.mouse.taken, true);
  keys.mouse.taken = false;
  claimPresses({ ...g, keys, overCard: false, overAction: true }, 'gunner', true);
  assert.equal(keys.mouse.taken, true);
  // A press on the game itself is a shot.
  keys.mouse.taken = false;
  taken.clear();
  claimPresses({ ...g, keys, overCard: false, overAction: false }, 'gunner', true);
  assert.equal(keys.mouse.taken, false);
  assert.equal(taken.size, 0);
});
