// D-326: tests for rules in docs/rules.md (share 1) that were built but had no test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../src/sim/state.js';
import { step } from '../src/sim/step.js';
import { thingsOf } from '../src/sim/things.js';
import { gatherForTesting, createWreck } from '../src/sim/sectors.js';
import { B } from '../src/sim/balance.js';
import {
  FACTIONS,
  PIRATE,
  HUNTER,
  CREW,
  isFaction,
  moodOf,
  enemies,
  changeStanding,
  isAngry,
} from '../src/sim/sides.js';
import {
  damageStation,
  servicePrices,
  priceFactor,
  isTrading,
  startRaid,
  takeOver,
  fall,
  defenseOf,
  remountGuns,
  gunHpMax,
  stationShieldMax,
} from '../src/sim/stations.js';
import { startSiege, attackChoices, RISK_NAMES } from '../src/sim/siege.js';
import { armBerth, armsOf, stepTraffic } from '../src/sim/traffic.js';
import { SHIPS } from '../src/sim/kinds.js';
import { CATALOG } from '../src/sim/upgrades.js';
import { toWorld, headingTo } from '../src/sim/util.js';
import { hurtVessel, makeVessel } from '../src/sim/vessels.js';
import { tryBoard, createInterior, TILE, blocked, los } from '../src/sim/boarding.js';
import { inSight, isLit } from '../src/sim/guards.js';
import { createBreakin } from '../src/sim/breakin.js';
import { addPlayer } from '../src/sim/players.js';
import { hurtHulk } from '../src/sim/hulks.js';
import { fillPurses } from '../src/sim/purses.js';
import { offersAt } from '../src/sim/jobs.js';
import { cutPower } from '../src/sim/pressure.js';
import { LEVEL_NAMES } from '../src/sim/mainframe.js';
import { putBounty } from '../src/sim/bounty.js';
import { oldShip, withWreck } from './helpers.js';

const DT = 1 / 20;
const run = (s, cmds, seconds) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) step(s, typeof cmds === 'function' ? cmds(s) : cmds, DT);
  return s;
};
// A station of every side near the start, and nothing coming by itself.
const quiet = (seed = 1) => {
  const s = createState(seed);
  oldShip(s);
  gatherForTesting(s);
  s.spawn.timer = s.raidTimer = s.traffic.timer = s.siegeTimer = 1e9;
  return s;
};
const stationOf = (s, side) => thingsOf(s, 'station').find((st) => st.side === side);
const freePost = (s) => thingsOf(s, 'station').find((st) => st.side.startsWith('free-'));
const events = (s, type) => s.events.filter((e) => e.type === type);
// A crew shot on a station, as a bolt would land.
const hitStation = (s, st, dmg = 1) => damageStation(s, st, dmg, { x: st.x, y: st.y }, CREW);
// A faction ship in empty space next to the frigate.
function shipOf(s, side, kind = 'fighter', far = 300) {
  const v = makeVessel(s, kind, s.ship.x + far, s.ship.y, side);
  v.legs = [{ x: v.x, y: v.y, hold: 1e9 }];
  s.vessels.push(v);
  return v;
}

// ---------- standing ----------
test('R-323 R-328: there are factions, and the crew starts out neutral with every one of them', () => {
  const s = createState(3);
  assert.deepEqual(Object.keys(FACTIONS).sort(), ['charter', 'drifters', 'wardens']);
  const owners = new Set(s.sectors.map((x) => x.owner).filter(Boolean));
  for (const f of Object.keys(FACTIONS)) assert.ok(owners.has(f), `${f} holds systems in the world`);
  for (const f of Object.keys(FACTIONS)) {
    assert.equal(s.standing[f], 0);
    assert.equal(moodOf(s, f), 'neutral');
  }
});

test('R-335: the standing runs from -100 to 100 and starts at 0', () => {
  const s = quiet();
  assert.equal(s.standing.charter, 0);
  changeStanding(s, 'charter', 500);
  assert.equal(s.standing.charter, 100);
  changeStanding(s, 'charter', -1000);
  assert.equal(s.standing.charter, -100);
});

test('R-379: the steps of the standing are friendly, neutral, wary, closed and hostile', () => {
  const s = quiet();
  const at = (v) => {
    s.standing.wardens = v;
    return moodOf(s, 'wardens');
  };
  assert.deepEqual([100, 0, -30, -60, -90].map(at), ['friendly', 'neutral', 'wary', 'closed', 'hostile']);
});

test('R-336: from a standing of 50 a side is friendly, and repairs there are cheap', () => {
  const s = quiet();
  const st = stationOf(s, 'charter');
  s.ship.hull = 100;
  s.standing.charter = 49;
  step(s, {}, DT);
  assert.equal(st.align, 'neutral');
  const neutral = servicePrices(s, st).repair.price;
  s.standing.charter = 50;
  step(s, {}, DT);
  assert.equal(st.align, 'friendly');
  const friendly = servicePrices(s, st).repair.price;
  assert.ok(friendly < neutral * 0.6, `repair ${friendly} against ${neutral}`);
});

test('R-337: from -20 a side is wary, and its prices are one and a half times higher', () => {
  const s = quiet();
  const st = stationOf(s, 'wardens');
  s.standing.wardens = -19;
  step(s, {}, DT);
  assert.equal(priceFactor(s, st), 1);
  s.standing.wardens = -20;
  step(s, {}, DT);
  assert.equal(moodOf(s, 'wardens'), 'wary');
  assert.equal(priceFactor(s, st), 1.5);
  assert.ok(isTrading(st), 'it still trades');
});

test('R-338 R-373: from -50 a side is closed: no trade, nobody let in, but no shooting either', () => {
  const s = quiet();
  const st = stationOf(s, 'drifters');
  s.standing.drifters = -50;
  step(s, {}, DT);
  assert.equal(moodOf(s, 'drifters'), 'closed');
  assert.equal(isTrading(st), false, 'no trade');
  s.ship.docked = st.id;
  s.ship.vx = s.ship.vy = 0;
  assert.equal(tryBoard(s, 0), false, 'nobody is let aboard');
  assert.equal(enemies(s, 'drifters', CREW), false, 'and they do not open fire');
  // Next to it for a while: its guns stay quiet.
  s.ship.docked = null;
  s.ship.x = st.x;
  s.ship.y = st.y + 250;
  const hull = s.ship.hull + s.ship.shield;
  run(s, {}, 5);
  assert.equal(s.ship.hull + s.ship.shield >= hull, true);
});

test('R-339: from -80 a side is hostile, and its stations and ships open fire', () => {
  const s = quiet();
  const st = stationOf(s, 'charter');
  s.standing.charter = -79;
  assert.equal(moodOf(s, 'charter'), 'closed');
  s.standing.charter = -80;
  assert.equal(moodOf(s, 'charter'), 'hostile');
  assert.ok(enemies(s, 'charter', CREW));
  s.ship.x = st.x;
  s.ship.y = st.y + 250;
  s.ship.vx = s.ship.vy = 0;
  step(s, {}, DT);
  assert.equal(st.align, 'hostile');
  run(s, {}, 4);
  assert.ok(
    s.bolts.some((b) => b.side === 'charter'),
    'its station guns fire at the frigate',
  );
});

test('R-330: a bad standing first raises the prices, then closes the stations, and last its patrols attack', () => {
  const s = quiet();
  const st = stationOf(s, 'wardens');
  const v = shipOf(s, 'wardens', 'fighter', 400);
  const look = (value) => {
    s.standing.wardens = value;
    step(s, {}, DT);
    return { dear: priceFactor(s, st) > 1, trade: isTrading(st), enemy: enemies(s, 'wardens', CREW) };
  };
  assert.deepEqual(look(0), { dear: false, trade: true, enemy: false });
  assert.deepEqual(look(-30), { dear: true, trade: true, enemy: false });
  assert.deepEqual(look(-60), { dear: false, trade: false, enemy: false });
  assert.equal(look(-90).enemy, true);
  run(s, {}, 4);
  assert.ok(s.bolts.some((b) => b.side === 'wardens') || v.mode !== 'approach', 'its ship goes for the frigate');
});

test('R-340: the standing falls 10 for a hit on a station, 2 for a hit on a ship and 25 for a ship destroyed', () => {
  const s = quiet();
  const st = stationOf(s, 'charter');
  hitStation(s, st);
  assert.equal(s.standing.charter, -B.STANDING_LOSS.stationHit);
  assert.equal(B.STANDING_LOSS.stationHit, 10);
  const v = shipOf(s, 'wardens');
  hurtVessel(s, v, 1);
  assert.equal(s.standing.wardens, -2);
  hurtVessel(s, v, 1e4);
  assert.equal(s.standing.wardens, -2 - 2 - 25, 'the last hit, and the ship destroyed');
});

test('R-380: shooting down a freighter or a faction patrol costs 25 in standing, and 2 for each hit', () => {
  const s = quiet();
  const v = shipOf(s, 'drifters', 'fighter');
  for (let k = 0; k < 3; k++) hurtVessel(s, v, 1);
  hurtVessel(s, v, 1e4);
  assert.equal(s.standing.drifters, -(25 + 2 * 4));
  // A freighter is knocked out before it is gone (F-081). Finished off, it costs the same.
  const f = shipOf(s, 'charter', 'freighter');
  hurtVessel(s, f, f.hp - 1);
  const place = thingsOf(s, 'wreck').find((w) => w.crew && w.crew.ship.id === f.id);
  assert.ok(place, 'the freighter is knocked out');
  assert.equal(s.standing.charter, -2);
  hurtHulk(s, place, 1e5);
  assert.equal(s.standing.charter, -2 - 25, 'shot down, it costs 25 more');
});

test('R-341: once it has come to shooting the standing falls all the way to the bottom', () => {
  const s = quiet();
  s.standing.charter = -75;
  changeStanding(s, 'charter', -10);
  assert.equal(s.standing.charter, -100);
});

test('R-342 R-377: every pirate shot down raises the standing 0.5 with every side', () => {
  const s = quiet();
  const free = freePost(s).side;
  const sides = ['charter', 'wardens', 'drifters', free];
  const before = sides.map((x) => s.standing[x]);
  const p = makeVessel(s, 'fighter', s.ship.x + 300, s.ship.y, PIRATE);
  s.vessels.push(p);
  hurtVessel(s, p, 1e4);
  sides.forEach((x, i) => assert.equal(s.standing[x], before[i] + 0.5, x));
});

