// D-326: tests for rules in docs/rules.md (share 4) that were built but had no test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createState } from '../src/sim/state.js';
import { step, stepPlayers } from '../src/sim/step.js';
import { thingsOf, addThing } from '../src/sim/things.js';
import { gatherForTesting, createPod, createWreck, TEST_START, currentSector } from '../src/sim/sectors.js';
import { B } from '../src/sim/balance.js';
import { HUNTER, PIRATE } from '../src/sim/sides.js';
import { priceFactor, servicePrices, notSoldHere, isTrading } from '../src/sim/stations.js';
import {
  CATALOG,
  priceOf,
  buyUpgrade,
  blockedReason,
  kindOf,
  level,
  levelsOf,
  slotsTaken,
  gearId,
  hullMax,
  fuelMax,
  jumpFuel,
} from '../src/sim/upgrades.js';
import { rewardKill, makeVessel, hurtVessel } from '../src/sim/vessels.js';
import { lootPod } from '../src/sim/loot.js';
import { HULLS, SHIPS } from '../src/sim/kinds.js';
import { stepHunt } from '../src/sim/bounty.js';
import { stepMainframe, stepHack, hackBlocked } from '../src/sim/mainframe.js';
import { createInterior, gearUp, tryBoard } from '../src/sim/boarding.js';
import { clearFallen } from '../src/sim/firearms.js';
import { damageShip } from '../src/sim/damage.js';
import { rolesOf, fillPurses } from '../src/sim/purses.js';
import { newRock, hurtRock } from '../src/sim/rocks.js';
import { summon } from '../src/sim/testing.js';
import { computerRuns } from '../src/sim/computer.js';
import { SAVE_VERSION, SLOTS, AUTO, MANUAL, writeSlot, readSlot, clearRun, packSave, parseSave } from '../src/saves.js';
import { createView, viewKeys, playerInput, SCREENS } from '../src/screens.js';
import { openPage, menuRows, menuInput } from '../src/menu.js';
import { readEvents, toast } from '../src/events.js';
import { drawHud, tabText } from '../src/render/hud.js';
import { drawStoryLog } from '../src/render/story.js';
import { ITEMS } from '../src/playtest-items.js';
import { createInput, padButtonFor } from '../src/input.js';
import { actionsOf } from '../src/actions.js';
import { actionButtons, drawActions } from '../src/render/actions.js';
import { VIEW_W, VIEW_H, ZOOM } from '../src/config.js';
import { isMuted, setVolume, volumeOf, soundWaiting } from '../src/audio.js';
import { SET } from '../src/music.js';
import { SETS } from '../src/music/sets.js';
import { wanted } from '../src/music/director.js';
import { sceneOf, foundOutFor } from '../src/scene.js';
import { TILE } from '../src/sim/grid.js';
import { insideOrigin } from '../src/render/boarding.js';
import { oldShip, withWreck } from './helpers.js';

const DT = 1 / 20;
const run = (s, cmds, seconds, dt = DT) => {
  for (let i = 0; i < Math.round(seconds / dt); i++) step(s, typeof cmds === 'function' ? cmds(s) : cmds, dt);
  return s;
};
const hush = (s) => {
  s.spawn.timer = 1e9;
  s.raidTimer = 1e9;
  s.traffic.timer = 1e9;
  s.siegeTimer = 1e9;
  return s;
};
const quiet = (seed = 1) => hush(oldShip(createState(seed)));
// An ordinary game with the test stations round the start: one of every side, and nothing bought yet.
function yards(seed = 1) {
  const s = createState(seed);
  gatherForTesting(s);
  hush(s);
  s.vessels = [];
  return s;
}
const stationNamed = (s, name) => thingsOf(s, 'station').find((st) => st.name === name);
const dockAt = (s, st) => {
  s.ship.docked = st.id;
  s.ship.vx = s.ship.vy = 0;
  return st;
};
const purse = (s) => s.purses.captain;

// ---------- the economy ----------
test('R-804 at most two extra hull slots and two extra system slots can be bought, for each role', () => {
  const s = yards();
  fillPurses(s, 5000);
  for (const id of ['slotH_captain', 'slotS_captain']) {
    const kind = CATALOG[id].opens;
    const before = s.ship.roleSlots.captain[kind];
    assert.ok(buyUpgrade(s, id));
    assert.ok(buyUpgrade(s, id));
    assert.equal(s.ship.roleSlots.captain[kind], before + 2);
    assert.equal(blockedReason(s, id), 'MAXED', 'a third cannot be bought');
    assert.equal(buyUpgrade(s, id), false);
  }
});

test('R-834 a neutral shipyard is always open to the crew: a part is bought and installed there', () => {
  const s = yards();
  const dock = dockAt(s, stationNamed(s, 'CHARTER TEST DOCK'));
  assert.equal(dock.align, 'neutral');
  oldShip(s);
  fillPurses(s, 1000);
  step(s, { shop: [{ action: 'buy', item: 'emit' }] }, DT);
  step(s, { shop: [{ action: 'install', item: 'emit' }] }, DT);
  assert.equal(level(s.ship, 'emit'), 1);
  assert.equal(s.purses.engineer, 1000 - CATALOG.emit.price, 'paid for, and installed for nothing');
});

test('R-835 R-859 a neutral station asks the same price as a friendly one', () => {
  const paid = (friendly) => {
    const s = yards();
    if (friendly) s.standing.charter = 60;
    step(s, {}, DT);
    const st = dockAt(s, stationNamed(s, 'CHARTER TEST DOCK'));
    assert.equal(st.align, friendly ? 'friendly' : 'neutral');
    fillPurses(s, 1000);
    step(s, { shop: [{ action: 'buy', item: 'tscan' }] }, DT);
    step(s, { shop: [{ action: 'buy', item: 'rifle' }] }, DT);
    // What the two upgrades took from the Captain's and the Gunner's purses.
    return { upgrades: 2000 - s.purses.captain - s.purses.gunner, factor: priceFactor(s, st) };
  };
  const neutral = paid(false);
  const friendly = paid(true);
  assert.equal(neutral.upgrades, CATALOG.tscan.price + CATALOG[gearId('rifle', 'captain')].price);
  assert.equal(neutral.upgrades, friendly.upgrades);
  assert.equal(neutral.factor, 1);
  assert.equal(friendly.factor, 1);
});

test('R-837 a pirate shot down by the crew pays a small reward in credits', () => {
  const s = quiet();
  const before = purse(s);
  rewardKill(s, makeVessel(s, 'fighter', s.ship.x + 300, s.ship.y));
  const got = purse(s) - before;
  assert.ok(got > 0 && got <= 25, `a little: ${got}`);
});

test('R-838 a repair at a station mends the hull and every part at once', () => {
  const s = yards();
  dockAt(s, stationNamed(s, 'CHARTER TEST DOCK'));
  fillPurses(s, 5000);
  s.ship.hull = 60;
  for (const n of s.ship.nodes) n.hp = 10;
  step(s, { shop: [{ action: 'repair' }] }, DT);
  assert.equal(s.ship.hull, hullMax(s.ship));
  assert.ok(s.ship.nodes.every((n) => n.hp === 100));
});

test('R-839 boarding gear is sold under ARMORY at every station that trades, shipyard or not', () => {
  const s = yards();
  const trading = thingsOf(s, 'station').filter(isTrading);
  assert.ok(
    trading.some((st) => !st.shipyard),
    'there is one without a shipyard',
  );
  const armory = Object.keys(CATALOG).filter((id) => CATALOG[id].tab === 'armory');
  assert.ok(armory.length > 5);
  for (const st of trading) for (const id of armory) assert.equal(notSoldHere(s, st, id), null, `${id} at ${st.name}`);
  // Bought for real at the free post, which has no shipyard.
  dockAt(s, stationNamed(s, 'FREE TEST POST'));
  fillPurses(s, 1000);
  step(s, { shop: [{ action: 'buy', item: 'tranq' }] }, DT);
  assert.equal(level(s.ship, 'tranq'), 1);
});

