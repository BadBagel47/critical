// D-326: tests for the built rules R-630 to R-803 of docs/rules.md (rulebook share 3), one test per rule number.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../src/sim/state.js';
import { step, stepPlayers } from '../src/sim/step.js';
import { thingsOf, addThing } from '../src/sim/things.js';
import { tryBoard, createInterior, TILE, blocked, los } from '../src/sim/boarding.js';
import { createBreakin, flow } from '../src/sim/breakin.js';
import { gatherForTesting } from '../src/sim/sectors.js';
import { cutPower } from '../src/sim/pressure.js';
import { B, SHIP_GEOM } from '../src/sim/balance.js';
import { dist, headingTo, angleDiff } from '../src/sim/util.js';
import { makeVessel, hurtVessel } from '../src/sim/vessels.js';
import { startRaid, servicePrices } from '../src/sim/stations.js';
import { startSiege } from '../src/sim/siege.js';
import { SHIPS } from '../src/sim/kinds.js';
import { HUNTER, CREW, PIRATE } from '../src/sim/sides.js';
import { addPlayer, playerById, holderOf, POSTS } from '../src/sim/players.js';
import { newRock } from '../src/sim/rocks.js';
import { createView, playerInput, viewKeys } from '../src/screens.js';
import { drawHud } from '../src/render/hud.js';
import { SYSTEM_KEYS } from '../src/render/engineer.js';
import { damageShip } from '../src/sim/damage.js';
import { CATALOG, SLOT_KINDS, kindOf } from '../src/sim/upgrades.js';
import { withWreck, oldShip, fit } from './helpers.js';

const DT = 1 / 20;
const run = (s, cmds, seconds) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) step(s, typeof cmds === 'function' ? cmds(s) : cmds, DT);
  return s;
};
// Nothing comes by itself: no pirate waves, raids, traffic or attacks.
const calm = (s) => {
  oldShip(s);
  s.spawn.timer = 1e9;
  s.raidTimer = 1e9;
  s.traffic.timer = 1e9;
  s.siegeTimer = 1e9;
  return s;
};
const quiet = (seed = 1) => calm(createState(seed));
// A station of every side near the start, as in a test game.
const gathered = (seed = 1) => {
  const s = createState(seed);
  gatherForTesting(s);
  return calm(s);
};
const wrecks = (s) => thingsOf(s, 'wreck');
const stations = (s) => thingsOf(s, 'station');
const pods = (s) => thingsOf(s, 'pod');
const away = { away: { 0: {} } };

// ---------- helpers for boarding ----------
function dockAt(s, t) {
  s.ship.docked = t.id;
  s.ship.vx = s.ship.vy = 0;
  return t;
}
// A wreck docked at with its lock open, and player 0 aboard.
function inWreck(seed = 1) {
  const s = withWreck(quiet(seed));
  const w = dockAt(s, wrecks(s)[0]);
  w.lock = 'open';
  step(s, { system: { board: [0] } }, DT);
  return { s, w, it: w.interior, av: w.interior.avatars[0] };
}
// The side of a station falls out with the crew for good, and the station turns on them.
function turnHostile(s, st) {
  s.standing[st.side] = -100;
  step(s, {}, DT);
  return st;
}
// Inside a hostile station with one guard and no turrets or cameras, the boarder in the middle of the concourse.
function sneaking(seed = 1) {
  const s = quiet(seed);
  const st = stations(s)[0];
  turnHostile(s, st);
  s.ship.x = st.x;
  s.ship.y = st.y + 2000;
  dockAt(s, st);
  st.lock = 'open';
  step(s, { system: { board: [0] } }, DT);
  const it = st.interior,
    av = it.avatars[0];
  it.turrets = [];
  it.cameras = [];
  it.guards = it.guards.slice(0, 1);
  const area = (h) => (h.c1 - h.c0) * (h.r1 - h.r0);
  const hall = it.halls.filter((h) => h.use === 'CONCOURSE').sort((a, b) => area(b) - area(a))[0];
  av.x = ((hall.c0 + hall.c1 + 1) / 2) * TILE;
  av.y = ((hall.r0 + hall.r1 + 1) / 2) * TILE;
  return { s, st, it, av, g: it.guards[0] };
}
// A free spot at a given distance from the boarder with a clear line to them, and the way from it to the boarder.
function spotNear(it, av, far) {
  for (let k = 0; k < 64; k++) {
    const a = (k / 64) * Math.PI * 2;
    const p = { x: av.x + Math.sin(a) * far, y: av.y - Math.cos(a) * far };
    if (!blocked(it, p.x, p.y, 6) && los(it, p.x, p.y, av.x, av.y))
      return { at: p, toward: headingTo(av.x - p.x, av.y - p.y) };
  }
  throw new Error('no free spot near the boarder');
}
// A guard that stands at a spot and looks one way only.
function postGuard(g, at, heading) {
  Object.assign(g, at, { route: [], path: [], looks: [heading], look: 0, heading, home: { ...at }, mode: 'idle' });
  g.pause = 0;
}
// A hostile station with no guards and one turret looking at the boarder from a little way off.
function facingTurret() {
  const { s, it, av } = sneaking();
  it.guards = [];
  const { at, toward } = spotNear(it, av, 70);
  const t = { id: s.nextId++, ...at, hp: B.TURRET_HP, heading: toward, rest: toward, cool: 0, hot: 0, out: 0 };
  t.turned = 0;
  it.turrets = [t];
  s.players[0].hp = 10000;
  return { s, it, av, t, toward };
}

// A canvas that does nothing but remember what was drawn on it, with the fill colour of each call.
function fakeCtx() {
  const calls = [];
  const state = { fillStyle: null };
  const ctx = new Proxy(
    {},
    {
      get: (t, k) => {
        if (k in state) return state[k];
        if (k === 'measureText') return () => ({ width: 10 });
        return (...args) => {
          calls.push({ fn: k, args, fillStyle: state.fillStyle });
          return ctx;
        };
      },
      set: (t, k, v) => {
        state[k] = v;
        return true;
      },
    },
  );
  return { ctx, calls };
}
// A font that remembers the lines written with it.
function fakeFont() {
  const texts = [];
  const font = {
    draw: (ctx, text, x, y, color) => texts.push({ text: String(text), color }),
    width: (t) => String(t).length * 5,
  };
  return { font, texts, all: () => texts.map((t) => t.text).join(' | ') };
}

// ---------- the mainframe ----------
const nonHome = (s) => stations(s).find((st) => !st.home);
// The ship docked at a station, and player 0 inside it at its mainframe, as the given role.
function atMainframe(s, st, role = 'captain') {
  dockAt(s, st);
  s.ship.x = st.x;
  s.ship.y = st.y + 120;
  st.lock = 'open';
  s.players[0].post = role;
  assert.ok(tryBoard(s, 0), 'the player goes aboard');
  const it = st.interior;
  const av = it.avatars[0];
  av.x = it.mainframe.x;
  av.y = it.mainframe.y;
  it.guards = [];
  return { it, av };
}
const order = (s, o) => step(s, { away: { 0: {} }, mainframe: [{ player: 0, ...o }] }, DT);
function enemyStation(s) {
  const st = nonHome(s);
  turnHostile(s, st);
  assert.equal(st.align, 'hostile');
  for (const g of st.guns) g.hp = 0;
  return st;
}
// How long a level of the hack takes, in steps of the game, for the role at the mainframe.
const hackFor = (s, level, role) => run(s, away, B.HACK_TIME[level] / (role === 'engineer' ? B.ROLE_HACK : 1) + 0.2);

test('R-630: alarmed doors are only where the crew sneaks: on a hostile station, not in a wreck or on a trading floor', () => {
  for (let seed = 1; seed <= 4; seed++) {
    const { it } = inWreck(seed);
    assert.equal(it.mood, null, 'a wreck has no alarm to sound');
    assert.equal(it.alarmed.length, 0, 'and no alarmed doors');
  }
  const s = gathered();
  const trade = atMainframe(s, nonHome(s)).it;
  assert.equal(trade.trade, true);
  assert.equal(trade.alarmed.length, 0, 'a trading floor has none');
  const { it } = sneaking();
  assert.equal(it.mood, 'lockdown');
  assert.ok(it.alarmed.length > 0, 'a hostile station has them');
});

test('R-632: on an enemy station the mainframe is hacked in three levels, each taking time and filling the trace', () => {
  const s = gathered();
  const st = enemyStation(s);
  const { it, av } = atMainframe(s, st, 'engineer');
  av.role = 'engineer';
  cutPower(s, st, false);
  let trace = it.trace;
  for (let level = 0; level < 2; level++) {
    order(s, { action: 'hack', level });
    run(s, away, 1);
    assert.ok(!it.hacked[level], `level ${level + 1} is not done at once`);
    hackFor(s, level, 'engineer');
    assert.ok(it.hacked[level], `level ${level + 1} is done after its time`);
    assert.ok(it.trace > trace, 'and has filled the trace');
    trace = it.trace;
  }
  order(s, { action: 'hack', level: 2 });
  hackFor(s, 2, 'engineer');
  assert.equal(st.side, 'crew', 'the third level takes the station');
});

test('R-633: when the trace is full the alarm goes', () => {
  const s = gathered();
  const st = enemyStation(s);
  const { it } = atMainframe(s, st, 'captain');
  cutPower(s, st, false);
  assert.equal(it.mood, 'lockdown');
  order(s, { action: 'hack', level: 2 });
  while (it.trace < 1 && it.hack) step(s, away, DT);
  assert.equal(it.trace, 1);
  assert.equal(it.mood, 'alarm');
});

test('R-634: the crew can stop after each level of the hack', () => {
  const s = gathered();
  const st = enemyStation(s);
  const { it } = atMainframe(s, st, 'captain');
  order(s, { action: 'hack', level: 0 });
  hackFor(s, 0, 'captain');
  assert.equal(it.hacked[0], true);
  assert.equal(it.hack, null, 'nothing goes on by itself after a level');
  const trace = it.trace;
  run(s, away, 15);
  assert.equal(it.trace, trace, 'and the trace stays where it was');
  assert.equal(it.mood, 'lockdown');
  // A level that has been started can also be stopped half way.
  order(s, { action: 'hack', level: 2 });
  assert.equal(it.hack, null, 'not before the power is out');
  cutPower(s, st, false);
  order(s, { action: 'hack', level: 2 });
  run(s, away, 2);
  order(s, { action: 'stop' });
  const work = it.work[2];
  run(s, away, 3);
  assert.equal(it.work[2], work);
});

test('R-635: level 1 gives the floor plan with the guards, the cameras and what lies in the vault', async () => {
  const { drawPlan } = await import('../src/render/inside-hud.js');
  const { COL } = await import('../src/config.js');
  globalThis.document ||= { createElement: () => ({ getContext: () => fakeCtx().ctx }) };
  const s = gathered();
  const st = enemyStation(s);
  const { it, av } = atMainframe(s, st, 'captain');
  const guards = createInterior(s, st).guards.slice(0, 3);
  // The dots on the plan, by colour.
  const dots = () => {
    const { ctx, calls } = fakeCtx();
    drawPlan(ctx, fakeFont().font, it, av, 10, 10);
    const n = (col) => calls.filter((c) => c.fn === 'fillRect' && c.fillStyle === col).length;
    return { loot: n(COL.ochre[3]), cameras: n(COL.ion[2]) };
  };
  const before = dots();
  assert.equal(before.loot + before.cameras, 0, 'nothing is shown before the plan is read');
  order(s, { action: 'hack', level: 0 });
  hackFor(s, 0, 'captain');
  assert.equal(it.plan, true, 'the plan is read');
  it.guards = guards;
  const after = dots();
  assert.equal(after.loot, it.loot.length, 'every crate is shown, also those in the vault');
  const vault = it.rooms[it.vault];
  const inVault = (l) =>
    l.x >= vault.c0 * TILE && l.x < (vault.c1 + 1) * TILE && l.y >= vault.r0 * TILE && l.y < (vault.r1 + 1) * TILE;
  assert.ok(it.loot.some(inVault), 'the vault holds something to be seen');
  assert.equal(after.cameras, it.cameras.length);
  assert.ok(it.cameras.length > 0);
  const { ctx, calls } = fakeCtx();
  drawPlan(ctx, fakeFont().font, it, av, 10, 10);
  const guardDots = calls.filter((c) => c.fn === 'fillRect' && c.fillStyle === COL.ember[1]).length;
  it.guards = [];
  const none = fakeCtx();
  drawPlan(none.ctx, fakeFont().font, it, av, 10, 10);
  const without = none.calls.filter((c) => c.fn === 'fillRect' && c.fillStyle === COL.ember[1]).length;
  assert.equal(guardDots - without, guards.length, 'and every guard');
});

test('R-636: level 2 switches cameras and turrets off for 60 seconds and opens the staff doors and the vault', () => {
  const s = gathered();
  const st = enemyStation(s);
  const { it, av } = atMainframe(s, st, 'engineer');
  av.role = 'engineer';
  assert.ok(it.tiles.includes('L'), 'locked doors to begin with');
  order(s, { action: 'hack', level: 1 });
  hackFor(s, 1, 'engineer');
  assert.ok(it.blackout > B.BLACKOUT - 1 && it.blackout <= 60);
  assert.equal(B.BLACKOUT, 60);
  assert.equal(it.doorOpen, true, 'the vault is open');
  assert.ok(!it.tiles.includes('L'), 'and so is every locked door');
  // A turret that looks straight at the boarder does nothing while it lasts.
  const { at, toward } = spotNear(it, av, 70);
  const t = { id: s.nextId++, ...at, hp: B.TURRET_HP, heading: toward, rest: toward, cool: 0, hot: 0, out: 0 };
  t.turned = 0;
  it.turrets = [t];
  s.players[0].hp = 1e4;
  run(s, away, 3);
  assert.equal(t.hot, 0);
  assert.equal(it.mood, 'lockdown');
  run(s, away, it.blackout + 1);
  assert.equal(it.mood, 'alarm', 'and once it is over the turret sees again');
});

