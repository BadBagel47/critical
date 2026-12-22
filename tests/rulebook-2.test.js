// D-326: tests for the built rules R-452 to R-629 of the rulebook (share 2), each named after its rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../src/sim/state.js';
import { step } from '../src/sim/step.js';
import { addThing, thingsOf } from '../src/sim/things.js';
import { createWreck, gatherForTesting } from '../src/sim/sectors.js';
import { tryBoard, createInterior } from '../src/sim/boarding.js';
import { newGuard, inSight, isLit, guardKind, GUARD_KINDS, KINDS_AT, planRounds } from '../src/sim/guards.js';
import { newTurret, cameraWay } from '../src/sim/defences.js';
import { stepFlares } from '../src/sim/firearms.js';
import { createBreakin, dialWay, PIPE_GRID } from '../src/sim/breakin.js';
import { THINGS } from '../src/sim/kinds.js';
import { CATALOG, buyUpgrade, priceOf, level, gearId } from '../src/sim/upgrades.js';
import { actionsOf } from '../src/actions.js';
import { TILE, tileAt, los, solidAt, solidTile, waysFrom } from '../src/sim/floor.js';
import { takeOver } from '../src/sim/stations.js';
import { startSiege } from '../src/sim/siege.js';
import { B } from '../src/sim/balance.js';
import { dist, headingTo } from '../src/sim/util.js';
import { oldShip } from './helpers.js';

const DT = 1 / 60;
const DT2 = 1 / 20;
// Nothing comes by itself: no pirate waves, raids, traffic or attacks on stations.
const still = (s) => {
  s.spawn.timer = s.raidTimer = s.traffic.timer = s.siegeTimer = 1e9;
  return s;
};
// Step the game with player 0 inside, doing `cmd` (an object, or a function that gives one each step).
const run = (s, seconds, cmd = {}, dt = DT) => {
  for (let i = 0; i < Math.round(seconds / dt); i++)
    step(s, { away: { 0: typeof cmd === 'function' ? cmd() : cmd } }, dt);
};
const bump = (it, p) => ({ tx: Math.floor(p.x / TILE), ty: Math.floor(p.y / TILE) });
const floorAt = (it, p) => {
  const t = bump(it, p);
  return '.,'.includes(tileAt(it, t.tx, t.ty)) && tileAt(it, t.tx, t.ty) !== '';
};

// ---------- a wreck ----------
// Player 0 aboard a wreck of the long hull, with its guards and turrets taken away unless `keep`.
function wreck({ role = 'captain', difficulty = 1, hull = 'hull', gear = [], keep = false } = {}) {
  const s = still(createState(1));
  s.sectors[s.sector].star = false;
  Object.assign(s.ship, { x: 0, y: 0, heading: 0, vx: 0, vy: 0, throttle: 0 });
  oldShip(s);
  for (const id of gear) s.ship.mods[gearId(id, role)] = 1;
  const w = createWreck(s, 0, -620, difficulty, hull);
  addThing(s, w);
  s.ship.docked = w.id;
  w.lock = 'open';
  s.players[0].post = role;
  step(s, { system: { board: [0] } }, DT);
  const it = w.interior;
  if (!keep) {
    it.guards = [];
    it.turrets = [];
    it.keeper = undefined;
  }
  s.players[0].hp = 1e4;
  return { s, w, it, av: it.avatars[0] };
}
// A spot on the corridor along the middle of a wreck, `dx` from its middle.
const spine = (it, dx = 0) => {
  const h = it.halls[0];
  return { x: ((h.c0 + h.c1 + 1) / 2) * TILE + dx, y: ((h.r0 + h.r1 + 1) / 2) * TILE };
};
// A guard at p that looks at `look`, and only that way.
function guard(s, it, p, look, kind = 'soldier') {
  const g = newGuard(s, p, headingTo(look.x - p.x, look.y - p.y), kind);
  g.looks = [g.heading];
  it.guards.push(g);
  return g;
}
const put = (av, p) => Object.assign(av, { x: p.x, y: p.y });

// ---------- a station ----------
function game(seed = 1) {
  const s = still(createState(seed));
  oldShip(s);
  gatherForTesting(s);
  return s;
}
const post = (s) => thingsOf(s, 'station').find((st) => !st.home);
// The station turned hostile to the crew, with its guns out of the way.
function hostile(s) {
  const st = post(s);
  s.standing[st.side] = -100;
  step(s, {}, DT2);
  assert.equal(st.align, 'hostile');
  for (const g of st.guns) g.hp = 0;
  return st;
}
function board(s, st, role = 'captain') {
  Object.assign(s.ship, { docked: st.id, vx: 0, vy: 0, x: st.x, y: st.y + 120 });
  st.lock = 'open';
  s.players[0].post = role;
  assert.ok(tryBoard(s, 0), 'the player goes aboard');
  s.players[0].hp = 1e4;
  const it = st.interior;
  return { it, av: it.avatars[0] };
}
// Player 0 aboard a hostile station. With `empty`, its guards, cameras and turrets are taken away.
function base({ role = 'captain', empty = true, seed = 1 } = {}) {
  const s = game(seed);
  const st = hostile(s);
  const { it, av } = board(s, st, role);
  if (empty) {
    it.guards = [];
    it.cameras = [];
    it.turrets = [];
    it.keeper = undefined;
  }
  return { s, st, it, av };
}
// Player 0 visiting a station that trades with the crew.
function visit(role = 'captain') {
  const s = game();
  const st = post(s);
  const { it, av } = board(s, st, role);
  assert.equal(it.trade, true);
  return { s, st, it, av };
}
const alarmedAt = (it, p) => {
  const { tx, ty } = bump(it, p);
  return it.alarmed.some((d) => (d.tiles ? d.tiles.includes(ty * it.w + tx) : d.tx === tx && d.ty === ty));
};
// A spot on the floor next to an alarmed door, but not on it.
function beside(it, d) {
  for (let k = 0; k < 8; k++) {
    const p = { x: d.x + Math.cos((k * Math.PI) / 4) * 20, y: d.y + Math.sin((k * Math.PI) / 4) * 20 };
    if (floorAt(it, p) && !alarmedAt(it, p)) return p;
  }
  throw new Error('no room beside the door');
}
// Two spots `gap` apart on the floor of a corridor, in sight of each other, on no alarmed door.
function hallPair(it, gap = 50) {
  for (const h of it.halls) {
    const y = ((h.r0 + h.r1 + 1) / 2) * TILE;
    for (let x = (h.c0 + 2) * TILE; x + gap < (h.c1 - 1) * TILE; x += TILE) {
      const a = { x, y },
        b = { x: x + gap, y };
      const ok = [a, b].every((p) => floorAt(it, p) && !alarmedAt(it, p));
      if (ok && los(it, a.x, a.y, b.x, b.y)) return [a, b];
    }
  }
  throw new Error('no straight corridor');
}

// ======================================================================= wrecks: the dark, guards and light

test('R-452 R-543 one who is seen in a wreck has that guard on them, and no alarm goes', () => {
  const { s, w, it, av } = wreck();
  put(av, spine(it));
  const near = guard(s, it, spine(it, 70), av);
  const far = guard(s, it, spine(it, -320), spine(it, -400));
  run(s, 3);
  assert.equal(near.mode, 'alert', 'the guard that saw the boarder is after them');
  assert.equal(far.mode, 'idle', 'the rest of the wreck knows nothing');
  assert.equal(it.mood, null, 'there is no alarm');
  assert.equal(s.players[0].inside, w.id);
});

test('R-507 a wreck has no alarm, no cameras and no lockdown', () => {
  const { s, it, av } = wreck({ difficulty: 3, keep: true });
  assert.equal(it.cameras.length, 0);
  assert.equal(it.alarmed.length, 0);
  assert.equal(it.mood, null);
  put(av, spine(it));
  const g = guard(s, it, spine(it, 60), av);
  run(s, 2);
  assert.equal(g.mode, 'alert');
  assert.equal(it.mood, null, 'being seen sounds nothing');
});

test('R-506 in a wreck guards and turrets fight at once, and the reactor counts down from the first step in', () => {
  const { s, it, av } = wreck();
  assert.ok(Math.abs(it.timer - B.REACTOR_TIME[1]) < 0.1, 'the clock started with the first step in');
  put(av, spine(it));
  const t = newTurret(s, spine(it, 120), headingTo(-1, 0));
  it.turrets.push(t);
  const hp = s.players[0].hp;
  run(s, 2);
  assert.ok(it.timer < B.REACTOR_TIME[1] - 1.9, 'the reactor runs down');
  assert.ok(s.players[0].hp < hp, 'the turret shot the boarder without any lockdown first');
});

test('R-460 R-508 a wreck is without power and dark, with no red light', () => {
  const { it } = wreck();
  assert.equal(it.wreck, true);
  assert.equal(it.dark, true);
  assert.equal(it.beacons.length, 0, 'no turning red lights');
  assert.equal(it.mood, null, 'and nothing that would make them red');
  it.avatars[0].lamp = false;
  assert.equal(isLit(it, spine(it).x, spine(it).y), false, 'without a lamp or a flare it is dark');
});