test('R-840 boarding gear needs no shipyard and takes no slot', () => {
  const s = yards();
  dockAt(s, stationNamed(s, 'FREE TEST POST'));
  fillPurses(s, 1000);
  const slots = JSON.stringify(s.ship.roleSlots);
  const taken = ['hull', 'system'].map((k) => slotsTaken(s.ship, 'captain', k));
  step(s, { shop: [{ action: 'buy', item: 'suit' }] }, DT);
  assert.equal(level(s.ship, 'suit'), 1, 'it works at once, without being installed');
  assert.equal(kindOf(gearId('suit', 'captain')), 'gear');
  assert.equal(CATALOG[gearId('suit', 'captain')].slot, null);
  assert.equal(JSON.stringify(s.ship.roleSlots), slots);
  assert.deepEqual(
    ['hull', 'system'].map((k) => slotsTaken(s.ship, 'captain', k)),
    taken,
  );
});

test('R-841 salvage is picked up by flying over it', () => {
  const s = quiet();
  const before = purse(s);
  addThing(s, { id: s.nextId++, kind: 'salvage', x: s.ship.x + 5, y: s.ship.y, heading: 0, value: 20, ttl: 90 });
  step(s, {}, DT);
  assert.equal(thingsOf(s, 'salvage').length, 0);
  assert.equal(purse(s) - before, 20);
});

test('R-842 a tractor beam pulls salvage in from a distance', () => {
  const far = (tractor) => {
    const s = quiet();
    s.ship.shieldOn = false;
    if (tractor) s.ship.mods.tractor = 1;
    addThing(s, { id: s.nextId++, kind: 'salvage', x: s.ship.x + 180, y: s.ship.y, heading: 0, value: 20, ttl: 90 });
    run(s, {}, 3);
    return thingsOf(s, 'salvage').length;
  };
  assert.equal(far(false), 1, 'without it the salvage stays where it is');
  assert.equal(far(true), 0, 'with it the salvage is pulled in and taken');
});

test('R-845 the docking field costs 150 credits and takes a system slot', () => {
  const s = yards();
  fillPurses(s, 1000);
  assert.equal(priceOf(s.ship, 'dockfield'), 150);
  assert.equal(CATALOG.dockfield.slot, 'system');
  const before = slotsTaken(s.ship, 'engineer', 'system');
  assert.ok(buyUpgrade(s, 'dockfield'));
  assert.equal(s.purses.engineer, 850);
  assert.equal(slotsTaken(s.ship, 'engineer', 'system'), before + 1);
  // With the Engineer's only system slot taken by something else, it cannot be bought.
  const t = yards();
  fillPurses(t, 1000);
  t.ship.owned.emit = 1;
  assert.equal(blockedReason(t, 'dockfield'), 'NO FREE SLOT');
});

test('R-846 flares are bought once in the armory and give three for every boarding', () => {
  const s = yards();
  fillPurses(s, 1000);
  assert.equal(CATALOG[gearId('flare', 'captain')].tab, 'armory');
  assert.ok(buyUpgrade(s, 'flare', 1, 'captain'));
  assert.equal(blockedReason(s, 'flare', 1, 'captain'), 'MAXED', 'once is enough');
  for (let boarding = 0; boarding < 2; boarding++) {
    const av = { role: 'captain' };
    gearUp(s, av);
    assert.equal(av.flares, 3);
  }
  assert.equal(level(s.ship, 'flare'), 1, 'they are not used up between boardings');
});

// Player 0 just inside a base that counts the crew as an enemy, its guns out.
function insideHostile() {
  const s = yards();
  oldShip(s);
  const st = stationNamed(s, 'FREE TEST POST');
  s.standing[st.side] = -100;
  step(s, {}, DT);
  for (const g of st.guns) g.hp = 0;
  dockAt(s, st);
  st.lock = 'open';
  assert.ok(tryBoard(s, 0));
  return { s, st, it: st.interior, av: st.interior.avatars[0] };
}

// Player 0 boarded the wreck, with the guards and turrets taken away unless asked to keep them.
function boarded(post = 'captain', keep = false) {
  const s = createState(1);
  hush(s);
  s.sectors[s.sector].star = false;
  Object.assign(s.ship, { x: 0, y: 0, heading: 0, vx: 0, vy: 0, throttle: 0 });
  oldShip(withWreck(s));
  s.players[0].post = post;
  const w = thingsOf(s, 'wreck')[0];
  s.ship.docked = w.id;
  w.lock = 'open';
  step(s, { system: { board: [0] } }, 1 / 60);
  const it = w.interior;
  if (!keep) {
    it.guards = [];
    it.turrets = [];
  }
  return { s, w, it, av: it.avatars[0] };
}

test('R-847 the breaching charge is bought, and used up when it is used', () => {
  const s0 = yards();
  fillPurses(s0, 100);
  assert.ok(buyUpgrade(s0, 'charge'));
  assert.equal(s0.purses.gunner, 50, 'it costs 50');
  assert.equal(blockedReason(s0, 'charge'), 'CARRIED', 'one at a time');
  const { s, it, av } = (() => {
    const b = boarded('gunner');
    b.s.ship.mods.charge = b.s.ship.owned.charge = 1;
    gearUp(b.s, b.av);
    return b;
  })();
  assert.equal(av.charges, 1);
  const door = it.rooms[it.vault].door;
  Object.assign(av, { x: door.x, y: door.y });
  step(s, { away: { 0: { charge: true } } }, 1 / 60);
  assert.equal(it.doorOpen, true, 'the vault door is blown');
  assert.equal(av.charges, 0);
  assert.equal(level(s.ship, 'charge'), 0, 'used up');
  fillPurses(s, 100);
  assert.equal(blockedReason(s, 'charge'), null, 'and a new one can be bought');
});

test('R-848 ore mined from asteroids becomes fuel, and can be sold', () => {
  const s = quiet();
  const rock = newRock(s, s.ship.x + 3, s.ship.y, 1);
  addThing(s, rock);
  hurtRock(s, rock, 1e4);
  step(s, {}, DT);
  assert.equal(s.ship.ore, 1, 'the piece of ore is in the hold');
  s.ship.ore = 10;
  s.ship.fuel = 0;
  run(s, {}, 6);
  assert.ok(s.ship.fuel > 0 && s.ship.ore < 10, 'some of it became fuel');
  const st = thingsOf(s, 'station').find((x) => x.sanctuary);
  dockAt(s, st);
  const ore = s.ship.ore;
  const before = purse(s);
  step(s, { shop: [{ action: 'ore' }] }, DT);
  assert.equal(s.ship.ore, 0);
  assert.equal(purse(s) - before, ore * B.ORE_PRICE, 'the rest is sold');
});

test('R-850 both kinds of slot can be bought, and both can be found as loot', () => {
  const s = yards();
  fillPurses(s, 5000);
  assert.ok(buyUpgrade(s, 'slotH_gunner'));
  assert.ok(buyUpgrade(s, 'slotS_gunner'));
  assert.deepEqual(s.ship.roleSlots.gunner, { hull: 2, system: 2 });
  const found = new Set();
  for (let seed = 1; seed < 400 && found.size < 2; seed++) {
    const t = createState(seed);
    const pod = createPod(t, 0, 0);
    lootPod(t, pod);
    const e = t.events.find((x) => x.type === 'podLooted');
    if (e.part) found.add(e.part);
  }
  assert.deepEqual([...found].sort(), ['hull', 'system']);
});

// The crew's own base at the test start, with player 0 standing at its mainframe.
function atOwnMainframe() {
  const s = yards();
  const st = stationNamed(s, 'BRAMBLE YARD');
  s.players[0].inside = st.id;
  st.interior = { avatars: [{ player: 0, x: 0, y: 0, role: 'captain' }], mainframe: { x: 0, y: 0 } };
  return { s, st };
}

test('R-851 the defence of an owned station is bought in three levels of shield, guns and security inside', () => {
  const { s, st } = atOwnMainframe();
  st.purse = 1e5;
  for (const what of ['shield', 'guns', 'inner']) {
    const paid = [];
    for (let k = 0; k < 4; k++) {
      const before = st.purse;
      stepMainframe(s, { mainframe: [{ player: 0, action: 'upgrade', what }] });
      paid.push(before - st.purse);
    }
    assert.equal(st.defense[what], 3, `${what} goes to level three`);
    assert.deepEqual(paid, [...B.DEFENSE_PRICE, 0], `${what} costs credits, and there is no fourth level`);
  }
});