test('R-637: level 3 takes the station over, and the alarm always goes before it is done', () => {
  for (const before of [0, 2]) {
    const s = gathered();
    const st = enemyStation(s);
    const { it, av } = atMainframe(s, st, 'engineer');
    av.role = 'engineer';
    for (let level = 0; level < before; level++) {
      order(s, { action: 'hack', level });
      hackFor(s, level, 'engineer');
    }
    cutPower(s, st, false);
    order(s, { action: 'hack', level: 2 });
    let alarmAt = null;
    while (it.hack) {
      step(s, away, DT);
      if (alarmAt === null && it.mood === 'alarm') alarmAt = it.work[2];
    }
    assert.ok(alarmAt !== null && alarmAt < 1, `the alarm went at ${alarmAt} of the work, with ${before} levels done`);
    assert.equal(st.side, 'crew', 'and the station is taken');
  }
});

test('R-638: the levels take 8, 10 and 20 seconds and fill the trace by 15, 30 and 115 per cent', () => {
  const s = gathered();
  const st = enemyStation(s);
  const { it } = atMainframe(s, st, 'captain');
  cutPower(s, st, false);
  const want = [
    [8, 0.15],
    [10, 0.3],
    [20, 1.15],
  ];
  for (let level = 0; level < 3; level++) {
    it.avatars[0].role = level === 1 ? 'engineer' : 'captain';
    const trace = it.trace;
    const [secs, fill] = want[level];
    order(s, { action: 'hack', level });
    const factor = level === 1 ? B.ROLE_HACK : 1;
    run(s, away, secs / factor - 0.3);
    assert.ok(!it.hacked[level], `level ${level + 1} is not done before ${secs} s`);
    run(s, away, 0.5);
    if (level < 2) {
      assert.ok(it.hacked[level], `level ${level + 1} is done in ${secs} s`);
      assert.ok(Math.abs(it.trace - trace - fill) < 0.01, `and filled the trace by ${fill}`);
    } else assert.equal(it.trace, 1, 'the third overfills it');
  }
});

test('R-789: only the Engineer can do level 2 of the hack', () => {
  for (const role of ['captain', 'gunner', 'engineer']) {
    const s = gathered();
    const st = enemyStation(s);
    const { it, av } = atMainframe(s, st, role);
    av.role = role;
    order(s, { action: 'hack', level: 1 });
    assert.equal(!!it.hack, role === 'engineer', role);
  }
});

test('R-788: the Engineer hacks and works locks one and a half times as fast', () => {
  const time = (role) => {
    const s = gathered();
    const st = enemyStation(s);
    const { it, av } = atMainframe(s, st, role);
    av.role = role;
    order(s, { action: 'hack', level: 0 });
    let t = 0;
    while (!it.hacked[0]) {
      step(s, away, DT);
      t += DT;
    }
    return t;
  };
  assert.ok(Math.abs(time('captain') / time('engineer') - 1.5) < 0.05, 'the mainframe');
  // The vault door, by hand.
  const door = (role) => {
    const { s, it, av } = sneaking();
    it.guards = [];
    it.alarmed = [];
    av.role = role;
    const d = it.rooms[it.vault].door;
    const spot = [
      [0, 14],
      [0, -14],
      [14, 0],
      [-14, 0],
    ]
      .map(([dx, dy]) => ({ x: d.x + dx, y: d.y + dy }))
      .find((p) => !blocked(it, p.x, p.y, 5));
    Object.assign(av, spot);
    let t = 0;
    while (!it.doorOpen && t < 30) {
      step(s, { away: { 0: { use: true } } }, DT);
      t += DT;
    }
    return t;
  };
  assert.ok(Math.abs(door('captain') / door('engineer') - 1.5) < 0.1, 'the vault door');
});

// ---------- locks ----------
// A wreck of the given risk docked at, and its lock opened on the screen.
function atWreckLock(difficulty = 1, kit = false) {
  const s = withWreck(quiet(), difficulty);
  const w = dockAt(s, wrecks(s)[0]);
  w.difficulty = difficulty;
  if (kit) s.ship.mods.hack = 1;
  step(s, { system: { board: [0] } }, DT);
  return { s, w, bk: w.breakin };
}
// A station that is hostile, docked at, and its code lock opened on the screen.
function atStationLock(kit = false) {
  const s = quiet();
  const st = turnHostile(s, stations(s)[0]);
  s.ship.x = st.x;
  s.ship.y = st.y + 3000;
  dockAt(s, st);
  if (kit) s.ship.mods.hack = 1;
  step(s, { system: { board: [0] } }, DT);
  return { s, st, bk: st.breakin };
}
function atPodLock(kit = false) {
  const s = quiet();
  const pod = dockAt(s, pods(s)[0]);
  if (kit) s.ship.mods.hack = 1;
  step(s, { system: { board: [0] } }, DT);
  return { s, pod, bk: pod.breakin };
}
const inMark = (bk) => Math.abs(angleDiff(bk.angle, bk.mark)) <= bk.width / 2;
// Wait for the needle of a pod lock to be in its mark (or out of it), then stop it.
function stopPod(s, pod, hit) {
  const bk = pod.breakin;
  for (let i = 0; i < 4000 && inMark(bk) !== hit; i++) step(s, {}, DT / 10);
  step(s, { hack: { 0: [{ wreck: pod.id, stop: true }] } }, 0);
}

test('R-639: the lock of a wreck is a pipe game of 5 x 3, 6 x 3 or 6 x 4 by risk', () => {
  const want = [null, [5, 3], [6, 3], [6, 4]];
  for (let risk = 1; risk <= 3; risk++) {
    const { bk } = atWreckLock(risk);
    assert.equal(bk.kind, 'pipes');
    assert.deepEqual([bk.w, bk.h], want[risk], `risk ${risk}`);
    assert.equal(bk.tiles.length, want[risk][0] * want[risk][1]);
  }
});

test('R-640: the pipe game has 60, 50 or 42 seconds by risk, and 84, 70 or 59 with a Hacking Kit', () => {
  const plain = [60, 50, 42],
    kit = [84, 70, 59];
  for (let risk = 1; risk <= 3; risk++) {
    assert.equal(Math.round(atWreckLock(risk).bk.total), plain[risk - 1]);
    assert.equal(Math.round(atWreckLock(risk, true).bk.total), kit[risk - 1]);
  }
});

test('R-641: a single wrong turn in the pipe game costs nothing but the time', () => {
  const { s, w, bk } = atWreckLock(2);
  const hull = s.ship.hull;
  // A piece turned round and round, the wrong way as often as not.
  const i = 0;
  const t0 = bk.time;
  for (let k = 0; k < 6; k++)
    step(s, { hack: { 0: [{ wreck: w.id, x: i % bk.w, y: Math.floor(i / bk.w), dir: 1 }] } }, DT);
  assert.ok(Math.abs(t0 - bk.time - 6 * DT) < 1e-9, 'only the time that went by is gone');
  assert.equal(w.breakin, bk, 'the lock is the same');
  assert.equal(w.lockFails, 0);
  assert.equal(s.ship.hull, hull);
  assert.equal(flow(bk).solved, false);
});

test('R-642: a failed wreck lock costs 40 seconds of the reactor and gives a new puzzle, without harm to the ship', () => {
  const { s, w, bk } = atWreckLock(1);
  const { hull, shield } = s.ship;
  const tiles = JSON.stringify(bk.tiles);
  run(s, {}, bk.total + 1);
  assert.equal(w.lockFails, 1);
  assert.equal(s.ship.hull, hull, 'the ship takes no harm');
  assert.equal(s.ship.shield, shield);
  assert.ok(wrecks(s).includes(w));
  step(s, { system: { board: [0] } }, DT);
  assert.ok(w.breakin && w.breakin !== bk, 'a new lock');
  assert.notEqual(JSON.stringify(w.breakin.tiles), tiles, 'with a new puzzle');
  // Solved, the reactor runs 40 seconds shorter than it would have.
  w.lock = 'open';
  step(s, { system: { board: [0] } }, DT);
  assert.ok(Math.abs(w.interior.timer - (B.REACTOR_TIME[1] - 40)) < 0.2);
  assert.equal(B.LOCK_FAIL_REACTOR, 40);
});

test('R-643: the third failure on the same wreck blows it up', () => {
  const { s, w } = atWreckLock(1);
  for (let n = 1; n <= 3; n++) {
    if (n > 1) step(s, { system: { board: [0] } }, DT);
    run(s, {}, w.breakin.total + 1);
    assert.equal(wrecks(s).includes(w), n < 3, `after ${n} failures`);
  }
});

test('R-644: the code of a station is four digits from 1 to 6, with 50 seconds, or 70 with a Hacking Kit', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const s = quiet(seed);
    const bk = createBreakin(s, { kind: 'station' });
    assert.equal(bk.kind, 'code');
    assert.equal(bk.code.length, 4);
    assert.ok(bk.code.every((d) => Number.isInteger(d) && d >= 1 && d <= 6));
  }
  assert.equal(Math.round(atStationLock().bk.total), 50);
  assert.equal(Math.round(atStationLock(true).bk.total), 70);
});

test('R-645: a wrong code clears everything and takes 6 seconds, without telling which digit was wrong', () => {
  const { s, st, bk } = atStationLock();
  const right = bk.code[0];
  const t0 = bk.time;
  s.events.length = 0;
  // The first digit right, the others wrong.
  const entry = [right, ...bk.code.slice(1).map((d) => (d % B.CODE_DIGITS) + 1)];
  step(s, { hack: { 0: entry.map((digit) => ({ wreck: st.id, digit })) } }, DT);
  assert.deepEqual(bk.entered, [], 'all of it is cleared, also the right digit');
  assert.ok(Math.abs(t0 - bk.time - 6 - DT) < 1e-6, 'six seconds are lost');
  const told = s.events.find((e) => e.type === 'codeWrong');
  assert.deepEqual(Object.keys(told), ['type'], 'nothing is said about which digit');
  assert.equal(st.lock, 'locked');
});

test('R-646: when the time on a station lock runs out it sends two Fighters, and the lock gets a new code and full time', () => {
  const { s, st, bk } = atStationLock();
  const code = bk.code.join('');
  const before = s.vessels.length;
  run(s, {}, bk.total + 0.5);
  const fighters = s.vessels.slice(before);
  assert.equal(fighters.length, 2);
  assert.ok(fighters.every((v) => v.kind === 'fighter' && v.side === st.side));
  assert.ok(stations(s).includes(st), 'the station is still there');
  step(s, { system: { board: [0] } }, DT);
  const fresh = st.breakin;
  assert.ok(fresh && fresh !== bk);
  assert.ok(fresh.time > B.CODE_TIME - 0.2, 'full time');
  // A new code, at least now and then: the old one cannot be used again as it was.
  let changed = fresh.code.join('') !== code;
  for (let k = 0; k < 5 && !changed; k++) {
    st.breakin = null;
    step(s, { system: { board: [0] } }, DT);
    changed = st.breakin.code.join('') !== code;
  }
  assert.ok(changed, 'a new code');
});

test('R-647: the Engineer finds the code a digit at a time by stopping a needle in a mark on four rings', () => {
  const { s, st, bk } = atStationLock();
  const code = bk.code.join('');
  for (let ring = 0; ring < 4; ring++) {
    assert.equal(bk.stage, ring);
    for (let i = 0; i < 4000 && !inMark(bk); i++) step(s, {}, DT / 10);
    step(s, { engineer: { ring: true } }, 0);
    assert.equal(bk.stage, ring + 1, `ring ${ring + 1} gives a digit`);
  }
  assert.equal(bk.stage, B.CODE_LEN);
  run(s, {}, 30);
  assert.equal(bk.code.join(''), code, 'the code stays the same');
  assert.equal(st.lock, 'locked', 'finding it is not entering it');
});

test('R-648: a miss in the Engineer’s hack costs 6 seconds', () => {
  const { s, bk } = atStationLock();
  for (let i = 0; i < 4000 && inMark(bk); i++) step(s, {}, DT / 10);
  const t0 = bk.time;
  step(s, { engineer: { ring: true } }, 0);
  assert.equal(bk.stage, 0);
  assert.ok(Math.abs(t0 - bk.time - 6) < 1e-9);
});

test('R-649: the code shows only at the Engineer, and someone else enters it at the lock', async () => {
  const { drawHud } = await import('../src/render/hud.js');
  const { createView } = await import('../src/screens.js');
  const { s, st, bk } = atStationLock();
  bk.stage = B.CODE_LEN;
  const seen = (post) => {
    s.players[0].post = post;
    const { ctx } = fakeCtx();
    const f = fakeFont();
    drawHud(ctx, s, createView({ mouse: { x: 0, y: 0 } }), { font: f.font }, { docked: true });
    return f.texts.map((t) => t.text);
  };
  for (const post of ['captain', 'gunner']) assert.ok(!seen(post).includes('STATION LOCK'), `not at the ${post}`);
  const eng = seen('engineer');
  const at = eng.indexOf('STATION LOCK');
  assert.ok(at >= 0, 'the Engineer has the lock');
  const digits = eng.filter((t) => /^[1-6]$/.test(t));
  assert.ok(digits.join('').includes(bk.code.join('')), 'with the code found');
  // The lock panel itself shows only what has been entered.
  const { drawBreakin } = await import('../src/render/breakin.js');
  const f = fakeFont();
  drawBreakin(fakeCtx().ctx, f.font, st, null);
  assert.equal(f.texts.filter((t) => /^[1-6]$/.test(t.text)).length, B.CODE_DIGITS, 'only the keys to press');
  // Entered by the Captain, it opens.
  s.players[0].post = 'captain';
  step(s, { hack: { 0: bk.code.map((digit) => ({ wreck: st.id, digit })) } }, DT);
  assert.equal(st.lock, 'open');
});

