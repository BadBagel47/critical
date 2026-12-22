// D-326: tests of rules R-001 to R-205 of docs/rules.md that had no test (fuel, travel, the map, systems and stations).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../src/sim/state.js';
import { step } from '../src/sim/step.js';
import { thingsOf, addThing, portsOf, mapInfo } from '../src/sim/things.js';
import { newRock, hurtRock } from '../src/sim/rocks.js';
import {
  servicePrices,
  startRaid,
  damageStation,
  takeOver,
  gunHpMax,
  stationShieldMax,
  remountGuns,
  allStations,
  fall,
} from '../src/sim/stations.js';
import { dockPort, dockCandidate } from '../src/sim/ship.js';
import { startSiege, riskOf } from '../src/sim/siege.js';
import { cutPower } from '../src/sim/pressure.js';
import { relationOf } from '../src/sim/mainframe.js';
import { mainframeRows, mainframeClick } from '../src/render/mainframe.js';
import { enemies, HUNTER } from '../src/sim/sides.js';
import { CATALOG, jumpFuel, fuelMax, blockedReason } from '../src/sim/upgrades.js';
import { gatherForTesting, jumpBlocked, createWreck, arrive } from '../src/sim/sectors.js';
import { tryBoard, createInterior } from '../src/sim/boarding.js';
import { isVisible } from '../src/sim/map.js';
import { makeVessel } from '../src/sim/vessels.js';
import { MAP, mapPoint } from '../src/render/map.js';
import { deposit } from '../src/sim/loot.js';
import { arrival } from '../src/sim/system.js';
import { fillPurses } from '../src/sim/purses.js';
import { B, SHIP_GEOM } from '../src/sim/balance.js';
import { dist, headingTo, angleDiff, toWorld, forward } from '../src/sim/util.js';
import { createView, playerInput, viewKeys } from '../src/screens.js';
import { oldShip, fit } from './helpers.js';

const DT = 1 / 20;
const calm = (s) => {
  s.spawn.timer = 1e9;
  s.raidTimer = 1e9;
  s.traffic.timer = 1e9;
  s.siegeTimer = 1e9;
  return s;
};
// A game where nothing happens by itself, with the ship as it was before parts had to be bought.
const quiet = (seed = 1) => calm(oldShip(createState(seed)));
// The same, with a station of every side near the start, as in a test game.
const gathered = (seed = 1) => {
  const s = oldShip(createState(seed));
  gatherForTesting(s);
  return calm(s);
};
const run = (s, cmds, seconds) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) step(s, typeof cmds === 'function' ? cmds(s) : cmds, DT);
  return s;
};
const stations = (s) => thingsOf(s, 'station');
const speed = (s) => Math.hypot(s.ship.vx, s.ship.vy);
// The ship alone in open space, at rest, with no star and no rocks about, and its shield off so that it burns no fuel.
function open(s) {
  s.sectors[s.sector].star = false;
  s.things = s.things.filter((t) => t.kind !== 'rock');
  Object.assign(s.ship, { x: 0, y: 0, vx: 0, vy: 0, heading: 0, throttle: 0, shieldOn: false });
  return s;
}
// A pirate bolt that hits the frigate in the next step.
const shoot = (s) => s.bolts.push({ x: s.ship.x + 4, y: s.ship.y, vx: -10, vy: 0, ttl: 1, side: 'pirate', dmg: 1 });
// Charge a jump to the next system and wait for it. Returns the seconds it took and the fuel the jump itself cost.
function jump(s, to = s.sectors[s.sector].links[0]) {
  const from = s.sector;
  step(s, { captain: { jump: to } }, DT);
  assert.ok(s.jump, 'the jump starts');
  let t = DT;
  let cost = 0;
  while (s.sector === from && t < 30) {
    const before = s.ship.fuel;
    step(s, {}, DT);
    t += DT;
    cost = before - s.ship.fuel;
  }
  assert.equal(s.sector, to);
  calm(s);
  return { t, cost };
}

// ---------- fuel and travel ----------
test('R-001 R-015: only the engines can be overcharged, and that overcharge is the speed boost', () => {
  const s = open(quiet());
  step(s, { engineer: { surge: 'weapons' } }, DT);
  assert.equal(s.ship.surge.sys, 'engines', 'asking for the weapons charges the engines');
  step(s, { gunner: { surge: true } }, DT);
  step(s, { engineer: { surge: 'shields' } }, DT);
  assert.equal(s.ship.surge.sys, 'engines', 'nor can the shield be overcharged');
  run(s, {}, (B.SURGE_CHARGE * 2) / s.ship.power.engines + 0.2);
  step(s, { gunner: { surge: true } }, DT);
  assert.equal(s.ship.surge.left, 0, 'the Gunner has nothing to let go');
  step(s, { captain: { surge: true } }, DT);
  assert.ok(s.ship.surge.left > 0, 'the Captain lets the boost go');
  const fast = run(s, { captain: { throttle: 1 } }, 3);
  const plain = run(open(quiet()), { captain: { throttle: 1 } }, 3);
  assert.ok(speed(fast) > speed(plain) * 1.3, 'and the ship goes faster');
});

test('R-003: fuel is free only at the crew’s own yard', () => {
  const s = createState(1, { test: true });
  s.ship.fuel = 0;
  const home = stations(s).find((x) => x.home);
  assert.equal(servicePrices(s, home).refuel.price, 0, 'free at the own yard');
  const others = stations(s).filter((x) => !x.home && x.align !== 'hostile');
  assert.ok(others.length > 0);
  for (const st of others) assert.ok(servicePrices(s, st).refuel.price > 0, st.name + ' charges');
  const friend = others.find((x) => x.side !== 'crew');
  s.standing[friend.side] = 100;
  step(s, {}, DT);
  assert.equal(friend.align, 'friendly');
  assert.ok(servicePrices(s, friend).refuel.price > 0, 'a friendly base that is not the crew’s charges too');
  s.ship.docked = home.id;
  fillPurses(s, 0);
  step(s, { shop: [{ action: 'refuel', player: 0 }] }, DT);
  assert.equal(s.ship.fuel, fuelMax(s.ship), 'and at the own yard the tank is filled without credits');
});

test('R-004 R-033: solar cells cost 200, take a system slot and fill about a jump in five minutes', () => {
  const s = open(gathered());
  s.ship.roleSlots.captain.system = 1;
  assert.equal(CATALOG.solar.price, 200);
  assert.equal(CATALOG.solar.slot, 'system');
  const yard = stations(s).find((x) => x.home);
  s.ship.docked = yard.id;
  fillPurses(s, 1000);
  step(s, { shop: [{ action: 'buy', item: 'solar', player: 0 }] }, DT);
  assert.equal(s.purses.captain, 800, 'it costs 200');
  assert.equal(blockedReason(s, 'jumpcoil'), 'NO FREE SLOT', 'the solar cells took the one system slot');
  step(s, { shop: [{ action: 'install', item: 'solar', player: 0 }] }, DT);
  assert.equal(s.ship.mods.solar, 1);
  s.ship.docked = null;
  fit(s, 'tank', 2);
  s.ship.fuel = 0;
  run(s, {}, 300);
  assert.ok(Math.abs(s.ship.fuel - jumpFuel(s.ship)) < 1, 'a jump in five minutes: ' + s.ship.fuel.toFixed(1));
});

test('R-006 R-017: a jump costs 25 fuel, and 15 with Jump Coils', () => {
  const s = open(quiet());
  s.ship.fuel = 40;
  const plain = jump(s);
  assert.ok(Math.abs(plain.cost - 25) < 0.05, 'a jump costs 25: ' + plain.cost);
  const t = open(quiet());
  fit(t, 'jumpcoil');
  t.ship.fuel = 40;
  const coils = jump(t);
  assert.ok(Math.abs(coils.cost - 15) < 0.05, 'with Jump Coils 15: ' + coils.cost);
  const poor = open(quiet());
  poor.ship.fuel = 24;
  step(poor, { captain: { jump: poor.sectors[0].links[0] } }, DT);
  assert.equal(poor.jump, null, 'too little fuel, no jump');
});

test('R-007: fuel at a neutral station costs one credit a unit', () => {
  const s = gathered();
  const st = stations(s).find((x) => x.align === 'neutral' && !x.home);
  s.ship.docked = st.id;
  s.ship.shieldOn = false;
  s.ship.fuel = 5;
  fillPurses(s, 100);
  const need = fuelMax(s.ship) - 5;
  assert.equal(servicePrices(s, st).refuel.price, need);
  step(s, { shop: [{ action: 'refuel', player: 0 }] }, DT);
  assert.equal(s.ship.fuel, fuelMax(s.ship));
  assert.equal(s.purses.captain, 100 - need, 'one credit for each unit');
});

test('R-008: the throttle burns fuel, and nothing burns at rest', () => {
  const s = open(quiet());
  s.ship.fuel = 25;
  s.ship.power = { weapons: 2, shields: 2, engines: 3, repair: 1 };
  run(s, {}, 10);
  assert.equal(s.ship.fuel, 25, 'at rest nothing burns');
  s.ship.throttle = 1;
  run(s, { captain: { throttle: 1 } }, 10);
  const burnt = 25 - s.ship.fuel;
  assert.ok(Math.abs(burnt / 10 - 0.2) < 0.01, 'a fifth of a unit a second: ' + (burnt / 10).toFixed(3));
});