test('R-852 a crew that takes a base of no faction gets a price of 300 credits on its head', () => {
  const s = yards();
  const st = stationNamed(s, 'FREE TEST POST');
  st.interior = createInterior(s, st);
  const it = st.interior;
  assert.equal(it.trade, true);
  s.ship.docked = st.id;
  s.players[0].inside = st.id;
  const mf = it.mainframe;
  it.avatars.push({ player: 0, x: mf.x, y: mf.y, role: 'engineer', carry: [], hp: 100 });
  it.breaker.out = true;
  stepMainframe(s, { mainframe: [{ player: 0, action: 'seize' }] });
  for (let t = 0; t < 40 && st.side !== 'crew'; t++) stepHack(s, st, it, 1);
  assert.equal(st.side, 'crew', 'the base is taken');
  assert.equal(s.bounty && s.bounty.amount, 300);
});

// Beat a group of bounty hunters: they came, and are gone.
function beatGroup(s) {
  s.hunt = { side: HUNTER, timer: 0, out: true };
  s.vessels = s.vessels.filter((v) => !v.hunt);
  stepHunt(s, DT);
}

test('R-853 a bounty is paid at any station that trades with the crew, or is gone when three groups are beaten', () => {
  for (const name of ['CHARTER TEST DOCK', 'FREE TEST POST', 'BRAMBLE YARD']) {
    const s = yards();
    s.bounty = { amount: B.BOUNTY, beaten: 0, from: 'X' };
    dockAt(s, stationNamed(s, name));
    fillPurses(s, 1000);
    step(s, { shop: [{ action: 'bounty' }] }, DT);
    assert.equal(s.bounty, null, `paid at ${name}`);
    assert.equal(s.purses.captain, 1000 - B.BOUNTY);
  }
  const s = yards();
  s.bounty = { amount: B.BOUNTY, beaten: 0, from: 'X' };
  beatGroup(s);
  beatGroup(s);
  assert.ok(s.bounty, 'two groups are not enough');
  beatGroup(s);
  assert.equal(s.bounty, null);
});

test('R-854 a bounty can always be got rid of, also without money', () => {
  const s = yards();
  s.bounty = { amount: B.BOUNTY, beaten: 0, from: 'X' };
  dockAt(s, stationNamed(s, 'CHARTER TEST DOCK'));
  fillPurses(s, 0);
  step(s, { shop: [{ action: 'bounty' }] }, DT);
  assert.ok(s.bounty, 'it cannot be paid');
  for (let k = 0; k < 3; k++) beatGroup(s);
  assert.equal(s.bounty, null, 'but it is gone once the hunters are beaten');
});

test('R-855 the price of an upgrade rises by half for each level already had', () => {
  const s = yards();
  fillPurses(s, 5000);
  const paid = (id, role, times) => {
    const out = [];
    for (let k = 0; k < times; k++) {
      const before = s.purses[role];
      assert.ok(buyUpgrade(s, id, 1, role));
      out.push(before - s.purses[role]);
    }
    return out;
  };
  assert.deepEqual(paid('alarm', 'captain', 3), [120, 180, 240]);
  assert.deepEqual(paid('rifle', 'gunner', 2), [120, 180]);
});

test('R-857 SYSTEMS cost what the rule book lists', () => {
  const s = yards();
  const list = {
    emit: 180,
    tscan: 140,
    tcomp: 130,
    core: 240,
    boost: 160,
    jumpcoil: 180,
    tractor: 150,
    drones: 200,
    dockfield: 150,
    solar: 200,
  };
  for (const [id, price] of Object.entries(list)) {
    assert.equal(CATALOG[id].tab, 'system', id);
    assert.equal(priceOf(s.ship, id), price, id);
  }
  const levels = (id) =>
    Array.from({ length: levelsOf(id) }, (_, k) => {
      s.ship.owned[id] = k;
      return priceOf(s.ship, id);
    });
  assert.deepEqual(levels('alarm'), [120, 180, 240]);
  assert.deepEqual(levels('slotS_captain'), [200, 300]);
});

test('R-860 a wary station asks one and a half times the price of everything', () => {
  const prices = (standing) => {
    const s = yards();
    s.standing.charter = standing;
    step(s, {}, DT);
    const st = dockAt(s, stationNamed(s, 'CHARTER TEST DOCK'));
    s.ship.hull -= 40;
    s.ship.fuel = 0;
    fillPurses(s, 1000);
    step(s, { shop: [{ action: 'buy', item: 'tscan' }] }, DT);
    const p = servicePrices(s, st);
    return { trades: isTrading(st), upgrade: 1000 - s.purses.captain, repair: p.repair.price, fuel: p.refuel.price };
  };
  const calm = prices(0);
  const wary = prices(-30);
  assert.equal(wary.trades, true, 'it still trades');
  assert.equal(wary.upgrade, calm.upgrade * 1.5);
  assert.ok(Math.abs(wary.repair - calm.repair * 1.5) <= 1);
  assert.ok(Math.abs(wary.fuel - calm.fuel * 1.5) <= 1);
});

// What a ship leaves when the crew shoots it down, over many kills: credits per kill, salvage and new wrecks.
function kills(kind, side = PIRATE, n = 300) {
  const s = quiet();
  let credits = 0;
  const drops = [];
  let wrecks = 0;
  for (let i = 0; i < n; i++) {
    s.things = s.things.filter((t) => t.kind !== 'salvage' && t.kind !== 'wreck');
    const v = makeVessel(s, kind, s.ship.x + 2000, s.ship.y, side);
    const before = purse(s);
    rewardKill(s, v);
    credits += purse(s) - before;
    drops.push(thingsOf(s, 'salvage').map((c) => c.value));
    wrecks += thingsOf(s, 'wreck').length;
  }
  return { s, credits: credits / n, drops, wrecks };
}
const within = (values, lo, hi) => values.flat().every((v) => v >= lo && v <= hi);

test('R-1311 a Fighter gives 18 credits and a 35 percent chance of a piece of salvage worth 10 to 25', () => {
  const k = kills('fighter', PIRATE, 600);
  assert.equal(k.credits, 18);
  assert.equal(kills('gunboat', PIRATE, 1).credits, 55, 'and a Gunboat 55');
  assert.ok(k.drops.every((d) => d.length <= 1));
  const share = k.drops.filter((d) => d.length === 1).length / k.drops.length;
  assert.ok(Math.abs(share - 0.35) < 0.06, `${share}`);
  assert.ok(within(k.drops, 10, 25));
});

test('R-863 a faction Fighter or Gunboat leaves the same salvage as a pirate one, but no reward', () => {
  for (const kind of ['fighter', 'gunboat']) {
    const k = kills(kind, 'charter', 300);
    assert.equal(k.credits, 0, `${kind}: no credits`);
    const c = SHIPS[kind].salvage;
    if (c.count) assert.ok(k.drops.every((d) => d.length === c.count));
    else assert.ok(k.drops.some((d) => d.length === 1));
    assert.ok(within(k.drops, c.value[0], c.value[1]));
  }
});

test('R-865 the Cruiser gives 500 credits and six pieces of salvage worth 20 to 80, but no wreck', () => {
  const k = kills('cruiser', PIRATE, 20);
  assert.equal(k.credits, 500);
  assert.ok(k.drops.every((d) => d.length === 6));
  assert.ok(within(k.drops, 20, 80));
  assert.equal(k.wrecks, 0);
});

test('R-869 a pod gives 60 to 140 credits and a 50 percent chance of 25 fuel', () => {
  let fuelled = 0;
  const n = 300;
  for (let i = 0; i < n; i++) {
    const s = createState(i + 1);
    s.ship.fuel = 0;
    const before = purse(s);
    lootPod(s, createPod(s, 0, 0));
    const got = purse(s) - before;
    assert.ok(got >= 60 && got <= 140, `${got}`);
    assert.ok(s.ship.fuel === 0 || s.ship.fuel === 25);
    if (s.ship.fuel === 25) fuelled++;
  }
  assert.ok(Math.abs(fuelled / n - 0.5) < 0.1, `${fuelled / n}`);
});