test('R-650: the pod lock has three rings opened from the outside in, with marks of 54, 42 and 33 degrees', () => {
  const { s, pod, bk } = atPodLock();
  const deg = (r) => Math.round((r * 180) / Math.PI);
  const marks = [];
  for (let ring = 0; ring < 3; ring++) {
    assert.equal(bk.stage, ring, 'the outermost first');
    marks.push(deg(bk.width));
    stopPod(s, pod, true);
  }
  assert.deepEqual(marks, [54, 42, 33]);
  run(s, {}, B.DIAL_OPEN + 0.2);
  assert.equal(pod.looted, true);
});

test('R-651: the pod lock has 25 seconds, or 35 with a Hacking Kit', () => {
  assert.equal(Math.round(atPodLock().bk.total), 25);
  assert.equal(Math.round(atPodLock(true).bk.total), 35);
});

test('R-652: a miss on the pod uses one of three tries for the whole lock, and opened rings stay open', () => {
  const { s, pod, bk } = atPodLock();
  stopPod(s, pod, true);
  assert.equal(bk.stage, 1);
  stopPod(s, pod, false);
  assert.equal(bk.misses, 1);
  assert.equal(bk.stage, 1, 'the open ring stays open');
  stopPod(s, pod, true);
  assert.equal(bk.stage, 2);
  stopPod(s, pod, false);
  assert.equal(bk.misses, 2, 'misses on another ring count for the same lock');
  assert.equal(bk.stage, 2);
  assert.equal(pod.breakin, bk);
  stopPod(s, pod, false);
  assert.equal(pod.breakin, null, 'the third miss ends it');
});

test('R-653: three misses or the time running out set the pod off and bring the next wave at once', () => {
  for (const how of ['misses', 'time']) {
    const s = gathered();
    const pod = dockAt(s, pods(s)[0]);
    step(s, { system: { board: [0] } }, DT);
    s.spawn.timer = 1e9;
    if (how === 'misses') for (let n = 0; n < 3; n++) stopPod(s, pod, false);
    else run(s, {}, B.DIAL_TIME + 0.5);
    assert.ok(pod.alarm > 0, `${how}: the pod sounds its alarm`);
    assert.ok(s.spawn.timer <= 0 || s.vessels.length > 0, `${how}: the next wave comes at once`);
    step(s, {}, DT);
    assert.ok(s.vessels.length > 0);
    assert.equal(pod.breakin, null, 'the lock starts over');
    assert.equal(pod.looted, false, 'and the cargo is still there');
    assert.ok(pods(s).includes(pod));
  }
});

test('R-654: a pod sounds its alarm for at least 20 seconds, and as long as there are pirates about', () => {
  const s = gathered();
  const pod = dockAt(s, pods(s)[0]);
  step(s, { system: { board: [0] } }, DT);
  for (let n = 0; n < 3; n++) stopPod(s, pod, false);
  // Without pirates it still lasts its 20 seconds.
  s.vessels = [];
  s.spawn.timer = 1e9;
  run(s, {}, 19);
  assert.ok(pod.alarm > 0);
  run(s, {}, 1.5);
  assert.equal(pod.alarm, 0);
  // With pirates about, it goes on.
  pod.alarm = B.POD_ALARM;
  s.spawn.timer = 0;
  step(s, {}, DT);
  s.spawn.timer = 1e9;
  for (const v of s.vessels) v.hp = 1e5;
  run(s, {}, 40);
  assert.ok(s.vessels.length > 0 && pod.alarm > 0);
});

test('R-655: the clock starts when the lock is opened on the screen, and the line about the penalty is in the same box', async () => {
  const { drawBreakin } = await import('../src/render/breakin.js');
  for (const make of [() => atWreckLock(1), () => atStationLock(), () => atPodLock()]) {
    const { s: g, bk } = make();
    const target = g.things.find((t) => t.breakin === bk);
    // Docked but not opened: no clock.
    target.breakin = null;
    run(g, {}, 3);
    assert.equal(target.breakin, null);
    step(g, { system: { board: [0] } }, DT);
    const t0 = target.breakin.time;
    assert.equal(target.breakin.started, true);
    run(g, {}, 1);
    assert.ok(target.breakin.time < t0, 'the clock runs once it is open');
    const f = fakeFont();
    drawBreakin(fakeCtx().ctx, f.font, target, null);
    assert.ok(
      f.texts.some((t) => /COSTS|FIGHTS BACK|ALARM/.test(t.text)),
      `${target.kind}: the penalty is told in the box: ${f.all()}`,
    );
  }
});

test('R-656: the clock goes on when the box is closed, and also when the ship undocks', () => {
  const { s, st, bk } = atStationLock();
  const t0 = bk.time;
  run(s, {}, 2);
  assert.ok(bk.time < t0 - 1.5, 'nothing on the screen stops it');
  s.ship.docked = null;
  s.ship.y += 400;
  const t1 = bk.time;
  run(s, {}, 2);
  assert.ok(bk.time < t1 - 1.5, 'undocked, it still runs');
  run(s, {}, bk.time + 0.5);
  assert.equal(st.breakin, null, 'and runs out');
});

test('R-657: before the lock is opened it only says the target is locked, and with a Target Scanner the risk too', async () => {
  const { statusLines } = await import('../src/render/hud.js');
  const s = withWreck(quiet());
  const w = dockAt(s, wrecks(s)[0]);
  w.difficulty = 2;
  const line = () =>
    statusLines(s, s.players[0], { docked: true })
      .map((l) => l.text)
      .find((t) => /DOCKED AT/.test(t));
  assert.match(line(), /LOCKED$/);
  assert.doesNotMatch(line(), /RISK/);
  s.ship.mods.tscan = 1;
  assert.match(line(), /LOCKED {2}· {2}RISK MEDIUM$/);
});

// ---------- fights in space ----------
// Far from everything in a system that is not the sanctuary, so that only what a test puts there is near.
const X0 = -2200,
  Y0 = -1000;
function openSpace(seed = 1) {
  const s = gathered(seed);
  Object.assign(s.ship, { x: X0, y: Y0, vx: 0, vy: 0, heading: 0, throttle: 0 });
  s.things = s.things.filter((t) => t.kind !== 'rock' || dist(t.x, t.y, X0, Y0) > 1200);
  s.sectors[s.sector].star = false;
  return s;
}
// A ship of a side that stands still where it is put.
function still(s, kind, x, y, side = PIRATE, hp) {
  const v = makeVessel(s, kind, x, y, side);
  if (hp) v.hp = v.hpMax = hp;
  Object.assign(v, { mode: 'still', timer: 1e9, cool: 1e9, x0: x, y0: y });
  s.vessels.push(v);
  return v;
}
// Commands given each step, with the ships put by `still` kept where they were put.
const held = (cmds) => (s) => {
  for (const v of s.vessels) if (v.x0 !== undefined) Object.assign(v, { x: v.x0, y: v.y0, vx: 0, vy: 0 });
  return cmds;
};
const tierHere = (s, tier) => (s.sectors[s.sector].tier = tier);
// The pirate waves of a system of the given tier: how many ships each brings, and how many bring a gunboat.
function waves(tier, n = 240, seed = 1) {
  const s = openSpace(seed);
  tierHere(s, tier);
  const out = [];
  for (let i = 0; i < n; i++) {
    s.vessels = [];
    s.spawn.timer = 0;
    step(s, {}, DT);
    out.push({ wave: s.spawn.wave, ships: s.vessels.length, gunboat: s.vessels.some((v) => v.kind === 'gunboat') });
  }
  return { list: out, gap: s.spawn.timer };
}

test('R-670: the heavy laser fires straight ahead along the ship, whatever the Gunner aims at', () => {
  const s = openSpace();
  s.ship.mods.heavy = 1;
  const ahead = still(s, 'gunboat', X0, Y0 - 200, PIRATE, 60);
  const aside = still(s, 'gunboat', X0 + 300, Y0, PIRATE, 60);
  step(s, { gunner: { weapon: 'heavy' } }, DT);
  // The Gunner aims at the one to the side, charges and lets go.
  const aim = { x: aside.x, y: aside.y };
  run(s, held({ gunner: { aim, fire: true } }), 3);
  run(s, held({ gunner: { aim, fire: false } }), DT);
  assert.ok(ahead.hp <= 0, 'the one ahead of the ship is hit');
  assert.equal(aside.hp, 60, 'the one the Gunner aimed at is not');
  // The Captain turns the ship toward it, and then it is hit.
  s.ship.heading = Math.PI / 2;
  run(s, held({ gunner: { aim, fire: true } }), 3);
  run(s, held({ gunner: { aim, fire: false } }), DT);
  assert.ok(aside.hp <= 0);
});

test('R-671 R-727: gunboats come from the second sector, in about every third wave there and every other in the last', () => {
  const share = (tier) => {
    const later = waves(tier).list.filter((w) => w.wave >= 2);
    return later.filter((w) => w.gunboat).length / later.length;
  };
  assert.equal(share(0), 0, 'none in the first sector');
  const second = share(1);
  assert.ok(second > 0.22 && second < 0.44, `about a third in the second: ${second}`);
  const last = share(3);
  assert.ok(last > 0.43 && last < 0.68, `about half in the last: ${last}`);
});

test('R-672 R-728: pirates take 15 per cent more per sector tier', () => {
  const s = openSpace();
  for (const kind of ['fighter', 'gunboat']) {
    for (let tier = 0; tier <= 3; tier++) {
      tierHere(s, tier);
      const v = makeVessel(s, kind, 0, 0);
      assert.equal(v.hp, Math.round(SHIPS[kind].hp * (1 + 0.15 * tier)), `${kind} at tier ${tier}`);
    }
  }
});

test('R-673: point defense stops about a third of the shots that come near', () => {
  const s = openSpace();
  s.ship.mods.pd = 1;
  s.ship.hull = s.ship.shield = 1e9;
  let stopped = 0;
  const n = 600;
  for (let i = 0; i < n; i++) {
    s.bolts.push({ x: s.ship.x, y: s.ship.y - 140, vx: 0, vy: 290, ttl: 1.5, side: PIRATE, dmg: 1 });
    for (let k = 0; k < 12; k++) {
      s.events.length = 0;
      step(s, {}, DT);
      stopped += s.events.filter((e) => e.type === 'pdHit').length;
    }
  }
  const share = stopped / n;
  assert.ok(share > 0.27 && share < 0.42, `about a third: ${share}`);
});

test('R-674: pirates have no rockets', () => {
  const s = openSpace();
  tierHere(s, 3);
  s.ship.hull = s.ship.shield = 1e6;
  for (let i = 0; i < 4; i++) s.vessels.push(makeVessel(s, i ? 'fighter' : 'gunboat', X0 + 200 * i, Y0 - 300));
  let rockets = 0,
    bolts = 0;
  for (let i = 0; i < Math.round(20 / DT); i++) {
    step(s, {}, DT);
    rockets += s.rockets.length;
    bolts += s.bolts.filter((b) => b.side === PIRATE).length;
  }
  assert.ok(bolts > 0, 'they do fire');
  assert.equal(rockets, 0, 'but never a rocket');
});

test('R-675 R-692: weapons are holstered on a trading station, and drawn in lockdown and in an alarm', () => {
  const s = gathered();
  const st = nonHome(s);
  const { it, av } = atMainframe(s, st, 'gunner');
  assert.equal(it.trade, true);
  step(s, { away: { 0: { aim: { x: av.x + 50, y: av.y }, fire: true, grenade: { x: av.x + 40, y: av.y } } } }, DT);
  assert.equal(it.bolts.length, 0, 'no shot');
  assert.equal(it.grenades.length, 0, 'and no grenade');
  const hostile = sneaking();
  assert.equal(hostile.it.mood, 'lockdown');
  hostile.it.guards = [];
  const fire = { away: { 0: { aim: { x: hostile.av.x + 50, y: hostile.av.y }, fire: true } } };
  step(hostile.s, fire, DT);
  assert.equal(hostile.it.bolts.length, 1, 'in lockdown the rifle fires');
  assert.equal(hostile.it.mood, 'alarm');
  hostile.av.cool = 0;
  hostile.it.bolts = [];
  step(hostile.s, fire, DT);
  assert.equal(hostile.it.bolts.length, 1, 'and in an alarm');
});

// The time to the next wave, set just after a wave, for a crew of n.
function waveGap(n, wave = 5) {
  const s = openSpace();
  for (let i = 1; i < n; i++) addPlayer(s);
  s.spawn.wave = wave;
  s.spawn.timer = 0;
  step(s, {}, DT);
  return s.spawn.timer;
}

test('R-676: the fewer aboard, the further apart the pirate waves, so that one alone has time to leave the ship', () => {
  assert.ok(waveGap(1) > waveGap(2) && waveGap(2) > waveGap(3));
});