test('R-009: with an empty tank the ship all but stands still', () => {
  const full = open(quiet());
  const empty = open(quiet());
  empty.ship.fuel = 0;
  run(full, { captain: { throttle: 1 } }, 5);
  run(empty, { captain: { throttle: 1 } }, 5);
  assert.ok(speed(empty) > 0, 'it creeps');
  assert.ok(speed(empty) < speed(full) * 0.25, 'but at a fraction of the speed');
});

test('R-011 R-019: fuel does not come back by itself; ore from asteroids and bought solar cells bring it back', () => {
  const s = open(quiet());
  s.ship.fuel = 3;
  run(s, {}, 120);
  assert.equal(s.ship.fuel, 3, 'two minutes of waiting bring nothing');
  s.ship.ore = 4;
  run(s, {}, 10);
  assert.ok(s.ship.fuel > 3, 'ore in the hold becomes fuel');
  const sun = open(quiet());
  sun.ship.fuel = 3;
  assert.equal(CATALOG.solar.tab, 'system', 'solar cells are sold');
  fit(sun, 'solar');
  run(sun, {}, 30);
  assert.ok(sun.ship.fuel > 3, 'and so do solar cells');
});

test('R-012 R-023: the boost charges up, then gives 1.7 times the thrust for 12 seconds', () => {
  const s = open(quiet());
  step(s, { captain: { surge: true } }, DT);
  step(s, { captain: { surge: true } }, DT);
  assert.equal(s.ship.surge.left, 0, 'it has to charge first');
  run(s, {}, (B.SURGE_CHARGE * 2) / s.ship.power.engines + 0.2);
  assert.equal(s.ship.surge.charge, 1);
  step(s, { captain: { surge: true } }, DT);
  const plain = open(quiet());
  s.ship.throttle = plain.ship.throttle = 1;
  s.ship.vx = s.ship.vy = plain.ship.vx = plain.ship.vy = 0;
  step(s, {}, DT);
  step(plain, {}, DT);
  assert.ok(Math.abs(speed(s) / speed(plain) - 1.7) < 0.01, 'thrust times ' + (speed(s) / speed(plain)).toFixed(3));
  run(s, {}, 11.5);
  assert.ok(s.ship.surge.left > 0, 'still on after 11.5 seconds');
  run(s, {}, 0.6);
  assert.equal(s.ship.surge.left, 0, 'over after 12');
  assert.equal(s.ship.surge.sys, null);
});

test('R-013: the boost charges faster with more power on the engines', () => {
  const time = (power) => {
    const s = open(quiet());
    s.ship.power = power;
    step(s, { captain: { surge: true } }, DT);
    let t = 0;
    while (s.ship.surge.charge < 1 && t < 60) {
      step(s, {}, DT);
      t += DT;
    }
    return t;
  };
  const low = time({ weapons: 3, shields: 3, engines: 1, repair: 1 });
  const mid = time({ weapons: 2, shields: 2, engines: 2, repair: 2 });
  const high = time({ weapons: 2, shields: 1, engines: 4, repair: 1 });
  assert.ok(high < mid && mid < low, `${high.toFixed(1)} < ${mid.toFixed(1)} < ${low.toFixed(1)}`);
});

test('R-014: a hit empties a boost that is charging, and the same goes for a jump that is charging', () => {
  const s = open(quiet());
  step(s, { captain: { surge: true } }, DT);
  run(s, {}, 1);
  assert.ok(s.ship.surge.charge > 0);
  shoot(s);
  step(s, {}, DT);
  assert.ok(s.ship.surge.charge < 0.05, 'the boost starts over');
  s.ship.fuel = 25;
  step(s, { captain: { jump: s.sectors[0].links[0] } }, DT);
  run(s, {}, 3);
  assert.ok(s.jump.t > 2);
  shoot(s);
  step(s, {}, DT);
  assert.ok(s.jump && s.jump.t < 0.2, 'the jump starts over');
});

test('R-018: a jump charges for 8 seconds, and 4 with Jump Coils', () => {
  const s = open(quiet());
  s.ship.fuel = 25;
  const plain = jump(s);
  assert.ok(Math.abs(plain.t - 8) <= DT * 1.5, 'eight seconds: ' + plain.t.toFixed(2));
  const t = open(quiet());
  fit(t, 'jumpcoil');
  t.ship.fuel = 25;
  const coils = jump(t);
  assert.ok(Math.abs(coils.t - 4) <= DT * 1.5, 'four with Jump Coils: ' + coils.t.toFixed(2));
});

// The keys of a player at a post, with one key pressed.
const press = (code) => ({
  hit: (...c) => c.includes(code),
  down: () => false,
  pad: { rt: 0, lt: 0, lx: 0, ly: 0, rx: 0, ry: 0 },
  mouse: { x: 0, y: 0, clicked: false, wheel: 0 },
  pressed: new Set(),
});
function screen(post, panel = null) {
  const state = createState(1);
  state.players[0].post = post;
  const view = createView({ mouse: { x: 0, y: 0 } });
  view.started = true;
  view.panel = panel;
  return { state, view };
}

test('R-022: Z charges the boost from the Engineer’s or the Captain’s post, and the Captain lets it go', () => {
  const cap = screen('captain');
  assert.equal(playerInput({ ...cap, keys: press('KeyZ') }).captain.surge, true);
  const eng = screen('engineer');
  assert.ok(playerInput({ ...eng, keys: press('KeyZ') }).engineer.surge, 'the Engineer’s Z asks for it too');
  const s = open(quiet());
  step(s, { engineer: { surge: 'engines' } }, DT);
  assert.equal(s.ship.surge.sys, 'engines', 'the Engineer charges it');
  run(s, {}, (B.SURGE_CHARGE * 2) / s.ship.power.engines + 0.2);
  step(s, { engineer: { surge: 'engines' } }, DT);
  assert.equal(s.ship.surge.left, 0, 'but cannot let it go');
  step(s, { captain: { surge: true } }, DT);
  assert.ok(s.ship.surge.left > 0, 'the Captain does');
  const c = open(quiet());
  step(c, { captain: { surge: true } }, DT);
  assert.equal(c.ship.surge.sys, 'engines', 'the Captain can charge it as well');
});

test('R-024: the boost burns fuel as much faster as it pushes, so it saves time but not fuel', () => {
  const once = (boost) => {
    const s = open(quiet());
    s.ship.throttle = 1;
    s.ship.fuel = 20;
    if (boost) Object.assign(s.ship.surge, { sys: 'engines', left: 5, charge: 0 });
    step(s, {}, DT);
    return { fuel: 20 - s.ship.fuel, push: speed(s) };
  };
  const plain = once(false),
    fast = once(true);
  assert.ok(Math.abs(fast.fuel / plain.fuel - fast.push / plain.push) < 0.01, 'fuel and push go up alike');
  assert.ok(fast.push > plain.push * 1.5);
});

test('R-026 R-075 R-092: a scan (Q at the Engineer’s post) costs 3 fuel and puts all of the system on the map as it is now', () => {
  const eng = screen('engineer');
  assert.deepEqual(playerInput({ ...eng, keys: press('KeyQ') }).engineer.tool, { type: 'pulse' });
  const s = quiet();
  run(s, {}, 0.5);
  const all = s.things.filter((t) => mapInfo(t));
  assert.ok(s.known.length < all.length, 'not all of it is known before');
  assert.equal(s.map.scanned, false, 'nor are the asteroid fields shown');
  s.ship.shieldOn = false;
  const before = s.ship.fuel;
  step(s, { engineer: { tool: { type: 'pulse' } } }, DT);
  assert.ok(Math.abs(before - s.ship.fuel - 3) < 0.01, 'three units of fuel');
  assert.equal(s.known.length, all.length, 'all of it, at once');
  assert.equal(s.map.scanned, true, 'and the asteroid fields with it');
  // A picture of the moment: what changes far away afterwards is not seen.
  const far = stations(s)[0];
  Object.assign(s.ship, { x: -far.x * 2, y: -far.y * 2 });
  run(s, {}, B.PULSE_TIME + 0.5);
  far.x += 500;
  run(s, {}, 1);
  assert.notEqual(s.known.find((k) => k.id === far.id).x, far.x, 'the map shows it where the scan saw it');
});

// A rock right on the ship, broken, so that its ore lies where the ship is.
function oreHere(s) {
  const rock = newRock(s, s.ship.x + 3, s.ship.y, 1);
  addThing(s, rock);
  hurtRock(s, rock, 1e4);
}

test('R-028: ore is picked up by flying over it or by the tractor beam, and the hold takes 30 at most', () => {
  const s = open(quiet());
  oreHere(s);
  step(s, {}, DT);
  assert.equal(s.ship.ore, 1, 'flown over, it is in the hold');
  const far = newRock(s, 150, 0, 1);
  addThing(s, far);
  hurtRock(s, far, 1e4);
  run(s, {}, 3);
  assert.equal(s.ship.ore, 1, 'without a tractor beam, ore that lies off to the side stays there');
  fit(s, 'tractor');
  run(s, {}, 3);
  assert.equal(s.ship.ore, 2, 'the tractor beam pulls it in');
  s.ship.ore = 30;
  s.ship.fuel = 25;
  oreHere(s);
  run(s, {}, 1);
  assert.equal(s.ship.ore, 30, 'a full hold takes no more');
  assert.equal(thingsOf(s, 'salvage').filter((c) => c.ore).length, 1, 'and the piece is left lying');
});

