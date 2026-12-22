// The mainframe on every station, taking a station that trades with the crew, bounties, and attacks on the
// stations that the crew owns. See docs/station-boarding.md, sections 8, 9 and 14.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../src/sim/state.js';
import { step } from '../src/sim/step.js';
import { thingsOf } from '../src/sim/things.js';
import { tryBoard, createInterior } from '../src/sim/boarding.js';
import { createWreck, gatherForTesting } from '../src/sim/sectors.js';
import { USES } from '../src/sim/furnish.js';
import { waysFrom, solidAt, solidTile, TILE } from '../src/sim/floor.js';
import { takeOver, stationShieldMax, gunHpMax, allStations, servicePrices, remountGuns } from '../src/sim/stations.js';
import { moodOf, enemies, HUNTER } from '../src/sim/sides.js';
import { startSiege, attackChoices, riskOf } from '../src/sim/siege.js';
import { hurtVessel } from '../src/sim/vessels.js';
import { guardKind, GUARD_KINDS, newGuard } from '../src/sim/guards.js';
import { B } from '../src/sim/balance.js';
import { dist } from '../src/sim/util.js';
import { fillPurses } from '../src/sim/purses.js';
import { oldShip } from './helpers.js';
import { cutPower } from '../src/sim/pressure.js';

const DT = 1 / 20;
// A station of every side stands near the start, as in a test game, but the ship has nothing bought.
const quiet = (seed = 1) => {
  const s = createState(seed);
  oldShip(s);
  gatherForTesting(s);
  s.spawn.timer = 1e9;
  s.raidTimer = 1e9;
  s.traffic.timer = 1e9;
  s.siegeTimer = 1e9;
  return s;
};
const run = (s, cmds, seconds) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) step(s, typeof cmds === 'function' ? cmds(s) : cmds, DT);
  return s;
};
const post = (s) => thingsOf(s, 'station').find((st) => !st.home);
const yard = (s) => thingsOf(s, 'station').find((st) => st.home);
// The ship docked at a station, and player 0 inside it, standing at its mainframe.
function inside(s, st, role = 'captain') {
  s.ship.docked = st.id;
  s.ship.vx = s.ship.vy = 0;
  s.ship.x = st.x;
  s.ship.y = st.y + 120;
  st.lock = 'open';
  s.players[0].post = role;
  assert.ok(tryBoard(s, 0), 'the player goes aboard');
  const it = st.interior;
  const av = it.avatars[0];
  av.x = it.mainframe.x;
  av.y = it.mainframe.y;
  return { it, av };
}
const order = (s, o) => step(s, { away: { 0: {} }, mainframe: [{ player: 0, ...o }] }, DT);
// A station that counts the crew as an enemy, with its guns and guards out of the way.
function hostile(s) {
  const st = post(s);
  s.standing[st.side] = -100;
  step(s, {}, DT);
  assert.equal(st.align, 'hostile');
  for (const g of st.guns) g.hp = 0;
  return st;
}
// A station of the crew's with the first level of guns bought, so that it has guns (R-1163).
function withGuns(st) {
  st.defense = { ...st.defense, guns: 1 };
  remountGuns(st);
  return st;
}
// Off to the next sector, as a real jump does it.
function jumpAway(s, to = s.sectors[s.sector].links[0]) {
  s.ship.docked = null;
  for (const p of s.players) p.inside = null;
  s.charts.push(to);
  s.ship.fuel = 1e4;
  s.jump = { to, t: 1e4 };
  step(s, {}, DT);
  assert.equal(s.sector, to);
  // Nothing happens by itself there either.
  s.spawn.timer = s.raidTimer = s.traffic.timer = 1e9;
}