test('R-320: the standing belongs to the faction a station is of, and goes for all its stations', () => {
  const s = quiet();
  const st = stationOf(s, 'charter');
  hitStation(s, st);
  assert.equal(s.standing.charter, -10);
  assert.equal(s.standing[st.side], s.standing.charter, 'there is no standing of the station itself');
  assert.ok(!(`free-${st.id}` in s.standing));
  s.standing.charter = -100;
  step(s, {}, DT);
  assert.equal(st.align, 'hostile');
});

test('R-321: at a station of no faction the standing is that station’s own', () => {
  const s = quiet();
  const st = freePost(s);
  assert.equal(st.side, `free-${st.id}`);
  const factions = { ...s.standing };
  hitStation(s, st);
  assert.equal(s.standing[st.side], -10);
  for (const f of Object.keys(FACTIONS)) assert.equal(s.standing[f], factions[f], 'the factions do not mind');
});

test('R-322 R-329: pirates stand on their own, outside the factions, and fight everyone but bounty hunters', () => {
  const s = quiet();
  assert.equal(isFaction(PIRATE), false);
  assert.ok(!(PIRATE in s.standing), 'there is no standing with the pirates');
  changeStanding(s, PIRATE, 50);
  assert.ok(!(PIRATE in s.standing), 'and none to be had');
  for (const other of [CREW, 'charter', 'wardens', 'drifters', freePost(s).side])
    assert.ok(enemies(s, PIRATE, other), `pirates fight ${other}`);
  assert.ok(!enemies(s, PIRATE, HUNTER), 'and leave the bounty hunters be (R-711)');
  assert.equal(moodOf(s, PIRATE), 'hostile');
});

test('R-347: the factions do not fight each other, and all of them fight pirates', () => {
  const s = quiet();
  const sides = ['charter', 'wardens', 'drifters', freePost(s).side];
  for (const a of sides) {
    for (const b of sides) if (a !== b) assert.equal(enemies(s, a, b), false, `${a} and ${b}`);
    assert.ok(enemies(s, a, PIRATE));
  }
});

// ---------- warnings and fights on the spot ----------
test('R-324 R-354: a station shot at in peace warns at the first hit and fights back from the next', () => {
  const s = quiet();
  const st = stationOf(s, 'charter');
  hitStation(s, st);
  assert.equal(events(s, 'holdFire').length, 1, 'the first hit gives a warning');
  assert.equal(isAngry(s, 'charter'), false);
  assert.equal(enemies(s, 'charter', CREW), false);
  run(s, {}, 3);
  hitStation(s, st);
  assert.equal(events(s, 'fightBack').length, 1, 'the next hit starts a fight');
  assert.ok(enemies(s, 'charter', CREW));
  // A ship of no faction is warned at the first hit too.
  const v = shipOf(s, 'wardens');
  s.events.length = 0;
  hurtVessel(s, v, 1);
  assert.equal(events(s, 'holdFire').length, 1);
  assert.equal(enemies(s, 'wardens', CREW), false);
});

test('R-355: another hit within half a minute of the warning makes the side’s ships and station guns fight the crew', () => {
  const s = quiet();
  const st = stationOf(s, 'charter');
  hitStation(s, st);
  run(s, {}, B.WARNING_TIME - 2);
  hitStation(s, st);
  assert.ok(isAngry(s, 'charter'), 'still within the half minute');
  const v = shipOf(s, 'charter', 'fighter', 250);
  s.ship.x = st.x;
  s.ship.y = st.y + 250;
  s.ship.vx = s.ship.vy = 0;
  v.x = s.ship.x + 250;
  v.y = s.ship.y;
  run(s, {}, 4);
  const shots = s.bolts.filter((b) => b.side === 'charter');
  assert.ok(shots.length > 0, 'they fire at the frigate');
  // A hit long after a warning is only a new warning.
  const t = quiet();
  const other = stationOf(t, 'wardens');
  hitStation(t, other);
  run(t, {}, B.WARNING_TIME + 1);
  hitStation(t, other);
  assert.equal(isAngry(t, 'wardens'), false);
  assert.equal(events(t, 'holdFire').length, 2, 'warned again');
});

test('R-356: shots already on their way when the warning came do not count', () => {
  const s = quiet();
  const st = stationOf(s, 'drifters');
  hitStation(s, st);
  run(s, {}, B.WARNING_GRACE / 2);
  hitStation(s, st);
  assert.equal(isAngry(s, 'drifters'), false, 'a hit just after the warning is let pass');
  run(s, {}, B.WARNING_GRACE);
  hitStation(s, st);
  assert.equal(isAngry(s, 'drifters'), true);
});

test('R-357: the fight dies down 25 seconds after the crew’s last shot', () => {
  const s = quiet();
  const st = stationOf(s, 'charter');
  s.ship.x = st.x + 3000;
  hitStation(s, st);
  run(s, {}, 2);
  hitStation(s, st);
  run(s, {}, 20);
  hitStation(s, st);
  run(s, {}, 24);
  assert.ok(isAngry(s, 'charter'), 'the last shot started the clock again');
  run(s, {}, 1.2);
  assert.equal(isAngry(s, 'charter'), false);
  assert.equal(events(s, 'standDown').length, 1);
});

test('R-358: the fight holds only in the system, and the standing goes on falling with every hit', () => {
  const s = quiet();
  const st = stationOf(s, 'charter');
  hitStation(s, st);
  run(s, {}, 2);
  hitStation(s, st);
  assert.ok(isAngry(s, 'charter'));
  hitStation(s, st);
  assert.equal(s.standing.charter, -30, 'every hit counts, also during the fight');
  assert.equal(moodOf(s, 'charter'), 'wary', 'and the fight is no change of standing');
  // Off to the next system: the fight is left behind, the standing is not.
  const to = s.sectors[s.sector].links[0];
  s.charts.push(to);
  s.ship.fuel = 1e4;
  s.jump = { to, t: 1e4 };
  step(s, {}, DT);
  assert.equal(s.sector, to);
  assert.equal(isAngry(s, 'charter'), false);
  assert.equal(s.standing.charter, -30);
});

// ---------- other ships round a fight ----------
// Whether a ship that stands still on its errand sets off within a second.
const setsOff = (s, v) => {
  const at = { x: v.x, y: v.y };
  run(s, {}, 1);
  return Math.hypot(v.x - at.x, v.y - at.y) > 5;
};

test('R-359: armed ships of a side come to help from further than they otherwise see', () => {
  // Against the crew: a fighter 1000 away joins a fight its side has with the crew, and not before.
  const calm = quiet();
  const a = shipOf(calm, 'wardens', 'fighter', 1000);
  assert.equal(setsOff(calm, a), false, 'nothing to do');
  const s = quiet();
  const v = shipOf(s, 'wardens', 'fighter', 1000);
  s.strife.wardens = { warned: 0, angry: B.GRUDGE_TIME };
  assert.ok(1000 > 700 && 1000 < B.HELP_RANGE);
  assert.equal(setsOff(s, v), true, 'it comes for the frigate');
  // Against pirates at one of the side's stations: a raid there draws its ships from further away.
  const away = (raid) => {
    const t = quiet();
    const st = stationOf(t, 'charter');
    const f = makeVessel(t, 'fighter', st.x, st.y, 'charter');
    f.legs = [{ x: f.x, y: f.y, hold: 1e9 }];
    t.vessels.push(f);
    // A pirate 1000 off, heading away for the frigate further out the same way.
    const p = makeVessel(t, 'fighter', st.x + 1000, st.y, PIRATE);
    t.vessels.push(p);
    t.ship.x = st.x + 2500;
    t.ship.y = st.y;
    if (raid) t.raid = { id: 999, station: st.id, timer: 1e9, helped: false };
    return setsOff(t, f);
  };
  assert.equal(away(false), false, 'a pirate that far off is not seen');
  assert.equal(away(true), true, 'but it is when the pirates raid its station');
});

test('R-360: unarmed ships run from enemies that come close, and from the crew’s first shot', () => {
  const s = quiet();
  const near = shipOf(s, 'charter', 'freighter', 1500);
  const far = makeVessel(s, 'freighter', near.x + 3000, near.y, 'charter');
  far.legs = [{ x: far.x, y: far.y, hold: 1e9 }];
  s.vessels.push(far);
  s.vessels.push(makeVessel(s, 'fighter', near.x + B.FLEE_RANGE - 100, near.y, PIRATE));
  s.vessels.push(makeVessel(s, 'fighter', far.x + B.FLEE_RANGE + 400, far.y, PIRATE));
  step(s, {}, DT);
  assert.equal(near.fleeing, true, 'an enemy close by');
  assert.equal(far.fleeing, false, 'one far off is no reason');
  const t = quiet();
  const f = shipOf(t, 'wardens', 'freighter', 400);
  hurtVessel(t, f, 1);
  assert.equal(f.fleeing, true, 'the first shot from the crew');
});

test('R-361 R-362: in a fight between the crew and a side, that side’s ships join it, and others near by leave', () => {
  const s = quiet();
  const near = shipOf(s, 'wardens', 'fighter', B.AVOID_RANGE - 150);
  const far = shipOf(s, 'drifters', 'freighter', B.AVOID_RANGE + 600);
  const own = shipOf(s, 'charter', 'fighter', 900);
  s.strife.charter = { warned: 0, angry: B.GRUDGE_TIME };
  step(s, {}, DT);
  assert.equal(near.fleeing, true, 'a ship of another side gives up its errand');
  assert.ok(near.legs.length === 1 && near.legs[0].jump, 'and jumps out');
  assert.equal(far.fleeing, false, 'one further off keeps to its errand');
  assert.equal(own.fleeing, false, 'the side in the fight stays');
  assert.equal(setsOff(s, own), true, 'and comes into it');
});

// ---------- distress calls ----------
// Pirates raid the one station of a side that is left near the start, with the frigate far away.
function raidOn(side, standing = 0) {
  const s = quiet();
  const st = side === 'free' ? freePost(s) : stationOf(s, side);
  s.things = s.things.filter((t) => t.kind !== 'station' || t === st);
  s.standing[st.side] = standing;
  step(s, {}, DT);
  s.ship.x = st.x + 4000;
  s.ship.y = st.y;
  startRaid(s);
  assert.equal(s.raid.station, st.id);
  const raiders = s.vessels.filter((v) => v.raid === s.raid.id);
  return { s, st, raiders };
}