test('R-029 R-031: ore becomes fuel by itself, 4 a piece, but only while the tank holds too little for a jump', () => {
  const s = open(quiet());
  fit(s, 'tank', 2);
  s.ship.ore = 10;
  s.ship.fuel = jumpFuel(s.ship) + 1;
  run(s, {}, 20);
  assert.equal(s.ship.ore, 10, 'with enough for a jump the ore is kept');
  s.ship.fuel = 10;
  let got = 0;
  for (let i = 0; i < 200 && s.ship.ore === 10; i++) {
    const before = s.ship.fuel;
    step(s, {}, DT);
    got = s.ship.fuel - before;
  }
  assert.equal(s.ship.ore, 9);
  assert.equal(got, 4, 'one piece gives four');
  run(s, {}, 60);
  assert.ok(
    s.ship.fuel >= jumpFuel(s.ship) && s.ship.fuel < jumpFuel(s.ship) + 4,
    'it stops once a jump is in the tank',
  );
  assert.ok(s.ship.ore > 0, 'and the rest is kept');
});

test('R-030 R-031: the ore that is not fuel is sold at a station (SELL ORE) for 6 credits a piece', () => {
  const s = gathered();
  const st = stations(s).find((x) => x.align === 'neutral' && !x.home);
  s.ship.docked = st.id;
  s.ship.ore = 7;
  fillPurses(s, 0);
  assert.equal(servicePrices(s, st).ore.price, 42);
  step(s, { shop: [{ action: 'ore', player: 0 }] }, DT);
  assert.equal(s.ship.ore, 0);
  assert.equal(s.purses.captain, 42);
});

test('R-032: the ordinary guns break asteroids and need no ammunition', () => {
  const s = open(quiet());
  const rock = newRock(s, 0, -200, 1);
  addThing(s, rock);
  assert.equal(s.ship.weapon || 'pulse', 'pulse');
  run(s, { gunner: { aim: { x: 0, y: -200 }, fire: true } }, 4);
  assert.ok(!s.things.includes(rock), 'the rock is broken');
  assert.ok(
    thingsOf(s, 'salvage').some((c) => c.ore),
    'and have left ore',
  );
  assert.equal(s.ship.rockets || 0, 0, 'without anything to load');
});

test('R-034: fuel at a friendly station costs 70 percent of the usual price', () => {
  const s = createState(1, { test: true });
  const st = stations(s).find((x) => !x.home && x.side !== 'crew' && x.side !== 'pirate');
  s.ship.fuel = 0;
  const need = servicePrices(s, st).refuel.need;
  assert.equal(st.align, 'neutral');
  assert.equal(servicePrices(s, st).refuel.price, need, 'the usual price');
  s.standing[st.side] = 100;
  step(s, {}, DT);
  assert.equal(st.align, 'friendly');
  s.ship.fuel = 0;
  assert.equal(servicePrices(s, st).refuel.price, Math.ceil(need * 0.7));
});

test('R-036: a fuel cell carried home gives 25 fuel', () => {
  const s = quiet();
  fit(s, 'tank', 2);
  s.ship.fuel = 10;
  deposit(s, { player: 0, carry: [{ type: 'cell' }] });
  assert.equal(s.ship.fuel, 35);
});

test('R-037: no jump while the ship is docked or anyone of the crew is still in what was boarded', () => {
  const s = gathered();
  s.ship.fuel = 30;
  const to = s.sectors[s.sector].links[0];
  const st = stations(s).find((x) => x.home);
  Object.assign(s.ship, { docked: st.id, vx: 0, vy: 0, x: st.x, y: st.y + 120 });
  step(s, { captain: { jump: to } }, DT);
  assert.equal(s.jump, null, 'docked');
  assert.equal(jumpBlocked(s, to), 'UNDOCK FIRST');
  assert.ok(tryBoard(s, 0), 'someone goes aboard');
  s.ship.docked = null;
  step(s, { captain: { jump: to } }, DT);
  assert.equal(s.jump, null, 'someone is away');
  assert.equal(jumpBlocked(s, to), 'CREW STILL AWAY');
  s.players[0].inside = null;
  s.players[0].post = 'captain';
  step(s, { captain: { jump: to } }, DT);
  assert.ok(s.jump, 'with everyone home and undocked, it can');
});

test('R-038: after a jump the ship comes in a little way from the base, nose toward it, gliding in on low power', () => {
  const s = open(quiet());
  s.ship.fuel = 60;
  jump(s);
  s.ship.fuel = 60;
  jump(s, 0);
  const base = stations(s).find((x) => x.sanctuary);
  const gap = dist(s.ship.x, s.ship.y, base.x, base.y);
  assert.ok(Math.abs(gap - B.ARRIVE_GAP) < 40, 'a little way off: ' + Math.round(gap));
  const way = headingTo(base.x - s.ship.x, base.y - s.ship.y);
  assert.ok(Math.abs(angleDiff(s.ship.heading, way)) < 0.05, 'with its nose toward it');
  assert.ok(s.ship.throttle > 0 && s.ship.throttle < 0.5, 'on low throttle');
  run(s, {}, 10);
  assert.ok(dist(s.ship.x, s.ship.y, base.x, base.y) < gap - 50, 'and it glides closer');
});

test('R-039: a jump never ends in the star, or so close that there is no time to steer away', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const s = open(quiet(seed));
    s.sectors.forEach((sec) => (sec.star = true));
    s.ship.y = 1500;
    s.ship.fuel = 60;
    jump(s);
    const d = Math.hypot(s.ship.x, s.ship.y);
    assert.ok(d >= B.STAR_BURN + B.ARRIVE_STAR - 1, 'far from the star: ' + Math.round(d));
    run(s, {}, 2);
    assert.equal(s.ship.heat, 0, 'and out of its heat');
    assert.equal(s.ship.hull, B.HULL_MAX);
  }
});

test('R-040: at a hostile base the ship arrives out of reach of its guns', () => {
  const s = gathered();
  const st = stations(s).find((x) => !x.home);
  s.known = [{ ...mapInfo(st), align: 'hostile' }];
  const spot = arrival(s);
  assert.ok(dist(spot.x, spot.y, st.x, st.y) > B.STATION_RANGE, 'outside the reach of its guns');
  s.standing[st.side] = -100;
  step(s, {}, DT);
  assert.equal(st.align, 'hostile');
  for (const g of st.guns) g.cool = 0;
  Object.assign(s.ship, { x: spot.x, y: spot.y, vx: 0, vy: 0, throttle: 0 });
  const before = s.ship.hull + s.ship.shield;
  run(s, {}, 3);
  assert.equal(s.ship.hull + s.ship.shield, before, 'and its guns do not reach the ship there');
});

test('R-041 R-059: the crew can jump back, and a system is as it was left', () => {
  const s = open(quiet());
  run(s, {}, 0.5);
  const things = s.things
    .filter((t) => t.kind !== 'rock' && t.kind !== 'salvage')
    .map((t) => [t.id, t.kind, Math.round(t.x), Math.round(t.y)]);
  const known = s.known.map((k) => k.id).sort();
  const rocks = s.field.target;
  s.ship.fuel = 60;
  const to = s.sectors[0].links[0];
  jump(s, to);
  assert.ok(!s.things.some((t) => things.some(([id]) => id === t.id)), 'another system has its own things');
  s.ship.fuel = 60;
  jump(s, 0);
  assert.deepEqual(
    s.things
      .filter((t) => t.kind !== 'rock' && t.kind !== 'salvage')
      .map((t) => [t.id, t.kind, Math.round(t.x), Math.round(t.y)]),
    things,
    'everything is where it was',
  );
  assert.deepEqual(s.known.map((k) => k.id).sort(), known, 'and so is the map of it');
  assert.equal(s.field.target, rocks, 'and its asteroid fields');
});

test('R-060 R-074: sight in space is free, and the map shows what the ship sees', () => {
  const s = open(quiet());
  // A wall of rocks between the ship and a spot within its sight.
  for (let x = -60; x <= 60; x += 20) addThing(s, newRock(s, x, -150, 2));
  assert.ok(isVisible(s, 0, -B.VISION_SHIP + 20), 'nothing in space hides what lies behind it');
  assert.ok(!isVisible(s, 0, -B.VISION_SHIP - 200), 'only distance does');
  const w = createWreck(s, 0, -B.VISION_SHIP + 40, 1);
  addThing(s, w);
  run(s, {}, 0.5);
  assert.ok(
    s.known.some((k) => k.id === w.id),
    'what the ship sees comes onto the map',
  );
});

test('R-061: what stands still stays on the map where it was last seen, and ships show only while seen', () => {
  const s = open(quiet());
  const w = createWreck(s, 300, 0, 1);
  addThing(s, w);
  const pirate = makeVessel(s, 'fighter', -300, 0);
  s.vessels.push(pirate);
  run(s, {}, 0.5);
  assert.ok(s.known.some((k) => k.id === w.id));
  assert.ok(isVisible(s, pirate.x, pirate.y), 'the ship is seen');
  s.ship.x = 5000;
  w.x = 360;
  run(s, {}, 0.5);
  assert.equal(s.known.find((k) => k.id === w.id).x, 300, 'the wreck is shown where it was last seen');
  assert.ok(!isVisible(s, pirate.x, pirate.y), 'the pirate is not shown when nobody sees it');
  assert.ok(!s.known.some((k) => k.id === pirate.id), 'nor kept on the map');
});