test('R-457 R-509 in a wreck the boarders find their way by lamp and flares', () => {
  const { s, it, av } = wreck({ gear: ['flare'] });
  assert.equal(av.lamp, true, 'the lamp is lit on the way in');
  assert.equal(av.flares, B.FLARES);
  put(av, spine(it, -200));
  av.lamp = false;
  const there = spine(it, 0);
  assert.equal(isLit(it, there.x, there.y), false);
  run(s, 0.05, { flare: { x: there.x, y: there.y } });
  run(s, 1.5);
  assert.equal(isLit(it, there.x, there.y), true, 'a flare lights where it lies');
});

test('R-546 it is dark inside a wreck, and the lamp is switched on and off', () => {
  const { s, it, av } = wreck();
  const ahead = spine(it, 80);
  put(av, spine(it));
  av.heading = headingTo(1, 0);
  assert.equal(isLit(it, ahead.x, ahead.y), true);
  run(s, DT, { lampPressed: true });
  assert.equal(av.lamp, false);
  assert.equal(isLit(it, ahead.x, ahead.y), false);
  run(s, DT, { lampPressed: true });
  assert.equal(av.lamp, true);
});

test('R-459 a flare bounces off the walls and burns for 30 seconds', () => {
  const { it } = wreck();
  // A spot in the corridor with wall straight above it.
  const h = it.halls[0];
  let p = null;
  for (let tx = h.c0 + 4; tx < h.c1 - 4 && !p; tx++)
    if (tileAt(it, tx, h.r0) === '#' && tileAt(it, tx, h.r0 - 1) !== '.') p = { x: (tx + 0.5) * TILE, y: spine(it).y };
  const f = { x: p.x, y: p.y, dx: 0, dy: -1, left: B.FLARE_RANGE, burn: B.FLARE_BURN, seen: [] };
  it.flares = [f];
  let bounced = 0;
  for (let t = 0; t < 1; t += DT) {
    const dy = f.dy;
    stepFlares(it, DT);
    if (f.dy !== dy) bounced++;
  }
  assert.ok(bounced > 0, 'it came back off the wall');
  assert.ok(f.left < B.FLARE_RANGE / 2, 'and lost way with it');
  assert.ok(!solidAt(it, f.x, f.y), 'and lies on the floor');
  for (let t = 1; t < B.FLARE_BURN - 0.2; t += 0.1) stepFlares(it, 0.1);
  assert.equal(it.flares.length, 1, 'still burning just before 30 seconds');
  for (let t = 0; t < 0.4; t += 0.1) stepFlares(it, 0.1);
  assert.equal(it.flares.length, 0, 'burnt out after 30');
  assert.equal(B.FLARE_BURN, 30);
});

test('R-544 flares cost 60, three come along on each boarding, and one lights about a room for 30 seconds', () => {
  assert.equal(CATALOG[gearId('flare', 'captain')].price, 60);
  const { s, it, av } = wreck({ gear: ['flare'] });
  assert.equal(av.flares, 3);
  put(av, spine(it));
  av.lamp = false;
  const at = spine(it, 60);
  run(s, DT, { flare: at });
  assert.equal(av.flares, 2, 'one is thrown');
  run(s, 1);
  const f = it.flares[0];
  // About a room: a spot seven tiles off is lit.
  const off = { x: f.x - 7 * TILE, y: f.y };
  assert.ok(los(it, f.x, f.y, off.x, off.y));
  assert.equal(isLit(it, off.x, off.y), true);
  run(s, B.FLARE_BURN - 1, {}, 0.1);
  assert.equal(it.flares.length, 0);
  assert.equal(isLit(it, off.x, off.y), false);
});

// A spot in a room straight above the corridor, behind its wall, and the spot below it in the corridor.
function behindWall(it) {
  const y = spine(it).y;
  for (let tx = it.halls[0].c0 + 4; tx < it.halls[0].c1 - 4; tx++) {
    const room = { x: (tx + 0.5) * TILE, y: y - 4 * TILE };
    const hall = { x: room.x, y };
    if (floorAt(it, room) && !los(it, hall.x, hall.y, room.x, room.y)) return { room, hall };
  }
  throw new Error('no wall');
}

test('R-545 walls stop the light of a lamp and of a flare', () => {
  const { it, av } = wreck();
  const { room, hall } = behindWall(it);
  assert.ok(dist(room.x, room.y, hall.x, hall.y) < B.FLARE_LIGHT);
  it.flares = [{ x: hall.x, y: hall.y, dx: 0, dy: 0, left: 0, burn: 20, seen: [] }];
  assert.equal(isLit(it, hall.x + 30, hall.y), true, 'the flare lights the corridor');
  assert.equal(isLit(it, room.x, room.y), false, 'but not the room behind the wall');
  it.flares = [];
  put(av, { x: hall.x, y: hall.y });
  av.lamp = true;
  av.heading = headingTo(room.x - hall.x, room.y - hall.y);
  assert.equal(isLit(it, room.x, room.y), false, 'nor does the lamp');
});

test('R-467 what a guard sees by is flares and the boarders’ lamps', () => {
  const { s, it, av } = wreck();
  put(av, spine(it));
  av.lamp = false;
  const g = guard(s, it, spine(it, 110), av);
  assert.equal(inSight(it, g, av), false, 'in the dark the guard does not see that far');
  av.lamp = true;
  assert.equal(inSight(it, g, av), true, 'a lit lamp is seen');
  av.lamp = false;
  it.flares = [{ x: av.x - 20, y: av.y, dx: 0, dy: 0, left: 0, burn: 20, seen: [] }];
  assert.equal(inSight(it, g, av), true, 'so is one who stands by a flare');
});

test('R-453 a guard that sees a light and nobody goes to look, so a flare can lead it away', () => {
  const { s, it, av } = wreck({ gear: ['flare'] });
  put(av, spine(it, -250));
  av.lamp = false;
  const g = guard(s, it, spine(it, 120), spine(it, 0));
  const start = { x: g.x, y: g.y };
  it.flares = [{ x: spine(it).x, y: spine(it).y, dx: 0, dy: 0, left: 0, burn: 25, seen: [] }];
  run(s, 0.2);
  assert.ok(g.curious, 'it has seen the light');
  assert.equal(g.mode, 'idle', 'and nobody');
  run(s, 3);
  assert.ok(dist(g.x, g.y, start.x, start.y) > 40, 'it walks over to it');
  assert.ok(dist(g.x, g.y, spine(it).x, spine(it).y) < dist(start.x, start.y, spine(it).x, spine(it).y));
});

// ======================================================================= guards
test('R-464 R-517 every guard has a round of its own between set spots, the same for the whole visit', () => {
  const { s, it, av } = wreck();
  put(av, { x: it.entry.x, y: it.entry.y });
  av.lamp = false;
  for (const dx of [-150, 150]) guard(s, it, spine(it, dx), spine(it, dx + 10));
  planRounds(s, it, 1);
  const rounds = JSON.stringify(it.guards.map((g) => g.route));
  assert.ok(it.guards.every((g) => g.route.length >= 2));
  // The guards walk them, and come by each spot.
  const near = it.guards.map((g) => g.route.map(() => Infinity));
  for (let t = 0; t < 40; t += DT2) {
    step(s, { away: { 0: {} } }, DT2);
    it.guards.forEach((g, i) =>
      g.route.forEach((p, k) => (near[i][k] = Math.min(near[i][k], dist(g.x, g.y, p.x, p.y)))),
    );
  }
  assert.equal(JSON.stringify(it.guards.map((g) => g.route)), rounds, 'the rounds never change');
  for (const n of near) assert.ok(Math.max(...n) < 12, `each spot of a round is walked to: ${n}`);
});

test('R-466 R-538 a guard that has noticed nobody sees ahead, and walks a round or stands at a post', () => {
  const { s, it, av } = wreck();
  put(av, spine(it));
  const ahead = guard(s, it, spine(it, -100), av);
  const behind = guard(s, it, spine(it, 100), spine(it, 200));
  assert.equal(inSight(it, ahead, av), true);
  assert.equal(inSight(it, behind, av), false, 'nothing behind it');
  const b = base({ empty: false });
  const walks = b.it.guards.filter((g) => g.route.length >= 2);
  const posts = b.it.guards.filter((g) => !g.route.length);
  assert.ok(walks.length > 0 && posts.length > 0, 'both kinds on a base');
  for (const g of posts) assert.equal(g.looks.length, 3, 'one at a post has the ways it looks');
});

test('R-518 a guard at a post only turns the way it looks, and one on a round stops at its spots', () => {
  const { s, it, av } = wreck();
  put(av, { x: it.entry.x, y: it.entry.y });
  av.lamp = false;
  const g = guard(s, it, spine(it, 150), spine(it, 200));
  g.looks = [0, 2, 4];
  const heads = new Set();
  for (let t = 0; t < 8; t += DT2) {
    step(s, { away: { 0: {} } }, DT2);
    heads.add(
      g.looks.indexOf(
        g.looks.find((l) => Math.abs(Math.atan2(Math.sin(l - g.heading), Math.cos(l - g.heading))) < 0.05),
      ),
    );
  }
  assert.ok(dist(g.x, g.y, spine(it, 150).x, spine(it, 150).y) < 1, 'it stays at its post');
  assert.ok(
    [0, 1, 2].every((k) => heads.has(k)),
    'and looks each of its ways in turn',
  );
  const w = guard(s, it, spine(it, -150), spine(it, -200));
  planRounds(s, it, 1);
  let stopped = 0;
  for (let t = 0; t < 30; t += DT2) {
    step(s, { away: { 0: {} } }, DT2);
    if (w.pause > 0 && w.pause < 1e8) stopped = Math.max(stopped, w.pause);
  }
  assert.ok(stopped > B.GUARD_PAUSE - 0.2, 'a guard on a round stands a while at a spot');
});