test('R-677: for one player alone there is a little more than a minute between pirate waves', () => {
  for (let wave = 0; wave < 40; wave += 3) {
    const gap = waveGap(1, wave);
    assert.ok(gap > 60 && gap < 90, `after wave ${wave + 1}: ${gap} s`);
  }
});

test('R-725: pirate waves have 1 to 4 ships, and for one player alone come every 60 to 85 seconds', () => {
  const counts = new Set();
  for (const tier of [0, 2, 3]) for (const w of waves(tier, 30).list) counts.add(w.ships);
  assert.equal(Math.min(...counts), 1);
  assert.equal(Math.max(...counts), 4);
  const gaps = [];
  for (let wave = 0; wave < 40; wave++) gaps.push(waveGap(1, wave));
  assert.ok(Math.min(...gaps) >= 60 && Math.max(...gaps) <= 86, `${Math.min(...gaps)} to ${Math.max(...gaps)} s`);
});

test('R-726: the waves come more than twice as far apart for one player, and a little more than twice as often for three', () => {
  for (const wave of [1, 6, 20]) {
    const ratio = waveGap(1, wave) / waveGap(3, wave);
    assert.ok(ratio > 2 && ratio < 2.5, `one against three: ${ratio}`);
  }
});

test('R-679: a shot from the crew passes by a station or a ship that has enemies of its own near', () => {
  const s = openSpace();
  const ship = still(s, 'fighter', X0, Y0 - 300, 'charter');
  still(s, 'fighter', X0 + 300, Y0 - 300, PIRATE, 1e5);
  const standing = s.standing.charter;
  s.bolts.push({ x: ship.x, y: ship.y, vx: 0, vy: 0, ttl: 1, side: CREW, dmg: 10 });
  run(s, held({}), DT);
  assert.equal(ship.hp, ship.hpMax, 'the ship in a fight is not hit');
  assert.equal(s.standing.charter, standing, 'and nothing is held against the crew');
  // A station with raiders at it.
  const t = gathered();
  const st = stations(t).find((x) => x.side === 'charter');
  still(t, 'fighter', st.x + 300, st.y, PIRATE, 1e5);
  const hp = st.hp + st.shield;
  t.bolts.push({ x: st.x, y: st.y, vx: 0, vy: 0, ttl: 1, side: CREW, dmg: 10 });
  run(t, held({}), DT);
  assert.equal(st.hp + st.shield, hp, 'nor is the station');
});

test('R-680: when all is calm the crew’s shots hit, and that counts as an attack', () => {
  const s = openSpace();
  const ship = still(s, 'fighter', X0, Y0 - 300, 'charter');
  const standing = s.standing.charter;
  s.bolts.push({ x: ship.x, y: ship.y, vx: 0, vy: 0, ttl: 1, side: CREW, dmg: 10 });
  run(s, held({}), DT);
  assert.ok(ship.hp < ship.hpMax, 'it is hit');
  assert.ok(s.standing.charter < standing, 'and the charter thinks less of the crew');
  const t = gathered();
  const st = stations(t).find((x) => x.side === 'charter');
  const hp = st.hp + st.shield;
  t.bolts.push({ x: st.x, y: st.y, vx: 0, vy: 0, ttl: 1, side: CREW, dmg: 10 });
  run(t, {}, DT);
  assert.ok(st.hp + st.shield < hp, 'a calm station is hit too');
  assert.ok(t.standing.charter < standing);
});

test('R-681: the shots of others only hit their own enemies', () => {
  const s = openSpace();
  const pirate = still(s, 'fighter', X0, Y0 - 400, PIRATE);
  const other = still(s, 'fighter', X0, Y0 - 300, PIRATE);
  const charter = still(s, 'fighter', X0, Y0 - 200, 'charter');
  for (const v of [other, charter]) s.bolts.push({ x: v.x, y: v.y, vx: 0, vy: 0, ttl: 1, side: PIRATE, dmg: 5 });
  s.bolts.push({ x: pirate.x, y: pirate.y, vx: 0, vy: 0, ttl: 1, side: 'charter', dmg: 5 });
  const drifter = still(s, 'freighter', X0 + 200, Y0 - 200, 'drifters');
  s.bolts.push({ x: drifter.x, y: drifter.y, vx: 0, vy: 0, ttl: 1, side: 'charter', dmg: 5 });
  run(s, held({}), DT);
  assert.equal(other.hp, other.hpMax, 'a pirate shot passes another pirate');
  assert.ok(charter.hp < charter.hpMax, 'and hits its enemy');
  assert.ok(pirate.hp < pirate.hpMax, 'a charter shot hits a pirate');
  assert.equal(drifter.hp, drifter.hpMax, 'but not a ship of a side it is at peace with');
});

test('R-682 R-715: only the crew’s own kills pay, count as kills and raise the standing', () => {
  const s = openSpace();
  const purses = { ...s.purses };
  const standing = { ...s.standing };
  hurtVessel(s, still(s, 'fighter', X0, Y0 - 1000), 1e4, 'charter');
  assert.equal(s.kills, 0);
  assert.deepEqual(s.purses, purses, 'no credits for what others shoot down');
  assert.deepEqual(s.standing, standing);
  hurtVessel(s, still(s, 'fighter', X0, Y0 - 1000), 1e4, CREW);
  assert.equal(s.kills, 1);
  for (const role of Object.keys(purses)) assert.equal(s.purses[role], purses[role] + SHIPS.fighter.bounty);
  assert.ok(
    Object.keys(standing).some((side) => s.standing[side] > standing[side]),
    'the standing rises',
  );
});

test('R-683 R-684: a pirate raid on a station is four ships, more in later sectors, and from the second sector one is a gunboat', () => {
  const raid = (tier) => {
    const s = gathered();
    tierHere(s, tier);
    s.vessels = [];
    startRaid(s);
    assert.ok(s.raid);
    return s.vessels.filter((v) => v.raid === s.raid.id).map((v) => v.kind);
  };
  assert.deepEqual(raid(0), ['fighter', 'fighter', 'fighter', 'fighter']);
  const second = raid(1);
  assert.equal(second.length, 4);
  assert.equal(second.filter((k) => k === 'gunboat').length, 1);
  assert.ok(raid(3).length > 4, 'more further out');
  assert.equal(raid(3).filter((k) => k === 'gunboat').length, 1);
});

test('R-686: pirates hunt the nearest enemy in sight, and otherwise the frigate', () => {
  const s = openSpace();
  s.ship.hull = s.ship.shield = 1e6;
  const p = makeVessel(s, 'fighter', X0 - 1800, Y0);
  const prey = still(s, 'freighter', X0 - 1400, Y0, 'charter', 1e5);
  s.vessels.push(p);
  const d0 = dist(p.x, p.y, prey.x, prey.y);
  run(s, held({}), 2);
  assert.ok(dist(p.x, p.y, prey.x, prey.y) < d0 - 100, 'it goes for the ship in sight');
  s.vessels = [p];
  const d1 = dist(p.x, p.y, s.ship.x, s.ship.y);
  run(s, {}, 8);
  assert.ok(dist(p.x, p.y, s.ship.x, s.ship.y) < d1 - 400, 'with nobody in sight it hunts the frigate, wherever it is');
});

test('R-687: Darts only fire at enemies', () => {
  const darts = (side) => {
    const s = openSpace();
    fit(s, 'bay', 3);
    step(s, { gunner: { darts: true } }, DT);
    run(s, {}, 3);
    still(s, 'fighter', X0 + 150, Y0 - 100, side, 1e5);
    let fired = 0;
    for (let i = 0; i < Math.round(6 / DT); i++) {
      step(s, held({})(s), DT);
      fired += s.bolts.filter((b) => b.small).length;
    }
    return fired;
  };
  assert.ok(darts(PIRATE) > 0, 'at a pirate');
  assert.equal(darts('charter'), 0, 'never at a ship that is no enemy');
});

test('R-688 R-718: asteroids can be shot to pieces and the Gunner shoots them out of the way; shots hit stations and ships', () => {
  const s = openSpace();
  const rock = newRock(s, s.ship.x, s.ship.y - 150, 1);
  addThing(s, rock);
  const aim = { x: rock.x, y: rock.y };
  for (let i = 0; i < Math.round(8 / DT) && s.things.includes(rock); i++) step(s, { gunner: { aim, fire: true } }, DT);
  assert.ok(!s.things.includes(rock), 'the Gunner shoots the rock to pieces');
  const ship = still(s, 'fighter', s.ship.x + 150, s.ship.y, PIRATE, 1e5);
  run(s, held({ gunner: { aim: { x: ship.x, y: ship.y }, fire: true } }), 1);
  assert.ok(ship.hp < 1e5, 'a ship is hit');
  const t = gathered();
  const st = stations(t).find((x) => x.side === 'charter');
  Object.assign(t.ship, { x: st.x, y: st.y + 250 });
  const hp = st.hp + st.shield;
  run(t, { gunner: { aim: { x: st.x, y: st.y }, fire: true } }, 1);
  assert.ok(st.hp + st.shield < hp, 'and so is a station');
});

test('R-689: the Dart is the smallest class of ship', () => {
  const s = openSpace();
  fit(s, 'bay', 1);
  step(s, { gunner: { darts: true } }, DT);
  run(s, {}, 1);
  const d = s.darts[0];
  assert.ok(d, 'a Dart is out');
  const smallest = Math.min(...Object.values(SHIPS).map((c) => c.radius));
  // A shot that passes as near as the smallest other ship is wide would hit that ship, but misses a Dart.
  const near = smallest - 2;
  d.hp = B.DART_HP;
  s.bolts.push({ x: d.x + near, y: d.y, vx: 0, vy: 0, ttl: 0.06, side: PIRATE, dmg: 1 });
  const fighter = still(s, 'fighter', s.ship.x + 400, s.ship.y);
  s.bolts.push({ x: fighter.x + near, y: fighter.y, vx: 0, vy: 0, ttl: 0.06, side: 'charter', dmg: 1 });
  const x = d.x,
    y = d.y;
  s.ship.dartsOut = true;
  // Keep the Dart where it was for the step.
  Object.assign(d, { x, y });
  s.darts = [d];
  const hp = d.hp;
  step(s, held({})(s), 0.001);
  assert.ok(fighter.hp < fighter.hpMax, 'the fighter is hit');
  assert.equal(d.hp, hp, 'the Dart is not');
});

test('R-690: the classes of ship are Dart, Fighter, Interceptor, Gunboat, Frigate and Cruiser', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const src = (f) => fs.readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
  for (const kind of ['fighter', 'gunboat', 'cruiser']) assert.ok(SHIPS[kind], kind);
  const sprites = src('assets.js');
  for (const name of ['dart', 'fighter', 'interceptor', 'gunboat', 'frigate', 'cruiser'])
    assert.ok(sprites.includes(`'${name}'`), `a picture of the ${name}`);
  const dir = new URL('../src/sim/', import.meta.url);
  for (const f of fs.readdirSync(dir)) {
    if (path.extname(f) !== '.js') continue;
    assert.ok(!/interceptor/i.test(fs.readFileSync(new URL(f, dir), 'utf8')), `no Interceptor in sim/${f}`);
  }
});

test('R-691: the Freighter is a class of its own, a little larger and slow', () => {
  const f = SHIPS.freighter;
  assert.ok(f);
  assert.ok(f.radius > SHIPS.gunboat.radius && f.radius > SHIPS.fighter.radius, 'larger');
  assert.ok(f.radius < SHIPS.cruiser.radius, 'but only a little');
  assert.ok(f.speed < SHIPS.gunboat.speed && f.speed < SHIPS.fighter.speed, 'and slower');
});

test('R-712: never more than one group of bounty hunters at a time, with three to four minutes between groups', () => {
  for (let seed = 1; seed <= 4; seed++) {
    const s = openSpace(seed);
    s.ship.hull = s.ship.shield = 1e7;
    s.bounty = { amount: B.BOUNTY, beaten: 0, from: 'X' };
    s.hunt = { side: HUNTER, timer: 0, out: false };
    step(s, {}, DT);
    const group = s.vessels.filter((v) => v.hunt);
    assert.equal(group.length, 3);
    for (const v of group) v.hp = 1e6;
    // The frigate is kept whole meanwhile.
    run(s, (t) => (Object.assign(t.ship, { hull: 200, shield: 100 }), {}), 300);
    assert.equal(s.vessels.filter((v) => v.hunt).length, 3, 'no other group while one is here');
    for (const v of group) hurtVessel(s, v, 1e7);
    step(s, {}, DT);
    assert.ok(s.hunt.timer >= 180 - 1 && s.hunt.timer <= 240, `the next comes after ${s.hunt.timer} s`);
  }
});

test('R-713: pirates attack a station as a loose group of four to six ships, with a gunboat to board', () => {
  const sizes = new Set();
  for (let seed = 1; seed <= 30; seed++) {
    const s = gathered(seed);
    const st = nonHome(s);
    st.side = CREW;
    s.vessels = [];
    s.ship.x = st.x + 3000;
    startSiege(s, st, s.sector, PIRATE);
    const ships = s.vessels.filter((v) => v.siege === s.siege.id);
    sizes.add(ships.length);
    assert.equal(ships.filter((v) => v.kind === 'gunboat').length, 1, 'one gunboat');
  }
  assert.deepEqual([...sizes].sort(), [4, 5, 6]);
});