test('R-063 R-095: a station vault always holds a star chart, a wreck vault one time in three or so', () => {
  let charts = 0;
  const n = 60;
  for (let seed = 1; seed <= n; seed++) {
    const s = createState(seed);
    const it = createInterior(s, { kind: 'wreck', hull: 'hull', difficulty: 2 });
    if (it.loot.some((l) => l.type === 'chart')) charts++;
  }
  assert.ok(charts > n * 0.2 && charts < n * 0.5, `${charts} of ${n} wrecks`);
  for (let seed = 1; seed <= 5; seed++) {
    const s = gathered(seed);
    const st = stations(s).find((x) => !x.home && x.side !== 'pirate');
    s.standing[st.side] = -100;
    step(s, {}, DT);
    const it = createInterior(s, st);
    assert.ok(
      it.loot.some((l) => l.type === 'chart'),
      'the station vault has one',
    );
  }
  const t = quiet();
  t.charts.push(3);
  fillPurses(t, 0);
  deposit(t, { player: 0, carry: [{ type: 'chart', sector: 3 }] });
  assert.equal(t.purses.captain, 60, 'a chart the crew has brings 60 credits');
});

test('R-064 R-147: a friendly or neutral station under attack calls for help, and the call shows where it is', () => {
  for (const align of ['neutral', 'friendly']) {
    const s = gathered();
    const st = stations(s).find((x) => !x.home && x.side !== 'pirate' && x.side !== 'crew');
    if (align === 'friendly') s.standing[st.side] = 100;
    step(s, {}, DT);
    assert.equal(st.align, align);
    s.things = s.things.filter((t) => t.kind !== 'station' || t === st);
    s.known = [];
    startRaid(s);
    assert.ok(s.raid && s.raid.station === st.id, 'a ' + align + ' station is raided');
    assert.ok(
      s.events.some((e) => e.type === 'distress'),
      'and calls for help',
    );
    assert.ok(
      s.known.some((k) => k.id === st.id),
      'it is on the map, found or not',
    );
  }
});

test('R-067: anyone can open the map with M', () => {
  for (const post of ['captain', 'gunner', 'engineer', 'crew']) {
    const g = screen(post === 'crew' ? null : post);
    viewKeys({ ...g, keys: press('KeyM') }, post);
    assert.equal(g.view.panel, 'map', post);
  }
});

test('R-068: the tools of the map are used from the Engineer’s post', () => {
  const eng = screen('engineer', 'map');
  assert.deepEqual(playerInput({ ...eng, keys: press('KeyQ') }).engineer.tool, { type: 'pulse' });
  assert.deepEqual(playerInput({ ...eng, keys: press('KeyB') }).engineer.tool, { type: 'buoy' });
  for (const post of ['captain', 'gunner']) {
    const g = screen(post, 'map');
    const out = playerInput({ ...g, keys: press('KeyQ') });
    assert.ok(!out.engineer, 'not from the ' + post + '’s post');
  }
});

test('R-069 R-070: systems come in three sizes, and the map is drawn to the size of the system', () => {
  const s = createState(1);
  const sizes = [...new Set(s.sectors.map((x) => x.radius))].sort((a, b) => a - b);
  assert.equal(sizes.length, 3);
  for (const r of sizes) {
    const sec = s.sectors.find((x) => x.radius === r);
    s.sector = sec.id;
    const corner = mapPoint(s, MAP.x, MAP.y);
    assert.equal(-corner.x, r + B.MAP_MARGIN, 'the map reaches as far as the system and its haze');
  }
});

test('R-071 R-073 R-081: every system is round, with a star in the middle, a belt and fields of asteroids, none by a base', () => {
  const s = createState(2);
  for (const sec of s.sectors.slice(0, 12)) {
    if (sec.id !== s.sector) arrive(s, sec.id);
    assert.equal(sec.star, true, 'a star');
    const rocks = thingsOf(s, 'rock');
    assert.ok(rocks.length > 20, 'asteroids in ' + sec.name);
    assert.ok(s.field.belt, 'a belt');
    const inBelt = rocks.filter((r) => {
      const d = Math.hypot(r.x, r.y);
      return d >= s.field.belt[0] && d <= s.field.belt[1];
    });
    assert.ok(inBelt.length > rocks.length / 4, 'many of them in the belt, round the middle');
    assert.ok(s.field.clusters.length >= 2, 'and in fields of their own');
    for (const c of s.field.clusters.slice(0, 1)) {
      const near = rocks.filter((r) => dist(r.x, r.y, c.x, c.y) < c.r).length;
      assert.ok(near >= 5, 'a field is a gathering of rocks');
    }
    for (const r of rocks)
      for (const st of stations(s)) assert.ok(dist(r.x, r.y, st.x, st.y) >= B.ROCK_GAP_STATION, 'none by a base');
  }
});

test('R-072 R-089: new asteroids come where nobody sees, so that the fields never run dry', () => {
  const s = quiet(3);
  const before = thingsOf(s, 'rock').length;
  s.things = s.things.filter((t) => t.kind !== 'rock' || t.id % 3);
  const left = new Set(thingsOf(s, 'rock').map((r) => r.id));
  run(s, {}, B.ROCK_REGROW * 12);
  const fresh = thingsOf(s, 'rock').filter((r) => !left.has(r.id));
  assert.ok(fresh.length >= 8, 'new rocks have come: ' + fresh.length);
  assert.ok(
    fresh.every((r) => dist(r.x, r.y, s.ship.x, s.ship.y) > B.VISION_SHIP),
    'out of sight',
  );
  assert.ok(thingsOf(s, 'rock').length <= before + 6, 'up to what the field had');
});

// The ship flies straight up at something that lies in its way.
function flyAt(s, thing) {
  Object.assign(s.ship, { x: thing.x, y: thing.y + 400, heading: 0, vx: 0, vy: -150, shield: 0 });
  s.ship.power.shields = 0;
  s.ship.power.repair = 0;
  run(s, { captain: { throttle: 1 } }, 6);
}

test('R-076 R-090: asteroids are all the ship runs into; it flies over bases, ships, wrecks and pods', () => {
  const s = open(gathered());
  const rock = newRock(s, 0, -1200, 2);
  s.things.unshift(rock);
  flyAt(s, rock);
  assert.ok(s.ship.y > rock.y, 'a rock stops the ship');
  for (const kind of ['station', 'wreck', 'pod', 'ship']) {
    const t = open(gathered());
    t.sectors[t.sector].haze = false;
    const thing =
      kind === 'ship' ? makeVessel(t, 'freighter', 2000, 2000, 'charter') : t.things.find((x) => x.kind === kind);
    if (kind === 'ship') {
      thing.speed = 0;
      t.vessels.push(thing);
    }
    flyAt(t, thing);
    assert.ok(t.ship.y < thing.y - 100, 'the ship goes on past a ' + kind);
    assert.equal(t.ship.hull, B.HULL_MAX, 'untouched by a ' + kind);
  }
});

// The ship in a system with its star, nothing else about, flying straight up across the middle from below.
function underStar(setup = () => {}) {
  const s = open(quiet());
  s.sectors[s.sector].star = true;
  Object.assign(s.ship, { x: 0, y: 700, shieldOn: true, shield: B.SHIELD_MAX });
  setup(s.ship);
  return s;
}
const across = (s) => {
  for (let t = 0; t < 40 && s.ship.y > -420 && !s.over; t += DT) step(s, { captain: { throttle: 1 } }, DT);
  return s;
};

test('R-077 R-085: across the star a plain shield is lost; the better one with all power on shields and engines gets over', () => {
  assert.equal(across(underStar()).over, true, 'a plain shield is lost');
  const all = (ship) => (ship.power = { weapons: 0, shields: 4, engines: 4, repair: 0 });
  assert.equal(across(underStar(all)).over, true, 'however the power is shared out');
  const strong = across(
    underStar((ship) => {
      fit({ ship, purses: { engineer: 0, captain: 0, gunner: 0 }, events: [] }, 'emit');
      ship.shield = B.SHIELD_MAX + 50;
      all(ship);
    }),
  );
  assert.equal(strong.over, false, 'a lot of shield carries it across');
  assert.ok(strong.ship.y < -400);
});

test('R-084: the heart of the star burns the shield first, and then the hull three times as hard', () => {
  const s = underStar();
  s.ship.y = 0;
  s.ship.power.shields = 0;
  s.ship.shield = 1;
  step(s, {}, DT);
  const dmg = B.STAR_DPS * DT;
  assert.equal(s.ship.shield, 0, 'the shield goes first');
  assert.ok(
    Math.abs(B.HULL_MAX - s.ship.hull - (dmg - 1) * 3) < 0.01,
    'what is left hits the hull three times as hard',
  );
});

test('R-086: the dangerous part of the star is small, and it burns harder the nearer the middle', () => {
  const burn = (d) => {
    const s = underStar();
    Object.assign(s.ship, { x: 0, y: d, shield: 0, shieldOn: false });
    step(s, {}, DT);
    return B.HULL_MAX - s.ship.hull;
  };
  assert.equal(burn(B.STAR_BURN + 5), 0, 'nothing outside its reach');
  assert.ok(burn(280) > 0);
  assert.ok(burn(280) < burn(200) && burn(200) < burn(120), 'harder nearer the middle');
  const s = createState(1);
  assert.ok(B.STAR_BURN < Math.min(...s.sectors.map((x) => x.radius)) / 8, 'a small part of the system');
});