test('R-870 guards and turrets inside leave nothing behind', () => {
  const { s, it } = boarded('captain', true);
  assert.ok(it.guards.length > 0);
  const loot = it.loot.length;
  const before = purse(s);
  for (const e of [...it.guards, ...it.turrets]) e.hp = 0;
  clearFallen(s, it);
  assert.equal(it.guards.length, 0);
  assert.equal(it.loot.length, loot);
  assert.equal(purse(s), before);
});

test('R-906 R-907 the game is won when the Cruiser is destroyed, and the ship flies on after it', () => {
  const s = quiet();
  const cruiser = makeVessel(s, 'cruiser', s.ship.x + 2000, s.ship.y);
  s.vessels.push(cruiser);
  hurtVessel(s, cruiser, 1e6);
  assert.equal(s.won, true);
  assert.ok(s.events.some((e) => e.type === 'won'));
  s.ship.shieldOn = false;
  const { x, y } = s.ship;
  run(s, { captain: { throttle: 1 } }, 3);
  assert.equal(s.over, false);
  assert.ok(Math.hypot(s.ship.x - x, s.ship.y - y) > 20, 'the ship still answers');
});

test('R-909 a distress call answered gives 100 credits at a friendly station, 40 percent off for three minutes at a neutral one', () => {
  const answer = (standing, hit) => {
    const s = yards();
    s.standing.charter = standing;
    step(s, {}, DT);
    const st = stationNamed(s, 'CHARTER TEST DOCK');
    s.raid = { id: 777, station: st.id, timer: B.RAID_TIME, helped: false };
    const raider = makeVessel(s, 'fighter', st.x + 400, st.y);
    raider.raid = 777;
    s.vessels.push(raider);
    if (hit) hurtVessel(s, raider, 1);
    s.vessels = [];
    const before = purse(s);
    step(s, {}, DT);
    return { s, st, got: purse(s) - before };
  };
  const friendly = answer(60, true);
  assert.equal(friendly.st.align, 'friendly');
  assert.equal(friendly.got, 100);
  const neutral = answer(0, true);
  assert.equal(neutral.got, 0);
  assert.equal(neutral.st.favor, 180, 'three minutes of favour');
  assert.equal(priceFactor(neutral.s, neutral.st), 0.6, '40 percent off');
  dockAt(neutral.s, neutral.st);
  assert.equal(priceOf(neutral.s.ship, 'tscan', priceFactor(neutral.s, neutral.st)), 84, 'on upgrades too');
  const idle = answer(60, false);
  assert.equal(idle.got, 0, 'nothing for a crew that did not fight');
  assert.ok(!(idle.st.favor > 0));
});

// ---------- the screen, faked ----------
// A canvas that takes every call, and a font that notes what is written where.
const fakeCtx = () =>
  new Proxy(
    {},
    {
      get: (t, k) => (k in t ? t[k] : k === 'measureText' ? () => ({ width: 5 }) : () => {}),
      set: (t, k, v) => ((t[k] = v), true),
    },
  );
const fakeFont = () => {
  const said = [];
  return { said, width: (t) => String(t).length * 5, draw: (ctx, text, x, y) => said.push({ text, x, y }) };
};
// Keys with these codes held and just pressed, and a mouse that has not moved.
const fakeKeys = (codes = [], more = {}) => ({
  hit: (...c) => c.some((x) => codes.includes(x)),
  down: (...c) => c.some((x) => codes.includes(x)),
  take: () => {},
  pressed: new Set(codes),
  virtual: new Set(),
  mouse: { x: 320, y: 180, down: false, clicked: false, rightClicked: false, wheel: 0, ...(more.mouse || {}) },
  pad: { used: false, lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0, ...(more.pad || {}) },
  touch: !!more.touch,
});
function fakeGame(state, codes = [], more = {}) {
  const keys = fakeKeys(codes, more);
  const view = createView(keys);
  view.started = more.started ?? true;
  const font = fakeFont();
  const calls = [];
  const game = {
    state,
    keys,
    view,
    font,
    calls,
    saves: {},
    storage: more.storage === undefined ? new Map() : more.storage,
    assets: { font },
    actions: new Proxy(
      {},
      {
        get:
          (t, name) =>
          (...args) =>
            calls.push([name, ...args]),
      },
    ),
  };
  game.me = state.players[0];
  return game;
}
// Something that keeps saves the way the browser does.
const fakeStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

// ---------- playing alone, pausing, hardcore ----------
test('R-945 R-946 the game can be played alone, and the one who plays alone starts as Captain', () => {
  const s = quiet();
  assert.equal(s.players.length, 1);
  assert.equal(s.players[0].post, 'captain');
  assert.deepEqual(rolesOf(s, s.players[0].id), ['captain', 'gunner', 'engineer'], 'alone, every role is theirs');
  s.ship.shieldOn = false;
  const { x, y } = s.ship;
  run(s, { captain: { throttle: 1 } }, 3);
  assert.ok(Math.hypot(s.ship.x - x, s.ship.y - y) > 20);
});

test('R-948 the pause freezes the world for every player', () => {
  const s = quiet();
  s.vessels.push(makeVessel(s, 'fighter', s.ship.x + 600, s.ship.y));
  step(s, { system: { pause: true, by: 'PLAYER 1' } }, DT);
  assert.equal(s.paused, true);
  const was = JSON.stringify({ t: s.time, v: s.vessels.map((v) => [v.x, v.y]), ship: [s.ship.x, s.ship.y] });
  run(s, { captain: { throttle: 1 } }, 2);
  assert.equal(JSON.stringify({ t: s.time, v: s.vessels.map((v) => [v.x, v.y]), ship: [s.ship.x, s.ship.y] }), was);
  step(s, { system: { pause: true } }, DT);
  assert.equal(s.paused, false);
  run(s, {}, 1);
  assert.ok(s.time > 0);
});

test('R-949 R-951 hardcore has one life: when the ship is lost, the saves of the run are taken away', () => {
  const store = fakeStorage();
  const hard = createState(5, { hardcore: true });
  const plain = createState(6);
  assert.ok(writeSlot(store, AUTO, hard, 1));
  assert.ok(writeSlot(store, '1', plain, 2));
  clearRun(store, hard.seed);
  assert.equal(readSlot(store, AUTO), null, 'nothing of the hardcore run is left to go back to');
  assert.ok(readSlot(store, '1'), 'an ordinary game keeps its saves');
});

test('R-950 in hardcore the game only saves itself, and nothing can be loaded or exported during a run', () => {
  const rows = (state) => {
    const g = fakeGame(state, [], { storage: fakeStorage() });
    openPage(g, 'main');
    return Object.fromEntries(menuRows(g).map((r) => [r.id, r]));
  };
  const hard = rows(createState(1, { hardcore: true }));
  for (const id of ['save', 'load', 'export']) assert.equal(hard[id].off, true, id);
  const plain = rows(createState(1));
  for (const id of ['save', 'load', 'export']) assert.ok(!plain[id].off, id);
  // It saves itself when the ship docks.
  const s = createState(1, { hardcore: true });
  const g = fakeGame(s);
  s.events = [{ type: 'dock' }];
  readEvents(g);
  assert.deepEqual(g.calls, [['autosave']]);
});

test('R-952 anyone can work the mainframe, so that a player alone is never locked out', () => {
  const it = { hacked: [false, false, false], hack: null, breaker: { out: true } };
  for (const role of ['captain', 'gunner', 'engineer']) {
    assert.equal(hackBlocked(it, { role }, 0), null, `${role} reads the plan`);
    assert.equal(hackBlocked(it, { role }, 2), null, `${role} takes the station`);
  }
});

// ---------- saves ----------
test('R-1051 a game can be saved and loaded again', () => {
  const store = fakeStorage();
  const s = quiet();
  run(s, { captain: { throttle: 1 } }, 1);
  assert.ok(writeSlot(store, '2', s, 1000));
  const back = readSlot(store, '2');
  assert.ok(back);
  assert.equal(back.state.ship.x, s.ship.x);
  assert.equal(back.state.time, s.time);
});

test('R-1052 R-1065 a save from before the shape of the game state last changed is refused', () => {
  const s = quiet();
  const text = JSON.stringify(packSave(s, 1));
  assert.ok(parseSave(text).save);
  const old = JSON.stringify({ ...packSave(s, 1), version: SAVE_VERSION - 1 });
  assert.equal(parseSave(old).error, 'THAT SAVE IS FROM ANOTHER VERSION OF THE GAME');
});