// ---------- the mainframe ----------
test('every station has a mainframe as far in as it goes, and the desks of a trading station stand elsewhere', () => {
  const s = quiet();
  const st = post(s);
  const { it } = inside(s, st);
  assert.ok(it.mainframe, 'a trading station has one');
  for (const d of it.desks) assert.ok(dist(d.x, d.y, it.mainframe.x, it.mainframe.y) > 20, 'no desk at it');
  const vault = it.rooms[it.vault].mid;
  assert.ok(vault.x !== it.mainframe.x || vault.y !== it.mainframe.y, 'it is not in the vault');
});

test('a hack reads the plan, then only the Engineer takes control, and the trace sounds the alarm', () => {
  const s = quiet();
  const st = hostile(s);
  const { it, av } = inside(s, st, 'gunner');
  it.guards = [];
  order(s, { action: 'hack', level: 1 });
  assert.equal(it.hack, null, 'level 2 is the Engineer’s');
  order(s, { action: 'hack', level: 0 });
  run(s, { away: { 0: {} } }, B.HACK_TIME[0] + 0.2);
  assert.equal(it.plan, true, 'the floor plan is read');
  assert.equal(it.mood, 'lockdown', 'level 1 alone does not give the crew away');
  assert.ok(Math.abs(it.trace - B.HACK_TRACE[0]) < 0.02, 'but the trace has filled a little');
  av.role = 'engineer';
  order(s, { action: 'hack', level: 1 });
  run(s, { away: { 0: {} } }, B.HACK_TIME[1] / B.ROLE_HACK + 0.2);
  assert.ok(it.blackout > 0, 'cameras and turrets are off');
  assert.equal(it.doorOpen, true, 'and the vault is open');
  order(s, { action: 'hack', level: 2 });
  assert.equal(it.hack, null, 'R-1167: the base is not given up while it has power');
  cutPower(s, st, false);
  assert.equal(it.mood, 'lockdown', 'R-1167: put out quietly, nobody knows yet');
  order(s, { action: 'hack', level: 2 });
  run(s, { away: { 0: {} } }, 2);
  // Walking away pauses the work.
  const had = it.work[2];
  av.x += 60;
  run(s, { away: { 0: {} } }, 2);
  assert.equal(it.work[2], had, 'nothing happens while nobody stands at the mainframe');
  av.x -= 60;
  run(s, { away: { 0: {} } }, B.HACK_TIME[2] / B.ROLE_HACK);
  assert.equal(st.side, 'crew', 'level 3 takes the station');
});

test('anyone can take a station from its mainframe, so that one player alone is never locked out', () => {
  const s = quiet();
  const st = hostile(s);
  const { it } = inside(s, st, 'captain');
  it.guards = [];
  cutPower(s, st, false);
  order(s, { action: 'hack', level: 2 });
  run(s, { away: { 0: {} } }, B.HACK_TIME[2] + 0.2);
  assert.equal(st.side, 'crew');
  assert.equal(it.mood, null, 'it is calm inside once it is theirs');
});

test('the alarm sounds before a whole takeover is done, even without the first levels', () => {
  const s = quiet();
  const st = hostile(s);
  const { it } = inside(s, st, 'captain');
  it.guards = [];
  cutPower(s, st, false);
  order(s, { action: 'hack', level: 2 });
  run(s, { away: { 0: {} } }, B.HACK_TIME[2] * 0.95);
  assert.equal(it.mood, 'alarm');
});

// ---------- the crew's own station ----------
test('a station of the crew’s is not mended by itself, but from its mainframe, also from another sector', () => {
  const s = quiet();
  const st = post(s);
  takeOver(s, st);
  withGuns(st);
  st.hp = 500;
  st.guns[0].hp = 0;
  st.lastHit = -1e3;
  run(s, {}, 30);
  assert.equal(st.hp, 500, 'no mending by itself');
  inside(s, st);
  order(s, { action: 'fix', part: 'hull' });
  assert.equal(st.fix, 'hull');
  jumpAway(s);
  run(s, {}, (B.STATION_HP - 500) / B.STATION_FIX_HULL + 1);
  assert.equal(st.hp, B.STATION_HP, 'the hull is whole again while the crew was away');
  assert.equal(st.fix, null);
});