test('R-513 a wall hides a boarder from a guard', () => {
  const { s, it, av } = wreck();
  const { room, hall } = behindWall(it);
  put(av, room);
  av.lamp = true;
  const g = guard(s, it, hall, room);
  assert.ok(dist(g.x, g.y, av.x, av.y) < B.GUARD_SIGHT);
  assert.equal(isLit(it, av.x, av.y), true, 'in the light of the lamp');
  assert.equal(inSight(it, g, av), false);
  put(av, { x: hall.x + 40, y: hall.y });
  g.heading = headingTo(1, 0);
  assert.equal(inSight(it, g, av), true);
});

test('R-514 being seen takes about a second while a meter fills, and it empties when out of sight', () => {
  const { s, it, av } = wreck();
  put(av, spine(it));
  const g = guard(s, it, spine(it, 160), av);
  run(s, 0.5);
  assert.ok(av.spotted > 0.2 && av.spotted < 1, `filling: ${av.spotted}`);
  assert.equal(g.mode, 'idle');
  // Out of sight before it is full: the meter runs down again and nobody comes.
  put(av, { x: it.entry.x, y: it.entry.y });
  run(s, 1);
  assert.equal(av.spotted, 0);
  assert.equal(g.mode, 'idle');
  put(av, spine(it));
  let t = 0;
  while (g.mode !== 'alert' && t < 3) {
    run(s, DT);
    t += DT;
  }
  assert.ok(t > 0.7 && t < 1.3, `seen after ${t.toFixed(2)} s`);
});

test('R-515 being found out is no failure: then there is a fight', () => {
  const { s, w, it, av } = wreck();
  put(av, spine(it));
  const g = guard(s, it, spine(it, 80), av);
  let shots = 0;
  for (let t = 0; t < 6; t += DT) {
    step(s, { away: { 0: {} } }, DT);
    shots += it.bolts.filter((b) => b.owner === 'enemy' && b.ttl > 1.38).length;
  }
  assert.equal(g.mode, 'alert');
  assert.equal(s.players[0].inside, w.id, 'the boarder is still inside');
  assert.equal(s.over, false);
  assert.ok(shots > 0, 'and is shot at');
  // And can fight back.
  run(s, 3, { aim: { x: g.x, y: g.y }, fire: true });
  assert.ok(!it.guards.includes(g) || g.hp < GUARD_KINDS.soldier.hp * B.GUARD_HP);
});

test('R-519 a guard keeps to its round until something a player does, like a shot, changes it', () => {
  const { s, it, av } = wreck();
  put(av, { x: it.entry.x, y: it.entry.y });
  av.lamp = false;
  guard(s, it, spine(it, 150), spine(it, 200));
  guard(s, it, spine(it, -150), spine(it, -200));
  planRounds(s, it, 1);
  const rounds = JSON.stringify(it.guards.map((g) => g.route));
  for (let t = 0; t < 30; t += DT2) {
    step(s, { away: { 0: {} } }, DT2);
    assert.ok(it.guards.every((g) => g.mode === 'idle' && !g.curious));
  }
  assert.equal(JSON.stringify(it.guards.map((g) => g.route)), rounds);
  run(s, DT, { aim: { x: av.x, y: av.y - 50 }, fire: true });
  assert.ok(
    it.guards.some((g) => g.mode === 'alert'),
    'a shot draws them off their round',
  );
});

test('R-520 a guard that looked and found nobody goes back to its round', () => {
  const { s, it, av } = wreck();
  put(av, spine(it, -260));
  av.lamp = false;
  const g = guard(s, it, spine(it, 120), spine(it, 0));
  planRounds(s, it, 1);
  g.heading = headingTo(-1, 0);
  it.flares = [{ x: spine(it).x, y: spine(it).y, dx: 0, dy: 0, left: 0, burn: 25, seen: [] }];
  run(s, 0.1);
  assert.ok(g.curious);
  let back = false;
  for (let t = 0; t < 20 && !back; t += DT2) {
    step(s, { away: { 0: {} } }, DT2);
    back = !g.curious;
  }
  assert.ok(back, 'it is done looking');
  assert.equal(g.mode, 'idle');
  const leg = g.leg;
  run(s, 15, {}, DT2);
  assert.ok(g.leg !== leg || g.pause > 0, 'and walks its round again');
});

test('R-516 a guard that wakes by itself and sees nobody goes back to its round, and no alarm goes', () => {
  const { s, it, av } = base();
  const [a, b] = hallPair(it, 60);
  const g = guard(s, it, a, { x: a.x - 50, y: a.y });
  // Put to sleep with a dart from behind.
  av.darts = B.TRANQ_DARTS;
  put(av, b);
  run(s, DT, { swap: true });
  run(s, 0.5, { aim: a, fire: true });
  assert.ok(g.sleep > 0);
  // The boarder is gone when it wakes.
  put(av, { x: it.entry.x, y: it.entry.y });
  av.lamp = false;
  run(s, B.TRANQ_SLEEP + 1, {}, DT2);
  assert.equal(g.sleep <= 0, true);
  assert.equal(g.mode, 'idle');
  assert.equal(it.mood, 'lockdown');
});

test('R-541 a guard put to sleep wakes after 30 seconds, and one taken down is out for the rest of the boarding', () => {
  const { s, it, av } = wreck({ gear: ['tranq'] });
  put(av, spine(it));
  const a = guard(s, it, spine(it, 50), spine(it, 100));
  run(s, DT, { swap: true });
  assert.equal(av.weapon, 'tranq');
  run(s, 0.5, { aim: { x: a.x, y: a.y }, fire: true });
  assert.ok(a.sleep > B.TRANQ_SLEEP - 1, 'asleep');
  assert.equal(B.TRANQ_SLEEP, 30);
  run(s, B.TRANQ_SLEEP - 1.5, {}, DT2);
  assert.ok(a.sleep > 0, 'still asleep before 30 seconds');
  run(s, 1.5, {}, DT2);
  assert.ok(a.sleep <= 0, 'awake after 30');
  // Another one, taken down while it sleeps.
  const b = guard(s, it, spine(it, -40), spine(it, -100));
  b.sleep = 10;
  put(av, spine(it, -30));
  run(s, DT, { usePressed: true });
  assert.equal(b.down, true);
  run(s, 40, {}, DT2);
  assert.equal(b.down, true);
  assert.equal(b.mode, 'idle', 'it never wakes');
});

test('R-542 a guard that finds one that sleeps sounds the alarm', () => {
  const { s, it, av } = base();
  const [a, b] = hallPair(it, 40);
  const finder = guard(s, it, a, b);
  const sleeper = guard(s, it, b, { x: b.x + 50, y: b.y });
  sleeper.sleep = 20;
  // The boarder is out of the way.
  put(av, { x: it.entry.x, y: it.entry.y });
  av.lamp = false;
  run(s, 0.5, {}, DT2);
  assert.equal(finder.mode, 'alert');
  assert.equal(it.mood, 'alarm');
});

test('R-555 the guards are watchmen, soldiers, technicians, drones and heavies, by place and danger', () => {
  assert.deepEqual(Object.keys(GUARD_KINDS).sort(), ['drone', 'heavy', 'soldier', 'tech', 'watchman']);
  const s = createState(1);
  const met = (where, danger) => {
    const seen = new Set();
    for (let i = 0; i < 200; i++) seen.add(guardKind(s, where, danger));
    return [...seen].sort();
  };
  assert.deepEqual(met('wreck', 0), ['soldier'], 'an easy wreck has plain guards');
  assert.deepEqual(met('wreck', 5), ['drone', 'heavy', 'soldier']);
  assert.deepEqual(met('other', 0), ['soldier', 'watchman']);
  assert.deepEqual(met('other', 5), ['heavy', 'soldier', 'tech', 'watchman']);
  assert.ok(!KINDS_AT.wreck.includes('watchman') && !KINDS_AT.pirate.includes('tech'));
});

test('R-556 a drone cannot be put to sleep or taken down, and a technician switches a knocked-out turret back on', () => {
  const { s, it, av } = wreck({ gear: ['tranq'] });
  put(av, spine(it));
  const d = guard(s, it, spine(it, 50), spine(it, 100), 'drone');
  run(s, DT, { swap: true });
  run(s, 0.4, { aim: { x: d.x, y: d.y }, fire: true });
  assert.equal(d.sleep, 0, 'a dart does nothing to a drone');
  // Nor can it be taken down, since it never sleeps.
  put(av, spine(it, 40));
  run(s, DT, { usePressed: true });
  assert.equal(d.down, false);
  // A technician on a base mends a turret that a grenade has put out.
  const b = base();
  const [p, q] = hallPair(b.it, 60);
  const t = newTurret(b.s, q, headingTo(1, 0));
  t.out = 15;
  b.it.turrets.push(t);
  const tech = guard(b.s, b.it, p, { x: p.x - 50, y: p.y }, 'tech');
  b.av.lamp = false;
  put(b.av, { x: b.it.entry.x, y: b.it.entry.y });
  run(b.s, B.TECH_MEND + 3, {}, DT2);
  assert.equal(t.out, 0);
  assert.ok(
    b.s.events.some((e) => e.type === 'turretMended'),
    `by the technician ${tech.kind}`,
  );
});

