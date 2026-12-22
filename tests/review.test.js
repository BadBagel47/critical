// Fixes from the code review (D-327): each test shows the fault that was found, so that it does not come back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createState } from '../src/sim/state.js';
import { stepBolts } from '../src/sim/shots.js';
import { solidCircles, thingsOf, addThing } from '../src/sim/things.js';
import { makeVessel } from '../src/sim/vessels.js';
import { knockOut } from '../src/sim/hulks.js';
import { stepMap } from '../src/sim/map.js';
import { enemies } from '../src/sim/sides.js';

const at = (x, y) => [0, 1, 2].map(() => ({ x, y, vx: 0, vy: 0, ttl: 1, side: 'crew', dmg: 10 }));

test('B-341: three shots in one step break a rock once, with one piece of ore', () => {
  const s = createState(5);
  const rock = thingsOf(s, 'rock')[0];
  rock.hp = 1;
  s.bolts = at(rock.x, rock.y);
  stepBolts(s, 1 / 60, solidCircles(s));
  assert.equal(thingsOf(s, 'salvage').filter((x) => x.ore).length, 1);
});

test('B-341: three shots in one step blow a knocked-out ship up once, and its bounty is paid once', () => {
  const s = createState(5);
  const v = makeVessel(s, 'gunboat', s.ship.x + 300, s.ship.y, 'pirate');
  s.vessels.push(v);
  const place = knockOut(s, v);
  place.crew.ship.hp = 1;
  s.events = [];
  s.bolts = at(place.x, place.y);
  stepBolts(s, 1 / 60, solidCircles(s));
  assert.equal(s.kills, 1);
  assert.equal(s.events.filter((e) => e.type === 'kill').length, 1);
});

test('B-342: a ship that is not hostile to the crew leaves its radar buoy be', () => {
  const s = createState(5);
  addThing(s, { id: 9999, kind: 'buoy', x: s.ship.x + 2000, y: s.ship.y, heading: 0, hp: 10 });
  s.vessels.push(makeVessel(s, 'freighter', s.ship.x + 2010, s.ship.y, 'charter'));
  assert.ok(!enemies(s, 'charter', 'crew'));
  for (let i = 0; i < 60 * 30; i++) stepMap(s, 1 / 60);
  assert.equal(thingsOf(s, 'buoy').length, 1);
  s.vessels.push(makeVessel(s, 'fighter', s.ship.x + 2010, s.ship.y, 'pirate'));
  for (let i = 0; i < 60 * 30; i++) stepMap(s, 1 / 60);
  assert.equal(thingsOf(s, 'buoy').length, 0, 'a pirate shoots it down');
});

test("B-355: an attack on the crew's station far from the crew is decided in minutes, not hung by its shield", async () => {
  const { step } = await import('../src/sim/step.js');
  const { gatherForTesting } = await import('../src/sim/sectors.js');
  const { takeOver, remountGuns, stationShieldMax } = await import('../src/sim/stations.js');
  const { startSiege } = await import('../src/sim/siege.js');
  for (const seed of [5, 6]) {
    const s = createState(seed);
    gatherForTesting(s);
    s.spawn.timer = s.raidTimer = s.traffic.timer = s.siegeTimer = 1e9;
    const st = thingsOf(s, 'station').find((x) => x.side.startsWith('free-'));
    takeOver(s, st);
    st.defense = { ...st.defense, shield: 0, guns: 0, inner: 0 };
    remountGuns(st);
    st.shield = stationShieldMax(st);
    const to = s.sectors[s.sector].links[0];
    s.charts.push(to);
    s.ship.fuel = 1e4;
    s.jump = { to, t: 1e4 };
    step(s, {}, 1 / 20);
    s.spawn.timer = s.raidTimer = s.traffic.timer = 1e9;
    startSiege(s, st, 0, 'pirate');
    let t = 0;
    while (s.siege && t < 600) {
      step(s, {}, 1 / 20);
      t += 1 / 20;
    }
    assert.equal(s.siege, null, `seed ${seed}: decided within ten minutes (took ${Math.round(t)} s)`);
  }
});