test('R-078: the haze at the edge slows the ship until it stops, unharmed', () => {
  const s = open(quiet());
  const radius = s.sectors[0].radius;
  s.sectors[0].haze = true;
  Object.assign(s.ship, { x: 0, y: -(radius - 300) });
  run(s, { captain: { throttle: 1 } }, 30);
  const far = Math.hypot(s.ship.x, s.ship.y);
  assert.ok(far > radius && far <= radius + B.HAZE_DEPTH + 1, 'into the haze but never through it');
  assert.ok(speed(s) < 5, 'all but stopped');
  assert.equal(s.ship.hull, B.HULL_MAX);
});

test('R-079: the star and the haze are on in every game', () => {
  for (let seed = 1; seed <= 4; seed++) {
    for (const size of ['short', 'long']) {
      const s = createState(seed, { size });
      assert.ok(s.sectors.length > 1);
      assert.ok(
        s.sectors.every((x) => x.star && x.haze),
        `seed ${seed}, ${size}`,
      );
    }
  }
});

test('R-080: other ships are not touched by the star or held by the haze', () => {
  const s = open(quiet());
  s.sectors[s.sector].star = true;
  s.ship.y = 2000;
  const v = makeVessel(s, 'freighter', 0, 0, 'charter');
  s.vessels.push(v);
  run(s, {}, 2);
  assert.equal(v.hp, v.hpMax, 'a ship in the heart of the star is unharmed');
  const radius = s.sectors[s.sector].radius;
  const far = makeVessel(s, 'fighter', 0, -(radius + B.HAZE_DEPTH + 10), 'charter');
  s.vessels.push(far);
  step(s, {}, DT);
  assert.ok(Math.hypot(far.x, far.y) > radius + B.HAZE_DEPTH + 5, 'and one beyond the haze is not pulled back');
});

test('R-091: a large asteroid shot apart leaves two middling ones, a middling one two small, and a small one is gone', () => {
  const s = open(quiet());
  const rocks = () => thingsOf(s, 'rock');
  const big = newRock(s, 0, -900, 2);
  addThing(s, big);
  hurtRock(s, big, B.ROCK_HP[2]);
  assert.deepEqual(
    rocks().map((r) => r.variant),
    [0, 0],
  );
  hurtRock(s, rocks()[0], 1e3);
  assert.deepEqual(
    rocks()
      .map((r) => r.variant)
      .sort(),
    [0, 1, 1],
  );
  for (const r of rocks().filter((x) => x.variant === 1)) hurtRock(s, r, 1e3);
  assert.equal(rocks().length, 1);
});

test('R-093: the Engineer has 3 probes and 2 buoys, used up and filled again', () => {
  const s = gathered();
  assert.equal(s.ship.probeStock, 3);
  assert.equal(s.ship.buoyStock, 2);
  step(s, { engineer: { tool: { type: 'probe', x: s.ship.x + 500, y: s.ship.y } } }, DT);
  step(s, { engineer: { tool: { type: 'buoy' } } }, DT);
  step(s, { engineer: { tool: { type: 'buoy' } } }, DT);
  step(s, { engineer: { tool: { type: 'buoy' } } }, DT);
  assert.equal(s.ship.probeStock, 2);
  assert.equal(s.ship.buoyStock, 0, 'two buoys and no more');
  assert.equal(thingsOf(s, 'buoy').length, 2);
  const st = stations(s).find((x) => x.align === 'neutral' && !x.home);
  s.ship.docked = st.id;
  fillPurses(s, 500);
  step(s, { shop: [{ action: 'probes', player: 0 }] }, DT);
  step(s, { shop: [{ action: 'buoys', player: 0 }] }, DT);
  assert.equal(s.ship.probeStock, 3);
  assert.equal(s.ship.buoyStock, 2);
});

test('R-094: a star chart costs 100 at a friendly station and 150 at a neutral one', () => {
  const s = createState(1, { test: true });
  s.charts = [];
  const st = stations(s).find((x) => !x.home && x.side !== 'crew' && x.side !== 'pirate');
  st.chart = 3;
  s.ship.docked = st.id;
  fillPurses(s, 1000);
  assert.equal(servicePrices(s, st).chart.price, 150);
  s.standing[st.side] = 100;
  step(s, {}, DT);
  assert.equal(servicePrices(s, st).chart.price, 100);
  step(s, { shop: [{ action: 'chart', player: 0 }] }, DT);
  assert.ok(s.charts.includes(3));
  assert.equal(s.purses.captain, 900);
});

test('R-107: the star map is not symmetric', () => {
  for (let seed = 1; seed <= 8; seed++) {
    const s = createState(seed);
    const pts = s.sectors;
    for (const mirror of [
      (p) => ({ x: 1 - p.x, y: p.y }),
      (p) => ({ x: p.x, y: 1 - p.y }),
      (p) => ({ x: 1 - p.x, y: 1 - p.y }),
    ]) {
      const twins = pts.filter((p) => {
        const m = mirror(p);
        return pts.some((q) => Math.hypot(q.x - m.x, q.y - m.y) < 0.03);
      });
      assert.ok(twins.length < pts.length / 2, `seed ${seed}: ${twins.length} mirrored`);
    }
  }
});

test('R-131: lanes run between near neighbours, with some shortcuts, dead ends and loops', () => {
  let near = 0,
    lanes = 0,
    longer = 0;
  for (let seed = 1; seed <= 10; seed++) {
    const pts = createState(seed).sectors;
    const rank = (p, q) =>
      pts
        .filter((r) => r !== p)
        .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))
        .indexOf(q);
    const count = pts.reduce((n, p) => n + p.links.length, 0) / 2;
    assert.ok(count >= pts.length, 'more lanes than a tree has: there are loops');
    assert.ok(
      pts.some((p) => p.links.length === 1),
      'and dead ends',
    );
    for (const p of pts)
      for (const j of p.links) {
        if (j < p.id) continue;
        const r = Math.min(rank(p, pts[j]), rank(pts[j], p));
        lanes++;
        if (r < 3) near++;
        else longer++;
        assert.ok(r < 10, 'no lane goes far past nearer systems');
      }
  }
  assert.ok(near / lanes > 0.85, 'most lanes go to one of the nearest systems');
  assert.ok(longer > 0, 'some are shortcuts past a nearer one');
});

// ---------- docking ----------
// Put the ship so that its nose is `off` from the point p, pointing along `heading`.
function noseAt(s, p, off, heading) {
  const f = forward(heading);
  const nose = -SHIP_GEOM.nose.y;
  Object.assign(s.ship, { heading, vx: 0, vy: 0, x: p.x - f.x * (nose + off), y: p.y - f.y * (nose + off) });
}
// A wreck alone in open space, its one port pointing down.
function loneWreck(s) {
  const w = createWreck(s, 0, -1500, 1, 'gunboat');
  w.heading = 0;
  s.things = s.things.filter((t) => t.kind !== 'wreck' && t.kind !== 'pod');
  addThing(s, w);
  return w;
}

test('R-141 R-144: the nose has to be within 48 of the port, and the ship no faster than 32', () => {
  const s = open(quiet());
  const w = loneWreck(s);
  const port = portsOf(w)[0];
  const h = headingTo(w.x - port.x, w.y - port.y);
  noseAt(s, port, 46, h);
  assert.equal(dockCandidate(s), w, '46 off docks');
  noseAt(s, port, 50, h);
  assert.equal(dockCandidate(s), null, '50 off does not');
  noseAt(s, port, 30, h);
  s.ship.vx = 31;
  assert.equal(dockCandidate(s), w, 'at 31');
  s.ship.vx = 33;
  assert.equal(dockCandidate(s), null, 'not at 33');
  s.ship.vx = 0;
  step(s, { captain: { dock: true } }, DT);
  assert.equal(s.ship.docked, w.id);
});

test('R-142: the nearest port is the one the ship docks at', () => {
  const s = open(gathered());
  const st = stations(s).find((x) => x.home);
  const ports = portsOf(st);
  for (const k of [0, 1]) {
    const p = ports[k];
    noseAt(s, p, 10, headingTo(st.x - p.x, st.y - p.y));
    const at = dockPort(s);
    assert.equal(at.thing, st);
    assert.deepEqual(at.port, p, 'port ' + k);
  }
});

test('R-143: the ship is pulled in and turned the right way by itself in about a second', () => {
  const s = open(quiet());
  const w = loneWreck(s);
  const port = portsOf(w)[0];
  const toward = toWorld(w, { x: 0, y: -4 });
  const right = headingTo(toward.x - port.x, toward.y - port.y);
  noseAt(s, port, 40, right + 0.5);
  step(s, { captain: { dock: true } }, DT);
  assert.equal(s.ship.docked, w.id);
  run(s, {}, 1);
  const f = forward(s.ship.heading);
  const nose = { x: s.ship.x - f.x * SHIP_GEOM.nose.y, y: s.ship.y - f.y * SHIP_GEOM.nose.y };
  assert.ok(dist(nose.x, nose.y, port.x, port.y) < 1, 'the nose rests at the port');
  assert.ok(Math.abs(angleDiff(s.ship.heading, right)) < 0.01, 'and points at the wreck');
});