test('R-557 guards fight from cover, and guards nearby hear the shots and come to help', () => {
  const { s, it, av } = wreck();
  put(av, spine(it));
  const shooter = guard(s, it, spine(it, 100), av);
  const helper = guard(s, it, spine(it, 200), spine(it, 300));
  let cover = false;
  for (let t = 0; t < 6; t += DT) {
    step(s, { away: { 0: {} } }, DT);
    if (shooter.cover) cover = true;
  }
  assert.equal(GUARD_KINDS.soldier.cover, true);
  assert.ok(cover, 'the guard looks for cover to fight from');
  assert.equal(helper.mode, 'alert', 'the one nearby heard the shots');
});

// ======================================================================= turrets and cameras
test('R-468 a turret inside watches a narrow cone, and once awake follows within a wider arc', () => {
  const { s, it, av } = wreck();
  const t = newTurret(s, spine(it, 120), headingTo(-1, 0));
  it.turrets.push(t);
  // A boarder off to the side of where it points, inside the wide arc but outside the narrow cone.
  const side = { x: t.x - 25, y: t.y - 25 * Math.tan(0.6) };
  if (!los(it, t.x, t.y, side.x, side.y)) side.y = t.y + 25 * Math.tan(0.6);
  assert.ok(los(it, t.x, t.y, side.x, side.y));
  put(av, side);
  assert.ok(0.6 > B.TURRET_FOV && 0.6 < B.TURRET_ARC);
  run(s, 1);
  assert.equal(t.hot, 0, 'not seen from the side');
  put(av, spine(it, 0));
  run(s, 0.3);
  assert.ok(t.hot > 0, 'seen in the cone');
  put(av, side);
  run(s, 0.3);
  assert.ok(t.hot > B.TURRET_HOLD - 0.05, 'followed out to the side');
});

test('R-469 R-551 a station’s turret cannot be destroyed, but a grenade knocks it out for 20 seconds', () => {
  const { s, it, av } = base();
  const [a, b] = hallPair(it, 90);
  put(av, a);
  const t = newTurret(s, b, headingTo(1, 0));
  it.turrets.push(t);
  run(s, 2, { aim: { x: t.x, y: t.y }, fire: true });
  assert.equal(t.hp, B.TURRET_HP, 'shots do nothing to it');
  assert.ok(it.turrets.includes(t));
  run(s, 0.05, { grenade: { x: t.x, y: t.y } });
  run(s, 1.2);
  assert.ok(t.out > B.TURRET_OUT - 1.5, 'knocked out');
  assert.equal(B.TURRET_OUT, 20);
  assert.ok(it.turrets.includes(t));
});

test('R-470 R-551 a turret in a wreck can be shot to pieces', () => {
  const { s, it, av } = wreck();
  put(av, spine(it));
  const t = newTurret(s, spine(it, 90), headingTo(1, 0));
  it.turrets.push(t);
  run(s, 6, { aim: { x: t.x, y: t.y }, fire: true });
  assert.ok(!it.turrets.includes(t), 'gone');
});

test('R-550 a turret inside shoots whoever walks into its cone, and on a station the alarm goes', () => {
  const { s, it, av } = base();
  const [a, b] = hallPair(it, 90);
  const t = newTurret(s, b, headingTo(a.x - b.x, a.y - b.y));
  it.turrets.push(t);
  put(av, a);
  run(s, 2, {}, DT);
  assert.equal(it.mood, 'alarm');
  assert.ok(s.players[0].hp < 1e4, 'shot at');
});

test('R-471 R-522 cameras sweep back and forth, and give the crew away without hurting anyone', () => {
  const { s, it, av } = base({ empty: false });
  it.guards = [];
  it.turrets = [];
  const c = it.cameras[0];
  const ways = [];
  for (let t = 0; t < 12; t += 0.25) {
    s.time = t;
    ways.push(cameraWay(s, c) - c.rest);
  }
  assert.ok(Math.max(...ways) > 0.8 * B.CAMERA_SWEEP && Math.min(...ways) < -0.8 * B.CAMERA_SWEEP);
  // Stand in front of it until it has seen enough.
  const f = { x: Math.sin(c.rest), y: -Math.cos(c.rest) };
  put(av, { x: c.x + f.x * 40, y: c.y + f.y * 40 });
  for (let i = 0; i < 200 && it.mood !== 'alarm'; i++) {
    c.phase = -s.time * B.CAMERA_SPEED;
    step(s, { away: { 0: {} } }, DT);
  }
  assert.equal(it.mood, 'alarm', 'it gave the boarder away');
  assert.equal(s.players[0].hp, 1e4, 'and hurt nobody');
  assert.equal(it.bolts.length, 0);
});

// A hostile station with only one camera, and the boarder in front of it with the lamp off.
function underCamera() {
  const b = base({ empty: false });
  b.it.guards = [];
  b.it.turrets = [];
  const c = b.it.cameras[0];
  b.it.cameras = [c];
  // The camera holds still, looking where it rests.
  c.phase = -b.s.time * B.CAMERA_SPEED;
  const f = { x: Math.sin(c.rest), y: -Math.cos(c.rest) };
  put(b.av, { x: c.x + f.x * 45, y: c.y + f.y * 45 });
  b.av.lamp = false;
  return { ...b, c };
}

test('R-548 a camera of a hostile station sees one after about a second, also in the dark, and cannot be destroyed', () => {
  const { s, it, c } = underCamera();
  assert.equal(it.dark, true);
  let t = 0;
  while (it.mood !== 'alarm' && t < 3) {
    c.phase = -s.time * B.CAMERA_SPEED;
    step(s, { away: { 0: {} } }, DT);
    t += DT;
  }
  assert.ok(t > 0.8 && t < 1.3, `seen after ${t.toFixed(2)} s`);
  run(s, 2, { aim: { x: c.x, y: c.y }, fire: true });
  assert.ok(it.cameras.includes(c), 'shots do not destroy it');
});

test('R-523 R-549 cameras are switched off from the mainframe', () => {
  const { s, it, av, c } = underCamera();
  put(av, { x: it.entry.x, y: it.entry.y });
  // The Engineer reads the plan and takes control at the mainframe.
  s.players[0].post = null;
  av.role = 'engineer';
  put(av, it.mainframe);
  const order = (o) => step(s, { away: { 0: {} }, mainframe: [{ player: 0, ...o }] }, DT2);
  order({ action: 'hack', level: 0 });
  run(s, B.HACK_TIME[0] / B.ROLE_HACK + 0.3, {}, DT2);
  order({ action: 'hack', level: 1 });
  run(s, B.HACK_TIME[1] / B.ROLE_HACK + 0.3, {}, DT2);
  assert.ok(it.blackout > 0, 'the cameras are off');
  assert.equal(it.mood, 'lockdown');
  const f = { x: Math.sin(c.rest), y: -Math.cos(c.rest) };
  put(av, { x: c.x + f.x * 45, y: c.y + f.y * 45 });
  for (let i = 0; i < 120; i++) {
    c.phase = -s.time * B.CAMERA_SPEED;
    step(s, { away: { 0: {} } }, DT);
  }
  assert.equal(it.mood, 'lockdown', 'a camera that is off sees nothing');
});

test('R-472 R-552 the crew’s own turret can only be set down in a fight, and is gone a little after it', () => {
  const { s, it, av } = wreck({ gear: ['sentry'] });
  put(av, spine(it));
  run(s, DT, { deploy: true });
  assert.equal(it.sentries.length, 0, 'no fight, no turret');
  assert.ok(s.events.some((e) => e.type === 'sentryNoFight') || av.sentries === 1);
  const g = guard(s, it, spine(it, 100), av);
  g.mode = 'alert';
  g.seen = { x: av.x, y: av.y };
  run(s, DT, { deploy: true });
  assert.equal(it.sentries.length, 1, 'set down in a fight');
  // The fight ends.
  it.guards = [];
  run(s, B.SENTRY_LINGER - 1);
  assert.equal(it.sentries.length, 1);
  run(s, 1.5);
  assert.equal(it.sentries.length, 0, 'gone some seconds after');
});

// ======================================================================= roles inside
test('R-473 a boarder’s role is the post they left, and some things only one post can do', () => {
  for (const role of ['captain', 'gunner', 'engineer']) {
    const { s, it, av } = wreck({ role });
    assert.equal(av.role, role);
    const t = newTurret(s, spine(it, 10), 0);
    t.turned = 0;
    it.turrets.push(t);
    put(av, spine(it));
    run(s, B.TURRET_TURN_TIME + 0.2, { use: true });
    assert.equal(t.turned > 0, role === 'engineer', `${role} turning a turret`);
  }
});

test('R-474 the Gunner hits harder with the rifle when boarding', () => {
  const dmg = (role) => {
    const { s, it, av } = wreck({ role });
    put(av, spine(it));
    run(s, DT, { aim: spine(it, 100), fire: true });
    return it.bolts.find((b) => b.owner === 'crew').dmg;
  };
  assert.ok(dmg('gunner') > dmg('captain'));
  assert.equal(dmg('gunner'), dmg('engineer') * B.ROLE_RIFLE);
});