test('R-714: a faction attacks with more ships, at least one gunboat, and its own boarding ship', () => {
  const s = gathered();
  const st = nonHome(s);
  st.side = CREW;
  s.standing.wardens = -100;
  s.ship.x = st.x + 3000;
  s.vessels = [];
  startSiege(s, st, s.sector, 'wardens');
  const ships = s.vessels.filter((v) => v.siege === s.siege.id);
  assert.ok(ships.length > 6, 'more than pirates ever bring');
  assert.ok(ships.filter((v) => v.kind === 'gunboat').length >= 2, 'a gunboat to fight and one to board');
  assert.ok(ships.every((v) => v.side === 'wardens'));
});

test('R-716: salvage is left whoever shot the ship, and is gone after 90 seconds', () => {
  const s = openSpace();
  const salvage = () => thingsOf(s, 'salvage');
  hurtVessel(s, still(s, 'gunboat', X0, Y0 - 2000), 1e5, 'charter');
  assert.equal(salvage().length, SHIPS.gunboat.salvage.count, 'left by a kill of others');
  hurtVessel(s, still(s, 'gunboat', X0, Y0 - 1800), 1e5, CREW);
  assert.equal(salvage().length, 2 * SHIPS.gunboat.salvage.count);
  run(s, {}, 89);
  assert.equal(salvage().length, 4, 'still there after 89 seconds');
  run(s, {}, 1.5);
  assert.equal(salvage().length, 0, 'gone after 90');
});

test('R-717: the basic gun needs no ammunition', () => {
  const s = openSpace();
  assert.equal(s.ship.weapon, 'pulse');
  let late = 0;
  for (let i = 0; i < Math.round(120 / DT); i++) {
    s.bolts = [];
    step(s, { gunner: { aim: { x: s.ship.x, y: s.ship.y - 300 }, fire: true } }, DT);
    if (i > Math.round(115 / DT)) late += s.bolts.length;
  }
  assert.ok(late > 10, 'after two minutes of firing it still fires');
});

test('R-719: the Gunner marks a ship with T, and the Captain sees it marked', async () => {
  const { drawMarks } = await import('../src/render/instruments.js');
  const { playerInput, createView } = await import('../src/screens.js');
  const s = openSpace();
  const v = still(s, 'gunboat', X0 + 100, Y0 - 100);
  // T on the Gunner's post marks the ship nearest the aim.
  s.players[0].post = 'gunner';
  const view = createView({ mouse: { x: 0, y: 0 } });
  view.started = true;
  Object.assign(view.cam, { x: s.ship.x, y: s.ship.y });
  const keys = {
    mouse: { x: 320 + 100 * 0.5, y: 180, clicked: false, rightClicked: false, wheel: 0 },
    pad: { used: false, lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 },
    down: () => false,
    hit: (...c) => c.includes('KeyT'),
  };
  const out = playerInput({ state: s, view, keys, assets: { font: fakeFont().font } });
  assert.ok(out.gunner.mark, 'T marks');
  step(s, { gunner: { mark: { x: v.x, y: v.y } } }, DT);
  assert.equal(s.marks.gunner, v.id);
  const f = fakeFont();
  drawMarks(fakeCtx().ctx, f.font, s, { x: s.ship.x, y: s.ship.y }, 'captain');
  assert.ok(
    f.texts.some((t) => t.text === "GUNNER'S MARK"),
    'the Captain sees it',
  );
});

test('R-720: the Captain marks a ship with T, and the crew’s shots hit it 15 per cent harder', () => {
  const s = openSpace();
  const a = still(s, 'gunboat', X0 + 200, Y0, PIRATE, 500);
  const b = still(s, 'gunboat', X0, Y0 - 200, PIRATE, 500);
  step(s, held({ captain: { mark: true } })(s), DT);
  const marked = s.marks.captain === a.id ? a : b;
  const other = marked === a ? b : a;
  for (const v of [a, b]) s.bolts.push({ x: v.x, y: v.y, vx: 0, vy: 0, ttl: 1, side: CREW, dmg: 10 });
  run(s, held({}), DT);
  assert.ok(Math.abs(500 - marked.hp - (500 - other.hp) * 1.15) < 1e-6);
});

test('R-721: the marks stay when someone changes post', () => {
  const s = openSpace();
  still(s, 'gunboat', X0 + 200, Y0);
  const b = still(s, 'gunboat', X0, Y0 - 200);
  step(s, held({ gunner: { mark: { x: b.x, y: b.y } } })(s), DT);
  s.players[0].post = 'captain';
  step(s, held({ captain: { mark: true } })(s), DT);
  const marks = { ...s.marks };
  assert.ok(marks.captain !== null && marks.gunner === b.id);
  for (const post of ['gunner', 'engineer', 'captain']) {
    run(s, held({ 0: { take: post } }), DT);
    assert.deepEqual(s.marks, marks, `after moving to ${post}`);
  }
});

test('R-722: the overcharge of the weapons and the shield is gone', () => {
  const s = openSpace();
  for (const sys of ['weapons', 'shields']) {
    step(s, { engineer: { surge: sys } }, DT);
    assert.equal(s.ship.surge.sys, 'engines', `asking for ${sys} charges the engines`);
    s.ship.surge = { sys: null, charge: 0, left: 0, cool: 0 };
  }
  step(s, { gunner: { surge: true } }, DT);
  assert.equal(s.ship.surge.sys, null, 'the Gunner has none');
});

test('R-723: the turrets on the wings turn each on its own toward what the Gunner aims at', () => {
  const s = openSpace();
  s.ship.mods.twin = 1;
  const aim = { x: s.ship.x + 60, y: s.ship.y - 30 };
  run(s, { gunner: { aim, fire: false } }, 1);
  const [l, r] = s.ship.wingAngles;
  assert.ok(Math.abs(angleDiff(l, r)) > 0.3, 'they point different ways');
  const aim2 = { x: s.ship.x - 60, y: s.ship.y - 30 };
  run(s, { gunner: { aim: aim2, fire: false } }, 1);
  assert.ok(Math.abs(angleDiff(s.ship.wingAngles[0], l)) > 0.3 && Math.abs(angleDiff(s.ship.wingAngles[1], r)) > 0.3);
});

test('R-724: Rocket Pods hold 8 rockets a load, and rockets cost 2 each with friends and 4 with neutrals', () => {
  const s = gathered();
  fit(s, 'rockets');
  assert.equal(s.ship.rockets, 8);
  s.ship.rockets = 3;
  const friend = stations(s).find((st) => st.align === 'friendly');
  const neutral = stations(s).find((st) => st.align === 'neutral');
  assert.equal(servicePrices(s, friend).rockets.price, 5 * 2);
  assert.equal(servicePrices(s, neutral).rockets.price, 5 * 4);
  dockAt(s, neutral);
  s.purses.captain = 100;
  step(s, { shop: [{ action: 'rockets' }] }, DT);
  assert.equal(s.ship.rockets, 8, 'a load is eight');
  assert.equal(s.purses.captain, 80);
});

test('R-729: a Dart of the crew that is destroyed is built anew after 40 seconds', () => {
  const s = openSpace();
  fit(s, 'bay', 1);
  step(s, { gunner: { darts: true } }, DT);
  run(s, {}, 1);
  assert.equal(s.darts.length, 1);
  s.darts[0].hp = 0;
  step(s, {}, DT);
  assert.equal(s.darts.length + s.ship.dartStock, 0, 'it is lost');
  s.ship.dartsOut = false;
  run(s, {}, 39);
  assert.equal(s.ship.dartStock, 0);
  run(s, {}, 1.2);
  assert.equal(s.ship.dartStock, 1, 'a new one after 40 seconds');
});

// ---------- the posts and what each sees ----------
// Keys held and pressed in one frame, as the browser gives them.
function keysFor(codes = [], mouse = {}) {
  const on = new Set(codes);
  return {
    mouse: { x: 320, y: 180, clicked: false, rightClicked: false, wheel: 0, ...mouse },
    pad: { used: false, lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 },
    down: (...c) => c.some((x) => on.has(x)),
    hit: (...c) => c.some((x) => on.has(x)),
    pressed: new Set(codes),
    take: () => {},
  };
}
// One player's screen, on the given post.
function screenOf(s, post, view = {}) {
  s.players[0].post = post;
  const v = createView({ mouse: { x: 0, y: 0 } });
  v.started = true;
  v.storySeen = 0;
  Object.assign(v, view);
  Object.assign(v.cam, { x: s.ship.x, y: s.ship.y });
  return { state: s, view: v, keys: keysFor(), assets: { font: fakeFont().font }, actions: {} };
}
const press = (game, codes, mouse) => playerInput({ ...game, keys: keysFor(codes, mouse) });
const pressView = (game, mode, codes) => viewKeys({ ...game, keys: keysFor(codes) }, mode);
// The lines written on the screen of a post.
function hudOf(s, post, view = {}) {
  const g = screenOf(s, post, view);
  const f = fakeFont();
  drawHud(fakeCtx().ctx, s, g.view, { font: f.font }, null);
  return f.texts.map((t) => t.text);
}
const crewOf = (n) => {
  const s = withWreck(quiet());
  for (let i = 1; i < n; i++) addPlayer(s);
  return s;
};
const runPlayers = (s, inputs, seconds) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) stepPlayers(s, inputs, DT);
};
const openWreck = (s) => {
  const w = wrecks(s)[0];
  w.lock = 'open';
  dockAt(s, w);
  return w;
};

test('R-753 R-798: upgrades do not break one by one', () => {
  const s = openSpace();
  for (const id of ['twin', 'heavy', 'rockets', 'armor', 'emit', 'core']) s.ship.mods[id] = 1;
  const mods = JSON.stringify(s.ship.mods);
  s.ship.hull = 1e6;
  for (let i = 0; i < 300; i++) damageShip(s, 5, { x: s.ship.x + (i % 30) - 15, y: s.ship.y + (i % 50) - 25 });
  assert.ok(
    s.ship.nodes.some((n) => n.hp < 100),
    'the parts of the ship are damaged',
  );
  assert.equal(JSON.stringify(s.ship.mods), mods, 'but every upgrade is still there and whole');
});

test('R-754: the Engineer sees space like the others, with power and damage in a narrow strip, and starts so', async () => {
  const s = openSpace();
  const g = screenOf(s, 'engineer');
  assert.equal(g.view.engOpen, false, 'the panel is folded away from the start');
  const { sentView } = await import('../src/screens.js');
  assert.equal(sentView(g, 'engineer'), 'space', 'what it shows is space');
  const lines = hudOf(s, 'engineer');
  for (const sys of ['WEAPONS', 'SHIELDS', 'ENGINES', 'REPAIR']) assert.ok(lines.includes(sys), sys);
  s.ship.nodes[0].hp = 20;
  assert.ok(
    hudOf(s, 'engineer').some((t) => /WEAPONS/.test(t) && /CRITICAL|DAMAGED|\d+%/.test(t)),
    'a damaged part is told in the strip',
  );
});

test('R-755: V or a button opens the Engineer’s panel and folds it away', async () => {
  const { actionsOf } = await import('../src/actions.js');
  const s = openSpace();
  const g = screenOf(s, 'engineer');
  pressView(g, 'engineer', ['KeyV']);
  assert.equal(g.view.engOpen, true);
  pressView(g, 'engineer', ['KeyV']);
  assert.equal(g.view.engOpen, false);
  const button = actionsOf({ state: s, me: s.players[0], view: g.view }, 'engineer').find((a) => a.code === 'KeyV');
  assert.ok(button, 'a button does the same as V');
  assert.equal(button.label, 'OPEN THE PANEL');
  g.view.engOpen = true;
  assert.equal(
    actionsOf({ state: s, me: s.players[0], view: g.view }, 'engineer').find((a) => a.code === 'KeyV').label,
    'SEE SPACE',
  );
});

test('R-756: looking at space, the Engineer picks a system with left and right and changes its power with up and down', () => {
  const s = openSpace();
  const g = screenOf(s, 'engineer');
  assert.equal(g.view.engRow, 0);
  press(g, ['ArrowRight']);
  assert.equal(g.view.engRow, 1);
  press(g, ['ArrowLeft']);
  assert.equal(g.view.engRow, 0);
  assert.deepEqual(press(g, ['ArrowUp']).engineer.power, [{ sys: SYSTEM_KEYS[0], delta: 1 }]);
  assert.deepEqual(press(g, ['ArrowDown']).engineer.power, [{ sys: SYSTEM_KEYS[0], delta: -1 }]);
});

test('R-757: on the Engineer’s panel the keys are the other way round, as the systems are in a column there', () => {
  const s = openSpace();
  const g = screenOf(s, 'engineer', { engOpen: true });
  press(g, ['ArrowDown']);
  assert.equal(g.view.engRow, 1);
  press(g, ['ArrowUp']);
  assert.equal(g.view.engRow, 0);
  assert.deepEqual(press(g, ['ArrowRight']).engineer.power, [{ sys: SYSTEM_KEYS[0], delta: 1 }]);
  assert.deepEqual(press(g, ['ArrowLeft']).engineer.power, [{ sys: SYSTEM_KEYS[0], delta: -1 }]);
});

test('R-758: there are three posts: Captain, Gunner and Engineer', () => {
  assert.deepEqual(POSTS, ['captain', 'gunner', 'engineer']);
  const s = crewOf(3);
  assert.equal(addPlayer(s), null, 'and room for three players, one at each');
  assert.deepEqual(s.players.map((p) => p.post).sort(), ['captain', 'engineer', 'gunner']);
});