test('R-1115: a mended gun waits to be switched on, and defence is bought from what the station has saved', () => {
  const s = quiet();
  const st = post(s);
  takeOver(s, st);
  withGuns(st);
  st.guns[1].hp = 0;
  inside(s, st);
  order(s, { action: 'fix', part: 1 });
  run(s, { away: { 0: {} } }, gunHpMax(st) / B.STATION_FIX_GUN + 1);
  assert.equal(st.guns[1].hp, gunHpMax(st));
  assert.equal(st.guns[1].off, true, 'it is mended but off');
  order(s, { action: 'switchOn', gun: 1 });
  assert.equal(st.guns[1].off, false);
  fillPurses(s, 5000);
  st.purse = 100;
  order(s, { action: 'upgrade', what: 'shield' });
  assert.equal(st.defense.shield, 0, 'not before the station has saved enough, whatever the crew has');
  st.purse = 1000;
  order(s, { action: 'upgrade', what: 'shield' });
  assert.equal(st.defense.shield, 1);
  assert.equal(st.purse, 1000 - B.DEFENSE_PRICE[0], 'paid by the station');
  assert.equal(s.purses.captain, 5000, 'not by the crew');
  assert.equal(st.shield, stationShieldMax(st), 'the stronger shield is there at once');
  assert.ok(stationShieldMax(st) > B.STATION_SHIELD);
});

// ---------- taking a station that trades with the crew ----------
test('taking a free station from the inside: red alert, help, and a bounty once it is taken', () => {
  const s = quiet();
  const st = post(s);
  const { it } = inside(s, st, 'engineer');
  const others = { ...s.standing };
  order(s, { action: 'seize' });
  assert.equal(it.trade, true, 'R-1167: not while the base has power');
  cutPower(s, st, false);
  order(s, { action: 'seize' });
  assert.equal(it.trade, false);
  assert.equal(it.mood, 'alarm', 'the alarm sounds at once');
  assert.ok(it.guards.length >= B.SEIZE_GUARDS && it.guards.every((g) => g.mode === 'alert'), 'guards come');
  assert.equal(s.standing[st.side], -B.SEIZE_STANDING);
  assert.ok(enemies(s, 'crew', st.side), 'its guns turn on the ship');
  assert.equal(s.players[0].inside, st.id, 'nobody is thrown out');
  assert.equal(s.hunt.side, HUNTER, 'a free station sends bounty hunters');
  it.guards = [];
  s.players[0].hp = 1e4;
  run(s, { away: { 0: {} } }, B.SEIZE_TIME / B.ROLE_HACK + 0.5);
  assert.equal(st.side, 'crew');
  assert.ok(s.bounty && s.bounty.amount === B.BOUNTY, 'a bounty is put on the crew');
  for (const side of ['charter', 'wardens', 'drifters']) assert.equal(s.standing[side], others[side] - B.SEIZE_RUMOUR);
  // Counted as the group comes in: the guns of the station the crew has just taken may soon shoot one down.
  for (let t = 0; t < B.HUNT_FIRST + 1 && !(s.hunt && s.hunt.out); t += DT) step(s, { away: { 0: {} } }, DT);
  const group = s.vessels.filter((v) => v.hunt && v.side === HUNTER);
  assert.deepEqual(group.map((v) => v.kind).sort(), ['fighter', 'fighter', 'gunboat'], 'two fighters and a gunboat');
});