test('R-319 R-326: a neutral station that is helped stays neutral, and gives 40 percent off for three minutes', () => {
  const { s, st, raiders } = raidOn('free');
  for (const v of raiders) hurtVessel(s, v, 1e4);
  run(s, {}, 0.2);
  assert.equal(s.raid, null);
  assert.equal(st.align, 'neutral', 'it stays neutral');
  assert.equal(moodOf(s, st.side), 'neutral');
  assert.ok(Math.abs(priceFactor(s, st) - 0.6) < 1e-9, '40 percent off');
  run(s, {}, 3 * 60 - 1);
  assert.ok(priceFactor(s, st) < 1, 'still after almost three minutes');
  run(s, {}, 1.5);
  assert.equal(priceFactor(s, st), 1, 'and then no more');
});

test('R-327: a friendly station pays 100 credits for an answered distress call', () => {
  const { s, st, raiders } = raidOn('charter', 60);
  assert.equal(st.align, 'friendly');
  const before = { ...s.purses };
  for (const v of raiders) hurtVessel(s, v, 1e4);
  // The bounty for the pirates is paid too: the thanks is what comes on top of it.
  const bounties = s.purses.captain - before.captain;
  run(s, {}, 0.2);
  assert.equal(s.purses.captain - before.captain - bounties, 100);
  assert.equal(st.favor, 0, 'no discount on top');
});

test('R-343 R-378: saving a station from a raid raises the standing with its side by 20', () => {
  const { s, st, raiders } = raidOn('wardens');
  for (const v of raiders) hurtVessel(s, v, 1e4);
  const before = s.standing.wardens;
  run(s, {}, 0.2);
  assert.equal(s.standing.wardens - before, 20);
  assert.equal(st.side, 'wardens');
});

test('R-348: the thanks for help in a raid only comes if the crew hit one of the raiders', () => {
  const { s, st, raiders } = raidOn('free');
  const purse = s.purses.captain;
  for (const v of raiders) hurtVessel(s, v, 1e4, 'charter');
  run(s, {}, 0.2);
  assert.equal(s.raid, null);
  assert.equal(st.favor, 0, 'no discount');
  assert.equal(s.standing[st.side], 0, 'no better standing');
  assert.equal(s.purses.captain, purse, 'no credits');
  // One hit is enough.
  const again = raidOn('free');
  hurtVessel(again.s, again.raiders[0], 1);
  for (const v of again.raiders) hurtVessel(again.s, v, 1e4, 'charter');
  run(again.s, {}, 0.2);
  assert.ok(again.st.favor > 0);
});

// ---------- the way back ----------
test('R-331: a low standing can always be raised: a side that is shut to the crew gives jobs at free bases', () => {
  const s = quiet();
  s.standing.charter = -100;
  step(s, {}, DT);
  const st = freePost(s);
  let found = null;
  for (let k = 0; k < 40 && !found; k++) {
    s.time += B.JOBS.refresh + 1;
    found = offersAt(s, st).find((j) => j.side === 'charter');
  }
  assert.ok(found, 'a job for the Charter is offered at a free base');
  changeStanding(s, 'charter', B.JOBS.standing.done);
  assert.equal(s.standing.charter, -100 + B.JOBS.standing.done, 'and a job done lifts it, also from the bottom');
});

// ---------- the mainframe, and taking a station ----------
// The ship docked at a station, and player 0 inside it at its mainframe, having left the given post.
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
const stay = { away: { 0: {} } };
// A station of a side that counts the crew as an enemy, with nobody inside to fight.
function enemyBase(s, side = 'wardens') {
  const st = stationOf(s, side);
  s.standing[side] = -100;
  step(s, {}, DT);
  for (const g of st.guns) g.hp = 0;
  return st;
}
// Starting to take a station that trades with the crew, with the power in it put out first (R-1167).
function seizing(s, st, role = 'engineer') {
  const { it, av } = inside(s, st, role);
  cutPower(s, st, false);
  order(s, { action: 'seize' });
  it.guards = [];
  s.players[0].hp = 1e4;
  return { it, av };
}
// Off to the next system, as a real jump does it.
function jumpAway(s, to = s.sectors[s.sector].links[0]) {
  s.ship.docked = null;
  for (const p of s.players) p.inside = null;
  s.charts.push(to);
  s.ship.fuel = 1e4;
  s.jump = { to, t: 1e4 };
  step(s, {}, DT);
  assert.equal(s.sector, to);
  s.spawn.timer = s.raidTimer = s.traffic.timer = 1e9;
}

test('R-226: an enemy mainframe is hacked in three levels, and each fills a trace meter that sounds the alarm when full', () => {
  const s = quiet();
  const st = enemyBase(s);
  const { it } = inside(s, st, 'engineer');
  it.guards = [];
  assert.deepEqual(LEVEL_NAMES.length, 3);
  assert.equal(it.trace, 0);
  order(s, { action: 'hack', level: 0 });
  run(s, stay, B.HACK_TIME[0] / B.ROLE_HACK + 0.2);
  const one = it.trace;
  assert.ok(one > 0 && it.mood === 'lockdown', 'the first level fills it a little');
  order(s, { action: 'hack', level: 1 });
  run(s, stay, B.HACK_TIME[1] / B.ROLE_HACK + 0.2);
  assert.ok(it.trace > one && it.mood === 'lockdown', 'the second more');
  cutPower(s, st, false);
  order(s, { action: 'hack', level: 2 });
  run(s, stay, (B.HACK_TIME[2] / B.ROLE_HACK) * 0.9);
  assert.equal(it.trace, 1, 'the third fills it before it is done');
  assert.equal(it.mood, 'alarm', 'and the full meter sounds the alarm');
});

test('R-227 R-437: level 1 shows the plan, level 2 (the Engineer) switches cameras and turrets off for 60 seconds and opens the', () => {
  const s = quiet();
  const st = enemyBase(s);
  const { it, av } = inside(s, st, 'gunner');
  it.guards = [];
  order(s, { action: 'hack', level: 1 });
  assert.equal(it.hack, null, 'only the Engineer reaches level 2');
  order(s, { action: 'hack', level: 0 });
  run(s, stay, B.HACK_TIME[0] + 0.2);
  assert.equal(it.plan, true, 'the floor plan, for everyone');
  av.role = 'engineer';
  order(s, { action: 'hack', level: 1 });
  run(s, stay, B.HACK_TIME[1] / B.ROLE_HACK + 0.1);
  assert.ok(it.hacked[1], 'the Engineer is quicker: done in two thirds of the time');
  assert.ok(it.blackout > B.BLACKOUT - 1 && B.BLACKOUT === 60, 'cameras and turrets off for a minute');
  assert.equal(it.doorOpen, true, 'the vault is open');
  cutPower(s, st, false);
  order(s, { action: 'hack', level: 2 });
  run(s, stay, B.HACK_TIME[2] / B.ROLE_HACK + 0.2);
  assert.equal(st.side, CREW, 'level 3 takes the station');
});

test('R-228 R-438: any post can use the mainframe and take a station, so a player alone is never locked out', () => {
  for (const role of ['captain', 'gunner']) {
    const s = quiet();
    const st = enemyBase(s);
    const { it } = inside(s, st, role);
    it.guards = [];
    cutPower(s, st, false);
    order(s, { action: 'hack', level: 0 });
    run(s, stay, B.HACK_TIME[0] + 0.2);
    assert.equal(it.plan, true);
    order(s, { action: 'hack', level: 2 });
    run(s, stay, B.HACK_TIME[2] + 0.2);
    assert.equal(st.side, CREW, `the ${role} takes it`);
  }
});

test('R-229: taking a station that trades with the crew takes 30 seconds, and the Engineer does it faster', () => {
  const s = quiet();
  const st = freePost(s);
  seizing(s, st, 'captain');
  run(s, stay, 29);
  assert.notEqual(st.side, CREW, 'not yet');
  run(s, stay, 1.5);
  assert.equal(st.side, CREW, 'after half a minute');
  const t = quiet();
  const other = freePost(t);
  seizing(t, other, 'engineer');
  run(t, stay, 30 / B.ROLE_HACK + 0.3);
  assert.equal(other.side, CREW, 'the Engineer is quicker');
});

test('R-369 R-381: taking a station that trades with the crew sounds the alarm at once and costs 40 with its side', () => {
  const s = quiet();
  const st = stationOf(s, 'drifters');
  const { it } = seizing(s, st);
  assert.equal(it.mood, 'alarm');
  assert.equal(s.standing.drifters, -40);
});

test('R-370 R-382: a station taken makes an enemy of its faction, every other side thinks 10 less', () => {
  const s = quiet();
  const st = stationOf(s, 'charter');
  seizing(s, st);
  const others = { ...s.standing };
  run(s, stay, B.SEIZE_TIME / B.ROLE_HACK + 0.5);
  assert.equal(st.side, CREW);
  assert.equal(moodOf(s, 'charter'), 'hostile', 'the faction is an enemy');
  for (const side of Object.keys(s.standing))
    if (side !== 'charter') assert.equal(s.standing[side], others[side] - 10, side);
  assert.equal(s.bounty, null, 'a faction sets no bounty');
  const t = quiet();
  const free = freePost(t);
  seizing(t, free);
  run(t, stay, B.SEIZE_TIME / B.ROLE_HACK + 0.5);
  assert.equal(free.side, CREW);
  assert.equal(t.bounty.amount, 300);
});

test('R-371: when a station is taken every other side loses 10 in standing', () => {
  const s = quiet();
  const st = freePost(s);
  seizing(s, st);
  const before = { ...s.standing };
  run(s, stay, B.SEIZE_TIME / B.ROLE_HACK + 0.5);
  for (const f of Object.keys(FACTIONS)) assert.equal(s.standing[f], before[f] - 10);
});