test('R-759: the Captain flies, docks, and decides when the ship undocks and jumps', () => {
  const s = crewOf(3);
  s.sectors[s.sector].star = false;
  // Only the Captain's orders fly the ship; the others' are not heard.
  runPlayers(s, { 1: { captain: { throttle: 1 } }, 2: { captain: { throttle: 1 } } }, 1);
  assert.equal(s.ship.throttle, 0);
  runPlayers(s, { 0: { captain: { throttle: 1 } } }, 1);
  assert.ok(s.ship.throttle > 0.5);
  // Docking and undocking.
  const w = wrecks(s)[0];
  dockAt(s, w);
  runPlayers(s, { 1: { captain: { dock: true } } }, DT);
  assert.equal(s.ship.docked, w.id, 'the Gunner cannot undock');
  runPlayers(s, { 0: { captain: { dock: true } } }, DT);
  assert.equal(s.ship.docked, null, 'the Captain can');
  // A jump.
  const to = s.sectors[s.sector].links[0];
  s.charts.push(to);
  s.ship.fuel = 100;
  runPlayers(s, { 1: { captain: { jump: to } }, 2: { captain: { jump: to } } }, DT);
  assert.equal(s.jump, null, 'nobody else starts a jump');
  runPlayers(s, { 0: { captain: { jump: to } } }, DT);
  assert.ok(s.jump && s.jump.to === to, 'the Captain does');
});

test('R-760: the Gunner works all the weapons', () => {
  const s = crewOf(2);
  // Room for every weapon.
  delete s.ship.mods.nose;
  delete s.ship.owned.nose;
  fit(s, 'heavy');
  fit(s, 'rockets');
  fit(s, 'bay');
  assert.ok(s.ship.mods.heavy && s.ship.mods.rockets && s.ship.mods.bay);
  const aim = { x: s.ship.x, y: s.ship.y - 300 };
  runPlayers(s, { 0: { gunner: { aim, fire: true, weapon: 1, darts: true } } }, 0.5);
  assert.equal(s.bolts.length, 0, 'not the Captain, with a Gunner aboard');
  assert.equal(s.ship.weapon, 'pulse');
  assert.equal(s.ship.dartsOut, false);
  runPlayers(s, { 1: { gunner: { aim, fire: true } } }, 0.5);
  assert.ok(s.bolts.length > 0, 'the Gunner fires');
  const seen = new Set([s.ship.weapon]);
  for (let i = 0; i < 4; i++) {
    stepPlayers(s, { 1: { gunner: { aim, weapon: 1 } } }, DT);
    seen.add(s.ship.weapon);
  }
  assert.deepEqual([...seen].sort(), ['heavy', 'pulse', 'rockets'], 'and changes between them');
  stepPlayers(s, { 1: { gunner: { aim, darts: true } } }, DT);
  assert.equal(s.ship.dartsOut, true, 'and sends the Darts out');
});

test('R-761: the Engineer shares the power between weapons, shield, engines and repair', () => {
  const s = crewOf(3);
  assert.deepEqual(Object.keys(s.ship.power).sort(), ['engines', 'repair', 'shields', 'weapons']);
  for (const [sys, delta] of [
    ['weapons', -1],
    ['shields', 1],
    ['engines', -1],
    ['repair', 1],
  ]) {
    const before = s.ship.power[sys];
    stepPlayers(s, { 0: { engineer: { power: [{ sys, delta }] } } }, DT);
    assert.equal(s.ship.power[sys], before, 'not by the Captain');
    stepPlayers(s, { 2: { engineer: { power: [{ sys, delta }] } } }, DT);
    assert.equal(s.ship.power[sys], before + delta, `the Engineer moves ${sys}`);
  }
});

test('R-762: the Engineer moves the repair crew between damaged parts on a picture of the ship', async () => {
  const { engineerClick, nodePos } = await import('../src/render/engineer.js');
  const s = crewOf(3);
  s.ship.nodes[0].hp = 40;
  s.ship.nodes[4].hp = 40;
  // A click on a part on the panel sends the crew there.
  const p = nodePos(s.ship.nodes[4]);
  const click = engineerClick(s, p.x, p.y, false);
  assert.deepEqual(click.repair && click.repair.node, 4);
  stepPlayers(s, { 2: { engineer: { power: [], repair: click.repair } } }, DT);
  assert.deepEqual(s.ship.crew.queue, [4]);
  runPlayers(s, {}, 6);
  assert.ok(s.ship.nodes[4].hp > 40, 'that part is mended');
  const q = nodePos(s.ship.nodes[0]);
  stepPlayers(s, { 2: { engineer: { power: [], repair: engineerClick(s, q.x, q.y, false).repair } } }, DT);
  assert.deepEqual(s.ship.crew.queue, [0], 'and is moved to another');
});

test('R-763: who goes in to loot leaves the post free for someone else, and gets it back on coming aboard again', () => {
  const s = crewOf(2);
  const w = openWreck(s);
  stepPlayers(s, { 1: { board: true } }, DT);
  assert.equal(playerById(s, 1).inside, w.id);
  assert.equal(holderOf(s, 'gunner'), null, 'the post is free');
  w.interior.guards = [];
  w.interior.turrets = [];
  stepPlayers(s, { 1: { away: { usePressed: true } } }, DT);
  assert.equal(playerById(s, 1).post, 'gunner', 'back at it');
});

test('R-765: a post that is left goes on as it was set', () => {
  const s = crewOf(1);
  s.sectors[s.sector].star = false;
  runPlayers(s, { 0: { captain: { throttle: 1, turn: 0 } } }, 2);
  const throttle = s.ship.throttle;
  stepPlayers(s, { 0: { take: 'engineer' } }, DT);
  stepPlayers(s, { 0: { engineer: { power: [{ sys: 'weapons', delta: 1 }] } } }, DT);
  const power = { ...s.ship.power };
  stepPlayers(s, { 0: { take: 'gunner' } }, DT);
  runPlayers(s, {}, 3);
  assert.equal(s.ship.throttle, throttle, 'the throttle stays');
  assert.deepEqual(s.ship.power, power, 'and so does the power');
});

test('R-766: the throttle stays when the Captain leaves the post, so that one player can fly and shoot', () => {
  const s = crewOf(1);
  s.sectors[s.sector].star = false;
  runPlayers(s, { 0: { captain: { throttle: 1 } } }, 2);
  stepPlayers(s, { 0: { take: 'gunner' } }, DT);
  const { x, y } = s.ship;
  runPlayers(s, { 0: { gunner: { aim: { x: s.ship.x, y: s.ship.y - 300 }, fire: true } } }, 2);
  assert.ok(s.ship.throttle > 0.9);
  assert.ok(dist(s.ship.x, s.ship.y, x, y) > 50, 'the ship flies on');
  assert.ok(s.bolts.length > 0, 'while the same player shoots');
});

test('R-767: a post can be held by only one player at a time', () => {
  const s = crewOf(3);
  for (const [who, post] of [
    [1, 'captain'],
    [2, 'gunner'],
    [0, 'engineer'],
  ]) {
    stepPlayers(s, { [who]: { take: post } }, DT);
    for (const p of POSTS) assert.ok(s.players.filter((q) => q.post === p).length <= 1, p);
  }
  assert.deepEqual(
    s.players.map((p) => p.post),
    ['captain', 'gunner', 'engineer'],
    'nobody took a held post',
  );
});

test('R-768: two players swap posts by asking for each other’s within a few seconds', () => {
  const s = crewOf(2);
  stepPlayers(s, { 1: { take: 'captain' } }, DT);
  runPlayers(s, {}, 3);
  stepPlayers(s, { 0: { take: 'gunner' } }, DT);
  assert.deepEqual(
    s.players.map((p) => p.post),
    ['gunner', 'captain'],
    'they swap',
  );
  stepPlayers(s, { 1: { take: 'gunner' } }, DT);
  runPlayers(s, {}, B.SWAP_TIME + 1);
  stepPlayers(s, { 0: { take: 'captain' } }, DT);
  assert.deepEqual(
    s.players.map((p) => p.post),
    ['gunner', 'captain'],
    'not when the first wish is long gone',
  );
});

test('R-770: the ship has five parts: WEAPONS, STEERING, REACTOR, SHIELD EMITTER and ENGINES', () => {
  const s = quiet();
  const names = ['WEAPONS', 'STEERING', 'REACTOR', 'SHIELD EMITTER', 'ENGINES'];
  assert.deepEqual(
    s.ship.nodes.map((n) => n.name),
    names,
  );
  assert.deepEqual(
    SHIP_GEOM.nodes.map((n) => n.name),
    names,
  );
});

test('R-771 R-796: the Captain sees STEERING and ENGINES in per cent and the Gunner WEAPONS, with the repair', async () => {
  const { COL } = await import('../src/config.js');
  const s = openSpace();
  s.ship.nodes[1].hp = 64;
  const cap = hudOf(s, 'captain');
  assert.ok(cap.includes('STEERING  64%') && cap.includes('ENGINES  100%'));
  assert.ok(!cap.some((t) => /^WEAPONS {2}\d/.test(t)), 'not the weapons');
  const gun = hudOf(s, 'gunner');
  assert.ok(gun.includes('WEAPONS  100%'));
  assert.ok(!gun.some((t) => /^(STEERING|ENGINES) {2}\d/.test(t)), 'not the others');
  // How the mending goes is said with it.
  s.ship.crew.queue = [1];
  s.ship.crew.at = 1;
  s.ship.crew.moving = null;
  assert.ok(hudOf(s, 'captain').includes('STEERING  64%  ·  REPAIRING'));
  // A critical part blinks: its colour changes with the time.
  s.ship.crew.queue = [];
  s.ship.nodes[0].hp = 10;
  const colour = (time) => {
    s.time = time;
    s.players[0].post = 'gunner';
    const g = screenOf(s, 'gunner');
    const f = fakeFont();
    drawHud(fakeCtx().ctx, s, g.view, { font: f.font }, null);
    return f.texts.find((t) => t.text.startsWith('WEAPONS  10%')).color;
  };
  assert.notEqual(colour(0.1), colour(0.8));
  assert.ok([colour(0.1), colour(0.8)].includes(COL.ember[2]));
});

test('R-772: the Engineer no longer marks damage or ships', () => {
  const s = openSpace();
  const v = still(s, 'gunboat', X0 + 100, Y0 - 100);
  const g = screenOf(s, 'engineer');
  const out = press(g, ['KeyT']);
  assert.ok(!('mark' in out.engineer), 'T gives the Engineer no mark');
  step(s, held({ engineer: { mark: { x: v.x, y: v.y }, power: [] } })(s), DT);
  assert.deepEqual(Object.keys(s.marks).sort(), ['captain', 'gunner'], 'there is no mark of the Engineer’s');
  assert.equal(s.marks.captain, null);
  assert.equal(s.marks.gunner, null);
});

test('R-773: the Captain and the Gunner have T to mark a ship for each other', async () => {
  const { drawMarks } = await import('../src/render/instruments.js');
  const s = openSpace();
  const v = still(s, 'gunboat', X0 + 100, Y0 - 100);
  assert.equal(press(screenOf(s, 'captain'), ['KeyT']).captain.mark, true);
  assert.ok(press(screenOf(s, 'gunner'), ['KeyT']).gunner.mark);
  step(s, held({ captain: { mark: true } })(s), DT);
  assert.equal(s.marks.captain, v.id);
  const f = fakeFont();
  drawMarks(fakeCtx().ctx, f.font, s, { x: s.ship.x, y: s.ship.y }, 'gunner');
  assert.ok(
    f.texts.some((t) => /MARKED/.test(t.text)),
    'the Gunner sees the Captain’s mark',
  );
});

test('R-774: the Captain has C for a course and B for the boarding radar', () => {
  const s = quiet();
  withWreck(s);
  const g = screenOf(s, 'captain');
  assert.equal(g.view.course, null);
  press(g, ['KeyC']);
  assert.ok(g.view.course !== null, 'C sets a course');
  const w = openWreck(s);
  step(s, { system: { board: [0] } }, DT);
  s.players[0].inside = null;
  s.players[0].post = 'captain';
  w.interior.avatars = [];
  pressView(g, 'captain', ['KeyB']);
  assert.equal(g.view.panel, 'radar', 'B opens the radar');
  pressView(g, 'radar', ['KeyB']);
  assert.equal(g.view.panel, null, 'and closes it');
});

test('R-775 R-799: the Gunner has a list of targets with the most dangerous first', async () => {
  const { targetsOf } = await import('../src/render/instruments.js');
  const s = openSpace();
  s.ship.mods.alarm = 3;
  const far = still(s, 'fighter', X0 + 500, Y0);
  const gunboat = still(s, 'gunboat', X0 + 150, Y0);
  const near = still(s, 'fighter', X0 + 120, Y0 + 50);
  still(s, 'freighter', X0 - 150, Y0, 'charter');
  const list = targetsOf(s).map((t) => t.v);
  assert.deepEqual(list, [gunboat, near, far], 'the one that hits hardest and is near first, only enemies');
  const gun = hudOf(s, 'gunner');
  assert.ok(gun.includes('TARGETS'));
  assert.equal(gun[gun.indexOf('TARGETS') + 1], 'GUNBOAT');
  assert.ok(!hudOf(s, 'captain').includes('TARGETS'), 'the list is the Gunner’s');
});