test('R-1063 there is a save made at every docking, and five saves of the players own', () => {
  assert.deepEqual(MANUAL, ['1', '2', '3', '4', '5']);
  assert.deepEqual(SLOTS, [AUTO, ...MANUAL]);
  const store = fakeStorage();
  const s = quiet();
  assert.equal(writeSlot(store, '6', s, 1), false, 'there is no sixth');
  const g = fakeGame(s);
  s.events = [{ type: 'dock' }];
  readEvents(g);
  assert.deepEqual(g.calls, [['autosave']], 'docking saves the game');
});

// ---------- test mode ----------
test('R-1040 the game is called Critical ST8', () => {
  assert.match(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), /<title>Critical ST8<\/title>/);
  assert.equal(packSave(quiet(), 1).game, 'critical-st8');
});

test('R-1041 T on the title screen starts test mode', () => {
  const g = fakeGame(createState(1), ['KeyT'], { started: false });
  openPage(g, 'title');
  menuInput(g);
  assert.deepEqual(g.calls, [['newGame', { test: true }]]);
});

test('R-1042 test mode gives every upgrade, all gear, every star chart and 5000 credits', () => {
  const s = createState(1, { test: true });
  for (const id of Object.keys(CATALOG)) assert.equal(s.ship.mods[id], levelsOf(id), id);
  assert.deepEqual([...s.charts].sort(), s.sectors.map((x) => x.id).sort());
  assert.deepEqual(Object.values(s.purses), [5000, 5000, 5000]);
});

test('R-1043 test mode gathers a station of every side, a wreck of every hull and two cargo pods near the start', () => {
  const s = createState(1, { test: true });
  const near = (t) => Math.hypot(t.x - s.ship.x, t.y - s.ship.y) < 1500;
  const sides = thingsOf(s, 'station')
    .filter(near)
    .map((st) => (st.side.startsWith('free') ? 'free' : st.side));
  assert.deepEqual(sides.sort(), ['charter', 'crew', 'drifters', 'free', 'pirate', 'wardens']);
  assert.deepEqual(
    thingsOf(s, 'wreck')
      .filter(near)
      .map((w) => w.hull)
      .sort(),
    Object.keys(HULLS).sort(),
  );
  assert.equal(thingsOf(s, 'pod').filter(near).length, 2);
});

test('R-1044 in test mode the pirate station stands further out, out of reach of its guns', () => {
  const s = createState(1, { test: true });
  const pirate = thingsOf(s, 'station').find((st) => st.side === PIRATE);
  const others = thingsOf(s, 'station').filter((st) => st !== pirate);
  const far = (st) => Math.hypot(st.x - s.ship.x, st.y - s.ship.y);
  assert.ok(others.every((st) => far(st) < far(pirate)));
  assert.ok(far(pirate) - 200 > B.STATION_RANGE, 'none of its guns reaches the start');
  s.spawn.timer = 1e9;
  run(s, {}, 4);
  assert.equal(s.ship.hull, hullMax(s.ship), 'and nothing hits the ship there');
});

test('R-1045 the gathering at the start is only in test mode, never in an ordinary game', () => {
  for (const seed of [1, 2, 3]) {
    const names = thingsOf(createState(seed), 'station').map((st) => st.name);
    assert.ok(!names.some((n) => / TEST |BRAMBLE YARD/.test(n)), names.join());
  }
  assert.ok(thingsOf(createState(1, { test: true }), 'station').some((st) => st.name === 'BRAMBLE YARD'));
});

test('R-1046 in test mode everything is on the map from the start', () => {
  const s = createState(1, { test: true });
  const known = new Set(s.known.map((k) => k.id));
  for (const t of s.things.filter((x) => ['station', 'wreck', 'pod'].includes(x.kind)))
    assert.ok(known.has(t.id), `${t.kind} ${t.name || t.id}`);
});

test('R-1047 R-1050 in test mode no pirates or raids come by themselves, but faction traffic does', () => {
  const s = createState(1, { test: true });
  s.spawn.timer = 0;
  s.raidTimer = 0;
  s.traffic.timer = 0;
  let traffic = 0;
  run(
    s,
    (x) => {
      traffic = Math.max(traffic, x.vessels.filter((v) => ['charter', 'wardens', 'drifters'].includes(v.side)).length);
      return {};
    },
    200,
    0.25,
  );
  assert.equal(s.vessels.filter((v) => v.side === PIRATE).length, 0);
  assert.equal(s.raid, null);
  assert.equal(s.siege, null);
  assert.ok(traffic > 0, 'faction ships came and went');
});

test('R-1048 in test mode 7 calls three Fighters, 8 a Gunboat and a Fighter, 9 a raid and 0 takes all pirates away', () => {
  const s = createState(1, { test: true });
  const keyed = (code) => {
    const g = fakeGame(s, [code]);
    g.actions = { summon: (what) => summon(s, what) };
    viewKeys(g, 'captain');
  };
  const pirates = (kind) => s.vessels.filter((v) => v.side === PIRATE && (!kind || v.kind === kind)).length;
  keyed('Digit7');
  assert.equal(pirates('fighter'), 3);
  keyed('Digit8');
  assert.equal(pirates('gunboat'), 1);
  assert.equal(pirates('fighter'), 4);
  keyed('Digit9');
  assert.ok(s.raid, 'a station is raided');
  keyed('Digit0');
  assert.equal(pirates(), 0);
  // An ordinary game calls in nothing.
  const t = quiet();
  const g = fakeGame(t, ['Digit7']);
  g.actions = { summon: (what) => summon(t, what) };
  viewKeys(g, 'captain');
  assert.equal(t.vessels.length, 0);
});

test('R-1049 the TEST page of the menu calls in pirates, the Cruiser and faction traffic', () => {
  const s = createState(1, { test: true });
  const g = fakeGame(s);
  openPage(g, 'testing');
  const rows = menuRows(g);
  g.actions = { summon: (what) => summon(s, what) };
  for (const id of ['fighters', 'gunboat', 'raid', 'cruiser', 'traffic']) rows.find((r) => r.id === id).run();
  assert.ok(s.vessels.some((v) => v.kind === 'cruiser'));
  assert.ok(s.vessels.filter((v) => v.side === PIRATE && v.kind === 'fighter').length >= 4);
  assert.equal(s.traffic.timer, 0, 'traffic is on its way');
  run(s, {}, 0.2);
  assert.ok(s.vessels.some((v) => ['charter', 'wardens', 'drifters'].includes(v.side)));
  // The page is only in a test game.
  const main = (state) => {
    const m = fakeGame(state);
    openPage(m, 'main');
    return menuRows(m).some((r) => r.id === 'testing');
  };
  assert.equal(main(s), true);
  assert.equal(main(quiet()), false);
});

test('R-1237 the play-test list has a link and a question for each thing, and 6 calls an attack on the own base in test mode', () => {
  readFileSync(new URL('../playtest.html', import.meta.url), 'utf8');
  assert.ok(ITEMS.length > 0);
  for (const item of ITEMS) {
    assert.ok(item.id && item.links.length && item.ask, item.title);
  }
  const s = createState(1, { test: true });
  const g = fakeGame(s, ['Digit6']);
  g.actions = { summon: (what) => summon(s, what) };
  viewKeys(g, 'captain');
  assert.ok(s.siege, 'pirates attack the base of the crew');
});

test('R-1053 every class of ship that leaves a wreck has a wreck shape of its own', () => {
  const classes = Object.keys(SHIPS).filter((k) => SHIPS[k].leavesWreck);
  assert.deepEqual(classes.sort(), ['freighter', 'gunboat']);
  for (const kind of classes) {
    assert.equal(HULLS[kind].ship, kind);
    const s = quiet();
    let wreck = null;
    for (let i = 0; i < 50 && !wreck; i++) {
      s.things = s.things.filter((t) => t.kind !== 'wreck');
      rewardKill(s, makeVessel(s, kind, s.ship.x + 2000, s.ship.y, 'charter'));
      wreck = thingsOf(s, 'wreck')[0];
    }
    assert.equal(wreck.hull, kind);
  }
});