// ---------- stations ----------
const notHome = (s) => stations(s).find((x) => !x.home && x.side !== 'pirate' && x.side !== 'crew');
function sideTo(s, st, standing) {
  s.standing[st.side] = standing;
  step(s, {}, DT);
  return st;
}

test('R-145: a station is friendly, neutral or hostile toward the crew', () => {
  const s = gathered();
  const st = notHome(s);
  assert.equal(sideTo(s, st, 0).align, 'neutral');
  assert.equal(sideTo(s, st, 100).align, 'friendly');
  assert.equal(sideTo(s, st, -100).align, 'hostile');
  assert.ok(stations(s).every((x) => ['friendly', 'neutral', 'hostile'].includes(x.align)));
});

test('R-146: the ship is fitted out only at a station with a shipyard', () => {
  const s = gathered();
  const st = notHome(s);
  st.shipyard = false;
  s.ship.docked = st.id;
  fillPurses(s, 1000);
  step(s, { shop: [{ action: 'buy', item: 'armor', player: 0 }] }, DT);
  s.events.length = 0;
  step(s, { shop: [{ action: 'install', item: 'armor', player: 0 }] }, DT);
  assert.ok(!s.ship.mods.armor, 'not without a shipyard');
  assert.ok(s.events.some((e) => e.reason === 'NO SHIPYARD HERE'));
  st.shipyard = true;
  step(s, { shop: [{ action: 'install', item: 'armor', player: 0 }] }, DT);
  assert.equal(s.ship.mods.armor, 1, 'with one');
});

test('R-148 R-180: a station that does not survive an attack falls to the pirates, turns hostile and keeps half its defence', () => {
  const s = gathered();
  s.ship.x = s.ship.y = 9000;
  const st = notHome(s);
  st.defense = { shield: 2, guns: 2, inner: 3, cannon: 0 };
  remountGuns(st);
  st.shield = 0;
  for (const g of st.guns) g.hp = 0;
  damageStation(s, st, B.STATION_HP, { x: st.x, y: st.y }, 'pirate');
  assert.equal(st.side, 'pirate');
  assert.equal(st.align, 'hostile');
  assert.deepEqual({ ...st.defense }, { shield: 1, guns: 1, inner: 1, cannon: 0 }, 'half of it is left');
});

// Player 0 inside a station that the ship is docked at, standing at its mainframe.
function inside(s, st, role = 'captain') {
  Object.assign(s.ship, { docked: st.id, vx: 0, vy: 0, x: st.x, y: st.y + 120 });
  st.lock = 'open';
  s.players[0].post = role;
  assert.ok(tryBoard(s, 0), 'aboard');
  const it = st.interior;
  const av = it.avatars[0];
  av.x = it.mainframe.x;
  av.y = it.mainframe.y;
  return { it, av };
}
const order = (s, o) => step(s, { away: { 0: {} }, mainframe: [{ player: 0, ...o }] }, DT);
// Take a station that counts the crew as an enemy, from its mainframe, with nobody in the way.
function hackOver(s, st) {
  const { it } = inside(s, st);
  it.guards = [];
  it.turrets = [];
  s.players[0].hp = 1e4;
  cutPower(s, st, false);
  order(s, { action: 'hack', level: 2 });
  run(s, { away: { 0: {} } }, B.HACK_TIME[2] + 0.5);
}

test('R-149 R-164: a station that fell to the pirates is taken over like any pirate station, and is then the crew’s', () => {
  const s = gathered();
  const st = notHome(s);
  const side = st.side;
  st.shield = 0;
  for (const g of st.guns) g.hp = 0;
  damageStation(s, st, B.STATION_HP, { x: st.x, y: st.y }, 'pirate');
  assert.equal(st.side, 'pirate');
  sideTo(s, { side }, 100);
  assert.equal(st.align, 'hostile', 'its old side being friends with the crew changes nothing');
  for (const g of st.guns) g.hp = 0;
  hackOver(s, st);
  assert.equal(st.side, 'crew');
  assert.equal(st.align, 'friendly');
});

test('R-150 R-160 R-161: a base has guns and a shield of 200 that comes back after 5 seconds, and a hull of 1500 mended after 20', () => {
  const s = gathered();
  s.ship.x = s.ship.y = 9000;
  const st = notHome(s);
  assert.ok(st.guns.length > 0, 'guns');
  assert.equal(st.shield, 200);
  assert.equal(st.hp, 1500);
  damageStation(s, st, 250, { x: st.x, y: st.y }, 'pirate');
  assert.equal(st.shield, 0, 'the shield takes the first 200');
  assert.equal(st.hp, 1450, 'the hull the rest');
  run(s, {}, 4.5);
  assert.equal(st.shield, 0, 'nothing comes back for five seconds');
  run(s, {}, 1);
  assert.ok(st.shield > 0, 'then the shield charges');
  assert.equal(st.hp, 1450, 'but the hull waits');
  run(s, {}, 15);
  assert.ok(st.hp > 1450, 'after twenty seconds the hull is mended');
});

test('R-151 R-166 R-167: a docked ship gets a docking shield of 40 in four seconds, 90 with Docking Field, gone when it leaves', () => {
  const s = gathered();
  const st = stations(s).find((x) => x.home);
  Object.assign(s.ship, { docked: st.id, vx: 0, vy: 0 });
  run(s, {}, 3.5);
  assert.ok(s.ship.dockShield < 40, 'not full after 3.5 seconds');
  run(s, {}, 0.6);
  assert.equal(s.ship.dockShield, 40, 'full after four');
  fillPurses(s, 1000);
  step(s, { shop: [{ action: 'buy', item: 'dockfield', player: 0 }] }, DT);
  step(s, { shop: [{ action: 'install', item: 'dockfield', player: 0 }] }, DT);
  run(s, {}, 6);
  assert.equal(s.ship.dockShield, 90, 'more with Docking Field');
  step(s, { captain: { dock: true } }, DT);
  assert.equal(s.ship.docked, null);
  step(s, {}, DT);
  assert.equal(s.ship.dockShield, 0, 'and gone when the ship leaves');
});

test('R-154: a call for help that nobody answers is settled by the station’s own defence: it holds or falls', () => {
  const raid = () => {
    const s = gathered();
    s.ship.x = s.ship.y = 9000;
    const st = notHome(s);
    s.things = s.things.filter((t) => t.kind !== 'station' || t === st);
    startRaid(s);
    assert.equal(s.raid.station, st.id);
    return { s, st };
  };
  const strong = raid();
  const seen = [];
  for (let i = 0; i < 200 * 20 && strong.s.raid; i++) {
    step(strong.s, {}, DT);
    seen.push(...strong.s.events.map((e) => e.type));
    strong.s.events.length = 0;
  }
  assert.equal(strong.s.raid, null);
  assert.ok(seen.includes('distressHeld') && strong.st.side !== 'pirate', 'one holds by itself');
  const weak = raid();
  weak.st.shield = 0;
  weak.st.hp = 20;
  for (const g of weak.st.guns) g.hp = 0;
  for (let i = 0; i < 120 * 20 && weak.st.side !== 'pirate'; i++) step(weak.s, {}, DT);
  assert.equal(weak.st.side, 'pirate', 'another falls to the pirates');
});

test('R-156: casting off calls those aboard a station home, without a teleport and at no cost', () => {
  const s = gathered();
  const st = notHome(s);
  inside(s, st);
  s.players[0].tele = 0;
  const credits = s.purses.captain;
  s.players[0].post = 'captain';
  step(s, { captain: { dock: true } }, DT);
  assert.equal(s.ship.docked, null);
  assert.equal(s.players[0].inside, null, 'back on board');
  assert.equal(s.players[0].tele, 0, 'the teleporter was not used');
  assert.equal(s.purses.captain, credits, 'and nothing was paid');
});

test('R-157 R-158: a station that turns hostile gets a new inside, and one that is taken over has desks the next time', () => {
  const s = gathered();
  const st = notHome(s);
  const { it } = inside(s, st);
  assert.equal(it.trade, true);
  s.players[0].inside = null;
  st.interior.avatars = [];
  sideTo(s, st, -100);
  assert.equal(st.interior, null, 'the trading floor is gone');
  for (const g of st.guns) g.hp = 0;
  const hostile = inside(s, st).it;
  assert.notEqual(hostile, it, 'a new inside');
  assert.equal(hostile.trade, false);
  assert.equal(hostile.mood, 'lockdown');
  hostile.guards = [];
  hostile.turrets = [];
  cutPower(s, st, false);
  order(s, { action: 'hack', level: 2 });
  run(s, { away: { 0: {} } }, B.HACK_TIME[2] + 0.5);
  assert.equal(st.side, 'crew');
  const av = hostile.avatars[0];
  av.x = hostile.entry.x;
  av.y = hostile.entry.y;
  step(s, { away: { 0: { usePressed: true } } }, DT);
  assert.equal(s.players[0].inside, null);
  step(s, { system: { board: [0] } }, DT);
  assert.equal(st.interior.trade, true);
  assert.ok(st.interior.desks.length >= 3, 'desks the next time someone goes in');
});