// How long it takes a boarder of a role to open the vault door by holding the use key, and whether it is heard.
function cutDoor(role) {
  const { s, it, av } = wreck({ role });
  const door = it.rooms[it.vault].door;
  put(av, { x: door.x, y: door.y + (it.entry.y > door.y ? 12 : -12) });
  // A guard out of sight round a corner that would hear the door give way.
  const g = guard(s, it, spine(it, 300), spine(it, 400));
  g.x = door.x + 200;
  let t = 0;
  while (!it.doorOpen && t < 10) {
    step(s, { away: { 0: { use: true } } }, DT);
    t += DT;
  }
  return { t, heard: g.mode === 'alert', it };
}

test('R-476 R-526 the Engineer is quiet and one and a half times as quick with locks and taking over', () => {
  const eng = cutDoor('engineer');
  const cap = cutDoor('captain');
  assert.ok(Math.abs(cap.t / eng.t - B.ROLE_HACK) < 0.05, `${cap.t} against ${eng.t}`);
  assert.equal(B.ROLE_HACK, 1.5);
  assert.equal(eng.heard, false, 'and nobody hears the Engineer');
  // At the mainframe too.
  const work = (role) => {
    const { s, it, av } = base({ role });
    put(av, it.mainframe);
    step(s, { away: { 0: {} }, mainframe: [{ player: 0, action: 'hack', level: 0 }] }, DT2);
    run(s, 2, {}, DT2);
    return it.work[0];
  };
  assert.ok(Math.abs(work('engineer') / work('captain') - B.ROLE_HACK) < 0.05);
});

test('R-480 R-528 anyone can cut the vault lock, but the guards hear it unless it is the Engineer', () => {
  for (const role of ['captain', 'gunner']) {
    const r = cutDoor(role);
    assert.equal(r.it.doorOpen, true, `${role} gets the door open`);
    assert.equal(r.heard, true, `${role} is heard`);
  }
  assert.equal(cutDoor('engineer').heard, false);
});

test('R-606 the vault door of a wreck opens by holding the use key next to it, with no break-in game of its own', () => {
  const r = cutDoor('captain');
  assert.equal(r.it.doorOpen, true);
  assert.ok(Math.abs(r.t - B.DOOR_CUT_TIME) < 0.1);
  assert.ok(!r.it.tiles.includes('L'), 'the door is out of the way');
});

test('R-527 the vault door: the Engineer goes round the lock, and the Gunner blows it, which is heard', () => {
  const { s, it, av } = wreck({ role: 'gunner' });
  s.ship.mods.charge = 1;
  // The charge comes in with the Gunner on the next boarding: put it in their hands.
  av.charges = 1;
  const door = it.rooms[it.vault].door;
  put(av, { x: door.x, y: door.y + (it.entry.y > door.y ? 14 : -14) });
  const g = guard(s, it, spine(it, 300), spine(it, 400));
  g.x = door.x + 200;
  run(s, DT, { charge: true });
  assert.equal(it.doorOpen, true, 'at once');
  assert.equal(g.mode, 'alert', 'and everyone heard it');
  assert.equal(cutDoor('engineer').heard, false, 'the Engineer’s way is quiet');
});

test('R-482 R-529 the breaching charge is the Gunner’s, costs 50, one at a time, and is used up', () => {
  const s = still(createState(1));
  assert.equal(CATALOG.charge.role, 'gunner');
  assert.equal(priceOf(s.ship, 'charge'), 50);
  s.purses.gunner = 1000;
  assert.ok(buyUpgrade(s, 'charge', 1, 'gunner'));
  assert.equal(buyUpgrade(s, 'charge', 1, 'gunner'), false, 'the ship carries one at a time');
  assert.equal(level(s.ship, 'charge'), 1);
  // Used on a vault door, it is gone.
  const w = wreck({ role: 'gunner' });
  w.s.ship.mods.charge = 1;
  w.s.ship.owned.charge = 1;
  w.av.charges = 1;
  const door = w.it.rooms[w.it.vault].door;
  put(w.av, { x: door.x, y: door.y + (w.it.entry.y > door.y ? 14 : -14) });
  run(w.s, DT, { charge: true });
  assert.equal(level(w.s.ship, 'charge'), 0);
  assert.equal(w.av.charges, 0);
});

test('R-483 R-530 only the one who left the Gunner’s post takes the charge in, and the others see its button off', () => {
  for (const role of ['captain', 'gunner', 'engineer']) {
    const s = still(createState(1));
    s.sectors[s.sector].star = false;
    oldShip(s);
    s.ship.mods.charge = 1;
    const w = createWreck(s, 0, -620, 1, 'hull');
    addThing(s, w);
    Object.assign(s.ship, { docked: w.id, x: 0, y: 0, vx: 0, vy: 0 });
    w.lock = 'open';
    s.players[0].post = role;
    step(s, { system: { board: [0] } }, DT);
    const it = w.interior;
    const av = it.avatars[0];
    assert.equal(av.charges, role === 'gunner' ? 1 : 0, role);
    const door = it.rooms[it.vault].door;
    put(av, { x: door.x, y: door.y + (it.entry.y > door.y ? 12 : -12) });
    const blow = actionsOf({ state: s, me: s.players[0] }, 'away').find((a) => a.name === 'blow');
    assert.ok(blow, `${role} sees the button`);
    assert.equal(blow.off, role !== 'gunner', `${role}: off for all but the Gunner`);
  }
});

test('R-562 grenades are free, three on each boarding', () => {
  assert.ok(!Object.keys(CATALOG).some((id) => id.startsWith('grenade')), 'nothing to buy');
  const { av } = wreck();
  assert.equal(av.grenades, 3);
});

test('R-540 the tranq gun costs 120 and gives six darts a boarding, and the weapon is swapped', () => {
  assert.equal(CATALOG[gearId('tranq', 'captain')].price, 120);
  const { s, it, av } = wreck({ gear: ['tranq'] });
  assert.equal(av.darts, 6);
  put(av, spine(it));
  run(s, DT, { swap: true });
  assert.equal(av.weapon, 'tranq');
  run(s, DT, { aim: spine(it, 100), fire: true });
  assert.equal(av.darts, 5);
  run(s, 1);
  run(s, DT, { swap: true });
  assert.equal(av.weapon, 'rifle');
  const none = wreck();
  assert.equal(none.av.darts, 0, 'none without the gun');
});

test('R-539 shots and grenades are heard by the guards', () => {
  for (const what of ['fire', 'grenade']) {
    const { s, it, av } = wreck();
    put(av, spine(it));
    // A guard round the corner, in a room, that cannot see the boarder.
    const { room } = behindWall(it);
    const g = guard(s, it, room, { x: room.x, y: room.y - 50 });
    assert.ok(dist(g.x, g.y, av.x, av.y) < B.SHOT_HEARD);
    const cmd = what === 'fire' ? { aim: spine(it, -100), fire: true } : { grenade: spine(it, -100) };
    run(s, DT, cmd);
    run(s, 1);
    assert.equal(g.mode, 'alert', `${what} is heard`);
  }
});

test('R-478 R-531 the Engineer steadies a wreck’s reactor by holding the use key for three seconds: a minute more, once', () => {
  const { s, it, av } = wreck({ role: 'engineer' });
  assert.ok(it.reactor);
  put(av, it.reactor);
  const before = it.timer;
  run(s, B.STEADY_TIME - 0.2, { use: true });
  assert.equal(it.reactor.steadied, false, 'not yet');
  run(s, 0.3, { use: true });
  assert.equal(it.reactor.steadied, true);
  assert.ok(Math.abs(it.timer - (before - B.STEADY_TIME - 0.1 + 60)) < 0.2, `timer ${it.timer}`);
  const after = it.timer;
  run(s, 4, { use: true });
  assert.ok(it.timer < after, 'only once');
  // Nobody else can.
  const c = wreck({ role: 'captain' });
  put(c.av, c.it.reactor);
  run(c.s, 4, { use: true });
  assert.equal(c.it.reactor.steadied, false);
});

test('R-477 the Engineer can turn turrets and switch off alarmed doors', () => {
  const b = base({ role: 'engineer' });
  const d = b.it.alarmed[0];
  put(b.av, beside(b.it, d));
  run(b.s, B.DISARM_TIME + 0.2, { use: true });
  assert.equal(d.off, true);
  const { s, it, av } = wreck({ role: 'engineer' });
  const t = newTurret(s, spine(it, 10), 0);
  it.turrets.push(t);
  put(av, spine(it));
  run(s, B.TURRET_TURN_TIME + 0.2, { use: true });
  assert.ok(t.turned > 0);
});

test('R-553 the Engineer turns a turret by holding the use key for two and a half seconds, and it shoots the guards for 15', () => {
  const { s, it, av } = wreck({ role: 'engineer' });
  const t = newTurret(s, spine(it, 10), headingTo(1, 0));
  it.turrets.push(t);
  put(av, spine(it));
  run(s, B.TURRET_TURN_TIME - 0.2, { use: true });
  assert.equal(t.turned, 0, 'not yet');
  run(s, 0.3, { use: true });
  assert.ok(t.turned > B.TURRET_TURNED - 0.2);
  assert.equal(B.TURRET_TURNED, 15);
  const g = guard(s, it, spine(it, 150), spine(it, 250));
  g.hp = 1e4;
  run(s, 2);
  assert.ok(g.hp < 1e4, 'it shoots the guard');
  run(s, B.TURRET_TURNED, {}, DT2);
  assert.ok(t.turned <= 0, 'for a while');
});