test('R-383: a minute after a takeover begins help comes: bounty hunters from a free station, or the faction’s own ships', () => {
  const s = quiet();
  seizing(s, freePost(s));
  run(s, stay, B.HUNT_FIRST - 1);
  assert.equal(s.vessels.filter((v) => v.hunt).length, 0, 'not before a minute');
  run(s, stay, 1.5);
  assert.ok(
    s.vessels.some((v) => v.hunt && v.side === HUNTER),
    'bounty hunters from a free station',
  );
  const t = quiet();
  seizing(t, stationOf(t, 'wardens'));
  run(t, stay, B.HUNT_FIRST + 0.5);
  assert.ok(
    t.vessels.some((v) => v.hunt && v.side === 'wardens'),
    'the Wardens’ own ships',
  );
});

test('R-365 R-367: a faction comes itself and never sends bounty hunters', () => {
  for (const side of Object.keys(FACTIONS)) {
    const s = quiet();
    seizing(s, stationOf(s, side));
    run(s, stay, B.SEIZE_TIME / B.ROLE_HACK + 0.5);
    run(s, {}, B.HUNT_FIRST);
    assert.equal(s.bounty, null, `${side} sets no price`);
    assert.ok(!s.vessels.some((v) => v.side === HUNTER), 'and sends no hunters');
    assert.ok(
      s.vessels.some((v) => v.hunt && v.side === side),
      'it comes with its own ships',
    );
  }
  const t = quiet();
  seizing(t, freePost(t));
  run(t, stay, B.SEIZE_TIME / B.ROLE_HACK + 0.5);
  assert.ok(t.bounty && t.bounty.amount > 0);
});

test('R-363 R-384: a bounty is a price and groups of two fighters and a gunboat every three to four minutes, one at a time', () => {
  const s = quiet();
  const st = freePost(s);
  putBounty(s, st);
  assert.equal(s.bounty.amount, B.BOUNTY);
  assert.ok(s.hunt.timer >= 180 && s.hunt.timer <= 240);
  s.hunt.timer = 0;
  step(s, {}, DT);
  const group = s.vessels.filter((v) => v.hunt);
  assert.deepEqual(group.map((v) => v.kind).sort(), ['fighter', 'fighter', 'gunboat']);
  // While it is here no other group comes, however long it takes.
  run(s, {}, 5);
  s.hunt.timer = -1;
  run(s, {}, 1);
  assert.equal(s.vessels.filter((v) => v.hunt).length, 3);
  for (const v of group) hurtVessel(s, v, 1e5);
  run(s, {}, 0.5);
  assert.equal(s.hunt.out, false);
  assert.ok(s.hunt.timer >= 179 && s.hunt.timer <= 240, 'the next group is three to four minutes off');
});

test('R-385: the hunt ends when the bounty is paid at a station that trades, or when three groups are beaten', () => {
  const s = quiet();
  putBounty(s, freePost(s));
  s.hunt.timer = 0;
  step(s, {}, DT);
  const st = stationOf(s, 'charter');
  s.ship.docked = st.id;
  fillPurses(s, 1000);
  step(s, { shop: [{ action: 'bounty' }] }, DT);
  assert.equal(s.bounty, null);
  assert.equal(s.hunt, null);
  assert.ok(s.vessels.filter((v) => v.side === HUNTER).every((v) => v.fleeing));
  const t = quiet();
  putBounty(t, freePost(t));
  for (let n = 0; n < 3; n++) {
    assert.ok(t.bounty, `still on after ${n} groups`);
    t.hunt.timer = 0;
    step(t, {}, DT);
    for (const v of t.vessels.filter((x) => x.hunt)) hurtVessel(t, v, 1e5);
    step(t, {}, DT);
  }
  assert.equal(t.bounty, null);
  assert.equal(t.hunt, null);
});

// ---------- attacks on the crew's own stations ----------
// The free station near the start, taken by the crew and held long enough to be attacked.
function owned(s) {
  const st = freePost(s);
  takeOver(s, st);
  return st;
}
const stagesOf = (s, seconds) => {
  const seen = [];
  for (let i = 0; i < Math.round(seconds / DT) && s.siege; i++) {
    if (seen[seen.length - 1] !== s.siege.stage) seen.push(s.siege.stage);
    step(s, {}, DT);
  }
  return seen;
};

test('R-236 R-209: an attack has three steps, siege, boarding and the decision', () => {
  const s = quiet();
  const st = owned(s);
  jumpAway(s);
  startSiege(s, st, 0, PIRATE);
  assert.equal(s.vessels.length, 0, 'no ships to see: it is worked out');
  assert.ok(s.siege.ships.length >= 4);
  assert.ok(s.siege.luck >= 0.8 && s.siege.luck <= 1.2, 'a little luck either way');
  const hp = st.shield + st.hp;
  run(s, {}, 2);
  assert.ok(st.shield + st.hp < hp, 'the attackers wear the station down');
  s.siege.ships = Array(8)
    .fill(0)
    .map(() => ({ kind: 'gunboat', hp: 400 }));
  assert.deepEqual(stagesOf(s, 600), ['siege', 'boarding', 'hack']);
  assert.equal(st.side, PIRATE, 'decided: the station has fallen');
});

test('R-208: with the crew there, the siege is a real fight with ships', () => {
  const s = quiet();
  const st = owned(s);
  s.ship.x = st.x + 3000;
  startSiege(s, st, 0, PIRATE);
  const ships = s.vessels.filter((v) => v.siege === s.siege.id);
  assert.ok(ships.length >= 4, 'the attackers are there as ships');
  assert.deepEqual(s.siege.ships, []);
  for (const v of ships) hurtVessel(s, v, 1e5);
  run(s, {}, 0.5);
  assert.equal(s.siege, null, 'shot down, the attack is over');
  assert.equal(st.side, CREW);
});

test('R-210: a crew that comes in the middle of an attack fights it where it has got to, with the station as damaged as it is', () => {
  const s = quiet();
  const st = owned(s);
  const home = s.sector;
  jumpAway(s);
  startSiege(s, st, home, PIRATE);
  Object.assign(s.siege, { stage: 'boarding', t: 10, boarders: 50 });
  st.hp = 600;
  st.shield = 0;
  run(s, {}, 1);
  jumpAway(s, home);
  const station = thingsOf(s, 'station').find((x) => x.id === st.id);
  assert.equal(s.siege.stage, 'boarding', 'still boarding');
  assert.ok(s.siege.t > 10);
  assert.equal(station.hp, 600, 'the hull as it was');
  const ships = s.vessels.filter((v) => v.siege === s.siege.id);
  assert.ok(ships.length >= 4, 'the attackers are there to fight');
  assert.ok(
    ships.some((v) => v.boarding),
    'with their boarding ship at the station',
  );
});

test('R-211 R-213: shooting the docked boarding ship does not stop the takeover: only the defence inside or the crew does', () => {
  const s = quiet();
  const st = owned(s);
  s.ship.x = st.x + 3000;
  startSiege(s, st, 0, PIRATE);
  Object.assign(s.siege, { stage: 'boarding', t: 0, boarders: 50 });
  for (const v of s.vessels.filter((x) => x.siege === s.siege.id)) hurtVessel(s, v, 1e6);
  run(s, {}, 1);
  assert.equal(s.siege.stage, 'boarding', 'every ship outside is gone, and the boarders go on');
  run(s, {}, B.SIEGE_BOARD_TIME + B.SIEGE_HACK_TIME);
  assert.equal(st.side, PIRATE);
  // With security inside, the same attack is beaten in there.
  const t = quiet();
  const other = owned(t);
  other.defense = { ...other.defense, inner: 3 };
  t.ship.x = other.x + 3000;
  startSiege(t, other, 0, PIRATE);
  t.vessels = [];
  Object.assign(t.siege, { stage: 'boarding', t: 0, boarders: 2 });
  run(t, {}, B.SIEGE_BOARD_TIME + B.SIEGE_HACK_TIME);
  assert.equal(t.siege, null);
  assert.equal(other.side, CREW);
});

test('R-212: the boarding ship lies under the station’s docking shield, like the crew’s own ship', () => {
  const s = quiet();
  const st = owned(s);
  s.ship.x = st.x + 3000;
  startSiege(s, st, 0, PIRATE);
  const boat = s.vessels.find((v) => v.siege === s.siege.id);
  boat.boarding = true;
  boat.legs = [{ x: boat.x, y: boat.y, hold: 1e9 }];
  Object.assign(s.siege, { stage: 'boarding', t: 0, boarders: 50 });
  run(s, {}, 5);
  assert.ok(boat.shield > 0 && boat.shield <= B.DOCK_SHIELD);
  const hp = boat.hp;
  hurtVessel(s, boat, 10);
  assert.equal(boat.hp, hp, 'the shield takes the hit');
});

test('R-206: the boarding is decided by the boarders’ strength against the security inside', () => {
  const outcome = (inner, boarders) => {
    const s = quiet();
    const st = owned(s);
    st.defense = { ...st.defense, inner };
    jumpAway(s);
    startSiege(s, st, 0, PIRATE);
    Object.assign(s.siege, { stage: 'boarding', t: 0, boarders, start: boarders });
    run(s, {}, B.SIEGE_BOARD_TIME + B.SIEGE_HACK_TIME + 1);
    return st.side;
  };
  assert.equal(outcome(0, 3), PIRATE, 'no security: three boarders take it');
  assert.equal(outcome(3, 3), CREW, 'the best security beats them');
  assert.equal(outcome(3, 12), PIRATE, 'but not many more');
});

test('R-207: the boarders need about a minute and a half inside to reach the mainframe and take the station', () => {
  const s = quiet();
  const st = owned(s);
  jumpAway(s);
  startSiege(s, st, 0, PIRATE);
  Object.assign(s.siege, { stage: 'boarding', t: 0, boarders: 50 });
  run(s, {}, 85);
  assert.equal(st.side, CREW, 'not yet');
  run(s, {}, 6);
  assert.equal(st.side, PIRATE, 'taken after about 90 seconds');
});

test('R-214 R-220: a crew that goes in meets the boarders as guards; each one put out weakens the attack, and the clock runs on', () => {
  const s = quiet();
  const st = owned(s);
  startSiege(s, st, 0, PIRATE);
  s.vessels = [];
  Object.assign(s.siege, { stage: 'boarding', t: 0, boarders: 4 });
  const { it } = inside(s, st);
  s.players[0].hp = 1e5;
  step(s, stay, DT);
  const boarders = it.guards.filter((g) => g.boarder);
  assert.equal(boarders.length, 4, 'one guard for each boarder');
  boarders[0].hp = 0;
  run(s, stay, 0.2);
  assert.ok(s.siege.boarders <= 3, 'one out of the fight weakens the attack');
  // Kept from the crew, so that it is the clock that is tried.
  for (const g of it.guards) g.sleep = 1e6;
  run(s, stay, B.SIEGE_BOARD_TIME);
  assert.equal(s.siege.stage, 'hack', 'the clock to the mainframe ran all the same');
});