test('R-163: the guns of a pirate station hit twice as hard', () => {
  const hit = (pirate) => {
    const s = gathered();
    const st = notHome(s);
    if (pirate) st.side = 'pirate';
    else sideTo(s, st, -100);
    st.defense = { ...st.defense, guns: 1 };
    st.guns = [];
    remountGuns(st);
    Object.assign(s.ship, { x: st.x, y: st.y + 300, vx: 0, vy: 0 });
    for (let i = 0; i < 200 && !s.bolts.some((b) => b.side === st.side); i++) step(s, {}, DT);
    return s.bolts.find((b) => b.side === st.side).dmg;
  };
  assert.equal(hit(true), 2 * hit(false));
});

test('R-165: a station the crew itself shoots down to nothing only falls silent, and does not change hands', () => {
  const s = gathered();
  const st = notHome(s);
  const side = st.side;
  st.shield = 0;
  damageStation(s, st, B.STATION_HP + 10, { x: st.x, y: st.y }, 'crew');
  assert.equal(st.hp, 0);
  assert.equal(st.side, side, 'still its own');
  assert.ok(
    st.guns.every((g) => g.hp <= 0),
    'its guns are silent',
  );
  assert.ok(stations(s).includes(st), 'and it is still there');
});

test('R-168: a station that is fighting the crew lets nobody in', () => {
  const s = gathered();
  const st = notHome(s);
  Object.assign(s.ship, { docked: st.id, vx: 0, vy: 0 });
  damageStation(s, st, 1, { x: st.x, y: st.y }, 'crew');
  run(s, {}, B.WARNING_GRACE + 0.5);
  damageStation(s, st, 1, { x: st.x, y: st.y }, 'crew');
  step(s, {}, DT);
  assert.ok(enemies(s, 'crew', st.side), 'it fights back');
  assert.equal(tryBoard(s, 0), false, 'and lets nobody aboard');
  assert.equal(s.players[0].inside, null);
});

test('R-169: a neutral base can be taken from the inside, at a high price: alarm, bounty hunters and falling standing', () => {
  const s = gathered();
  const st = stations(s).find(
    (x) => !x.home && x.side !== 'pirate' && x.side !== 'crew' && !x.side.match(/charter|wardens|drifters/),
  );
  assert.ok(st, 'a free station');
  const { it } = inside(s, st, 'engineer');
  const standing = s.standing[st.side];
  cutPower(s, st, false);
  order(s, { action: 'seize' });
  assert.equal(it.mood, 'alarm', 'red alert');
  assert.ok(s.standing[st.side] < standing, 'standing falls');
  assert.equal(s.hunt.side, HUNTER, 'bounty hunters come');
  it.guards = [];
  s.players[0].hp = 1e4;
  run(s, { away: { 0: {} } }, B.SEIZE_TIME / B.ROLE_HACK + 0.5);
  assert.equal(st.side, 'crew', 'it is taken');
  assert.ok(s.bounty, 'with a price on the crew');
});

// ---------- attacks on the crew's own stations ----------
// Off to the next system, as a real jump does it, with nothing happening there by itself.
function jumpAway(s) {
  const to = s.sectors[s.sector].links[0];
  s.ship.docked = null;
  for (const p of s.players) p.inside = null;
  s.ship.fuel = 1e4;
  s.jump = { to, t: 1e4 };
  step(s, {}, DT);
  assert.equal(s.sector, to);
  return calm(s);
}
// A station of the crew's, attacked by pirates while the crew is in another system.
function siegeAway(defense = { shield: 0, guns: 1, inner: 0 }) {
  const s = gathered();
  const st = notHome(s);
  takeOver(s, st);
  st.defense = { ...st.defense, ...defense };
  remountGuns(st);
  st.shield = stationShieldMax(st);
  const home = s.sector;
  jumpAway(s);
  startSiege(s, st, home, 'pirate');
  return { s, st };
}
const strong = (s, n = 8) => (s.siege.ships = Array.from({ length: n }, () => ({ kind: 'gunboat', hp: 400 })));

test('R-170 R-203 R-179: an attack comes in three steps, siege, boarding and the end', () => {
  const { s, st } = siegeAway();
  strong(s);
  const stages = [];
  for (let i = 0; i < 20 * 600 && s.siege; i++) {
    if (stages[stages.length - 1] !== s.siege.stage) stages.push(s.siege.stage);
    step(s, {}, DT);
  }
  assert.deepEqual(stages, ['siege', 'boarding', 'hack']);
  assert.equal(st.side, 'pirate', 'it fell while the crew was away');
  // Where the crew is, the same three steps, with the boarding ship docking in between.
  const t = gathered();
  const here = notHome(t);
  takeOver(t, here);
  t.ship.x = here.x + 3000;
  startSiege(t, here, t.sector, 'pirate');
  const ships = t.vessels.filter((v) => v.siege === t.siege.id);
  here.shield = 0;
  for (const g of here.guns) g.hp = 0;
  for (const v of ships) v.hp = 1e4;
  const seen = [];
  for (let i = 0; i < 20 * 400 && t.siege; i++) {
    if (seen[seen.length - 1] !== t.siege.stage) seen.push(t.siege.stage);
    step(t, {}, DT);
  }
  assert.deepEqual(
    seen.filter((x) => x !== 'docking'),
    ['siege', 'boarding', 'hack'],
  );
  assert.equal(here.side, 'pirate');
});

test('R-171 R-200 R-201: an attacked station sends word with LOW, MEDIUM or HIGH: under a quarter, up to a half, and over', () => {
  const levels = new Set();
  for (const [defense, n] of [
    [{ shield: 3, guns: 3, inner: 3 }, 1],
    [{ shield: 1, guns: 1, inner: 0 }, 3],
    [{ shield: 0, guns: 0, inner: 0 }, 8],
    [{ shield: 2, guns: 2, inner: 1 }, 4],
    [{ shield: 0, guns: 1, inner: 2 }, 2],
  ]) {
    const { s, st } = siegeAway(defense);
    strong(s, n);
    s.events.length = 0;
    s.siege.level = -1;
    step(s, {}, DT);
    const word = s.events.find((e) => e.type === 'siege');
    const { risk } = riskOf(s, s.siege, st);
    const want = risk < 0.25 ? 0 : risk < 0.5 ? 1 : 2;
    assert.equal(word.level, want, 'risk ' + risk.toFixed(2));
    levels.add(word.level);
  }
  assert.deepEqual([...levels].sort(), [0, 1, 2], 'all three are used');
});

test('R-202: the warning is sent again when the risk changes', () => {
  const { s, st } = siegeAway({ shield: 3, guns: 3, inner: 0 });
  s.siege.ships = [{ kind: 'fighter', hp: 30 }];
  s.siege.level = -1;
  step(s, {}, DT);
  const first = s.siege.level;
  s.events.length = 0;
  step(s, {}, DT);
  assert.ok(!s.events.some((e) => e.type === 'siege'), 'no new word while nothing changes');
  strong(s, 12);
  st.shield = 0;
  for (const g of st.guns) g.hp = 0;
  step(s, {}, DT);
  const word = s.events.find((e) => e.type === 'siege');
  assert.ok(word && word.level > first, 'a higher risk is told');
});

test('R-204: the siege is settled by the strength of the attackers against the shield and guns of the station', () => {
  const outcome = (defense, n) => {
    const { s, st } = siegeAway(defense);
    s.siege.ships = Array.from({ length: n }, () => ({ kind: 'fighter', hp: 30 }));
    for (let i = 0; i < 20 * 300 && s.siege && s.siege.stage === 'siege'; i++) step(s, {}, DT);
    return s.siege ? s.siege.stage : st.side === 'crew' ? 'held' : 'fell';
  };
  assert.equal(outcome({ shield: 3, guns: 3, inner: 0 }, 2), 'held', 'a few against a strong station are beaten');
  assert.equal(outcome({ shield: 0, guns: 0, inner: 0 }, 6), 'boarding', 'many against no guns get through');
});

test('R-205: when the outer defence is down a boarding ship docks and the fight moves inside', () => {
  const s = gathered();
  const st = notHome(s);
  takeOver(s, st);
  s.ship.x = st.x + 3000;
  startSiege(s, st, s.sector, 'pirate');
  const ships = s.vessels.filter((v) => v.siege === s.siege.id);
  st.shield = 0;
  for (const g of st.guns) g.hp = 0;
  for (const v of ships) v.hp = 1e4;
  run(s, {}, 30);
  assert.equal(s.siege.stage, 'boarding');
  const boat = s.vessels.find((v) => v.boarding);
  assert.ok(boat && dist(boat.x, boat.y, st.x, st.y) < 300, 'the boarding ship lies at the station');
  const { it } = inside(s, st);
  s.players[0].hp = 1e4;
  step(s, { away: { 0: {} } }, DT);
  assert.ok(
    it.guards.some((g) => g.boarder),
    'the boarders are inside',
  );
  assert.equal(it.mood, 'alarm');
});

test('R-176: a station of the crew’s under attack shields a docked ship until the attackers have hacked its mainframe', () => {
  const s = gathered();
  const st = notHome(s);
  takeOver(s, st);
  Object.assign(s.ship, { docked: st.id, x: st.x, y: st.y + 120, vx: 0, vy: 0 });
  startSiege(s, st, s.sector, 'pirate');
  s.vessels = [];
  Object.assign(s.siege, { stage: 'hack', t: 0, boarders: 50 });
  run(s, {}, 2);
  assert.ok(s.ship.dockShield > 0, 'shielded while it holds');
  run(s, {}, B.SIEGE_HACK_TIME);
  assert.equal(st.side, 'pirate');
  run(s, {}, 1);
  assert.equal(s.ship.dockShield, 0, 'not once the mainframe is theirs');
});