test('B-356: a Dart shot down as it lands is lost, and Darts out when the bay is taken out come back into it', async () => {
  const { stepDarts } = await import('../src/sim/darts.js');
  const { removePart } = await import('../src/sim/upgrades.js');
  const s = createState(5);
  Object.assign(s.ship, { dartStock: 0, dartsOut: false });
  s.ship.mods.bay = s.ship.owned.bay = 1;
  s.darts = [{ id: 99, x: s.ship.x + 5, y: s.ship.y, heading: 0, hp: -3, cool: 0, slot: 0 }];
  stepDarts(s, null, 1 / 60);
  assert.equal(s.ship.dartStock, 0, 'not home');
  assert.ok(s.events.some((e) => e.type === 'dartLost'));
  s.darts = [{ id: 98, x: s.ship.x + 500, y: s.ship.y, heading: 0, hp: 10, cool: 0, slot: 0 }];
  removePart(s, 'bay');
  assert.equal(s.darts.length, 0, 'none left in space');
  assert.equal(s.ship.kept.bay.n, 1, 'kept with the bay');
});

test("B-356 R-1129: a shield that is switched off takes none of a star's heat", async () => {
  const { stepSystem } = await import('../src/sim/system.js');
  const s = createState(5);
  s.sectors[s.sector].star = true;
  Object.assign(s.ship, { shieldOn: false, shield: 50 });
  const hull = s.ship.hull;
  s.ship.x = s.ship.y = 0;
  for (let i = 0; i < 60; i++) stepSystem(s, 1 / 60);
  assert.equal(s.ship.shield, 50);
  assert.ok(s.ship.hull < hull, 'the hull takes it');
});

test('B-356 R-349: a patrol, which comes two by two, does not take the traffic over five ships', async () => {
  const { step } = await import('../src/sim/step.js');
  const { B } = await import('../src/sim/balance.js');
  let most = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const s = createState(seed);
    s.spawn.timer = s.raidTimer = s.siegeTimer = 1e9;
    for (let i = 0; i < B.TRAFFIC_MAX - 1; i++)
      s.vessels.push(makeVessel(s, 'freighter', s.ship.x + 3000 + i * 50, 0, 'charter'));
    s.traffic.timer = 0;
    step(s, {}, 1 / 60);
    most = Math.max(most, s.vessels.filter((v) => v.side !== 'pirate').length);
  }
  assert.ok(most <= B.TRAFFIC_MAX, `at most ${B.TRAFFIC_MAX} (${most})`);
});

test('B-358: a keeper with a limit holds only the places used last', async () => {
  const { keeper } = await import('../src/render/keep.js');
  const k = keeper(2);
  for (const seed of [1, 2, 3]) k.set({ planSeed: seed }, seed);
  assert.equal(k.get({ planSeed: 1 }), undefined, 'the oldest is let go');
  assert.equal(k.get({ planSeed: 2 }), 2);
  k.set({ planSeed: 4 }, 4);
  assert.equal(k.get({ planSeed: 2 }), 2, 'one used lately stays');
  assert.equal(k.get({ planSeed: 3 }), undefined);
});

test('R-631: a hostile base has alarms on its four ladder doors and on three doors of rooms with something to take', async () => {
  const { step } = await import('../src/sim/step.js');
  const { createInterior } = await import('../src/sim/boarding.js');
  const { gatherForTesting } = await import('../src/sim/sectors.js');
  for (let seed = 1; seed <= 6; seed++) {
    const s = createState(seed);
    gatherForTesting(s);
    const st = thingsOf(s, 'station').find((x) => !x.home && !x.sanctuary && x.side !== 'pirate');
    s.standing[st.side] = -100;
    step(s, {}, 1 / 60);
    const it = createInterior(s, st);
    const ladders = it.alarmed.filter((a) => a.tiles).length;
    assert.equal(ladders, 4, `seed ${seed}: the ladder doors`);
    assert.equal(it.alarmed.length - ladders, 3, `seed ${seed}: three room doors`);
  }
});

test('R-711: bounty hunters fight the crew only, and the pirates leave them be', () => {
  const s = createState(1);
  assert.ok(!enemies(s, 'hunter', 'pirate'));
  assert.ok(!enemies(s, 'pirate', 'hunter'));
});