test('R-216 R-232: a station just taken is left in peace for five minutes, and attacks come at least eight minutes apart', () => {
  const s = quiet();
  const st = owned(s);
  assert.deepEqual(attackChoices(s), []);
  run(s, {}, 299);
  assert.deepEqual(attackChoices(s), [], 'still in peace');
  run(s, {}, 1.5);
  assert.ok(attackChoices(s).some((c) => c.st === st));
  startSiege(s, st, 0, PIRATE);
  for (const v of s.vessels.filter((x) => x.siege === s.siege.id)) hurtVessel(s, v, 1e6);
  run(s, {}, 0.2);
  assert.equal(s.siege, null);
  assert.ok(s.siegeTimer >= 8 * 60, 'the next is eight minutes off at the least');
});

test('R-217: attacks come at least eight minutes apart, and more stations of the crew’s do not bring more of them', () => {
  for (let k = 0; k < 20; k++) {
    const s = quiet(k + 1);
    const st = owned(s);
    jumpAway(s);
    startSiege(s, st, 0, PIRATE);
    s.siege.ships = [];
    step(s, {}, DT);
    assert.equal(s.siege, null);
    assert.ok(s.siegeTimer >= 480 - 1e-9 && s.siegeTimer <= 840, `${s.siegeTimer}`);
  }
  // One station or four: the first attack comes at the same moment.
  const firstAttack = (n) => {
    const s = quiet();
    const mine = thingsOf(s, 'station')
      .filter((x) => !x.home && x.side !== PIRATE)
      .slice(0, n);
    for (const st of mine) takeOver(s, st);
    s.time += B.SIEGE_CALM;
    s.siegeTimer = 30;
    let t = 0;
    while (!s.siege && t < 60) {
      step(s, {}, DT);
      t += DT;
    }
    return Math.round(t * 10);
  };
  assert.equal(firstAttack(1), firstAttack(4));
});

test('R-218: a station that falls is the attackers’, keeps half the defence bought, and the crew gets that half back', () => {
  const s = quiet();
  const st = owned(s);
  st.defense = { shield: 2, guns: 3, inner: 2, cannon: 0 };
  fall(s, st, PIRATE);
  assert.equal(st.side, PIRATE);
  assert.deepEqual(defenseOf(st), { shield: 1, guns: 1, inner: 1, cannon: 0 });
  takeOver(s, st);
  assert.deepEqual(defenseOf(st), { shield: 1, guns: 1, inner: 1, cannon: 0 });
});

test('R-219: the boarding ship docks at the arm furthest from the frigate', () => {
  const s = quiet();
  const st = owned(s);
  s.ship.x = st.x + 2500;
  s.ship.y = st.y + 400;
  startSiege(s, st, 0, PIRATE);
  st.shield = 0;
  st.hp = B.STATION_HP / 2;
  st.lastHit = s.time;
  for (const v of s.vessels) v.hp = 1e5;
  step(s, {}, DT);
  const boat = s.vessels.find((v) => v.boarding);
  assert.ok(boat, 'a ship goes in with the boarders');
  const to = boat.legs[0];
  const berths = armsOf(st).map((k) => armBerth(st, k, SHIPS.gunboat.radius * 2));
  const far = (p) => Math.hypot(p.x - s.ship.x, p.y - s.ship.y);
  const furthest = berths.sort((a, b) => far(b) - far(a))[0];
  assert.ok(Math.hypot(to.x - furthest.x, to.y - furthest.y) < 1);
});

test('R-230: a station of the crew’s reports an attack with a risk and about how many minutes are left, also from another system', () => {
  const s = quiet();
  const st = owned(s);
  jumpAway(s);
  s.events.length = 0;
  startSiege(s, st, 0, PIRATE);
  const e = events(s, 'siege')[0];
  assert.ok(e, 'it is reported');
  assert.equal(RISK_NAMES[e.level] !== undefined, true);
  assert.deepEqual(RISK_NAMES, ['LOW', 'MEDIUM', 'HIGH']);
  assert.ok(Number.isInteger(e.minutes) && e.minutes >= 1);
  assert.equal(e.name, st.name);
});

test('R-231: at most one attack is on at a time in the whole world', () => {
  const s = quiet();
  for (const st of thingsOf(s, 'station')) if (!st.home && st.side !== PIRATE) takeOver(s, st);
  s.time += B.SIEGE_CALM + 1;
  s.siegeTimer = 0;
  step(s, {}, DT);
  assert.ok(s.siege);
  const id = s.siege.id;
  for (let k = 0; k < 20; k++) {
    s.siegeTimer = 0;
    step(s, {}, DT);
  }
  assert.equal(s.siege.id, id);
});

test('R-233 R-374: pirates attack more often in dangerous sectors with pirate stations, four to six with a boarding gunboat', () => {
  const s = quiet();
  const st = owned(s);
  s.time += B.SIEGE_CALM + 1;
  const weight = () => attackChoices(s).find((c) => c.side === PIRATE).weight;
  const calm = weight();
  s.sectors[s.sector].tier = 3;
  const dangerous = weight();
  assert.ok(dangerous > calm, 'more in a dangerous sector');
  const pirates = stationOf(s, PIRATE);
  const was = pirates.side;
  pirates.side = 'charter';
  const without = weight();
  pirates.side = was;
  assert.ok(weight() > without, 'more with a pirate station there');
  for (let k = 0; k < 30; k++) {
    startSiege(s, st, 0, PIRATE);
    const kinds = s.vessels.filter((v) => v.siege === s.siege.id).map((v) => v.kind);
    assert.ok(kinds.length >= 4 && kinds.length <= 6, `${kinds.length}`);
    assert.equal(kinds.filter((x) => x === 'gunboat').length, 1);
    s.vessels = [];
    s.siege = null;
  }
});

test('R-234 R-376: a faction attacks only when it is hostile, and when it is closed it only keeps the crew out', () => {
  const s = quiet();
  owned(s);
  s.time += B.SIEGE_CALM + 1;
  const sides = () => attackChoices(s).map((c) => c.side);
  s.standing.wardens = -60;
  assert.equal(moodOf(s, 'wardens'), 'closed');
  assert.deepEqual(sides(), [PIRATE], 'closed: no attacks');
  s.standing.wardens = -80;
  assert.deepEqual(sides(), [PIRATE, 'wardens'], 'hostile: it attacks');
});

test('R-364 R-375: an enemy faction attacks more the worse the standing and the more stations it has near', () => {
  const s = quiet();
  const st = owned(s);
  s.time += B.SIEGE_CALM + 1;
  const weight = () => attackChoices(s).find((c) => c.side === 'charter').weight;
  s.standing.charter = -82;
  const bad = weight();
  s.standing.charter = -100;
  const worse = weight();
  assert.ok(worse > bad, 'worse standing, more attacks');
  const its = stationOf(s, 'charter');
  its.side = 'wardens';
  const fewer = weight();
  its.side = 'charter';
  assert.ok(worse > fewer, 'more of its stations near, more attacks');
  st.from = 'charter';
  assert.ok(weight() > worse, 'above all on a station taken from it');
  assert.ok(weight() > attackChoices(s).find((c) => c.side === PIRATE).weight, 'more than the pirates there');
});

test('R-235: a faction attacks with two gunboats, and keeps to the station’s defence', () => {
  const s = quiet();
  const st = owned(s);
  s.standing.drifters = -100;
  s.ship.x = st.x + 3000;
  startSiege(s, st, 0, 'drifters');
  const ships = s.vessels.filter((v) => v.siege === s.siege.id);
  assert.equal(ships.filter((v) => v.kind === 'gunboat').length, 2);
  // A frigate passing a few hundred away does not draw a faction attacker off; a pirate one goes for it.
  const drawn = (side) => {
    const t = quiet();
    const base = owned(t);
    if (side !== PIRATE) t.standing[side] = -100;
    t.ship.x = base.x + 3000;
    startSiege(t, base, 0, side);
    const v = t.vessels.find((x) => x.siege === t.siege.id && x.kind === 'fighter');
    t.vessels = [v];
    // The station 1500 one way, the frigate 300 the other.
    v.x = base.x - 1500;
    v.y = base.y;
    v.heading = 0;
    t.ship.x = v.x - 300;
    t.ship.y = v.y;
    t.ship.vx = t.ship.vy = 0;
    run(t, {}, 3);
    return Math.hypot(v.x - t.ship.x, v.y - t.ship.y) < 300;
  };
  assert.equal(drawn('drifters'), false, 'the faction keeps to the station');
  assert.equal(drawn(PIRATE), true, 'pirates are easier to draw off');
});

// ---------- the crew's own station ----------
test('R-221: the defence of the crew’s station is bought at its mainframe: shield, guns and security, three levels at 250', () => {
  const s = quiet();
  const st = owned(s);
  inside(s, st);
  for (const what of ['shield', 'guns', 'inner']) {
    for (const price of [250, 450, 700]) {
      st.purse = price;
      order(s, { action: 'upgrade', what });
      assert.equal(st.purse, 0, `${what} for ${price}`);
    }
    st.purse = 1e4;
    order(s, { action: 'upgrade', what });
    assert.equal(defenseOf(st)[what], 3, 'three levels and no more');
  }
  assert.equal(st.guns.length, 10, 'the guns are mounted');
  assert.ok(stationShieldMax(st) > B.STATION_SHIELD);
});

test('R-222: the crew’s station is mended part by part from its mainframe, also from another system, and not by itself', () => {
  const s = quiet();
  const st = owned(s);
  st.defense = { ...st.defense, guns: 1 };
  remountGuns(st);
  st.hp = 900;
  st.guns[0].hp = 0;
  st.lastHit = -1e3;
  run(s, {}, 40);
  assert.equal(st.hp, 900, 'not by itself');
  assert.equal(st.guns[0].hp, 0);
  inside(s, st);
  order(s, { action: 'fix', part: 'hull' });
  jumpAway(s);
  run(s, {}, (B.STATION_HP - 900) / B.STATION_FIX_HULL + 1);
  assert.equal(st.hp, B.STATION_HP, 'mended while the crew was away');
  assert.equal(st.guns[0].hp, 0, 'one part at a time: the gun waits');
});