test('a bounty is paid at a station that trades, or dropped when three groups of hunters are beaten', () => {
  const s = quiet();
  s.bounty = { amount: B.BOUNTY, beaten: 0, from: 'X' };
  s.hunt = { side: HUNTER, timer: 0, out: false };
  step(s, {}, DT);
  const group = s.vessels.filter((v) => v.hunt);
  assert.equal(group.length, 3);
  // Paying at the yard: the hunters give up and leave.
  const st = yard(s);
  s.ship.docked = st.id;
  fillPurses(s, 1000);
  assert.equal(servicePrices(s, st).bounty.price, B.BOUNTY);
  step(s, { shop: [{ action: 'bounty' }] }, DT);
  assert.equal(s.bounty, null);
  assert.ok(
    group.every((v) => v.fleeing),
    'they leave',
  );
  // Beaten three times, the bounty is dropped without paying.
  const t = quiet();
  t.bounty = { amount: B.BOUNTY, beaten: 0, from: 'X' };
  for (let n = 0; n < B.BOUNTY_GROUPS; n++) {
    t.hunt = { side: HUNTER, timer: 0, out: false };
    step(t, {}, DT);
    for (const v of t.vessels.filter((x) => x.hunt)) hurtVessel(t, v, 1e4);
    step(t, {}, DT);
  }
  assert.equal(t.bounty, null);
  assert.equal(t.hunt, null);
});

test('a faction station taken from the inside makes an enemy of the faction, which sends its own ships', () => {
  const s = createState(1, { test: true });
  s.siegeTimer = 1e9;
  const st = thingsOf(s, 'station').find((x) => x.side === 'charter');
  const { it } = inside(s, st, 'engineer');
  cutPower(s, st, false);
  order(s, { action: 'seize' });
  assert.equal(s.hunt.side, 'charter', 'a faction comes itself, and sets no bounty');
  it.guards = [];
  s.players[0].hp = 1e4;
  s.ship.hull = 1e6;
  run(s, { away: { 0: {} } }, B.SEIZE_TIME / B.ROLE_HACK + 0.5);
  assert.equal(st.side, 'crew');
  assert.equal(moodOf(s, 'charter'), 'hostile');
  assert.equal(s.bounty, null);
});

// ---------- attacks on the crew's stations ----------
test('who attacks: never the home yard or a station just taken, and a faction only when it is an enemy', () => {
  const s = quiet();
  const st = post(s);
  takeOver(s, st);
  assert.deepEqual(attackChoices(s), [], 'left in peace at first');
  run(s, {}, B.SIEGE_CALM + 1);
  const choices = attackChoices(s);
  assert.ok(choices.length >= 1 && choices.every((c) => c.st === st), 'the yard is never attacked');
  assert.deepEqual(
    choices.map((c) => c.side),
    ['pirate'],
  );
  s.standing.wardens = -100;
  st.from = 'wardens';
  const more = attackChoices(s);
  const wardens = more.find((c) => c.side === 'wardens');
  assert.ok(wardens && wardens.weight > more.find((c) => c.side === 'pirate').weight, 'above all where it was theirs');
});

test('an attack where the crew is not is worked out in three steps, and a station that falls keeps half its defence', () => {
  const s = quiet();
  const st = post(s);
  takeOver(s, st);
  st.defense = { shield: 2, guns: 1, inner: 0 };
  st.shield = stationShieldMax(st);
  jumpAway(s);
  startSiege(s, st, 0, 'pirate');
  const warned = s.events.find((e) => e.type === 'siege');
  assert.ok(warned && ['LOW', 'MEDIUM', 'HIGH'][warned.level], 'it reports the attack with a risk');
  // Strong attackers, so that it comes to the end.
  s.siege.ships = Array(8)
    .fill(0)
    .map(() => ({ kind: 'gunboat', hp: 400 }));
  const stages = new Set();
  for (let i = 0; i < 20 * 60 * 10 && s.siege; i++) {
    stages.add(s.siege.stage);
    step(s, {}, DT);
  }
  assert.deepEqual([...stages], ['siege', 'boarding', 'hack']);
  assert.equal(st.side, 'pirate', 'the station has fallen');
  assert.deepEqual(st.defense, { shield: 1, guns: 0, inner: 0, cannon: 0 }, 'with half of what was bought');
  assert.ok(s.siegeTimer >= B.SIEGE_GAP[0], 'and the next attack is a while away');
});