test('R-199: never more than one attack at a time on the crew’s stations, in the whole world', () => {
  const s = gathered();
  for (const { st } of allStations(s)) if (!st.home && !st.sanctuary) takeOver(s, st);
  s.time += B.SIEGE_CALM + 1;
  s.siegeTimer = 0;
  step(s, {}, DT);
  assert.ok(s.siege);
  const id = s.siege.id;
  for (let i = 0; i < 20; i++) {
    s.siegeTimer = 0;
    step(s, {}, DT);
    assert.equal(s.siege.id, id);
  }
  assert.ok(
    B.SIEGE_BOARD_TIME + B.SIEGE_HACK_TIME > 10 * B.JUMP_CHARGE,
    'and once the boarders are in, there is time to come',
  );
});

test('R-177: the extra plates of a Wardens base are only looks, with no guns of their own', () => {
  const s = createState(1, { test: true });
  const wardens = stations(s).find((x) => x.side === 'wardens');
  const other = stations(s).find((x) => x.side !== 'wardens' && x.side !== 'crew' && x.side !== 'pirate');
  assert.ok(wardens && other);
  for (const lv of [0, 1, 2, 3]) {
    wardens.defense = { ...wardens.defense, guns: lv };
    other.defense = { ...other.defense, guns: lv };
    wardens.guns = [];
    other.guns = [];
    remountGuns(wardens);
    remountGuns(other);
    assert.deepEqual(
      wardens.guns.map((g) => [g.x, g.y]),
      other.guns.map((g) => [g.x, g.y]),
      'the same guns as any other base',
    );
  }
});

// ---------- inside a station ----------
test('R-183: the crew’s own station is always calm inside', () => {
  const s = gathered();
  const yard = stations(s).find((x) => x.home);
  const { it } = inside(s, yard);
  assert.equal(it.mood, null);
  assert.equal(it.guards.length + it.cameras.length, 0, 'nobody to raise an alarm');
  const t = gathered();
  const st = notHome(t);
  sideTo(t, st, -100);
  for (const g of st.guns) g.hp = 0;
  hackOver(t, st);
  assert.equal(st.side, 'crew');
  assert.equal(st.interior.mood, null, 'a station taken over is calm too');
});

test('R-184: a friendly or neutral station is calm on entry, and sounds the alarm on someone seen where they may not be', () => {
  for (const standing of [0, 100]) {
    const s = gathered();
    const st = sideTo(s, notHome(s), standing);
    const { it, av } = inside(s, st);
    assert.equal(it.mood, null, st.align + ': calm');
    assert.equal(it.trade, true);
    const g = it.guards[0];
    const room = it.rooms[it.staff[0]];
    av.x = room.mid.x;
    av.y = room.mid.y;
    Object.assign(g, {
      x: av.x,
      y: av.y + 20,
      path: [],
      route: [],
      home: { x: av.x, y: av.y + 20 },
      looks: [0],
      heading: 0,
    });
    run(s, { away: { 0: {} } }, 2);
    assert.equal(it.mood, 'alarm', st.align + ': seen in the staff rooms');
  }
});

test('R-185: a hostile station is in lockdown when the crew comes in', () => {
  const s = gathered();
  const st = sideTo(s, notHome(s), -100);
  for (const g of st.guns) g.hp = 0;
  const { it } = inside(s, st);
  assert.equal(it.mood, 'lockdown');
  assert.equal(it.trade, false);
});

test('R-186: a closed station lets nobody in at all', () => {
  const s = gathered();
  const st = sideTo(s, notHome(s), -60);
  assert.equal(st.closed, true);
  assert.notEqual(st.align, 'hostile');
  Object.assign(s.ship, { docked: st.id, vx: 0, vy: 0 });
  st.lock = 'open';
  assert.equal(tryBoard(s, 0), false);
  assert.equal(s.players[0].inside, null);
});

test('R-189 R-191: a trading station has a part open to visitors and a staff part, with guards and cameras', () => {
  const s = gathered();
  const st = notHome(s);
  const { it } = inside(s, st);
  const staff = it.rooms.filter((r) => r.staff);
  const open = it.rooms.filter((r) => !r.staff);
  assert.ok(staff.length > 0 && open.length > 0, 'both parts');
  for (const d of it.desks) {
    const room = it.rooms.find((r) => r.mid.x === d.x && r.mid.y === d.y);
    assert.ok(room && !room.staff, d.type + ' is in the open part');
  }
  assert.ok(it.guards.length > 0, 'guards');
  assert.ok(it.cameras.length > 0, 'cameras');
});

test('R-192 R-193: every station has a mainframe, what it offers depends on who the crew is to it', () => {
  const s = gathered();
  const yard = stations(s).find((x) => x.home);
  const trade = notHome(s);
  assert.equal(relationOf(yard), 'own');
  const a = inside(s, trade);
  assert.ok(a.it.mainframe);
  assert.equal(relationOf(trade), 'trade');
  const names = (st, av) => mainframeRows(s, st, av, false).map((r) => r.name);
  assert.ok(names(trade, a.av).includes('seize'), 'a trading station can be seized');
  s.players[0].inside = null;
  trade.interior.avatars = [];
  sideTo(s, trade, -100);
  for (const g of trade.guns) g.hp = 0;
  const b = inside(s, trade);
  assert.equal(relationOf(trade), 'enemy');
  assert.ok(!names(trade, b.av).includes('seize'), 'an enemy one is hacked instead');
  b.it.guards = [];
  b.it.turrets = [];
  s.players[0].hp = 1e4;
  cutPower(s, trade, false);
  // In the vault nothing can be done to take it.
  const vault = b.it.rooms[b.it.vault].mid;
  b.av.x = vault.x;
  b.av.y = vault.y;
  order(s, { action: 'hack', level: 2 });
  run(s, { away: { 0: {} } }, B.HACK_TIME[2] + 0.5);
  assert.notEqual(trade.side, 'crew', 'not from the vault');
  b.av.x = b.it.mainframe.x;
  b.av.y = b.it.mainframe.y;
  order(s, { action: 'hack', level: 2 });
  run(s, { away: { 0: {} } }, B.HACK_TIME[2] + 0.5);
  assert.equal(trade.side, 'crew', 'from the mainframe');
  assert.equal(relationOf(trade), 'own');
});

test('R-194 R-195: an own station does not mend itself; the crew picks repairs at the mainframe, also its guns and defence', () => {
  const s = gathered();
  const st = notHome(s);
  takeOver(s, st);
  st.defense = { ...st.defense, guns: 1 };
  remountGuns(st);
  st.hp = 1000;
  st.guns[0].hp = 0;
  st.lastHit = -1e3;
  run(s, {}, 30);
  assert.equal(st.hp, 1000, 'nothing mends by itself');
  inside(s, st);
  order(s, { action: 'fix', part: 0 });
  run(s, { away: { 0: {} } }, gunHpMax(st) / B.STATION_FIX_GUN + 1);
  assert.equal(st.guns[0].off, true, 'a mended gun waits to be switched on');
  order(s, { action: 'switchOn', gun: 0 });
  assert.equal(st.guns[0].off, false);
  st.purse = 1000;
  order(s, { action: 'upgrade', what: 'shield' });
  assert.equal(st.defense.shield, 1, 'the defence is upgraded there');
  order(s, { action: 'fix', part: 'hull' });
  jumpAway(s);
  run(s, {}, (B.STATION_HP - 1000) / B.STATION_FIX_HULL + 1);
  assert.equal(st.hp, B.STATION_HP, 'the hull was mended while the crew was away');
});

test('R-196: security inside gives more guards when a fallen station is to be taken back', () => {
  const guards = (inner) => {
    const s = gathered();
    const st = notHome(s);
    takeOver(s, st);
    st.defense = { shield: 0, guns: 0, inner, cannon: 0 };
    st.interior = null;
    fall(s, st, 'pirate');
    assert.equal(st.align, 'hostile');
    return createInterior(s, st).guards.length;
  };
  assert.ok(guards(3) > guards(0), `${guards(3)} against ${guards(0)}`);
});

test('R-197 R-198: taking a neutral base takes two clicks and 30 seconds, and its guns turn on the ship meanwhile', () => {
  const s = gathered();
  const st = notHome(s);
  const { it, av } = inside(s, st, 'captain');
  cutPower(s, st, false);
  const row = mainframeRows(s, st, av, false).find((r) => r.name === 'seize');
  const at = [row.x + 2, row.y + 2];
  assert.deepEqual(mainframeClick(s, st, av, false, ...at), { arm: true }, 'the first click asks if one is sure');
  const second = mainframeClick(s, st, av, true, ...at);
  assert.equal(second.order.action, 'seize', 'the second click starts it');
  assert.ok(!enemies(s, 'crew', st.side));
  order(s, second.order);
  assert.ok(enemies(s, 'crew', st.side), 'its guns turn on the ship');
  it.guards = [];
  s.players[0].hp = 1e4;
  s.ship.hull = 1e6;
  run(s, { away: { 0: {} } }, 29);
  assert.notEqual(st.side, 'crew', 'not after 29 seconds');
  run(s, { away: { 0: {} } }, 1.5);
  assert.equal(st.side, 'crew', 'taken after 30');
});