test('R-223: a mended gun stays off until it is switched on at the panel', () => {
  const s = quiet();
  const st = owned(s);
  st.defense = { ...st.defense, guns: 1 };
  remountGuns(st);
  st.guns[0].hp = 0;
  inside(s, st);
  order(s, { action: 'fix', part: 0 });
  run(s, stay, gunHpMax(st) / B.STATION_FIX_GUN + 1);
  assert.equal(st.guns[0].hp, gunHpMax(st));
  assert.equal(st.guns[0].off, true);
  order(s, { action: 'switchOn', gun: 0 });
  assert.equal(st.guns[0].off, false);
});

test('R-240: a station cannot be destroyed, it only falls silent, and its guns leave nothing behind', () => {
  const s = quiet();
  const st = stationOf(s, 'wardens');
  s.standing.wardens = -100;
  step(s, {}, DT);
  const things = s.things.length;
  for (const g of st.guns) damageStation(s, st, 1e4, toWorld(st, g), CREW);
  st.shield = 0;
  damageStation(s, st, 1e5, { x: st.x, y: st.y }, CREW);
  assert.equal(st.hp, 0);
  assert.ok(s.things.includes(st), 'it is still there');
  assert.ok(
    st.guns.every((g) => g.hp <= 0),
    'silent',
  );
  run(s, {}, 1);
  assert.equal(s.things.length, things, 'nothing is left of the guns to pick up');
  assert.equal(thingsOf(s, 'salvage').length, 0);
});

test('R-224: HULL and SYSTEMS parts need a shipyard, and the ARMORY is sold at every station that trades', () => {
  const s = quiet();
  const st = freePost(s);
  assert.equal(st.shipyard, false);
  s.ship.docked = st.id;
  fillPurses(s, 5000);
  assert.equal(CATALOG.armor.tab, 'hull');
  step(s, { shop: [{ action: 'buy', item: 'armor', player: 0 }] }, DT);
  s.events.length = 0;
  step(s, { shop: [{ action: 'install', item: 'armor', player: 0 }] }, DT);
  assert.equal(s.ship.mods.armor || 0, 0, 'not fitted without a shipyard');
  assert.ok(events(s, 'cannotBuy').some((e) => e.reason === 'NO SHIPYARD HERE'));
  const yard = stationOf(s, 'charter');
  assert.equal(yard.shipyard, true);
  s.ship.docked = yard.id;
  step(s, { shop: [{ action: 'install', item: 'armor', player: 0 }] }, DT);
  assert.equal(s.ship.mods.armor, 1, 'fitted at a shipyard');
  const armory = Object.keys(CATALOG).find((id) => CATALOG[id].tab === 'armory' && !CATALOG[id].role);
  s.ship.docked = st.id;
  const had = s.ship.owned[armory] || 0;
  step(s, { shop: [{ action: 'buy', item: armory, player: 0 }] }, DT);
  assert.equal(s.ship.owned[armory], had + 1, `${armory} is sold without a shipyard`);
});

// ---------- traffic ----------
// Every arrival of traffic in the system near the start, each in an empty sky, as a list of the ships that came.
function arrivals(n, seed = 1) {
  const s = quiet(seed);
  const out = [];
  for (let k = 0; k < n; k++) {
    s.vessels = [];
    s.traffic.timer = 0;
    stepTraffic(s, DT);
    out.push({ ships: [...s.vessels], gap: s.traffic.timer });
  }
  return { s, out };
}

test('R-350: two of three traffic ships are freighters', () => {
  const { out } = arrivals(600);
  const freighters = out.filter((a) => a.ships[0].kind === 'freighter').length;
  assert.ok(Math.abs(freighters / out.length - 2 / 3) < 0.07, `${freighters} of ${out.length}`);
});

test('R-351: a freighter visits one or two stations, for 12 to 25 seconds each', () => {
  const { s, out } = arrivals(200);
  const counts = new Set();
  for (const a of out.filter((x) => x.ships[0].kind === 'freighter')) {
    const legs = a.ships[0].legs;
    const visits = legs.filter((l) => !l.jump);
    counts.add(visits.length);
    for (const l of visits) assert.ok(l.hold >= 12 && l.hold <= 25, `${l.hold}`);
    for (const l of visits) {
      const near = thingsOf(s, 'station').some((st) => Math.hypot(st.x - l.x, st.y - l.y) < 600);
      assert.ok(near, 'each stop is at a station');
    }
    assert.ok(legs[legs.length - 1].jump, 'and then it jumps out');
  }
  assert.deepEqual([...counts].sort(), [1, 2]);
});

test('R-352: a patrol is two ships that make a round past the stations', () => {
  const { s, out } = arrivals(100);
  const patrols = out.filter((x) => x.ships[0].kind !== 'freighter');
  assert.ok(patrols.length > 10);
  for (const a of patrols) {
    assert.equal(a.ships.length, 2);
    const round = a.ships[0].legs.filter((l) => !l.jump);
    assert.ok(round.length >= 2);
    for (const l of round)
      assert.ok(thingsOf(s, 'station').some((st) => Math.hypot(st.x - l.x, st.y - l.y) < 400 + 46));
  }
});

test('R-353: no traffic comes to a system where the pirates hold every station', () => {
  const s = quiet();
  for (const st of thingsOf(s, 'station')) st.side = PIRATE;
  for (let k = 0; k < 50; k++) {
    s.traffic.timer = 0;
    stepTraffic(s, DT);
  }
  assert.equal(s.vessels.length, 0);
});

test('R-333: the factions are seen most in their home systems', () => {
  const { s, out } = arrivals(400);
  assert.equal(s.sectors[s.sector].owner, 'charter');
  const sides = out.map((a) => a.ships[0].side);
  const charter = sides.filter((x) => x === 'charter').length;
  assert.ok(charter > sides.length / 2, `${charter} of ${sides.length} are the Charter’s`);
  for (const f of ['wardens', 'drifters']) assert.ok(sides.includes(f), 'the others come now and then');
});

test('R-427: a gunboat shot down by the crew becomes a wreck that can be boarded', () => {
  const s = quiet();
  const v = makeVessel(s, 'gunboat', s.ship.x + 200, s.ship.y, PIRATE);
  s.vessels.push(v);
  hurtVessel(s, v, v.hp * 0.8);
  const place = thingsOf(s, 'wreck').find((w) => w.crew && w.crew.ship.id === v.id);
  assert.ok(place, 'it drifts as a wreck');
  assert.ok(!s.vessels.includes(v));
  s.ship.docked = place.id;
  s.ship.vx = s.ship.vy = 0;
  place.lock = 'open';
  assert.equal(tryBoard(s, 0), true, 'and is boarded');
});

// ---------- boarding ----------
// A ship at rest in empty space by a wreck, as in the sim tests, docked at it, and player 0 gone aboard.
function boarded(seed = 1) {
  const s = createState(seed);
  s.spawn.timer = 1e9;
  s.sectors[s.sector].star = false;
  Object.assign(s.ship, { x: 0, y: 0, heading: 0, vx: 0, vy: 0, throttle: 0 });
  oldShip(withWreck(s));
  const w = thingsOf(s, 'wreck')[0];
  dockAt(s, w);
  step(s, { system: { board: [0] } }, DT);
  return { s, w, it: w.interior, av: w.interior.avatars[0] };
}
function dockAt(s, w) {
  s.ship.docked = w.id;
  s.ship.vx = s.ship.vy = 0;
  w.lock = 'open';
  return w;
}
const hallY = (it) => ((it.halls[0].r0 + it.halls[0].r1 + 1) / 2) * TILE;
function stretch(it, far = 90) {
  const x = ((it.halls[0].c0 + it.halls[0].c1 + 1) / 2) * TILE;
  return [
    { x: x - far / 2, y: hallY(it) },
    { x: x + far / 2, y: hallY(it) },
  ];
}
// Inside a hostile base with one guard and no turrets or cameras, in the middle of its largest concourse.
function sneaking() {
  const s = quiet();
  const st = enemyBase(s);
  s.ship.docked = st.id;
  s.ship.vx = s.ship.vy = 0;
  st.lock = 'open';
  step(s, { system: { board: [0] } }, DT);
  const it = st.interior;
  const av = it.avatars[0];
  it.turrets = [];
  it.cameras = [];
  it.guards = it.guards.slice(0, 1);
  const area = (h) => (h.c1 - h.c0) * (h.r1 - h.r0);
  const hall = it.halls.filter((h) => h.use === 'CONCOURSE').sort((a, b) => area(b) - area(a))[0];
  av.x = ((hall.c0 + hall.c1 + 1) / 2) * TILE;
  av.y = ((hall.r0 + hall.r1 + 1) / 2) * TILE;
  return { s, st, it, av, g: it.guards[0] };
}
function spotNear(it, av, far) {
  for (let k = 0; k < 64; k++) {
    const a = (k / 64) * Math.PI * 2;
    const p = { x: av.x + Math.sin(a) * far, y: av.y - Math.cos(a) * far };
    if (!blocked(it, p.x, p.y, 6) && los(it, p.x, p.y, av.x, av.y))
      return { at: p, toward: headingTo(av.x - p.x, av.y - p.y) };
  }
  throw new Error('no free spot near the boarder');
}
// A guard at a spot, looking one way only.
function post(g, at, heading) {
  Object.assign(g, at, { route: [], path: [], looks: [heading], look: 0, heading, home: { ...at }, mode: 'idle' });
  g.pause = 0;
}

test('R-415: anyone can go in or out while the ship lies docked', () => {
  const { s, it } = boarded();
  const second = addPlayer(s, 'TWO');
  it.guards = [];
  it.turrets = [];
  step(s, { system: { board: [second.id] } }, DT);
  assert.equal(second.inside, s.ship.docked, 'a second one goes in');
  const av = it.avatars.find((a) => a.player === 0);
  av.x = it.entry.x - 8;
  av.y = it.entry.y;
  step(s, { away: { 0: { usePressed: true } } }, DT);
  assert.equal(s.players[0].inside, null, 'the first comes out again');
  assert.equal(second.inside, s.ship.docked, 'while the other stays');
});