test('security inside wears the boarders down and beats an attack off', () => {
  const s = quiet();
  const st = post(s);
  takeOver(s, st);
  st.defense = { shield: 0, guns: 0, inner: 3 };
  jumpAway(s);
  startSiege(s, st, 0, 'pirate');
  s.siege.stage = 'boarding';
  const low = riskOf(s, s.siege, st).risk;
  assert.ok(low < B.SIEGE_RISK[0], 'the station knows it is safe');
  run(s, {}, B.SIEGE_BOARD_TIME + B.SIEGE_HACK_TIME);
  assert.equal(s.siege, null);
  assert.equal(st.side, 'crew');
});

test('where the crew is, the attackers come as ships, and their boarding ship docks', () => {
  const s = quiet();
  const st = post(s);
  takeOver(s, st);
  s.ship.x = st.x + 3000;
  startSiege(s, st, 0, 'pirate');
  const ships = s.vessels.filter((v) => v.siege === s.siege.id);
  assert.ok(ships.length >= 4 && ships.some((v) => v.kind === 'gunboat'));
  // The outer defence is down: the gunboat goes in with the boarders.
  st.shield = 0;
  for (const g of st.guns) g.hp = 0;
  st.hp = B.STATION_HP / 2;
  for (const v of ships) v.hp = 1e4;
  run(s, {}, 30);
  assert.equal(s.siege.stage, 'boarding');
  const boat = s.vessels.find((v) => v.boarding);
  assert.ok(boat && dist(boat.x, boat.y, st.x, st.y) < 300, 'it is docked at a cargo arm of the station');
  // Shooting it now changes nothing: the boarders are in.
  hurtVessel(s, boat, 1e5);
  run(s, {}, 1);
  assert.equal(s.siege.stage, 'boarding');
});

test('a station of the crew’s gives a docked ship its shield until the attackers have taken its mainframe', () => {
  const s = quiet();
  const st = post(s);
  takeOver(s, st);
  s.ship.docked = st.id;
  s.ship.x = st.x;
  s.ship.y = st.y + 120;
  startSiege(s, st, 0, 'pirate');
  // Its last chance: the boarders are at the mainframe, and their ships have gone.
  s.vessels = [];
  Object.assign(s.siege, { stage: 'hack', t: 0, boarders: 50 });
  run(s, {}, 2);
  assert.ok(s.ship.dockShield > 0, 'still shielded while it holds');
  run(s, {}, B.SIEGE_HACK_TIME);
  assert.equal(st.side, 'pirate');
  run(s, {}, 1);
  assert.equal(s.ship.dockShield, 0, 'and no longer once it has fallen');
});

test('only one attack at a time in the whole world', () => {
  const s = quiet();
  for (const st of allStations(s).map((x) => x.st)) if (!st.home) takeOver(s, st);
  s.time += B.SIEGE_CALM + 1;
  s.siegeTimer = 0;
  step(s, {}, DT);
  assert.ok(s.siege, 'one comes');
  const id = s.siege.id;
  s.siegeTimer = 0;
  step(s, {}, DT);
  assert.equal(s.siege.id, id, 'and no other while it lasts');
});

// ---------- kinds of guard (F-126) ----------
test('easy places only have plain guards, and dangerous ones have harder kinds', () => {
  const s = quiet();
  for (let i = 0; i < 40; i++) assert.equal(guardKind(s, 'wreck', 1), 'soldier');
  const seen = new Set();
  for (let i = 0; i < 200; i++) seen.add(guardKind(s, 'other', 6));
  assert.deepEqual([...seen].sort(), ['heavy', 'soldier', 'tech', 'watchman']);
  const pirates = new Set();
  for (let i = 0; i < 200; i++) pirates.add(guardKind(s, 'pirate', 6));
  assert.ok(pirates.has('drone') && pirates.has('heavy') && !pirates.has('watchman'));
});