test('R-462 R-554 the Engineer switches off an alarmed door by holding the use key two and a half seconds; wrecks have none', () => {
  const { s, it, av } = base({ role: 'engineer' });
  const d = it.alarmed[0];
  put(av, beside(it, d));
  run(s, B.DISARM_TIME - 0.2, { use: true });
  assert.equal(d.off, false, 'not yet');
  run(s, 0.3, { use: true });
  assert.equal(d.off, true);
  assert.equal(B.DISARM_TIME, 2.5);
  assert.equal(it.mood, 'lockdown');
  // Walking through it now gives nobody away.
  put(av, { x: d.x, y: d.y });
  run(s, 0.1);
  assert.equal(it.mood, 'lockdown');
  assert.equal(wreck({ difficulty: 3, keep: true }).it.alarmed.length, 0);
});

test('R-627 switching off an alarmed door takes two and a half seconds on the spot, and walking off loses the work', () => {
  const { s, it, av } = base({ role: 'engineer' });
  const d = it.alarmed[0];
  const at = beside(it, d);
  put(av, at);
  run(s, 2, { use: true });
  // Stepping away from it.
  put(av, { x: it.entry.x, y: it.entry.y });
  run(s, 0.1, { use: true });
  put(av, at);
  run(s, 1, { use: true });
  assert.equal(d.off, false, 'the work was lost');
  run(s, 1.6, { use: true });
  assert.equal(d.off, true);
});

test('R-623 opening an alarmed door sounds the alarm', () => {
  const { s, it, av } = base();
  const d = it.alarmed[0];
  put(av, { x: d.x, y: d.y });
  assert.ok(alarmedAt(it, av));
  run(s, 0.1);
  assert.equal(it.mood, 'alarm');
});

test('R-629 once the alarm has gone, alarmed doors no longer matter', () => {
  const { s, it, av } = base({ role: 'engineer' });
  run(s, DT, { aim: { x: av.x + 50, y: av.y }, fire: true });
  assert.equal(it.mood, 'alarm');
  const d = it.alarmed[0];
  put(av, beside(it, d));
  assert.equal(
    actionsOf({ state: s, me: s.players[0] }, 'away').some((a) => a.name === 'disarm'),
    false,
    'nothing to switch off',
  );
  const events = s.events.length;
  put(av, { x: d.x, y: d.y });
  run(s, 0.1);
  assert.equal(it.mood, 'alarm');
  assert.ok(!s.events.slice(events).some((e) => e.type === 'foundOut'));
});

test('R-481 guards do not set off alarmed doors', () => {
  const { s, it, av } = base();
  const d = it.alarmed[0];
  const g = guard(s, it, { x: d.x, y: d.y }, { x: d.x + 30, y: d.y });
  g.route = [];
  put(av, { x: it.entry.x, y: it.entry.y });
  av.lamp = false;
  run(s, 1, {}, DT2);
  assert.ok(alarmedAt(it, g));
  assert.equal(it.mood, 'lockdown');
});

test('R-463 R-624 there is always a way to the mainframe and to the vault through no alarmed door', () => {
  for (const seed of [1, 2]) {
    const s = game(seed);
    for (const st of thingsOf(s, 'station').filter((x) => !x.home)) {
      st.align = 'hostile';
      const it = createInterior(s, st);
      assert.ok(it.alarmed.length > 0);
      const open = { ...it, tiles: it.tiles.map((c) => (c === 'L' || c === 'D' ? '.' : c)), shut: [] };
      const shut = new Set(it.alarmed.flatMap((d) => d.tiles || [d.ty * it.w + d.tx]));
      for (const a of it.airlocks) {
        const ways = waysFrom(open, Math.floor(a.x / TILE), Math.floor(a.y / TILE), (x, y) =>
          shut.has(y * it.w + x) ? Infinity : 1,
        );
        const steps = (p) => ways.steps[Math.floor(p.y / TILE) * it.w + Math.floor(p.x / TILE)];
        assert.ok(Number.isFinite(steps(it.mainframe)), `${st.name}: the mainframe`);
        assert.ok(Number.isFinite(steps(it.rooms[it.vault].mid)), `${st.name}: the vault`);
      }
    }
  }
});

// ======================================================================= how a place takes the crew
test('R-465 R-494 a hostile station is in lockdown when the crew comes in', () => {
  const { it } = base({ empty: false });
  assert.equal(it.mood, 'lockdown');
  assert.equal(it.trade, false);
});

test('R-495 R-512 the alarm goes when a guard sees a player', () => {
  const { s, it, av } = base();
  const [a, b] = hallPair(it, 60);
  put(av, a);
  const g = guard(s, it, b, a);
  run(s, 2);
  assert.equal(g.mode, 'alert');
  assert.equal(it.mood, 'alarm');
});

test('R-511 on a hostile station the whole place is for the staff: being seen anywhere gives the crew away', () => {
  const { s, it, av } = base();
  // Right inside the airlock, where a visitor of a trading station may stand.
  put(av, comeInSpot(it));
  const look = { x: av.x + it.entry.nx * 30, y: av.y + it.entry.ny * 30 };
  const g = guard(s, it, look, av);
  assert.ok(inSight(it, g, av));
  run(s, 2);
  assert.equal(it.mood, 'alarm');
});
const comeInSpot = (it) => ({ x: it.entry.x + it.entry.nx * 14, y: it.entry.y + it.entry.ny * 14 });

test('R-492 a place that is boarded is always calm, in lockdown or on alarm', () => {
  const seen = new Set();
  const v = visit();
  seen.add(v.it.mood);
  const b = base();
  seen.add(b.it.mood);
  run(b.s, DT, { aim: { x: b.av.x + 40, y: b.av.y }, fire: true });
  seen.add(b.it.mood);
  assert.deepEqual([...seen], [null, 'lockdown', 'alarm']);
});

test('R-493 R-496 a station that trades with the crew is calm, with its lights as usual', () => {
  const { it } = visit();
  assert.equal(it.mood, null);
  assert.equal(it.dark, false);
  assert.equal(isLit(it, it.entry.x, it.entry.y), true);
});

test('R-497 in lockdown it is darker than usual, with turning red lights', () => {
  const { it, av } = base();
  assert.equal(it.dark, true);
  assert.ok(it.beacons.length > 0, 'the turning lights');
  av.lamp = false;
  assert.equal(isLit(it, av.x + 60, av.y), false);
});

test('R-547 a hostile station is in lockdown, dark with red lights; found out, the alarm stays until all have left', () => {
  const { s, st, it, av } = base();
  assert.equal(it.mood, 'lockdown');
  assert.equal(it.dark, true);
  run(s, DT, { aim: { x: av.x + 40, y: av.y }, fire: true });
  assert.equal(it.mood, 'alarm');
  run(s, 20, {}, DT2);
  assert.equal(it.mood, 'alarm', 'it stays on while someone is inside');
  put(av, comeInSpot(it));
  run(s, DT, { usePressed: true });
  assert.equal(s.players[0].inside, null, 'gone');
  assert.equal(st.interior.mood, 'lockdown');
});

test('R-500 while calm the guards are peaceful and keep to their rounds', () => {
  const { s, it, av } = visit();
  assert.ok(it.guards.length > 0);
  // A guard that sees a visitor where visitors may be does nothing about it.
  const g = it.guards[0];
  put(av, comeInSpot(it));
  Object.assign(g, { x: av.x + it.entry.nx * 30, y: av.y + it.entry.ny * 30, route: [], path: [] });
  g.home = { x: g.x, y: g.y };
  g.heading = headingTo(av.x - g.x, av.y - g.y);
  g.looks = [g.heading];
  run(s, 3, {}, DT2);
  assert.ok(it.guards.every((x) => x.mode === 'idle'));
  assert.equal(it.trade, true);
  assert.equal(s.players[0].hp, 1e4);
});

test('R-501 in lockdown the guards walk their rounds and look about', () => {
  const { s, it, av } = base({ empty: false });
  it.cameras = [];
  it.turrets = [];
  av.lamp = false;
  const walkers = it.guards.filter((g) => g.route.length >= 2);
  const from = walkers.map((g) => ({ x: g.x, y: g.y }));
  run(s, 10, {}, DT2);
  assert.equal(it.mood, 'lockdown');
  assert.ok(
    walkers.some((g, i) => dist(g.x, g.y, from[i].x, from[i].y) > 30),
    'they are on the move',
  );
  assert.ok(it.guards.every((g) => g.mode === 'idle'));
});

test('R-502 on alarm the guards hunt the crew', () => {
  const { s, it, av } = base({ empty: false });
  it.cameras = [];
  it.turrets = [];
  // A guard sees the boarder.
  const [a, b] = hallPair(it, 60);
  put(av, a);
  const g = it.guards[0];
  Object.assign(g, { x: b.x, y: b.y, route: [], path: [], home: { ...b } });
  g.heading = headingTo(a.x - b.x, a.y - b.y);
  g.looks = [g.heading];
  for (let t = 0; t < 3 && it.mood !== 'alarm'; t += DT) step(s, { away: { 0: {} } }, DT);
  assert.equal(it.mood, 'alarm');
  assert.ok(it.guards.length > 2);
  assert.ok(it.guards.every((g) => g.mode === 'alert' || g.sleep > 0 || g.down));
  assert.ok(it.guards.every((g) => g.mode !== 'alert' || dist(g.seen.x, g.seen.y, av.x, av.y) < 60));
});