test('R-1057 the test gathering lies well away from the star, in a system of the largest size', () => {
  const s = createState(1, { test: true });
  assert.equal(currentSector(s).radius, Math.max(...B.SYSTEM_R));
  assert.ok(Math.hypot(TEST_START.x, TEST_START.y) > B.STAR_BURN * 2);
  for (const t of s.things.filter((x) => x.kind !== 'rock'))
    assert.ok(Math.hypot(t.x, t.y) > B.STAR_BURN, `${t.kind} is out of the heat`);
});

test('R-1061 a wreck of lower risk is more often a small hull', () => {
  const small = (risk) => {
    const s = createState(1);
    let n = 0;
    for (let i = 0; i < 300; i++) if (createWreck(s, 0, 0, risk).hull === 'gunboat') n++;
    return n / 300;
  };
  assert.ok(small(1) > small(2), `${small(1)} ${small(2)}`);
  assert.ok(small(2) > small(3));
});

test('R-1066 the crew never gets stuck: with no money and no fuel the rocks still give a jump', () => {
  const s = quiet();
  s.ship.fuel = 0;
  fillPurses(s, 0);
  const st = dockAt(
    s,
    thingsOf(s, 'station').find((x) => x.sanctuary),
  );
  step(s, { shop: [{ action: 'refuel' }] }, DT);
  assert.equal(s.ship.fuel, 0, 'fuel cannot be bought');
  s.ship.docked = null;
  assert.ok(st);
  s.ship.ore = Math.ceil(jumpFuel(s.ship) / B.ORE_FUEL);
  run(s, {}, 30);
  assert.ok(s.ship.fuel >= jumpFuel(s.ship), 'ore from the rocks became enough fuel');
  assert.ok(fuelMax(s.ship) >= jumpFuel(s.ship));
});

// ---------- messages and what the posts see ----------
test('R-1266 every message is kept, the last 40, and shown under SHIPS MESSAGES in the log on L', () => {
  const s = quiet();
  const g = fakeGame(s);
  for (let i = 0; i < 45; i++) toast(g.view, s, `MESSAGE ${i}`);
  assert.equal(g.view.messages.length, 40);
  assert.equal(g.view.messages[0].text, 'MESSAGE 5');
  assert.equal(g.view.messages[39].text, 'MESSAGE 44');
  const l = fakeGame(s, ['KeyL']);
  l.view.messages = g.view.messages;
  viewKeys(l, 'captain');
  assert.equal(l.view.log, true, 'L opens the log');
  drawStoryLog(fakeCtx(), l.font, s, l.view);
  const said = l.font.said.map((x) => x.text);
  assert.ok(said.includes("SHIP'S MESSAGES"));
  assert.ok(said.some((t) => String(t).includes('MESSAGE 44')));
});

test('R-1267 the Gunner sees how many Darts are whole and when the next is built, and is told when one is ready', () => {
  const s = quiet();
  s.ship.mods.bay = s.ship.owned.bay = 3;
  s.ship.dartStock = 2;
  s.ship.dartRegen = 10;
  s.players[0].post = 'gunner';
  const g = fakeGame(s);
  drawHud(fakeCtx(), s, g.view, g.assets, null);
  assert.ok(g.font.said.some((x) => /DARTS {2}2 OF 3 .*NEXT IN 30 S/.test(x.text)));
  run(s, {}, 31);
  assert.equal(s.ship.dartStock, 3);
  // The event of the last step is told to the Gunner, and not to the others.
  s.events = [{ type: 'dartBuilt', ready: 3, of: 3 }];
  readEvents(g);
  assert.ok(g.view.toasts.some((t) => t.text.includes('ALL DARTS READY')));
  s.players[0].post = 'captain';
  const c = fakeGame(s);
  readEvents(c);
  assert.equal(c.view.toasts.length, 0);
});

test('R-815 R-822 a post the ship’s computer runs says AUTO on its tab, and whoever takes the post has it at once', () => {
  const s = createState(1, { computer: { gunner: true } });
  hush(s);
  stepPlayers(s, { 0: { take: 'gunner' } }, DT);
  stepPlayers(s, { 0: { auto: true } }, DT);
  stepPlayers(s, { 0: { take: 'captain' } }, DT);
  const me = s.players[0];
  assert.deepEqual(tabText(s, 'gunner', me), { who: 'AUTO', auto: true });
  assert.equal(tabText(s, 'engineer', me).auto, false);
  stepPlayers(s, { 0: { take: 'gunner' } }, DT);
  assert.equal(me.post, 'gunner');
  assert.equal(computerRuns(s, 'gunner'), false, 'the computer let go at once');
  assert.equal(tabText(s, 'gunner', me).who, '');
});

// ---------- the gamepad ----------
// The browser's window and gamepad, made up for one test, and put back after it.
function withPad(fn) {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const gp = {
    connected: true,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: { getGamepads: () => [gp] },
    configurable: true,
    writable: true,
  });
  globalThis.window = { addEventListener: () => {} };
  try {
    const input = createInput({ addEventListener: () => {}, getBoundingClientRect: () => ({}) });
    return fn(input, gp);
  } finally {
    delete globalThis.window;
    if (had) Object.defineProperty(globalThis, 'navigator', had);
    else delete globalThis.navigator;
  }
}
const PAD = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'BACK', 'START', 'L3', 'R3', 'UP', 'DOWN', 'LEFT', 'RIGHT'];
const press = (gp, name) => (gp.buttons[PAD.indexOf(name)] = { pressed: true, value: 1 });
// What a player on a post asks for with the gamepad as it is now.
function padInput(post, pad) {
  const s = quiet();
  s.players[0].post = post;
  return { s, out: playerInput(fakeGame(s, [], { pad: { used: true, ...pad } })) };
}

test('R-984 on the gamepad the left stick flies the ship or moves the pointer, and the right stick aims', () => {
  assert.ok(Math.abs(padInput('captain', { lx: 0.8 }).out.captain.turn - 0.8) < 1e-9, 'the left stick turns');
  const { s, out } = padInput('gunner', { rx: 1, ry: 0 });
  assert.ok(out.gunner.aim.x > s.ship.x + 100, 'the right stick points the guns to the right');
  withPad((input, gp) => {
    gp.axes = [1, 0, 0, 0];
    const x = input.mouse.x;
    input.pollPad('engineer', true, 0.1);
    assert.ok(input.mouse.x > x, 'on a screen worked with clicks it moves the pointer');
  });
});

test('R-985 on the gamepad the triggers give throttle and fire', () => {
  assert.equal(padInput('captain', { rt: 1 }).out.captain.throttle, 1);
  assert.equal(padInput('captain', { lt: 1 }).out.captain.throttle, -1, 'the left one brakes');
  assert.equal(padInput('gunner', { rt: 1 }).out.gunner.fire, true);
  assert.equal(padInput('gunner', { rt: 0 }).out.gunner.fire, false);
});

test('R-986 on the gamepad RB and LB change post', () => {
  for (const [button, want] of [
    ['RB', 'gunner'],
    ['LB', 'engineer'],
  ]) {
    withPad((input, gp) => {
      press(gp, button);
      input.pollPad('captain', false, 0.016);
      const s = quiet();
      const g = fakeGame(s);
      g.keys = input;
      g.view = createView(input);
      g.view.started = true;
      assert.equal(playerInput(g).take, want, button);
    });
  }
});

test('R-987 on the gamepad START pauses and BACK opens the map', () => {
  withPad((input, gp) => {
    press(gp, 'START');
    press(gp, 'BACK');
    input.pollPad('captain', false, 0.016);
    assert.ok(input.hit('KeyP'), 'START is the pause key');
    const s = quiet();
    const g = fakeGame(s);
    g.keys = input;
    g.view = createView(input);
    g.view.started = true;
    assert.equal(playerInput(g).pause, true);
    viewKeys(g, 'captain');
    assert.equal(g.view.panel, 'map');
  });
});