test('a drone cannot be put to sleep, a heavy guard sleeps shorter, and both are tougher or quicker', () => {
  assert.equal(GUARD_KINDS.drone.sleep, 0);
  assert.ok(GUARD_KINDS.heavy.sleep < 1 && GUARD_KINDS.heavy.hp > 2);
  assert.ok(GUARD_KINDS.drone.speed > 1.5);
  const s = quiet();
  const st = hostile(s);
  const { it, av } = inside(s, st);
  it.guards = [];
  it.turrets = [];
  it.cameras = [];
  const at = { x: av.x + 40, y: av.y };
  const drone = newGuard(s, at, 0, 'drone');
  it.guards.push(drone);
  it.bolts.push({ x: drone.x - 3, y: drone.y, vx: 10, vy: 0, ttl: 1, owner: 'crew', dmg: 0, tranq: true });
  step(s, { away: { 0: {} } }, DT);
  assert.equal(drone.sleep, 0, 'a dart does nothing to a drone');
  const heavy = newGuard(s, at, 0, 'heavy');
  it.guards = [heavy];
  it.bolts.push({ x: heavy.x - 3, y: heavy.y, vx: 10, vy: 0, ttl: 1, owner: 'crew', dmg: 0, tranq: true });
  step(s, { away: { 0: {} } }, DT);
  assert.ok(heavy.sleep > 0 && heavy.sleep <= B.TRANQ_SLEEP * 0.5);
  assert.equal(heavy.hp, B.GUARD_HP * GUARD_KINDS.heavy.hp);
});

test('a technician switches a knocked-out turret back on', () => {
  const s = quiet();
  const st = hostile(s);
  const { it, av } = inside(s, st);
  av.x = it.entry.x;
  av.y = it.entry.y;
  it.cameras = [];
  const t = it.turrets[0];
  assert.ok(t, 'a hostile station has turrets');
  t.out = 1e3;
  const tech = newGuard(s, { x: t.x, y: t.y + 10 }, 0, 'tech');
  it.guards = [tech];
  run(s, { away: { 0: {} } }, B.TECH_MEND + 2);
  assert.equal(t.out, 0);
});

// ---------- the staff rooms of a trading station (F-206) ----------
test('a trading station has staff rooms with guards and cameras, and only cares about visitors in them', () => {
  const s = quiet();
  const st = post(s);
  const { it, av } = inside(s, st);
  assert.ok(it.staff.length > 0, 'it has rooms for the staff');
  assert.ok(it.guards.length >= 1 && it.cameras.length >= 1);
  assert.ok(!it.staff.some((i) => it.desks.some((d) => d.x === it.rooms[i].mid.x && d.y === it.rooms[i].mid.y)));
  // A visitor in the open part can walk right past the guards.
  const g = it.guards[0];
  av.x = it.entry.x;
  av.y = it.entry.y;
  g.x = av.x + 20;
  g.y = av.y;
  g.heading = Math.atan2(-20, 0);
  run(s, { away: { 0: {} } }, 2);
  assert.equal(it.trade, true, 'nobody minds a visitor where visitors may go');
  // In the staff rooms, being seen sounds the alarm.
  const room = it.rooms[it.staff[0]];
  av.x = room.mid.x;
  av.y = room.mid.y;
  g.x = av.x;
  g.y = av.y + 20;
  g.path = [];
  g.route = [];
  g.home = { x: g.x, y: g.y };
  g.looks = [0];
  g.heading = 0;
  run(s, { away: { 0: {} } }, 2);
  assert.equal(it.trade, false);
  assert.equal(it.mood, 'alarm');
  assert.equal(s.players[0].inside, st.id, 'and nobody is thrown out');
  assert.ok(s.standing[st.side] < -B.SEIZE_STANDING + 1, 'and its side thinks much less of the crew');
});