test('R-504 on alarm the turrets shoot and the cameras no longer matter', () => {
  const { s, it, av, c } = underCamera();
  // A shot puts the place on alarm.
  run(s, DT, { aim: { x: av.x + 30, y: av.y }, fire: true });
  assert.equal(it.mood, 'alarm');
  av.spotted = 0;
  for (let i = 0; i < 120; i++) {
    c.phase = -s.time * B.CAMERA_SPEED;
    step(s, { away: { 0: {} } }, DT);
    assert.equal(av.spotted, 0, 'the camera watches nobody now');
  }
  const [a, b] = hallPair(it, 90);
  put(av, a);
  // On alarm a turret follows the whole of its wide arc at once.
  const t = newTurret(s, b, headingTo(a.x - b.x, a.y - b.y) + 0.8);
  it.turrets.push(t);
  run(s, 2);
  assert.ok(s.players[0].hp < 1e4, 'the turret shoots');
});

test('R-505 one who is inside when a station turns hostile is not thrown out, and the place goes to alarm', () => {
  const { s, st, it, av } = visit();
  const room = it.rooms[it.staff.find((i) => it.rooms[i].mid)];
  put(av, room.mid);
  const g = it.guards[0];
  Object.assign(g, { x: av.x, y: av.y + 20, route: [], path: [], looks: [0], heading: 0 });
  g.home = { x: g.x, y: g.y };
  run(s, 2, {}, DT2);
  assert.equal(it.trade, false);
  assert.equal(it.mood, 'alarm');
  assert.equal(s.players[0].inside, st.id);
});

test('R-510 on a friendly or neutral station, being seen in the staff rooms sounds the alarm, and elsewhere not', () => {
  const { s, it, av } = visit();
  assert.ok(it.staff.length > 0);
  // In the open part, right under a guard’s eyes.
  const g = it.guards[0];
  put(av, comeInSpot(it));
  Object.assign(g, { x: av.x + it.entry.nx * 30, y: av.y + it.entry.ny * 30, route: [], path: [] });
  g.home = { x: g.x, y: g.y };
  g.heading = headingTo(av.x - g.x, av.y - g.y);
  g.looks = [g.heading];
  run(s, 2, {}, DT2);
  assert.equal(it.trade, true);
  // In a staff room.
  const room = it.rooms[it.staff[0]];
  put(av, room.mid);
  Object.assign(g, { x: av.x, y: av.y + 20, looks: [0], heading: 0 });
  g.home = { x: g.x, y: g.y };
  run(s, 2, {}, DT2);
  assert.equal(it.mood, 'alarm');
});

// ======================================================================= the plan of a wreck
test('R-486 wrecks now and then have rooms torn open to space that cannot be entered', () => {
  let torn = 0;
  for (let seed = 1; seed <= 8; seed++) {
    const s = createState(seed);
    const it = createInterior(s, createWreck(s, 0, 0, 2, 'hull'));
    const x = it.tiles.indexOf('X');
    if (x < 0) continue;
    torn++;
    assert.equal(solidTile(it, x % it.w, Math.floor(x / it.w)), true, 'no way in');
  }
  assert.ok(torn > 0 && torn < 8, `${torn} of 8`);
});

test('R-489 the airlock of a wreck is in its flank, with a corridor along its middle', () => {
  for (const hull of ['gunboat', 'hull']) {
    const s = createState(3);
    const it = createInterior(s, createWreck(s, 0, 0, 2, hull));
    const h = it.halls[0];
    const a = it.airlocks[0];
    assert.ok(h.c1 - h.c0 > it.w * 0.8, 'the corridor runs nearly the whole length');
    assert.ok(Math.abs((h.r0 + h.r1 + 1) / 2 - it.h / 2) < 1.5, 'along the middle');
    assert.ok(a.y > (h.r1 + 1) * TILE, 'the airlock is in the flank below it');
    assert.equal(a.ny, -1);
  }
});

test('R-533 a wreck always blows up when the reactor has run down, 130 to 170 seconds in, also with nobody inside', () => {
  const times = [1, 2, 3].map((d) => Math.round(wreck({ difficulty: d }).it.timer));
  assert.deepEqual(times, [170, 150, 130]);
  const { s, w, it, av } = wreck({ difficulty: 3 });
  put(av, comeInSpot(it));
  run(s, DT, { usePressed: true });
  assert.equal(s.players[0].inside, null, 'everyone has left');
  s.ship.docked = null;
  for (let t = 0; t < 128; t += 0.5) step(s, {}, 0.5);
  assert.ok(thingsOf(s, 'wreck').includes(w), 'not yet');
  for (let t = 0; t < 4; t += 0.5) step(s, {}, 0.5);
  assert.ok(!thingsOf(s, 'wreck').includes(w), 'gone');
});

test('R-535 a wreck that blows up with the ship docked throws it off with 60 damage, docking shield first', () => {
  const { s, it } = wreck();
  run(s, 5);
  assert.equal(s.ship.dockShield, B.DOCK_SHIELD);
  assert.equal(B.DOCK_SHIELD, 40);
  const shield = s.ship.shield;
  const hull = s.ship.hull;
  assert.ok(shield >= 20);
  it.timer = 0.001;
  run(s, DT);
  assert.equal(s.ship.docked, null, 'cast off');
  assert.ok(Math.hypot(s.ship.vx, s.ship.vy) > 40);
  assert.equal(s.ship.dockShield, 0);
  assert.ok(Math.abs(shield - s.ship.shield - 20) < 0.5, 'the other 20 on the shield');
  assert.equal(s.ship.hull, hull);
  assert.equal(B.WRECK_BLAST_DMG, 60);
});

test('R-536 a ship docked at an enemy gets no extra shield', () => {
  const s = game();
  const st = hostile(s);
  board(s, st);
  for (let i = 0; i < 40; i++) step(s, { away: { 0: {} } }, DT2);
  assert.equal(s.ship.dockShield, 0);
  const v = visit();
  for (let i = 0; i < 40; i++) step(v.s, { away: { 0: {} } }, DT2);
  assert.ok(v.s.ship.dockShield > 0, 'a friend gives one');
});

test('R-560 the Captain opens the boarding radar with B while docked and someone is inside, and a click marks a spot', () => {
  const s = game();
  const st = hostile(s);
  const { it } = board(s, st);
  s.players.push({ ...s.players[0], id: 1, name: 'P2', inside: null, post: 'captain', backTo: null });
  const radar = actionsOf({ state: s, me: s.players[1] }, 'captain').find((a) => a.name === 'radar');
  assert.ok(radar, 'offered');
  assert.equal(radar.code, 'KeyB');
  const at = { x: it.mainframe.x, y: it.mainframe.y };
  step(s, { away: { 0: {} }, captain: { pin: at } }, DT);
  assert.deepEqual(it.pin, at, 'a mark the boarders see');
  step(s, { away: { 0: {} }, captain: { pin: at } }, DT);
  assert.equal(it.pin, null, 'marking it again takes it away');
});

test('R-524 with the crew there during an attack, they can go in and beat the boarders', () => {
  const s = game();
  const st = post(s);
  takeOver(s, st);
  startSiege(s, st, 0, 'pirate');
  s.vessels = [];
  Object.assign(s.siege, { stage: 'boarding', t: 0, boarders: 2 });
  const { it } = board(s, st);
  step(s, { away: { 0: {} } }, DT2);
  const boarders = it.guards.filter((g) => g.boarder);
  assert.equal(boarders.length, 2);
  for (const g of boarders) g.hp = 0;
  run(s, 0.2, {}, DT2);
  assert.equal(s.siege, null, 'the attack is beaten');
  assert.equal(st.side, 'crew');
});

// ======================================================================= break-in games
// A thing of `kind` near the start, with the ship docked at it, and player 0 asking to go aboard.
function atLock(kind) {
  const s = game();
  const t = kind === 'station' ? hostile(s) : thingsOf(s, kind)[0];
  Object.assign(s.ship, { docked: t.id, vx: 0, vy: 0, x: t.x, y: t.y + 120 });
  s.players[0].post = 'captain';
  assert.equal(tryBoard(s, 0), false, 'the lock comes first');
  return { s, t, bk: t.breakin };
}
const hack = (s, t, orders) => step(s, { hack: { 0: orders.map((o) => ({ wreck: t.id, ...o })) } }, DT);

test('R-602 every kind of target has a break-in game of its own, on time', () => {
  assert.equal(THINGS.wreck.lock, 'pipes');
  assert.equal(THINGS.station.lock, 'code');
  assert.equal(THINGS.pod.lock, 'dial');
  for (const kind of ['wreck', 'station', 'pod']) {
    const { bk } = atLock(kind);
    assert.equal(bk.kind, THINGS[kind].lock);
    assert.ok(bk.time > 0 && bk.started, `${kind} has a clock`);
  }
});