test('R-1002 the gamepad has buttons for marking, the overcharge, the Captain’s course and the boarding radar', () => {
  assert.ok(padButtonFor('captain', 'KeyT'), 'the Captain marks');
  assert.ok(padButtonFor('gunner', 'KeyT'), 'the Gunner marks');
  for (const post of ['captain', 'gunner', 'engineer']) assert.ok(padButtonFor(post, 'KeyZ'), `${post} overcharges`);
  assert.ok(padButtonFor('captain', 'KeyC'), 'the course');
  assert.ok(padButtonFor('captain', 'KeyB'), 'the boarding radar');
  assert.ok(padButtonFor('radar', 'KeyB'), 'and back from it');
});

// ---------- the mouse inside ----------
function awayGame(codes = [], mouse = {}) {
  const b = boarded();
  const g = fakeGame(b.s, codes, { mouse });
  return { ...b, g };
}

test('R-1271 the mouse wheel swaps rifle and tranq gun for a boarder, and changes the power of a system for the Engineer', () => {
  const { s, av, g } = awayGame([], { wheel: 1 });
  const out = playerInput(g);
  assert.equal(out.away.swap, true);
  s.ship.mods[gearId('tranq', 'captain')] = 1;
  gearUp(s, av);
  step(s, { away: { 0: out.away } }, 1 / 60);
  assert.equal(av.weapon, 'tranq');
  const e = quiet();
  e.players[0].post = 'engineer';
  const up = playerInput(fakeGame(e, [], { mouse: { wheel: -1 } })).engineer.power;
  const down = playerInput(fakeGame(e, [], { mouse: { wheel: 1 } })).engineer.power;
  assert.equal(up.length, 1);
  assert.equal(up[0].delta, 1, 'up gives more');
  assert.equal(down[0].delta, -1, 'down less');
  assert.equal(up[0].sys, down[0].sys);
});

test('R-1279 with the mouse still a while, a boarder looks the way they walk, and keeps looking there when they stop', () => {
  const walking = awayGame(['KeyD']);
  const aim = playerInput(walking.g).away.aim;
  assert.ok(aim.x > walking.av.x && Math.abs(aim.y - walking.av.y) < 1e-9, 'to the right, where they walk');
  step(walking.s, { away: { 0: { mx: 1, my: 0, aim } } }, 1 / 60);
  const heading = walking.av.heading;
  const still = playerInput(fakeGame(walking.s, [])).away;
  assert.equal(still.aim, null, 'standing still, nothing turns them');
  step(walking.s, { away: { 0: still } }, 1 / 60);
  assert.equal(walking.av.heading, heading);
  // A mouse that was moved just now is followed instead.
  const moved = fakeGame(walking.s, ['KeyD'], { mouse: { movedAt: performance.now(), x: 10, y: 10 } });
  assert.ok(playerInput(moved).away.aim.x < walking.av.x);
});

// ---------- the action buttons ----------
const docked = (post = 'captain') => {
  const s = yards();
  dockAt(s, stationNamed(s, 'FREE TEST POST'));
  s.players[0].post = post;
  return s;
};

test('R-979 a button comes up when there is something to do, with its key, and can be tapped on a touch screen', () => {
  const free = quiet();
  free.ship.x += 5000;
  assert.deepEqual(actionsOf(fakeGame(free), 'captain'), [], 'nothing to do, no button');
  const s = docked();
  const acts = actionsOf(fakeGame(s), 'captain');
  assert.ok(acts.length > 0);
  for (const a of acts) assert.match(a.code, /^Key/);
  const touch = actionButtons(fakeGame(s, [], { touch: true }), 'captain');
  assert.equal(touch.length, acts.length, 'each is a button to tap too');
});

test('R-981 with the keyboard a button shows its key in a box and then the word, with a gamepad the pad button', () => {
  const s = docked();
  const keys = fakeGame(s);
  drawActions(fakeCtx(), keys, 'captain', 'captain');
  // The key or button drawn just before each word.
  const before = (g, word) => {
    const said = g.font.said.map((x) => x.text);
    return said[said.indexOf(word) - 1];
  };
  assert.equal(before(keys, 'GO ABOARD'), 'E');
  assert.equal(before(keys, 'UNDOCK'), 'Q');
  const pad = fakeGame(s, [], { pad: { used: true } });
  drawActions(fakeCtx(), pad, 'captain', 'captain');
  assert.equal(before(pad, 'GO ABOARD'), padButtonFor('captain', 'KeyE'));
  assert.equal(before(pad, 'UNDOCK'), padButtonFor('captain', 'KeyQ'));
  assert.notEqual(padButtonFor('captain', 'KeyQ'), 'Q');
});

test('R-982 on a touch screen a button is round, with a symbol and the word under it', () => {
  const s = docked();
  const g = fakeGame(s, [], { touch: true });
  const bs = actionButtons(g, 'captain');
  for (const b of bs) assert.equal(b.w, b.h, 'as wide as high, drawn as a disc');
  drawActions(fakeCtx(), g, 'captain', 'captain');
  for (const b of bs) {
    const word = g.font.said.find((x) => x.text === b.action.short);
    assert.ok(word && word.y > b.y + b.h, `${b.action.short} under its button`);
  }
});

test('R-983 the buttons always have text', () => {
  const scenes = [docked('captain'), docked('gunner'), docked('engineer')];
  const t = createState(1, { test: true });
  dockAt(
    t,
    thingsOf(t, 'station').find((st) => st.side === PIRATE),
  );
  scenes.push(t);
  for (const s of scenes)
    for (const a of actionsOf(fakeGame(s), s.players[0].post)) assert.ok(a.label && a.short, a.name);
  const { g } = awayGame();
  for (const a of actionsOf(g, 'away')) assert.ok(a.label && a.short, a.name);
});

// Docked at the pirate station of the test game, whose lock takes a code.
function atCodeLock() {
  const s = createState(1, { test: true });
  dockAt(
    s,
    thingsOf(s, 'station').find((st) => st.side === PIRATE),
  );
  return s;
}

test('R-989 R-998 beside a button are the three posts, marked for who can do it and who does it best', () => {
  const g = fakeGame(atCodeLock());
  const lock = actionsOf(g, 'captain').find((a) => a.name === 'lock');
  assert.deepEqual(lock.who, { captain: 'can', gunner: 'can', engineer: 'best' });
  drawActions(fakeCtx(), g, 'captain', 'captain');
  const said = g.font.said.map((x) => x.text);
  for (const letter of ['C', 'G', 'E']) assert.ok(said.includes(letter), letter);
  const onlyCaptain = actionsOf(g, 'captain').find((a) => a.name === 'undock');
  assert.equal(onlyCaptain.who.gunner, 'no');
});

test('R-999 beside the mark of the post that is best at it stands what it gains: QUIET, FASTER or FINDS THE CODE', () => {
  const g = fakeGame(atCodeLock());
  drawActions(fakeCtx(), g, 'captain', 'captain');
  assert.ok(g.font.said.some((x) => x.text === 'FINDS THE CODE'));
  const { it, av, g: away } = awayGame();
  const door = it.rooms[it.vault].door;
  Object.assign(av, { x: door.x, y: door.y });
  assert.equal(actionsOf(away, 'away').find((a) => a.name === 'cut').gain, 'QUIET');
  const base = insideHostile();
  Object.assign(base.av, { x: base.it.mainframe.x, y: base.it.mainframe.y });
  assert.equal(actionsOf(fakeGame(base.s), 'away').find((a) => a.name === 'mainframe').gain, 'FASTER');
});

test('R-990 R-998 a line that explains a button is shown the first three times it comes up', () => {
  const { it, av, g } = awayGame();
  const door = it.rooms[it.vault].door;
  const shownTip = (near) => {
    Object.assign(av, near ? { x: door.x, y: door.y } : { x: it.entry.x, y: it.entry.y });
    g.font.said.length = 0;
    drawActions(fakeCtx(), g, 'away', 'away');
    return g.font.said.some((x) => /ANYONE CAN CUT THE LOCK/.test(x.text));
  };
  const seen = [];
  for (let k = 0; k < 4; k++) {
    seen.push(shownTip(true));
    shownTip(false);
  }
  assert.deepEqual(seen, [true, true, true, false]);
});