test('the crew’s own station has no staff to hide from', () => {
  const s = quiet();
  const st = yard(s);
  const { it } = inside(s, st);
  assert.equal(it.guards.length, 0);
  assert.equal(it.cameras.length, 0);
});

// ---------- fighting boarders inside (F-122) ----------
test('going into a station that is being boarded, the crew meets the boarders and can beat the attack', () => {
  const s = quiet();
  const st = post(s);
  takeOver(s, st);
  startSiege(s, st, 0, 'pirate');
  s.vessels = [];
  Object.assign(s.siege, { stage: 'boarding', t: 0, boarders: 3 });
  const { it } = inside(s, st);
  s.players[0].hp = 1e4;
  step(s, { away: { 0: {} } }, DT);
  const boarders = it.guards.filter((g) => g.boarder);
  assert.equal(boarders.length, 3, 'one guard for each boarder');
  assert.equal(it.mood, 'alarm');
  boarders[0].hp = 0;
  run(s, { away: { 0: {} } }, 0.2);
  assert.ok(s.siege.boarders <= 2, 'each one beaten weakens the attack');
  for (const g of it.guards) if (g.boarder) g.hp = 0;
  run(s, { away: { 0: {} } }, 0.2);
  assert.equal(s.siege, null, 'with all of them beaten, the attack is over');
  assert.equal(st.side, 'crew');
  assert.equal(it.mood, null, 'and it is calm again');
});

test('the boarding ship lies under the station’s docking shield', () => {
  const s = quiet();
  const st = post(s);
  takeOver(s, st);
  s.ship.x = st.x + 3000;
  startSiege(s, st, 0, 'pirate');
  const boat = s.vessels.find((v) => v.siege === s.siege.id);
  boat.boarding = true;
  boat.legs = [{ x: boat.x, y: boat.y, hold: 1e9 }];
  Object.assign(s.siege, { stage: 'boarding', t: 0, boarders: 50 });
  run(s, {}, 5);
  assert.ok(boat.shield > 0);
  const hp = boat.hp;
  hurtVessel(s, boat, 10);
  assert.equal(boat.hp, hp, 'the shield takes the hit');
});

// ---------- rooms with things in them, and doors (F-152) ----------
test('every room has a use, the things in it never close a way, and most rooms have cover', () => {
  let rooms = 0,
    furnished = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const s = createState(seed, { test: true });
    const places = [
      ...thingsOf(s, 'station'),
      ...['gunboat', 'hull', 'freighter'].map((h) => createWreck(s, 0, 0, 2, h)),
    ];
    for (const p of places) {
      const it = createInterior(s, p);
      assert.equal(it.uses.length, it.rooms.length);
      assert.ok(it.uses.every((u) => USES.includes(u)));
      assert.equal(it.uses[it.vault], 'VAULT');
      // Every bit of floor can still be walked to from the way in, with the vault door counted as open.
      const open = { ...it, tiles: it.tiles.map((c) => (c === 'L' || c === 'D' ? '.' : c)), shut: [] };
      const a = it.airlocks[0];
      const ways = waysFrom(open, Math.floor(a.x / TILE), Math.floor(a.y / TILE));
      open.tiles.forEach((c, i) => {
        if (c === '.' || c === ',') assert.notEqual(ways.steps[i], Infinity, `a cut-off tile in a ${p.kind}`);
      });
      // The ways in and out and between floors, and the small rooms of the guns, are no rooms to fight in.
      const passages = ['AIRLOCK', 'LIFT', 'STAIRS', 'LADDER', 'GUN'];
      const fighting = it.rooms.filter((r, i) => !passages.includes(it.uses[i]));
      rooms += fighting.length;
      furnished += fighting.filter((r) => {
        for (let ty = r.r0; ty <= r.r1; ty++)
          for (let tx = r.c0; tx <= r.c1; tx++) if (it.tiles[ty * it.w + tx] === 'K') return true;
        return false;
      }).length;
    }
  }
  assert.ok(furnished / rooms > 0.6, 'most rooms have something to hide behind');
});