test('R-416 R-419: one who nearly dies is teleported home, leaves what they carried where they stood, and cannot go back in', () => {
  const { s, it, av } = boarded();
  const item = it.loot[0];
  av.x = item.x;
  av.y = item.y;
  step(s, { away: { 0: { usePressed: true } } }, DT);
  assert.equal(av.carry.length, 1);
  const at = { x: av.x, y: av.y };
  const before = it.loot.length;
  s.players[0].hp = B.TELEPORT_HP + 5;
  it.bolts.push({ x: av.x, y: av.y, vx: 0, vy: 0, ttl: 1, owner: 'enemy', dmg: 8 });
  step(s, { away: { 0: {} } }, DT);
  assert.equal(s.players[0].inside, null, 'teleported home');
  assert.equal(it.loot.length, before + 1);
  const dropped = it.loot[it.loot.length - 1];
  assert.ok(Math.hypot(dropped.x - at.x, dropped.y - at.y) < 12, 'what was carried lies where they stood');
  s.players[0].tele = 0;
  assert.equal(tryBoard(s, 0), false, 'not back in during the same boarding');
  // Another boarder can pick it up.
  const second = addPlayer(s, 'TWO');
  step(s, { system: { board: [second.id] } }, DT);
  const av2 = it.avatars.find((a) => a.player === second.id);
  it.guards = [];
  it.turrets = [];
  Object.assign(av2, { x: dropped.x, y: dropped.y });
  step(s, { away: { [second.id]: { usePressed: true } } }, DT);
  assert.equal(av2.carry.length, 1);
});

test('R-417: everyone gets their health back when the whole crew is on the ship again', () => {
  const { s, it, av } = boarded();
  it.guards = [];
  it.turrets = [];
  const second = addPlayer(s, 'TWO');
  step(s, { system: { board: [second.id] } }, DT);
  s.players[0].hp = 40;
  second.hp = 30;
  av.x = it.entry.x - 8;
  av.y = it.entry.y;
  step(s, { away: { 0: { usePressed: true } } }, DT);
  assert.equal(s.players[0].inside, null);
  assert.equal(s.players[0].hp, 40, 'not while someone is still inside');
  const av2 = it.avatars[0];
  av2.x = it.entry.x - 8;
  av2.y = it.entry.y;
  step(s, { away: { [second.id]: { usePressed: true } } }, DT);
  assert.equal(s.players[0].hp, B.CREW_HP);
  assert.equal(second.hp, B.CREW_HP);
});

test('R-418: the teleporter has to be charged before a player can board again', () => {
  const { s, w } = boarded();
  step(s, { captain: { dock: true } }, DT);
  assert.ok(s.players[0].tele > 0);
  dockAt(s, w);
  assert.equal(tryBoard(s, 0), false, 'still charging');
  run(s, {}, s.players[0].tele + 0.2);
  dockAt(s, w);
  assert.equal(tryBoard(s, 0), true, 'charged');
});

test('R-420: the Captain can undock while someone is still inside', () => {
  const { s } = boarded();
  assert.notEqual(s.players[0].inside, null);
  step(s, { captain: { dock: true } }, DT);
  assert.equal(s.ship.docked, null);
});

test('R-421: places are not all equally hard to board', () => {
  const s = createState(1);
  const easy = createWreck(s, 0, 0, 1, 'hull');
  const hard = createWreck(s, 0, 0, 3, 'gunboat');
  assert.ok(hard.difficulty > easy.difficulty);
  const lock = (w) => createBreakin(s, w, 1).time;
  assert.ok(lock(hard) < lock(easy), 'less time to get through the lock');
  assert.ok(B.REACTOR_TIME[hard.difficulty] < B.REACTOR_TIME[easy.difficulty], 'and less time inside');
});

test('R-423: the reactor of a wreck counts down from the first step inside', () => {
  const s = createState(1);
  oldShip(withWreck(s));
  s.spawn.timer = 1e9;
  const w = dockAt(s, thingsOf(s, 'wreck')[0]);
  run(s, {}, 3);
  assert.ok(!w.interior || w.interior.timer === null, 'nothing runs before anyone is in');
  step(s, { system: { board: [0] } }, DT);
  const t0 = w.interior.timer;
  assert.ok(Math.abs(t0 - B.REACTOR_TIME[w.difficulty]) <= DT + 1e-9, 'it started with the first step inside');
  w.interior.guards = [];
  w.interior.turrets = [];
  run(s, { away: { 0: {} } }, 2);
  assert.ok(Math.abs(t0 - w.interior.timer - 2) < 0.1);
});

test('R-424 R-425: when the reactor reaches zero the wreck blows up, everyone inside is sent home, and a docked ship is hurt', () => {
  const { s, w, it } = boarded();
  it.guards = [];
  it.turrets = [];
  it.timer = 0.3;
  const hull = s.ship.hull + s.ship.shield;
  run(s, { away: { 0: {} } }, 0.6);
  assert.equal(s.players[0].inside, null);
  assert.ok(!s.things.includes(w));
  assert.ok(s.ship.hull + s.ship.shield < hull);
});

test('R-428: inside there are three states: calm on a trading floor, lockdown, and alarm', () => {
  const s = quiet();
  const st = stationOf(s, 'charter');
  const { it } = inside(s, st);
  assert.equal(it.trade, true);
  assert.equal(it.mood, null, 'calm');
  const t = sneaking();
  assert.equal(t.it.mood, 'lockdown', 'a station that counts the crew as an enemy');
  t.av.lamp = true;
  step(t.s, { away: { 0: { aim: { x: t.av.x + 10, y: t.av.y }, fire: true } } }, DT);
  assert.equal(t.it.mood, 'alarm', 'found out');
});

test('R-430: an alarm lasts until the crew has left, and cannot be waited out in hiding', () => {
  const { s, st, it, av } = sneaking();
  step(s, { away: { 0: { aim: { x: av.x + 10, y: av.y }, fire: true } } }, DT);
  assert.equal(it.mood, 'alarm');
  it.guards = [];
  s.players[0].hp = 1e4;
  run(s, stay, 60);
  assert.equal(it.mood, 'alarm', 'a minute later it still sounds');
  av.x = it.entry.x;
  av.y = it.entry.y;
  step(s, { away: { 0: { usePressed: true } } }, DT);
  assert.equal(s.players[0].inside, null);
  assert.equal(st.interior.mood, 'lockdown');
});

test('R-431: a wreck has no alarm, cameras or lockdown, but a reactor that counts down', () => {
  const { it } = boarded();
  assert.equal(it.mood, null);
  assert.equal(it.cameras.length, 0);
  assert.ok(it.timer > 0);
});

test('R-432: a guard put to sleep wakes again after a while', () => {
  const { s, it, av, g } = sneaking();
  const { at, toward } = spotNear(it, av, 60);
  post(g, at, toward + Math.PI);
  g.sleep = 2;
  run(s, stay, 1);
  assert.ok(g.sleep > 0, 'asleep');
  run(s, stay, 1.5);
  assert.ok(g.sleep <= 0 && !g.down, 'awake again');
});

test('R-433 R-434: a sleeping guard can be taken down with the use key, and a guard that finds one sounds the alarm', () => {
  const { s, it, av, g } = sneaking();
  const { at, toward } = spotNear(it, av, 30);
  post(g, at, toward + Math.PI);
  g.sleep = B.TRANQ_SLEEP;
  const stood = { x: av.x, y: av.y };
  Object.assign(av, { x: g.x + Math.sin(toward) * 8, y: g.y - Math.cos(toward) * 8 });
  step(s, { away: { 0: { usePressed: true } } }, DT);
  assert.equal(g.down, true, 'TAKE DOWN');
  run(s, stay, B.TRANQ_SLEEP + 1);
  assert.equal(g.down, true, 'it does not wake');
  assert.equal(it.mood, 'lockdown');
  const other = { ...JSON.parse(JSON.stringify(g)), id: s.nextId++, down: false, sleep: 0 };
  it.guards.push(other);
  av.lamp = false;
  Object.assign(av, stood);
  post(other, { x: g.x + Math.sin(toward) * 14, y: g.y - Math.cos(toward) * 14 }, toward + Math.PI);
  assert.equal(inSight(it, other, g), true);
  run(s, stay, 0.2);
  assert.equal(it.mood, 'alarm', 'it finds the body and sounds the alarm at once');
});

test('R-435 R-436: every post has a small bonus inside, and the Gunner fights better', () => {
  const dmgOf = (role) => {
    const { s, it, av } = boarded();
    it.guards = [];
    it.turrets = [];
    av.role = role;
    step(s, { away: { 0: { aim: { x: av.x + 50, y: av.y }, fire: true } } }, DT);
    return it.bolts[0].dmg;
  };
  assert.ok(dmgOf('gunner') > dmgOf('captain'), 'the Gunner’s rifle hits harder');
  assert.equal(dmgOf('captain'), dmgOf('engineer'));
  for (const bonus of [B.ROLE_RIFLE, B.ROLE_HACK]) assert.ok(bonus > 1 && bonus <= 1.5, 'not much of an edge');
  assert.ok(B.RADAR_REACH > 0, 'the Captain’s is the small radar');
});

test('R-439: the station’s own turrets watch a narrow cone that can be slipped past, and only turn on enemies', () => {
  const { s, it, av } = sneaking();
  it.guards = [];
  const { at, toward } = spotNear(it, av, 70);
  const t = {
    id: s.nextId++,
    ...at,
    hp: B.TURRET_HP,
    heading: toward,
    rest: toward,
    cool: 0,
    hot: 0,
    out: 0,
    turned: 0,
  };
  it.turrets = [t];
  s.players[0].hp = 1e4;
  t.rest = t.heading = toward + B.TURRET_FOV + 0.3;
  run(s, stay, 2);
  assert.equal(t.hot, 0, 'just outside its cone the boarder slips past');
  assert.equal(it.mood, 'lockdown');
  t.rest = t.heading = toward;
  run(s, stay, 0.5);
  assert.equal(it.mood, 'alarm');
  // A station that trades with the crew has no turrets turned on visitors.
  const u = quiet();
  assert.equal(inside(u, stationOf(u, 'charter')).it.turrets.length, 0);
});