// ---------- sound and music ----------
test('R-1029 the sound is made in the browser, with no sound files', () => {
  // What the game is made of: its code and its pictures. (The design prototypes under docs/ are not the game.)
  for (const dir of ['src', 'assets']) {
    const files = readdirSync(new URL(`../${dir}/`, import.meta.url), { recursive: true }).map(String);
    assert.deepEqual(
      files.filter((f) => /\.(mp3|wav|ogg|m4a|aac|flac|opus)$/i.test(f)),
      [],
      dir,
    );
    for (const f of files.filter((x) => x.endsWith('.js'))) {
      const text = readFileSync(new URL(`../${dir}/${f}`, import.meta.url), 'utf8');
      assert.doesNotMatch(text, /new Audio\(|decodeAudioData|\.(mp3|wav|ogg)\b['"]/, f);
    }
  }
  assert.doesNotMatch(readFileSync(new URL('../index.html', import.meta.url), 'utf8'), /<audio/);
  const audio = readFileSync(new URL('../src/audio.js', import.meta.url), 'utf8');
  assert.match(audio, /AudioContext/);
  assert.match(audio, /createOscillator/);
});

test('R-1030 N turns all sound off and on', () => {
  const was = isMuted();
  const g = fakeGame(quiet(), ['KeyN']);
  viewKeys(g, 'captain');
  assert.equal(isMuted(), !was);
  assert.ok(g.view.toasts.some((t) => /SOUND (ON|OFF)/.test(t.text)));
  viewKeys(g, 'captain');
  assert.equal(isMuted(), was);
});

test('R-1031 each player sets the level of effects and music apart, under SOUND in the menu', () => {
  const g = fakeGame(quiet());
  openPage(g, 'main');
  assert.ok(menuRows(g).some((r) => r.id === 'sound'));
  openPage(g, 'sound');
  const sliders = menuRows(g)
    .filter((r) => r.slider)
    .map((r) => r.slider);
  assert.deepEqual(sliders, ['effects', 'music']);
  const was = { effects: volumeOf('effects'), music: volumeOf('music') };
  setVolume('effects', 0.2);
  setVolume('music', 0.9);
  assert.equal(volumeOf('effects'), 0.2);
  assert.equal(volumeOf('music'), 0.9, 'the one does not move the other');
  setVolume('effects', was.effects);
  setVolume('music', was.music);
});

test('R-1032 the sound settings are kept in the browser', async () => {
  const store = fakeStorage();
  globalThis.localStorage = store;
  try {
    const first = await import('../src/audio.js?first');
    first.setVolume('music', 0.3);
    first.setVolume('effects', 0.5);
    first.toggleMute();
    const again = await import('../src/audio.js?again');
    assert.equal(again.volumeOf('music'), 0.3);
    assert.equal(again.volumeOf('effects'), 0.5);
    assert.equal(again.isMuted(), true);
  } finally {
    delete globalThis.localStorage;
  }
});

test('R-1236 the sound is tried at every key, key up, click and lifted finger, and the title asks for a key while it waits', () => {
  assert.equal(soundWaiting(), true, 'no sound has started in a test');
  const listeners = {};
  globalThis.window = { addEventListener: (type, fn) => (listeners[type] ||= []).push(fn) };
  try {
    const input = createInput({ addEventListener: () => {}, getBoundingClientRect: () => ({}) });
    let tries = 0;
    input.onGesture = () => tries++;
    for (const type of ['keydown', 'keyup', 'click', 'touchend', 'pointerup']) {
      const before = tries;
      for (const fn of listeners[type] || []) fn({ code: 'KeyA', preventDefault: () => {}, button: 0 });
      assert.equal(tries, before + 1, type);
    }
  } finally {
    delete globalThis.window;
  }
  const g = fakeGame(createState(1), [], { started: false });
  g.ctx = fakeCtx();
  openPage(g, 'title');
  SCREENS.title.draw(g, 0);
  assert.ok(g.font.said.some((x) => x.text === 'PRESS ANY KEY FOR SOUND'));
});

test('R-1033 the music last chosen holds until another choice: set A', () => {
  assert.equal(SET, 'A');
  assert.ok(SETS[SET]);
});

test('R-1035 on a station the music is calm, sneaking in lockdown, and the alarm when the alarm goes', () => {
  const music = (s) => wanted({ scene: sceneOf(s, 0), alarm: foundOutFor(s, 0) });
  const t = docked();
  step(t, { system: { board: [0] } }, 1 / 60);
  assert.equal(t.players[0].inside !== null, true);
  assert.equal(music(t), 'station');
  const { s, it } = insideHostile();
  assert.equal(it.mood, 'lockdown');
  assert.equal(music(s), 'boarding');
  it.mood = 'alarm';
  assert.equal(music(s), 'alarm');
});

test('R-1036 R-1038 the boarding music sneaks, also in a wreck, and turns to the alarm once a guard is after someone', () => {
  const music = (s) => wanted({ scene: sceneOf(s, 0), alarm: foundOutFor(s, 0) });
  const { s, it } = boarded('captain', true);
  assert.equal(music(s), 'boarding');
  it.guards[0].mode = 'alert';
  assert.equal(music(s), 'alarm');
});

test('R-1037 the music is made in code and has a piece for the title, space, a warning, an attack, boarding and stations', () => {
  for (const piece of ['title', 'space', 'warning', 'combat', 'boarding', 'station'])
    assert.ok(SETS[SET].pieces[piece], piece);
  const s = quiet();
  assert.equal(sceneOf(s, 0, false), 'title');
  assert.equal(sceneOf(s, 0), 'space');
  s.vessels.push(makeVessel(s, 'fighter', s.ship.x + 100, s.ship.y));
  assert.equal(sceneOf(s, 0), 'combat');
  assert.equal(sceneOf(docked(), 0), 'station');
});

test('R-1039 a warning is sounded once when a part of the ship turns critical', () => {
  const s = quiet();
  s.ship.shieldOn = false;
  s.ship.hull = 1e6;
  let critical = 0;
  for (let i = 0; i < 200; i++) {
    s.events = [];
    damageShip(s, 5);
    critical += s.events.filter((e) => e.type === 'partCritical').length;
  }
  assert.equal(critical, s.ship.nodes.filter((n) => n.hp < 30).length, 'once for each part');
  assert.ok(critical > 0);
  const audio = readFileSync(new URL('../src/audio.js', import.meta.url), 'utf8');
  assert.match(audio, /partCritical: \[/, 'and it has a sound');
});

// ---------- how things are drawn ----------
test('R-992 R-1000 space is drawn at a fixed three quarters, so a third more is seen each way', () => {
  assert.equal(ZOOM, 0.75);
  const s = quiet();
  s.players[0].post = 'gunner';
  const g = fakeGame(s, [], { mouse: { x: VIEW_W, y: VIEW_H / 2 } });
  g.view.cam = { x: 0, y: 0 };
  const aim = playerInput(g).gunner.aim;
  assert.ok(Math.abs(aim.x - (VIEW_W / 2) * (4 / 3)) < 1e-6, 'the edge of the screen is a third further out');
});

test('R-993 the screen inside shows 40 by 22 tiles', () => {
  assert.equal(VIEW_W / TILE, 40);
  assert.equal(Math.floor(VIEW_H / TILE), 22);
  // The view follows a boarder tile for tile, at the size of the tiles.
  const { it } = insideHostile();
  const a = insideOrigin(it, { x: it.mainframe.x, y: it.mainframe.y });
  const b = insideOrigin(it, { x: it.mainframe.x + TILE, y: it.mainframe.y });
  assert.equal(a.x - b.x, TILE);
});

test('R-995 O opens the menu, and the game goes on behind it', () => {
  const s = quiet();
  s.vessels.push(makeVessel(s, 'fighter', s.ship.x + 900, s.ship.y));
  const g = fakeGame(s, ['KeyO']);
  viewKeys(g, 'captain');
  assert.equal(g.view.panel, 'menu');
  assert.equal(g.view.menu.page, 'main');
  // While it is open the keys work the menu: the post keeps running as it was set.
  const keyed = fakeGame(s, ['KeyW', 'Space']);
  keyed.view.panel = 'menu';
  assert.deepEqual(playerInput(keyed), {});
  assert.equal(s.paused, false);
  const { x, y } = s.vessels[0];
  run(s, {}, 1);
  assert.ok(s.time > 0 && Math.hypot(s.vessels[0].x - x, s.vessels[0].y - y) > 1, 'the world moves on');
});