test('R-777: the boarding radar opens only for the Captain, and only when someone has been inside', () => {
  const s = quiet();
  withWreck(s);
  openWreck(s);
  const cap = screenOf(s, 'captain');
  pressView(cap, 'captain', ['KeyB']);
  assert.equal(cap.view.panel, null, 'nobody has been inside yet');
  step(s, { system: { board: [0] } }, DT);
  const w = wrecks(s)[0];
  w.interior.avatars = [];
  s.players[0].inside = null;
  for (const post of ['gunner', 'engineer']) {
    const g = screenOf(s, post);
    pressView(g, post, ['KeyB']);
    assert.notEqual(g.view.panel, 'radar', post);
  }
  const g = screenOf(s, 'captain');
  pressView(g, 'captain', ['KeyB']);
  assert.equal(g.view.panel, 'radar');
});

test('R-778: a system that the Engineer gives no power does not work at all', () => {
  const s = openSpace();
  s.ship.power.weapons = 0;
  run(s, { gunner: { aim: { x: s.ship.x, y: s.ship.y - 300 }, fire: true } }, 1);
  assert.equal(s.bolts.length, 0, 'no weapons');
  s.ship.power.repair = 0;
  s.ship.nodes[2].hp = 30;
  run(s, {}, 5);
  assert.equal(s.ship.nodes[2].hp, 30, 'no repairs');
  s.ship.power.shields = 0;
  run(s, {}, 3);
  assert.equal(s.ship.shield, 0, 'no shield');
  s.ship.power.engines = 0;
  run(s, { captain: { throttle: 1 } }, 2);
  assert.equal(s.ship.throttle, 0, 'no engines');
});

test('R-779 R-794: with no power to the engines the ship neither speeds up nor turns', () => {
  const s = openSpace();
  s.ship.power.engines = 0;
  const { heading } = s.ship;
  run(s, { captain: { throttle: 1, turn: 1 } }, 2);
  assert.equal(Math.hypot(s.ship.vx, s.ship.vy), 0, 'no thrust');
  assert.equal(s.ship.heading, heading, 'no turn');
  assert.ok(hudOf(s, 'captain').includes('ENGINES OFFLINE  ·  NO POWER'));
  assert.ok(!hudOf(s, 'gunner').includes('ENGINES OFFLINE  ·  NO POWER'), 'it is the Captain who is told');
  s.ship.power.engines = 2;
  run(s, { captain: { throttle: 1, turn: 1 } }, 1);
  assert.ok(Math.hypot(s.ship.vx, s.ship.vy) > 0 && s.ship.heading !== heading);
});

test('R-780: a shield without power falls in two seconds instead of at once', () => {
  const s = openSpace();
  s.ship.shield = 100;
  s.ship.power.shields = 0;
  run(s, {}, 1);
  assert.ok(s.ship.shield > 30 && s.ship.shield < 70, `half way after a second: ${s.ship.shield}`);
  run(s, {}, 1.05);
  assert.equal(s.ship.shield, 0);
});

test('R-781 R-795: the Captain sees only the power of the engines and the Gunner only that of the weapons', async () => {
  const { drawEngineer } = await import('../src/render/engineer.js');
  const s = openSpace();
  const cap = hudOf(s, 'captain');
  assert.ok(cap.includes('ENGINE POWER') && !cap.includes('WEAPON POWER'));
  const gun = hudOf(s, 'gunner');
  assert.ok(gun.includes('WEAPON POWER') && !gun.includes('ENGINE POWER'));
  for (const hud of [cap, gun]) assert.ok(!hud.includes('SHIELDS') && !hud.includes('REPAIR'));
  const f = fakeFont();
  const img = new Proxy({}, { get: (t, k) => ({ name: k }) });
  drawEngineer(fakeCtx().ctx, s, screenOf(s, 'engineer', { engOpen: true }).view, { font: f.font, img });
  for (const sys of ['WEAPONS', 'SHIELDS', 'ENGINES', 'REPAIR', 'POWER'])
    assert.ok(
      f.texts.some((t) => t.text === sys),
      sys,
    );
});

// The pictures drawn for the ship in space, with the given upgrades fitted.
async function shipSprites(mods) {
  const { drawSpace } = await import('../src/render/space.js');
  const s = openSpace();
  Object.assign(s.ship.mods, mods);
  const { ctx, calls } = fakeCtx();
  globalThis.document ||= { createElement: () => ({ getContext: () => fakeCtx().ctx }) };
  const img = new Proxy({}, { get: (t, k) => (typeof k === 'string' ? { name: k, width: 8, height: 8 } : undefined) });
  const g = screenOf(s, 'captain', { lights: false });
  drawSpace(ctx, s, g.view, { img, font: fakeFont().font });
  return calls.filter((c) => c.fn === 'drawImage').map((c) => c.args[0] && c.args[0].name);
}
const EVERY_PART = Object.fromEntries(
  Object.keys(CATALOG)
    .filter((id) => kindOf(id) === 'part')
    .map((id) => [id, 1]),
);

test('R-782: the players’ ship is always the same frigate', async () => {
  assert.ok((await shipSprites({})).includes('frigate'));
  assert.ok((await shipSprites(EVERY_PART)).includes('frigate'), 'with everything fitted it is still the frigate');
  assert.ok(
    Object.values(CATALOG).every((item) => !/SHIP|FRIGATE|HULL CLASS/.test(item.name) || item.kind === 'slot'),
    'and no other ship is sold',
  );
});

test('R-783: the upgrades show on the hull', async () => {
  const bare = await shipSprites({});
  assert.ok(!bare.some((n) => /^mod_/.test(n || '')));
  const fitted = await shipSprites({ armor: 1, heavy: 1, rockets: 1, bay: 1, emit: 1 });
  for (const m of ['armor', 'heavy', 'rockets', 'bay', 'emit']) assert.ok(fitted.includes('mod_' + m), m);
});

test('R-784: there are two kinds of slot: hardpoints on the hull and system slots', () => {
  assert.deepEqual(SLOT_KINDS, ['hull', 'system']);
  const parts = Object.keys(CATALOG).filter((id) => kindOf(id) === 'part');
  assert.ok(parts.length > 10);
  const kinds = new Set(parts.map((id) => CATALOG[id].slot).filter((k) => k !== null));
  assert.deepEqual([...kinds].sort(), ['hull', 'system'], 'a part takes a hardpoint, a system slot, or none');
  assert.ok(parts.some((id) => CATALOG[id].slot === 'hull') && parts.some((id) => CATALOG[id].slot === 'system'));
  const s = quiet();
  for (const role of Object.keys(s.ship.roleSlots)) assert.deepEqual(Object.keys(s.ship.roleSlots[role]), SLOT_KINDS);
});

test('R-785: the fighter bay is an upgrade', () => {
  assert.equal(kindOf('bay'), 'part');
  assert.ok(CATALOG.bay.price > 0);
  const s = openSpace();
  step(s, { gunner: { darts: true } }, DT);
  run(s, {}, 1);
  assert.equal(s.darts.length, 0, 'no Darts without it');
  fit(s, 'bay');
  s.ship.dartsOut = false;
  step(s, { gunner: { darts: true } }, DT);
  run(s, {}, 1);
  assert.equal(s.darts.length, 1, 'bought, it gives a Dart');
});

test('R-786: inside, the role is the post that was left on going in, and each of the three has a small bonus', () => {
  for (const post of POSTS) {
    const s = withWreck(quiet());
    s.players[0].post = post;
    openWreck(s);
    step(s, { system: { board: [0] } }, DT);
    assert.equal(wrecks(s)[0].interior.avatars[0].role, post);
  }
  // The bonus: the Gunner's rifle, the Engineer's speed with locks, and the Captain's radar.
  assert.ok(B.ROLE_RIFLE > 1 && B.ROLE_HACK > 1 && B.RADAR_REACH > 0);
});

test('R-787: the Gunner does 25 per cent more damage with the rifle', () => {
  const dmg = (role) => {
    const { s, it, av } = inWreck();
    it.guards = [];
    it.turrets = [];
    av.role = role;
    step(s, { away: { 0: { aim: { x: av.x + 50, y: av.y }, fire: true } } }, DT);
    return it.bolts[0].dmg;
  };
  assert.ok(Math.abs(dmg('gunner') / dmg('captain') - 1.25) < 1e-9);
  assert.equal(dmg('engineer'), dmg('captain'));
});

test('R-792: one player alone moves freely between the posts, and what was set on a post goes on when it is left', () => {
  const s = crewOf(1);
  s.sectors[s.sector].star = false;
  for (const post of ['gunner', 'engineer', 'captain', 'engineer', 'gunner']) {
    stepPlayers(s, { 0: { take: post } }, DT);
    assert.equal(s.players[0].post, post);
  }
  stepPlayers(s, { 0: { take: 'captain' } }, DT);
  runPlayers(s, { 0: { captain: { throttle: 1 } } }, 1);
  stepPlayers(s, { 0: { take: 'engineer' } }, DT);
  runPlayers(s, { 0: { engineer: { power: [{ sys: 'repair', delta: -1 }] } } }, DT);
  const set = { throttle: s.ship.throttle, power: { ...s.ship.power } };
  stepPlayers(s, { 0: { take: 'gunner' } }, DT);
  runPlayers(s, {}, 2);
  assert.equal(s.ship.throttle, set.throttle);
  assert.deepEqual(s.ship.power, set.power);
});

test('R-793: no post does anything by itself, so a Gunner post nobody holds does not fire', () => {
  const s = openSpace();
  s.ship.hull = s.ship.shield = 1e6;
  still(s, 'fighter', X0 + 150, Y0, PIRATE, 1e5);
  let fired = 0;
  for (let i = 0; i < Math.round(6 / DT); i++) {
    stepPlayers(s, {}, DT);
    fired += s.bolts.filter((b) => b.side === CREW).length;
  }
  assert.equal(fired, 0);
});

test('R-797: the Engineer’s screen shows the upgrades fitted and what a damage does, such as GUNS AT 70%', async () => {
  const { drawEngineer } = await import('../src/render/engineer.js');
  const s = openSpace();
  s.ship.mods.heavy = 1;
  s.ship.mods.core = 1;
  const img = new Proxy({}, { get: (t, k) => ({ name: k }) });
  const shown = () => {
    const f = fakeFont();
    drawEngineer(fakeCtx().ctx, s, screenOf(s, 'engineer', { engOpen: true }).view, { font: f.font, img });
    return f.texts.map((t) => t.text);
  };
  const whole = shown();
  assert.ok(whole.some((t) => /HEAVY LASER/.test(t)) && whole.some((t) => /CORE/.test(t)), 'what is fitted');
  s.ship.nodes[0].hp = 60;
  assert.ok(shown().includes('GUNS AT 70%'), 'what the damage does');
});

test('R-800: the Captain sets a course for a place on the map with C, and sees how far, how long and which way to turn', async () => {
  const { drawCourse } = await import('../src/render/instruments.js');
  const s = openSpace();
  s.known = [{ id: 999, x: X0 + 1000, y: Y0, name: 'SPOT' }];
  const g = screenOf(s, 'captain');
  press(g, ['KeyC']);
  assert.equal(g.view.course, 999);
  s.ship.vx = 100;
  const f = fakeFont();
  drawCourse(fakeCtx().ctx, f.font, s, g.view, g.view.cam);
  const line = f.texts.map((t) => t.text).find((t) => / M {2}· /.test(t));
  assert.equal(line, '100 M  ·  0:10  ·  RIGHT 90');
});

test('R-801: the Engineer mends the ship without it costing anything', () => {
  const s = openSpace();
  s.purses.captain = s.purses.gunner = s.purses.engineer = 500;
  s.ship.nodes[0].hp = 30;
  s.ship.hull = 100;
  step(s, { engineer: { power: [], repair: { node: 0 } } }, DT);
  run(s, {}, 15);
  assert.ok(s.ship.nodes[0].hp > 60);
  assert.deepEqual(s.purses, { captain: 500, gunner: 500, engineer: 500 });
});

test('R-802: a repair at a station mends everything at once, for 0.25 credits a point of damage among friends and 0.50 among', () => {
  const s = gathered();
  s.ship.hull -= 100;
  s.ship.nodes[0].hp = 0;
  const points = 100 + 100 * 0.3;
  const friend = stations(s).find((st) => st.align === 'friendly');
  const neutral = stations(s).find((st) => st.align === 'neutral');
  assert.equal(servicePrices(s, friend).repair.price, Math.ceil(points * 0.25));
  assert.equal(servicePrices(s, neutral).repair.price, Math.ceil(points * 0.5));
  dockAt(s, neutral);
  s.purses.captain = 1000;
  step(s, { shop: [{ action: 'repair' }] }, DT);
  assert.equal(s.ship.hull, B.HULL_MAX);
  assert.ok(
    s.ship.nodes.every((n) => n.hp === 100),
    'all of it at once',
  );
  assert.equal(s.purses.captain, 1000 - Math.ceil(points * 0.5));
});