test('R-440: the players’ own turrets are used once', () => {
  const { s, it, av } = boarded();
  it.turrets = [];
  av.sentries = 1;
  const g = { ...JSON.parse(JSON.stringify(it.guards[0])), id: s.nextId++, mode: 'alert', seen: { x: av.x, y: av.y } };
  g.lost = 0;
  const far = it.rooms.map((r) => r.mid).find((p) => !los(it, p.x, p.y, av.x, av.y));
  Object.assign(g, far);
  it.guards = [g];
  step(s, { away: { 0: { deploy: true } } }, DT);
  assert.equal(it.sentries.length, 1);
  assert.equal(av.sentries, 0, 'it is used up');
  step(s, { away: { 0: { deploy: true } } }, DT);
  assert.equal(it.sentries.length, 1, 'there is no second one');
  it.guards = [];
  run(s, stay, B.SENTRY_LINGER + 0.5);
  assert.equal(it.sentries.length, 0, 'and it is gone after the fight');
});

test('R-441 R-443: the inside has the shape of what was boarded, and ships and stations differ inside', () => {
  const s = createState(1);
  const sizes = {};
  for (const hull of ['gunboat', 'freighter']) {
    const it = createInterior(s, createWreck(s, 0, 0, 2, hull));
    sizes[hull] = it.w * it.h;
    assert.equal(it.mainframe, null, 'a ship has no mainframe');
    assert.equal(it.dark, true, 'a wreck is dark');
  }
  assert.ok(sizes.freighter > sizes.gunboat, 'a freighter is larger inside than a gunboat');
  const station = createInterior(s, { ...thingsOf(quiet(), 'station')[1] });
  assert.ok(station.mainframe, 'a station has its mainframe');
  assert.ok(station.w * station.h > sizes.freighter, 'and is larger still');
});

test('R-442: the floor plan is drawn anew every game, so the same kind of place has other ways and rooms', () => {
  const plans = new Set();
  for (let seed = 1; seed <= 5; seed++) {
    const s = createState(seed);
    plans.add(createInterior(s, createWreck(s, 0, 0, 2, 'freighter')).tiles.join(''));
  }
  assert.ok(plans.size >= 4);
});

test('R-444: guards fight from cover, go round when there are two, and come to the sound of each other’s shots', () => {
  // From cover: out of sight in between its shots.
  const a = boarded(2);
  a.it.turrets = [];
  a.it.guards = a.it.guards.slice(0, 1);
  const g = a.it.guards[0];
  a.s.players[0].hp = 1e4;
  const [here, there] = stretch(a.it);
  Object.assign(a.av, here);
  Object.assign(g, there);
  let seen = 0,
    hidden = 0;
  for (let i = 0; i < 20 * 14 && a.it.guards.includes(g); i++) {
    step(a.s, stay, DT);
    if (los(a.it, g.x, g.y, a.av.x, a.av.y)) seen++;
    else hidden++;
  }
  assert.ok(seen > 10 && hidden > 10, 'it steps out to fire and back again');
  // Two on one intruder: one goes round.
  const b = boarded(4);
  b.it.turrets = [];
  b.it.guards = b.it.guards.slice(0, 2);
  b.s.players[0].hp = 1e4;
  const [h2, t2] = stretch(b.it);
  Object.assign(b.av, h2);
  b.it.guards.forEach((x, i) => {
    const at = { x: t2.x + i * 14, y: t2.y };
    const way = headingTo(h2.x - at.x, h2.y - at.y);
    Object.assign(x, at, { route: [], path: [], looks: [way], heading: way, home: { ...at } });
  });
  let flankers = 0;
  for (let i = 0; i < 20 * 5; i++) {
    step(b.s, stay, DT);
    flankers = Math.max(flankers, b.it.guards.filter((x) => x.plan === 'flank').length);
  }
  assert.equal(flankers, 1);
  // A shot heard round a corner.
  const c = boarded(4);
  c.it.turrets = [];
  c.it.guards = c.it.guards.slice(0, 2);
  c.s.players[0].hp = 1e4;
  const [h3, t3] = stretch(c.it);
  Object.assign(c.av, h3);
  const [first, second] = c.it.guards;
  Object.assign(first, t3);
  const room = c.it.rooms.find(
    (r) => !los(c.it, r.mid.x, r.mid.y, c.av.x, c.av.y) && Math.hypot(r.mid.x - t3.x, r.mid.y - t3.y) < 140,
  );
  Object.assign(second, room.mid);
  second.home = { ...room.mid };
  second.goal = { ...room.mid };
  for (let i = 0; i < 20 * 20 && second.mode !== 'alert'; i++) step(c.s, stay, DT);
  assert.equal(second.mode, 'alert');
});

test('R-445: a careful guard that is hurt draws back, and a bold one fights on', () => {
  for (const bold of [false, true]) {
    const { s, it, av } = boarded(4);
    it.turrets = [];
    it.guards = it.guards.slice(0, 1);
    const g = it.guards[0];
    s.players[0].hp = 1e4;
    const [here, there] = stretch(it);
    Object.assign(av, here);
    post(g, there, headingTo(here.x - there.x, here.y - there.y));
    Object.assign(g, { bold, hp: B.GUARD_HP * 0.3 });
    run(s, stay, 3);
    assert.equal(g.plan, bold ? 'fight' : 'retreat');
  }
});

test('R-448: one playing alone picks the bonus by the post left behind: harder hits as Gunner, quicker hacks as Engineer', () => {
  for (const role of ['gunner', 'engineer', 'captain']) {
    const s = quiet();
    const st = enemyBase(s);
    const { it, av } = inside(s, st, role);
    assert.equal(s.players.length, 1);
    assert.equal(av.role, role, 'the boarder brings the bonus of the post left');
    it.guards = [];
    order(s, { action: 'hack', level: 0 });
    run(s, stay, B.HACK_TIME[0] / B.ROLE_HACK + 0.2);
    assert.equal(!!it.plan, role === 'engineer', `${role}: the plan read in two thirds of the time`);
  }
});

test('R-449: the boarder’s lamp is switched off and on, so as not to be seen', () => {
  const { s, it, av } = boarded();
  assert.equal(av.lamp, true);
  assert.equal(isLit(it, av.x, av.y), true);
  step(s, { away: { 0: { lampPressed: true } } }, DT);
  assert.equal(av.lamp, false);
  assert.equal(isLit(it, av.x, av.y), false, 'in the dark the boarder is not lit');
  step(s, { away: { 0: { lampPressed: true } } }, DT);
  assert.equal(av.lamp, true);
});

test('R-450: the lamp only shines forward, like a torch', () => {
  const { it, av } = boarded();
  it.flares = [];
  for (const o of it.avatars) if (o !== av) o.lamp = false;
  const at = (turn, far) => ({
    x: av.x + Math.sin(av.heading + turn) * far,
    y: av.y - Math.cos(av.heading + turn) * far,
  });
  const clear = (p) => los(it, av.x, av.y, p.x, p.y);
  // Turned so that the floor is open some way ahead and behind.
  let tried = 0;
  for (let k = 0; k < 16 && !tried; k++) {
    av.heading = (k / 16) * Math.PI * 2;
    const front = at(0, 40),
      back = at(Math.PI, 40),
      side = at(Math.PI / 2, 40);
    if (!clear(front) || !clear(back)) continue;
    tried++;
    assert.equal(isLit(it, front.x, front.y), true, 'lit ahead');
    assert.equal(isLit(it, back.x, back.y), false, 'dark behind');
    if (clear(side)) assert.equal(isLit(it, side.x, side.y), false, 'and dark to the side');
  }
  assert.equal(tried, 1);
});

test('R-451: a guard looks one way, sees a lit boarder from far off and one in the dark only up close', () => {
  const { it, av, g } = sneaking();
  const { at, toward } = spotNear(it, av, 50);
  post(g, at, toward);
  av.lamp = true;
  assert.equal(inSight(it, g, av), true, 'in front and lit');
  post(g, at, toward + Math.PI);
  assert.equal(inSight(it, g, av), false, 'behind its back');
  av.lamp = false;
  const far = spotNear(it, av, B.GUARD_SIGHT_DARK + 20);
  post(g, far.at, far.toward);
  assert.equal(inSight(it, g, av), false, 'too far in the dark');
  const close = spotNear(it, av, B.GUARD_SIGHT_DARK - 10);
  post(g, close.at, close.toward);
  assert.equal(inSight(it, g, av), true, 'near enough even so');
});

// ---------- the staff rooms of a trading station ----------
test('R-237: a trading station has staff rooms with guards and cameras, and being seen there sounds the alarm', () => {
  const s = quiet();
  const st = freePost(s);
  const { it, av } = inside(s, st);
  assert.ok(it.staff.length > 0, 'it has rooms for the staff');
  assert.ok(it.guards.length >= 1 && it.cameras.length >= 1, 'with guards and cameras');
  it.cameras = [];
  const g = it.guards[0];
  it.guards = [g];
  // Seen where visitors may go, nobody minds.
  av.x = it.entry.x;
  av.y = it.entry.y;
  post(g, { x: av.x, y: av.y + 20 }, 0);
  run(s, stay, 2);
  assert.equal(it.trade, true);
  // Seen in the staff rooms, the alarm goes.
  const room = it.rooms[it.staff[0]];
  av.x = room.mid.x;
  av.y = room.mid.y;
  post(g, { x: av.x, y: av.y + 20 }, 0);
  run(s, stay, 2);
  assert.equal(it.trade, false);
  assert.equal(it.mood, 'alarm');
});

test('R-238: nobody is thrown out when a station turns hostile: it sounds the alarm instead', () => {
  const s = quiet();
  const st = stationOf(s, 'wardens');
  const { it } = inside(s, st);
  s.standing.wardens = -100;
  step(s, stay, DT);
  assert.equal(st.align, 'hostile');
  assert.equal(s.players[0].inside, st.id, 'still inside');
  assert.equal(it.mood, 'alarm');
  assert.equal(it.trade, false);
});

test('R-239: the crew’s own stations have no staff to sneak past', () => {
  const s = quiet();
  const st = owned(s);
  const { it } = inside(s, st);
  assert.equal(it.guards.length, 0);
  assert.equal(it.cameras.length, 0);
  assert.equal(it.turrets.length, 0);
  const yard = thingsOf(s, 'station').find((x) => x.home);
  s.players[0].inside = null;
  st.interior.avatars = [];
  const home = inside(s, yard).it;
  assert.equal(home.guards.length + home.cameras.length, 0);
});
