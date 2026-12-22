// A crew's saved game taken up alone, and loading while in a room (KG1, KG6, KG7: B-339, B-347, B-348).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../src/sim/state.js';
import { addPlayer, isAway, takeUpAlone } from '../src/sim/players.js';
import { stepPlayers } from '../src/sim/step.js';
import { createView } from '../src/screens.js';
import { menuRows } from '../src/menu.js';
import { oldShip } from './helpers.js';

function crewSave() {
  const s = createState(1);
  oldShip(s);
  s.spawn.timer = s.raidTimer = s.traffic.timer = s.siegeTimer = 1e9;
  s.players[0].name = 'ADA';
  addPlayer(s, 'BO');
  addPlayer(s, 'CY');
  return s;
}

test("R-1304: a crew's save taken up alone has the others away, so their posts are free and the guns fire", () => {
  const s = crewSave();
  const me = takeUpAlone(s, 'ADA');
  assert.equal(me.name, 'ADA');
  assert.deepEqual(
    s.players.map((p) => isAway(p)),
    [false, true, true],
  );
  const bolts = s.bolts.length;
  for (let i = 0; i < 30; i++) stepPlayers(s, { 0: { gunner: { fire: true, aim: 0 } } }, 1 / 60);
  assert.ok(s.bolts.length > bolts, 'the Captain fires with the Gunner away (R-1256)');
});

test('R-1305: the one who takes up a save is the player of their name in it, or else the first', () => {
  assert.equal(takeUpAlone(crewSave(), 'BO').name, 'BO');
  const s = crewSave();
  assert.equal(takeUpAlone(s, 'ZED').id, 0);
  assert.ok(isAway(s.players[1]) && isAway(s.players[2]));
});

test('R-1306: in a room, loading a game waits until the room is left', () => {
  const view = createView({ mouse: { x: 0, y: 0 } });
  Object.assign(view, { started: true });
  view.menu.page = 'main';
  const game = { state: createState(1), view, actions: {}, storage: {}, online: { active: () => true, code: 'ABCD' } };
  const load = menuRows(game).find((r) => r.id === 'load');
  assert.ok(load.off);
  assert.equal(load.right, 'LEAVE THE ROOM FIRST');
  game.online = null;
  assert.ok(!menuRows(game).find((r) => r.id === 'load').off);
});