test('a door is shut when nobody is near it, and a shut door blocks a look but not a step', () => {
  const s = quiet();
  const st = hostile(s);
  const { it, av } = inside(s, st);
  assert.ok(it.doors.length > 0);
  av.x = it.entry.x;
  av.y = it.entry.y;
  it.guards = [];
  // The door furthest from the boarder.
  const slides = it.doors.filter((x) => x.kind === 'slide');
  const d = [...slides].sort((a, b) => dist(b.x, b.y, av.x, av.y) - dist(a.x, a.y, av.x, av.y))[0];
  assert.ok(dist(av.x, av.y, d.x, d.y) > 40);
  step(s, { away: { 0: {} } }, DT);
  assert.ok(
    d.tiles.every((i) => it.shut.includes(i)),
    'shut with nobody near',
  );
  const tx = d.tiles[0] % it.w,
    ty = (d.tiles[0] - tx) / it.w;
  const mid = { x: (tx + 0.5) * TILE, y: (ty + 0.5) * TILE };
  assert.equal(solidAt(it, mid.x, mid.y), true, 'a shut door blocks a look');
  assert.equal(solidTile(it, tx, ty), false, 'but not the way');
  av.x = d.x;
  av.y = d.y + 1;
  step(s, { away: { 0: {} } }, DT);
  assert.ok(!d.tiles.some((i) => it.shut.includes(i)), 'it opens for whoever comes up to it');
});

test('R-1116 F-088: a station of the crew’s brings in an income every minute, to its own purse and to every role', () => {
  const s = quiet();
  const st = post(s);
  takeOver(s, st);
  // Every station of the crew's brings in, the yard of a test game too.
  const own = allStations(s).filter((x) => x.st.side === 'crew').length;
  jumpAway(s);
  run(s, {}, B.STATION_INCOME_EVERY * 3 + 0.5);
  assert.equal(st.purse, 3 * B.STATION_INCOME.station, 'also while the crew is elsewhere');
  for (const role of ['captain', 'gunner', 'engineer']) assert.equal(s.purses[role], 3 * own * B.STATION_INCOME.crew);
});

test('R-1301: a station that makes peace while the crew is inside sends them home with what they carry', async () => {
  const { tryBoard } = await import('../src/sim/boarding.js');
  const { gatherForTesting } = await import('../src/sim/sectors.js');
  const { changeStanding } = await import('../src/sim/sides.js');
  const { oldShip } = await import('./helpers.js');
  const { step } = await import('../src/sim/step.js');
  const { thingsOf } = await import('../src/sim/things.js');
  const DT = 1 / 20;
  const s = createState(1);
  oldShip(s);
  gatherForTesting(s);
  s.spawn.timer = s.raidTimer = s.traffic.timer = s.siegeTimer = 1e9;
  const st = thingsOf(s, 'station').find((x) => !x.home && !x.sanctuary && !['pirate', 'crew'].includes(x.side));
  s.standing[st.side] = 0;
  step(s, {}, DT);
  Object.assign(s.ship, { docked: st.id, vx: 0, vy: 0 });
  for (let i = 0; i < 200 && !tryBoard(s, 0); i++) step(s, {}, DT);
  assert.equal(s.players[0].inside, st.id, 'aboard');
  const av = st.interior.avatars[0];
  av.carry = [{ type: 'crate', value: 40 }];
  changeStanding(s, st.side, -200);
  step(s, {}, DT);
  assert.equal(st.align, 'hostile');
  const money = Object.values(s.purses).reduce((a, b) => a + b, 0);
  changeStanding(s, st.side, 20.5);
  step(s, {}, DT);
  assert.notEqual(st.align, 'hostile', 'peace');
  assert.equal(s.players[0].inside, null, 'home, not left in an inside that is gone');
  assert.ok(Object.values(s.purses).reduce((a, b) => a + b, 0) > money, 'with what was carried');
});