test('R-604 R-605 the easiest wrecks have locks of 15 tiles and about six turns, riskier ones larger locks', () => {
  assert.equal(PIPE_GRID[1][0] * PIPE_GRID[1][1], 15);
  const sizes = [1, 2, 3].map((d) => PIPE_GRID[d][0] * PIPE_GRID[d][1]);
  assert.ok(sizes[0] < sizes[1] && sizes[1] < sizes[2]);
  const turns = [];
  for (let seed = 1; seed <= 30; seed++) {
    const bk = createBreakin(createState(seed), { kind: 'wreck', difficulty: 1 });
    assert.equal(bk.tiles.length, 15);
    turns.push(
      bk.tiles.reduce((n, t, i) => n + Math.min((bk.solution[i] - t.rot + 4) % 4, (t.rot - bk.solution[i] + 4) % 4), 0),
    );
  }
  const mean = turns.reduce((a, b) => a + b) / turns.length;
  assert.ok(mean > 4.5 && mean < 7.5, `about six: ${mean}`);
});

test('R-612 R-613 the Engineer finds the station code a digit at a time on four rings, and anyone enters it at the lock', () => {
  const { s, t, bk } = atLock('station');
  assert.equal(bk.code.length, 4);
  // Only the Engineer’s ring finds digits: whoever is at the lock enters them.
  for (let k = 0; k < 4; k++) {
    let n = 0;
    while (
      Math.abs(Math.atan2(Math.sin(bk.angle - bk.mark), Math.cos(bk.angle - bk.mark))) > bk.width / 4 &&
      n++ < 2000
    )
      step(s, {}, 1 / 240);
    step(s, { engineer: { ring: true } }, 1 / 240);
    assert.equal(bk.stage, k + 1, `digit ${k + 1} found`);
  }
  assert.equal(t.lock === 'open', false, 'found is not entered');
  hack(
    s,
    t,
    bk.code.map((digit) => ({ digit })),
  );
  assert.equal(t.lock, 'open');
});

test('R-614 the station code does not change by itself', () => {
  const { s, bk } = atLock('station');
  const code = [...bk.code];
  for (let i = 0; i < 40 / DT2 - 10; i++) step(s, {}, DT2);
  assert.deepEqual(bk.code, code);
});

test('R-607 R-608 a failed break-in on a station sends two fighters, and the lock gets a new puzzle', () => {
  const { s, t, bk } = atLock('station');
  const code = bk.code.join('');
  const before = s.vessels.filter((v) => v.kind === 'fighter').length;
  bk.time = 0.01;
  step(s, {}, DT);
  assert.equal(s.vessels.filter((v) => v.kind === 'fighter').length, before + 2);
  assert.equal(t.breakin, null);
  tryBoard(s, 0);
  assert.ok(t.breakin && t.breakin !== bk, 'a new lock');
  assert.equal(t.breakin.stage, 0);
  assert.ok(t.breakin.code.join('') !== code || t.breakin.mark !== bk.mark);
});

test('R-615 a failed lock on a wreck costs 40 seconds of reactor time', () => {
  const s = still(createState(1));
  s.sectors[s.sector].star = false;
  oldShip(s);
  const w = createWreck(s, 0, -620, 1, 'hull');
  addThing(s, w);
  Object.assign(s.ship, { docked: w.id, x: 0, y: 0, vx: 0, vy: 0 });
  tryBoard(s, 0);
  w.breakin.time = 0.01;
  step(s, {}, DT);
  assert.equal(w.lockFails, 1);
  w.lock = 'open';
  step(s, { system: { board: [0] } }, DT);
  assert.ok(Math.abs(w.interior.timer - (B.REACTOR_TIME[1] - 40)) < 0.1, `${w.interior.timer}`);
});

test('R-610 R-611 a cargo pod has no inside: once its lock is open its load comes aboard at once', () => {
  assert.ok(!THINGS.pod.inside);
  const { s, t, bk } = atLock('pod');
  const money = s.purses.captain + s.purses.gunner + s.purses.engineer;
  for (let k = 0; k < B.DIAL_STAGES; k++) {
    bk.angle = bk.mark;
    hack(s, t, [{ stop: true }]);
  }
  for (let i = 0; i < 60; i++) step(s, {}, DT);
  assert.equal(t.lock, 'open');
  assert.ok(!t.interior, 'nothing to board');
  assert.ok(s.purses.captain + s.purses.gunner + s.purses.engineer > money, 'the load is the crew’s');
  assert.equal(t.looted, true);
});

test('R-620 an emptied pod stays where it was, as a dark shell', () => {
  const { s, t, bk } = atLock('pod');
  for (let k = 0; k < B.DIAL_STAGES; k++) {
    bk.angle = bk.mark;
    hack(s, t, [{ stop: true }]);
  }
  for (let i = 0; i < 60; i++) step(s, {}, DT);
  assert.ok(thingsOf(s, 'pod').includes(t), 'still there');
  assert.equal(t.looted, true);
  assert.equal(t.alarm, 0);
});

test('R-616 R-617 a pod’s lock has three rings opened from the outside in; its needle turns one way, then the other, then back', () => {
  const { s, t, bk } = atLock('pod');
  assert.equal(B.DIAL_STAGES, 3);
  const ways = [];
  for (let k = 0; k < 3; k++) {
    const a = bk.angle;
    step(s, {}, 0.05);
    ways.push(Math.sign(Math.atan2(Math.sin(bk.angle - a), Math.cos(bk.angle - a))));
    assert.equal(dialWay(bk), ways[k]);
    assert.equal(bk.stage, k, 'the rings go in order');
    bk.angle = bk.mark;
    hack(s, t, [{ stop: true }]);
  }
  assert.deepEqual(ways, [1, -1, 1], 'clockwise, the other way, clockwise');
});

test('R-621 a pod sounds its alarm for as long as the pirates it called are about', () => {
  const { s, t, bk } = atLock('pod');
  for (let k = 0; k < B.DIAL_MISSES; k++) {
    bk.angle = bk.mark + Math.PI;
    hack(s, t, [{ stop: true }]);
  }
  assert.ok(t.alarm > 0, 'it called');
  s.vessels = [];
  s.vessels.push({ ...makePirate(s), x: t.x + 5000 });
  for (let i = 0; i < (B.POD_ALARM + 5) / DT2; i++) {
    s.spawn.timer = 1e9;
    step(s, {}, DT2);
  }
  assert.ok(t.alarm > 0, 'still sounding while there are pirates');
  s.vessels = [];
  for (let i = 0; i < 3 / DT2; i++) step(s, {}, DT2);
  assert.equal(t.alarm, 0, 'quiet when they are gone');
});
function makePirate(s) {
  return { id: s.nextId++, kind: 'fighter', side: 'pirate', hp: 1e9, hpMax: 1e9, vx: 0, vy: 0, heading: 0, x: 0, y: 0 };
}

// ======================================================================= rooms and doors
test('R-558 things in the rooms give cover and never close a way, and about three rooms in four have some', () => {
  let rooms = 0,
    furnished = 0;
  for (let seed = 1; seed <= 3; seed++) {
    const s = createState(seed, { test: true });
    for (const p of [thingsOf(s, 'station')[0], ...['gunboat', 'hull'].map((h) => createWreck(s, 0, 0, 2, h))]) {
      const it = createInterior(s, p);
      const open = { ...it, tiles: it.tiles.map((c) => (c === 'L' || c === 'D' ? '.' : c)), shut: [] };
      const a = it.airlocks[0];
      const ways = waysFrom(open, Math.floor(a.x / TILE), Math.floor(a.y / TILE));
      open.tiles.forEach((c, i) => {
        if (c === '.' || c === ',') assert.notEqual(ways.steps[i], Infinity, 'a tile cut off');
      });
      const passages = ['AIRLOCK', 'LIFT', 'STAIRS', 'LADDER', 'GUN'];
      const fight = it.rooms.filter((r, i) => !passages.includes(it.uses[i]));
      rooms += fight.length;
      furnished += fight.filter((r) => {
        for (let ty = r.r0; ty <= r.r1; ty++)
          for (let tx = r.c0; tx <= r.c1; tx++) if (it.tiles[ty * it.w + tx] === 'K') return true;
        return false;
      }).length;
    }
  }
  assert.ok(furnished / rooms > 0.6 && furnished / rooms < 0.95, `${furnished} of ${rooms}`);
});

test('R-559 a door shuts with nobody near and then blocks sight and shots, and opens for whoever comes up to it', () => {
  const { s, it, av } = base();
  put(av, { x: it.entry.x, y: it.entry.y });
  const slides = it.doors.filter((x) => x.kind === 'slide');
  const d = [...slides].sort((a, b) => dist(b.x, b.y, av.x, av.y) - dist(a.x, a.y, av.x, av.y))[0];
  step(s, { away: { 0: {} } }, DT);
  assert.ok(
    d.tiles.every((i) => it.shut.includes(i)),
    'shut',
  );
  const tx = d.tiles[0] % it.w,
    ty = Math.floor(d.tiles[0] / it.w);
  const mid = { x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE };
  assert.equal(solidAt(it, mid.x, mid.y), true, 'a look or a shot stops at it');
  it.bolts = [{ x: mid.x - 30, y: mid.y, vx: 200, vy: 0, ttl: 1, owner: 'crew', dmg: 1 }];
  it.bolts.push({ x: mid.x, y: mid.y - 30, vx: 0, vy: 200, ttl: 1, owner: 'crew', dmg: 1 });
  for (let i = 0; i < 20; i++) step(s, { away: { 0: {} } }, DT);
  assert.equal(it.bolts.length, 0, 'the shots did not go through');
  put(av, { x: d.x, y: d.y + 1 });
  step(s, { away: { 0: {} } }, DT);
  assert.ok(!d.tiles.some((i) => it.shut.includes(i)), 'open for one who comes up to it');
});