test('R-562 R-540 R-544: the gear is for one docking: out and in again gives back what was left, a new docking a fresh lot', async () => {
  const { step } = await import('../src/sim/step.js');
  const { tryBoard } = await import('../src/sim/boarding.js');
  const { oldShip, withWreck } = await import('./helpers.js');
  const s = createState(1);
  oldShip(s);
  withWreck(s, 1);
  s.spawn.timer = s.raidTimer = s.traffic.timer = s.siegeTimer = 1e9;
  const w = thingsOf(s, 'wreck')[0];
  Object.assign(s.ship, { docked: w.id, vx: 0, vy: 0 });
  w.lock = 'open';
  assert.ok(tryBoard(s, 0));
  const it = w.interior;
  let av = it.avatars[0];
  const full = av.grenades;
  av.grenades = 0;
  step(s, { away: { 0: { usePressed: true } } }, 1 / 20);
  assert.equal(s.players[0].inside, null, 'out through the airlock');
  step(s, { system: { board: [0] } }, 1 / 20);
  av = it.avatars[0];
  assert.equal(av.grenades, 0, 'no fresh grenades on the same docking');
  assert.equal(s.players[0].gearLeft.place, w.id);
  assert.ok(full > 0, 'there were grenades to begin with');
});

test('B-369 R-162: shots at a station gun from outside hit the gun, which goes silent while the station stands', async () => {
  const { step } = await import('../src/sim/step.js');
  const { gatherForTesting } = await import('../src/sim/sectors.js');
  const s = createState(1);
  gatherForTesting(s);
  s.spawn.timer = s.raidTimer = s.traffic.timer = s.siegeTimer = 1e9;
  const st = thingsOf(s, 'station').find((x) => x.side === 'pirate') || thingsOf(s, 'station')[0];
  st.shield = 0;
  const { toWorld } = await import('../src/sim/util.js');
  const gun = st.guns.find((g) => g.hp > 0);
  const p = toWorld(st, gun);
  const away = Math.hypot(p.x - st.x, p.y - st.y);
  const ux = (p.x - st.x) / away;
  const uy = (p.y - st.y) / away;
  const hp = gun.hp;
  for (let i = 0; i < 40; i++) {
    const from = { x: p.x + ux * 300, y: p.y + uy * 300 };
    s.bolts.push({ x: from.x, y: from.y, vx: -ux * 900, vy: -uy * 900, ttl: 1, side: 'crew', dmg: 10 });
    for (let k = 0; k < 30; k++) step(s, {}, 1 / 60);
  }
  assert.ok(gun.hp < hp, `the gun takes the shots (${gun.hp} of ${hp})`);
  assert.ok(st.hp > 0, 'the station still stands');
});

test('R-1309: in the calmest systems a wave of pirates is at most two, and at most three are out at once', async () => {
  const { step } = await import('../src/sim/step.js');
  const { arrive, currentSector } = await import('../src/sim/sectors.js');
  const { oldShip } = await import('./helpers.js');
  let most = 0;
  let wave = 0;
  for (const seed of [1, 2, 3]) {
    const s = createState(seed);
    oldShip(s);
    const calm = s.sectors.find((x) => x.tier === 0 && !x.sanctuary && s.sectors[s.sector].links.includes(x.id));
    if (!calm) continue;
    arrive(s, calm.id);
    assert.equal(currentSector(s).tier, 0);
    s.raidTimer = s.traffic.timer = s.siegeTimer = 1e9;
    s.ship.hull = s.ship.hullMax = 1e9;
    for (let t = 0; t < 600; t += 1 / 20) {
      step(s, {}, 1 / 20);
      for (const e of s.events) if (e.type === 'wave') wave = Math.max(wave, e.count);
      s.events = [];
      most = Math.max(most, s.vessels.filter((v) => v.side === 'pirate').length);
    }
  }
  assert.ok(wave > 0, 'waves came');
  assert.ok(wave <= 2, `waves of at most two (${wave})`);
  assert.ok(most <= 3, `at most three at once (${most})`);
});