test('R-803: losing the ship costs no credits, and the last save is loaded again', async () => {
  const { packSave } = await import('../src/saves.js');
  const s = openSpace();
  s.purses.captain = s.purses.gunner = s.purses.engineer = 321;
  const save = JSON.parse(JSON.stringify(packSave(s, 0)));
  damageShip(s, 1e6, { x: s.ship.x, y: s.ship.y });
  step(s, {}, DT);
  assert.equal(s.over, true, 'the ship is lost');
  assert.deepEqual(s.purses, { captain: 321, gunner: 321, engineer: 321 }, 'and no credits with it');
  assert.ok(!save.state.over && save.state.purses.captain === 321, 'the save holds the game as it was');
  const fs = await import('node:fs');
  const main = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(main, /LOAD THE LAST SAVE', go: \(\) => load\(latest\)/, 'and is what R loads after a loss');
});

// ---------- inside: weapons, guards and turrets ----------
// A guard that stands looking away from the boarder, the given distance off.
function guardNear(far = 50) {
  const x = sneaking();
  const { at, toward } = spotNear(x.it, x.av, far);
  postGuard(x.g, at, toward + Math.PI);
  x.s.players[0].hp = 1e4;
  return { ...x, toward };
}
const shoot = (s, av, at) => step(s, { away: { 0: { aim: { x: at.x, y: at.y }, fire: true } } }, DT);
// Boarding gear of the given role, bought.
function withTranq(s, role = 'captain') {
  s.ship.mods['tranq.' + role] = 1;
  return s;
}

test('R-693: shots from ordinary weapons are heard and set off the alarm', () => {
  const { s, it, av, g } = guardNear(120);
  assert.equal(it.mood, 'lockdown');
  shoot(s, av, { x: av.x - 40, y: av.y });
  assert.equal(it.mood, 'alarm', 'a rifle shot is heard');
  assert.equal(g.mode, 'alert');
});

test('R-694: the tranq gun makes no sound', () => {
  const { s, it, av, g } = guardNear(50);
  av.darts = B.TRANQ_DARTS;
  av.weapon = 'tranq';
  shoot(s, av, g);
  run(s, away, 1);
  assert.ok(g.sleep > 0, 'the guard is hit');
  assert.equal(it.mood, 'lockdown', 'and nobody heard it');
});

test('R-695: a tranq gun is bought in the armory and puts guards to sleep', () => {
  for (const id of ['tranq.captain', 'tranq.gunner', 'tranq.engineer']) assert.equal(CATALOG[id].tab, 'armory');
  const plain = sneaking();
  assert.equal(plain.av.darts, 0, 'without it there is none');
  const s = withTranq(quiet());
  const st = turnHostile(s, stations(s)[0]);
  s.ship.y = st.y + 2000;
  dockAt(s, st);
  st.lock = 'open';
  step(s, { system: { board: [0] } }, DT);
  const av = st.interior.avatars[0];
  assert.equal(av.darts, B.TRANQ_DARTS, 'bought, the boarder carries it');
  const { at, toward } = spotNear(st.interior, av, 50);
  const g = st.interior.guards[0];
  st.interior.guards = [g];
  postGuard(g, at, toward + Math.PI);
  step(s, { away: { 0: { swap: true } } }, DT);
  shoot(s, av, g);
  run(s, away, 1);
  assert.ok(g.sleep > 0, 'and a dart puts a guard to sleep');
});

test('R-696: a guard put to sleep wakes after 30 seconds', () => {
  const { s, it, g } = guardNear(150);
  g.sleep = B.TRANQ_SLEEP;
  run(s, away, 29);
  assert.ok(g.sleep > 0, 'still asleep after 29 seconds');
  run(s, away, 1.2);
  assert.ok(g.sleep <= 0, 'awake after 30');
  assert.equal(it.mood, 'lockdown');
});

test('R-697: who walks up to a sleeping guard before it wakes can take it down with the TAKE DOWN button', async () => {
  const { actionsOf } = await import('../src/actions.js');
  const { s, av, g, toward } = guardNear(30);
  g.sleep = B.TRANQ_SLEEP;
  Object.assign(av, { x: g.x + Math.sin(toward) * 8, y: g.y - Math.cos(toward) * 8 });
  const acts = actionsOf({ state: s, me: s.players[0] }, 'away');
  assert.ok(
    acts.some((a) => a.label === 'TAKE DOWN'),
    'the button is there',
  );
  step(s, { away: { 0: { usePressed: true } } }, DT);
  assert.equal(g.down, true);
  // An awake guard cannot be taken down that way.
  const other = guardNear(30);
  Object.assign(other.av, { x: other.g.x + Math.sin(other.toward) * 8, y: other.g.y - Math.cos(other.toward) * 8 });
  assert.ok(!actionsOf({ state: other.s, me: other.s.players[0] }, 'away').some((a) => a.label === 'TAKE DOWN'));
  step(other.s, { away: { 0: { usePressed: true } } }, DT);
  assert.ok(!other.g.down);
});

test('R-698: a guard that is taken down is gone for the rest of the boarding, but its body lies there for another guard to find', () => {
  const { s, it, av, g, toward } = guardNear(30);
  g.sleep = B.TRANQ_SLEEP;
  const stood = { x: av.x, y: av.y };
  Object.assign(av, { x: g.x + Math.sin(toward) * 8, y: g.y - Math.cos(toward) * 8 });
  step(s, { away: { 0: { usePressed: true } } }, DT);
  run(s, away, B.TRANQ_SLEEP + 5);
  assert.equal(g.down, true, 'it does not wake');
  assert.ok(it.guards.includes(g), 'the body is still there');
  assert.equal(it.mood, 'lockdown');
  const other = { ...JSON.parse(JSON.stringify(g)), id: s.nextId++, down: false, sleep: 0 };
  it.guards.push(other);
  av.lamp = false;
  Object.assign(av, stood);
  postGuard(other, { x: g.x + Math.sin(toward) * 14, y: g.y - Math.cos(toward) * 14 }, toward + Math.PI);
  run(s, away, 0.3);
  assert.equal(it.mood, 'alarm', 'found by another guard, it gives the crew away');
});

test('R-699: the tranq gun has six darts each docking', () => {
  const s = withTranq(quiet());
  const st = turnHostile(s, stations(s)[0]);
  s.ship.y = st.y + 2000;
  dockAt(s, st);
  st.lock = 'open';
  step(s, { system: { board: [0] } }, DT);
  const it = st.interior;
  const av = it.avatars[0];
  it.guards = [];
  assert.equal(av.darts, 6);
  step(s, { away: { 0: { swap: true } } }, DT);
  for (let i = 0; i < 8; i++) {
    av.cool = 0;
    shoot(s, av, { x: av.x + 40, y: av.y });
  }
  assert.equal(av.darts, 0, 'six and no more');
  // Out through the airlock and in again on the same docking: what was left, and no new darts (RB9).
  Object.assign(av, { x: it.entry.x, y: it.entry.y });
  run(s, { away: { 0: { usePressed: true } } }, 2);
  assert.equal(s.players[0].inside, null);
  s.players[0].tele = 0;
  s.players[0].post = 'captain';
  for (let i = 0; i < 60 && s.players[0].inside === null; i++) step(s, { system: { board: [0] } }, DT);
  assert.equal(st.interior.avatars[0].darts, 0);
});

test('R-700: a key changes between the tranq gun and the rifle', () => {
  const { s, st, av } = sneaking();
  av.darts = 6;
  const g = screenOf(s, null);
  s.players[0].inside = st.id;
  const out = press(g, ['KeyR']);
  assert.equal(out.away.swap, true, 'R');
  assert.equal(av.weapon, 'rifle');
  step(s, { away: { 0: out.away } }, DT);
  assert.equal(av.weapon, 'tranq');
  step(s, { away: { 0: press(g, ['KeyR']).away } }, DT);
  assert.equal(av.weapon, 'rifle');
});

test('R-702: the turrets of a station are only after its enemies', () => {
  // On a station that trades with the crew there is no turret to turn on them.
  const s = gathered();
  const { it } = atMainframe(s, nonHome(s), 'captain');
  run(s, away, 3);
  assert.equal(it.turrets.length, 0);
  // A turret the Engineer has turned fires at the guards, and not at the crew.
  const t = facingTurret();
  t.t.turned = 60;
  const hp = t.s.players[0].hp;
  run(t.s, away, 3);
  assert.equal(t.s.players[0].hp, hp);
  assert.ok(!t.it.bolts.some((b) => b.owner === 'enemy'));
  assert.equal(t.it.mood, 'lockdown');
});

test('R-703: the turrets of a station cannot be destroyed', () => {
  const { s, it, t } = facingTurret();
  t.rest = t.heading = t.rest + Math.PI;
  run(s, { away: { 0: { aim: { x: t.x, y: t.y }, fire: true } } }, 3);
  assert.equal(t.hp, B.TURRET_HP);
  assert.ok(it.turrets.includes(t));
  step(s, { away: { 0: { grenade: { x: t.x, y: t.y } } } }, DT);
  run(s, away, 2);
  assert.ok(it.turrets.includes(t), 'not by a grenade either');
});

test('R-704: a grenade puts a turret of a station out for 20 seconds', () => {
  const { s, it, av, t } = facingTurret();
  t.rest = t.heading = t.rest + Math.PI;
  step(s, { away: { 0: { grenade: { x: t.x, y: t.y } } } }, DT);
  run(s, away, 1);
  const out = t.out;
  assert.ok(out > 18 && out <= 20, `out for ${out} s more`);
  t.rest = t.heading = headingTo(av.x - t.x, av.y - t.y);
  it.mood = 'lockdown';
  it.bolts = [];
  run(s, away, out - 0.5);
  assert.ok(!it.bolts.some((b) => b.owner === 'enemy') && it.mood === 'lockdown', 'it does nothing meanwhile');
  run(s, away, 1.5);
  assert.equal(it.mood, 'alarm', 'and then it sees again');
});

test('R-705: a turret sees a narrow cone straight ahead, and whoever steps into it is fired on and the alarm goes', () => {
  const { s, it, t, toward } = facingTurret();
  // Just outside the narrow cone, it sees nothing.
  const side = toward + Math.PI + B.TURRET_FOV + 0.1;
  t.rest = t.heading = side;
  run(s, away, 2);
  assert.equal(it.mood, 'lockdown');
  assert.equal(t.hot, 0);
  t.rest = t.heading = toward;
  it.bolts = [];
  const hp = s.players[0].hp;
  run(s, away, 1);
  assert.equal(it.mood, 'alarm');
  assert.ok(s.players[0].hp < hp || it.bolts.some((b) => b.owner === 'enemy'), 'and it fires');
});

test('R-706: the cone of a turret is still while it watches, and once someone has stepped in it follows them within a limited arc', () => {
  const { s, it, av, t, toward } = facingTurret();
  const rest = toward + Math.PI;
  t.rest = t.heading = rest;
  run(s, away, 3);
  assert.equal(t.heading, rest, 'still while it watches');
  t.rest = t.heading = toward;
  run(s, away, 0.3);
  assert.ok(t.hot > 0);
  // The boarder steps aside, outside the cone and inside the arc: it follows.
  const aside = toward + 0.7;
  const p = { x: t.x + Math.sin(aside) * 60, y: t.y - Math.cos(aside) * 60 };
  if (!blocked(it, p.x, p.y, 5) && los(it, t.x, t.y, p.x, p.y)) {
    Object.assign(av, p);
    run(s, away, 1);
    assert.ok(Math.abs(angleDiff(t.heading, aside)) < 0.2, 'it follows');
  }
  // Never further than the arc from where it rests.
  const behind = toward + Math.PI / 2 + 0.3;
  Object.assign(av, { x: t.x + Math.sin(behind) * 20, y: t.y - Math.cos(behind) * 20 });
  for (let i = 0; i < 60; i++) {
    step(s, away, DT);
    assert.ok(Math.abs(angleDiff(t.heading, t.rest)) <= B.TURRET_ARC + 1e-6);
  }
});

test('R-707: a turret that has lost its target for a while goes back to how it rests', () => {
  const { s, it, av, t, toward } = facingTurret();
  run(s, away, 0.3);
  assert.ok(t.hot > 0);
  t.heading = toward + 0.5;
  const behind = toward + Math.PI;
  Object.assign(av, { x: t.x + Math.sin(behind) * 12, y: t.y - Math.cos(behind) * 12 });
  it.mood = 'lockdown';
  run(s, away, 1);
  assert.ok(t.hot > 0, 'it waits a while');
  run(s, away, B.TURRET_HOLD + 3);
  assert.equal(t.hot, 0);
  assert.ok(Math.abs(angleDiff(t.heading, t.rest)) < 0.05);
});

test('R-708: the Engineer can turn a turret to the crew’s side for a while', () => {
  const { s, av, t } = facingTurret();
  t.rest = t.heading = t.rest + Math.PI;
  Object.assign(av, { x: t.x + Math.sin(t.rest) * -14, y: t.y - Math.cos(t.rest) * -14 });
  av.role = 'captain';
  run(s, { away: { 0: { use: true } } }, B.TURRET_TURN_TIME + 0.5);
  assert.equal(t.turned, 0, 'only the Engineer');
  av.role = 'engineer';
  run(s, { away: { 0: { use: true } } }, B.TURRET_TURN_TIME + 0.1);
  assert.ok(t.turned > 0, 'the Engineer turns it');
  run(s, away, B.TURRET_TURNED + 0.5);
  assert.ok(t.turned <= 0, 'for a while');
});

test('R-709: the players’ own turrets are used once and are gone when the fight is over', () => {
  const { s, it, av } = inWreck();
  it.turrets = [];
  av.sentries = 1;
  const g = { ...JSON.parse(JSON.stringify(it.guards[0])), id: s.nextId++, mode: 'alert', seen: { x: av.x, y: av.y } };
  g.lost = 0;
  const far = it.rooms.map((r) => r.mid).find((p) => !los(it, p.x, p.y, av.x, av.y));
  Object.assign(g, far);
  it.guards = [g];
  step(s, { away: { 0: { deploy: true } } }, DT);
  assert.equal(it.sentries.length, 1);
  assert.equal(av.sentries, 0, 'used up');
  step(s, { away: { 0: { deploy: true } } }, DT);
  assert.equal(it.sentries.length, 1, 'there is no second');
  it.guards = [];
  run(s, away, B.SENTRY_LINGER + 0.5);
  assert.equal(it.sentries.length, 0, 'gone once the fight is over');
});
