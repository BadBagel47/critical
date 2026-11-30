// What lies over the game, the story's card and log, the card of a won game and the table of jobs, can be closed with
// the mouse and by touch as well as with its key (R-1293).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../src/sim/state.js';
import { createView, viewKeys } from '../src/screens.js';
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
