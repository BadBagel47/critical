// The economy simulation (D-328): computer-driven crews play whole games of the real game, on maps of every size and
// with several ways of playing, and what they earn, spend, buy, lose and meet on the way is counted over time. It is
// the evidence for the rewrite of the economy proposal (EK1). docs/economy-sim.md says what it found.
//
//   node tools/econsim.mjs [--games N] [--size short|medium|long|all] [--styles trader,fighter,explorer]
//                          [--crew 3|2|2,3] [--minutes 90] [--workers 4] [--seed 1] [--dt 30] [--out file.json]
//                          [--start nose] [--trace]
//   node tools/econsim.mjs --tables results.json[,more.json]     the tables of docs/economy-sim.md
//
// --games is the number of games for each size, style and crew size. Every game is the same for the same seed, size, style and
// step (--dt, steps per second; the game itself runs 60, the simulation 30 by default to be quick enough).
//
// The crew is three bots, one on each post, who play through the players' own inputs (stepPlayers), as people do.
// They see what the map shows (state.known) and read the locks and the insides of places as a player reads them off
// the screen. Where a bot would have to be a person (how fast a lock is solved, how well a needle is stopped, how
// well a gun is aimed), it is given a human pace and human slips, from random numbers of its own so that the game's
// are left alone. What the bots do not do is listed in docs/economy-sim.md.
import { writeFileSync, readFileSync } from 'node:fs';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { createState } from '../src/sim/state.js';
import { stepPlayers } from '../src/sim/step.js';
import { addPlayer } from '../src/sim/players.js';
import { B, SHIP_GEOM } from '../src/sim/balance.js';
import { findThing, findDock, localPorts, thingsOf } from '../src/sim/things.js';
import { dockPort, nodeFactor, nodeStatus, powerAvailable, powerUsed } from '../src/sim/ship.js';
import {
  CATALOG,
  level,
  owned,
  stored,
  priceOf,
  blockedReason,
  kindOf,
  forBuyer,
  hullMax,
  fuelMax,
  jumpFuel,
  carryMax,
  installBlocked,
  levelsOf,
} from '../src/sim/upgrades.js';
import { servicePrices, isTrading, notSoldHere, priceFactor } from '../src/sim/stations.js';
import { listedAt, jobSpot } from '../src/sim/jobs.js';
import { CREW, PIRATE, enemies } from '../src/sim/sides.js';
import { hopsFrom } from '../src/sim/world.js';
import { viewOf } from '../src/sim/intel.js';
import { waysFrom, wayTo, los } from '../src/sim/floor.js';
import { awake, inStaff } from '../src/sim/guards.js';
import { lockNear, hatchOpen } from '../src/sim/airlock.js';
import { linkAt } from '../src/sim/boarders.js';
import { dialWay } from '../src/sim/breakin.js';
import { clamp, forward, headingTo, angleDiff, toWorld, dist } from '../src/sim/util.js';

const SELF = fileURLToPath(import.meta.url);
const TILE = 16;

// ---------- the bots' own random numbers ----------
function makeRng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (rng) => Math.sqrt(-2 * Math.log(rng() + 1e-12)) * Math.cos(2 * Math.PI * rng());

// ---------- styles ----------
// How a crew plays. `buy` is what each role buys, in order (a plain name of boarding gear is the role's own). `tier`
// is how strong the ship must be (see strength) before the crew goes to systems of each danger level, and `boss`
// before it goes for the end. `fight` is whether it seeks pirates out or keeps away from them, `board` the most
// dangerous wreck it boards, and `jobs` the side missions it takes, in the order it likes them.
export const STYLES = {
  trader: {
    name: 'försiktig handlare',
    buy: {
      captain: ['tank', 'tank', 'jumpcoil', 'tank', 'slotS_captain', 'solar', 'tank', 'tractor'],
      gunner: ['nose', 'slotH_gunner', 'twin', 'pack', 'suit', 'slotH_gunner', 'rockets', 'rifle'],
      engineer: [
        'armor',
        'scanner',
        'slotS_engineer',
        'emit',
        'pack',
        'slotS_engineer',
        'drones',
        'suit',
        'slotH_engineer',
        'pd',
      ],
    },
    tier: [0, 1, 3.2, 4.4],
    boss: 5.2,
    fight: 'avoid',
    board: 2,
    jobs: ['cargo', 'smuggle', 'rescue'],
  },
  fighter: {
    name: 'kämpe',
    buy: {
      captain: ['tank', 'tank', 'boost', 'slotS_captain', 'jumpcoil', 'tank'],
      gunner: ['nose', 'slotH_gunner', 'twin', 'rifle', 'slotH_gunner', 'rockets', 'suit', 'bay', 'bay', 'rifle'],
      engineer: [
        'armor',
        'scanner',
        'slotS_engineer',
        'emit',
        'slotH_engineer',
        'pd',
        'slotS_engineer',
        'core',
        'rifle',
        'suit',
      ],
    },
    tier: [0, 1.5, 2.6, 3.8],
    boss: 4.6,
    fight: 'seek',
    board: 3,
    jobs: ['rescue', 'cargo'],
  },
  explorer: {
    name: 'upptäckare',
    buy: {
      captain: ['tank', 'tank', 'jumpcoil', 'sysradar', 'tank', 'slotS_captain', 'solar', 'tank'],
      gunner: ['nose', 'slotH_gunner', 'twin', 'pack', 'rifle', 'suit', 'slotH_gunner', 'rockets'],
      engineer: ['scanner', 'armor', 'slotS_engineer', 'emit', 'pack', 'suit', 'slotH_engineer', 'pd', 'drones'],
    },
    tier: [0, 1.2, 2.4, 3.6],
    boss: 4.6,
    fight: 'normal',
    board: 3,
    jobs: ['rescue', 'cargo'],
    charts: true,
  },
};
export const STYLE_NAMES = Object.keys(STYLES);
// What a role buys once its own list is done and money is left: the rest of what is for sale for the role, the
// most useful first. The bots use all of it except the heavy laser, the ion gun and the boarding gadgets (flares,
// tranquilliser, turret), which they cannot work; those are not bought.
const TAIL = {
  captain: [
    'tank',
    'tank',
    'tank',
    'tank',
    'tank',
    'jumpcoil',
    'slotS_captain',
    'slotS_captain',
    'boost',
    'solar',
    'tractor',
    'sysradar',
    'sysradar',
    'alarm',
    'tscan',
  ],
  gunner: [
    'nose',
    'slotH_gunner',
    'twin',
    'slotH_gunner',
    'rockets',
    'bay',
    'bay',
    'bay',
    'rifle',
    'rifle',
    'suit',
    'pack',
    'pack',
    'slotS_gunner',
    'tcomp',
    'slotS_gunner',
    'charge',
  ],
  engineer: [
    'armor',
    'scanner',
    'slotS_engineer',
    'emit',
    'slotH_engineer',
    'pd',
    'slotS_engineer',
    'core',
    'drones',
    'slotH_engineer',
    'dockfield',
    'rifle',
    'rifle',
    'suit',
    'pack',
    'pack',
    'hack',
    'coils',
  ],
};

// How strong the ship is, as one number: 1 for the ship as it starts, more for each part that works.
const STRENGTH = {
  nose: 0.6,
  twin: 0.6,
  rockets: 0.5,
  bay: 0.25,
  armor: 0.5,
  emit: 0.5,
  pd: 0.35,
  core: 0.35,
  drones: 0.3,
};
export function strength(ship) {
  let s = 1;
  for (const [id, w] of Object.entries(STRENGTH)) s += w * level(ship, id);
  return Math.round(s * 100) / 100;
}

// ---------- small helpers ----------
const ROLES = ['captain', 'gunner', 'engineer'];
const thrustOf = (ship) => B.ACCEL * B.ENGINE_POWER[ship.power.engines] * nodeFactor(ship, 'engines');
const hostileVessels = (state) => state.vessels.filter((v) => v.hp > 0 && enemies(state, v.side, CREW));
function nearest(list, x, y) {
  let best = null;
  let bd = Infinity;
  for (const o of list) {
    const d = dist(o.x, o.y, x, y);
    if (d < bd) {
      bd = d;
      best = o;
    }
  }
  return best;
}
const shipDist = (state, p) => dist(state.ship.x, state.ship.y, p.x, p.y);
const minute = (t) => Math.floor(t / 60);

// ---------- flying ----------
// A point to fly by when the straight way would go too near the star.
const STAR_KEEP = 520;
function aroundStar(ship, tx, ty) {
  const sx = ship.x,
    sy = ship.y;
  const ds = Math.hypot(sx, sy);
  if (ds < STAR_KEEP - 80) {
    const k = (STAR_KEEP + 100) / (ds || 1);
    return { x: sx * k || STAR_KEEP + 100, y: sy * k };
  }
  const dx = tx - sx,
    dy = ty - sy;
  const len2 = dx * dx + dy * dy || 1;
  const k = clamp(-(sx * dx + sy * dy) / len2, 0, 1);
  const px = sx + dx * k,
    py = sy + dy * k;
  const pd = Math.hypot(px, py);
  if (pd >= STAR_KEEP || Math.hypot(tx, ty) < STAR_KEEP) return { x: tx, y: ty };
  const len = Math.sqrt(len2);
  const nx = pd > 1 ? px / pd : -dy / len,
    ny = pd > 1 ? py / pd : dx / len;
  return { x: nx * (STAR_KEEP + 200), y: ny * (STAR_KEEP + 200) };
}

// Fly towards a point and come to rest there, with throttle and turn as a player does. Rocks close ahead are flown
// round, and passed slowly, since a bump below ramming speed does no harm.
function pilot(state, goal, o = {}) {
  const ship = state.ship;
  const wp = aroundStar(ship, goal.x, goal.y);
  const final = wp.x === goal.x && wp.y === goal.y;
  const dx = wp.x - ship.x,
    dy = wp.y - ship.y;
  const d = Math.hypot(dx, dy) || 1;
  let ux = dx / d,
    uy = dy / d;
  const thrust = thrustOf(ship) || 1;
  const vtop = thrust / B.DRAG;
  let vd = Math.min(o.speed ?? vtop, vtop * 0.97);
  if (final) vd = Math.min(vd, (o.arrive ?? 0) + 0.45 * Math.max(0, d - (o.tol ?? 0)));
  let near = false;
  for (const r of state.things) {
    if (r.kind !== 'rock' || o.noAvoid) continue;
    const rx = r.x - ship.x,
      ry = r.y - ship.y;
    if (rx > 240 || rx < -240 || ry > 240 || ry < -240) continue;
    const rd = Math.hypot(rx, ry) || 1;
    const ahead = (rx * ux + ry * uy) / rd;
    if (rd < 240 && ahead > 0.25) {
      const w = ((240 - rd) / 240) * 1.2;
      ux -= (rx / rd) * w;
      uy -= (ry / rd) * w;
      if (rd < r.r + 110) near = true;
    }
  }
  if (near) vd = Math.min(vd, 50);
  const ul = Math.hypot(ux, uy) || 1;
  ux /= ul;
  uy /= ul;
  const along = ship.vx * ux + ship.vy * uy;
  const latx = ship.vx - along * ux,
    laty = ship.vy - along * uy;
  const want = headingTo(ux * Math.max(vd, 25) - latx * 1.2, uy * Math.max(vd, 25) - laty * 1.2);
  const f = forward(ship.heading);
  const cos = f.x * ux + f.y * uy;
  let T = (B.DRAG * vd + 1.6 * (vd - along)) / thrust;
  if (cos > 0.2) T /= Math.max(0.5, cos);
  else T = Math.min(T, 0.15);
  if (vd < along - 15 && cos > 0.5) T = -B.REVERSE;
  T = clamp(T, -B.REVERSE, 1);
  const turn = clamp(angleDiff(want, ship.heading) * 2.5, -1, 1);
  const gap = T - ship.throttle;
  return { turn, throttle: Math.abs(gap) < 0.04 ? 0 : Math.sign(gap), boost: !!o.boost && T >= 1 && d > 900 };
}

// Docking: round to a point out from the port, then slowly in, and dock when the game says the nose is at a port.
function dockPlan(state, thing) {
  const ship = state.ship;
  let best = null;
  for (const port of localPorts(thing)) {
    const p = toWorld(thing, port);
    const inner = toWorld(thing, port.toward || { x: 0, y: 0 });
    let ox = p.x - inner.x,
      oy = p.y - inner.y;
    const ol = Math.hypot(ox, oy) || 1;
    ox /= ol;
    oy /= ol;
    // A port whose way in passes by the star is a last choice.
    const hot = Math.hypot(p.x + ox * 210, p.y + oy * 210) < STAR_KEEP + 80 ? 1e6 : 0;
    const d = dist(ship.x, ship.y, p.x + ox * 200, p.y + oy * 200) + hot;
    if (!best || d < best.d) best = { d, p, ox, oy };
  }
  return best;
}
function dockCmd(state, thing) {
  const ship = state.ship;
  const near = dockPort(state);
  if (near && near.thing.id === thing.id) return { dock: true, stop: true };
  const plan = dockPlan(state, thing);
  if (!plan) return null;
  const nose = -SHIP_GEOM.nose.y;
  const rest = { x: plan.p.x + plan.ox * nose, y: plan.p.y + plan.oy * nose };
  const out = { x: plan.p.x + plan.ox * 210, y: plan.p.y + plan.oy * 210 };
  const rx = ship.x - plan.p.x,
    ry = ship.y - plan.p.y;
  const onLine = rx * plan.ox + ry * plan.oy;
  const off = Math.abs(-rx * plan.oy + ry * plan.ox);
  if (onLine > 10 && onLine < 280 && off < 45) return pilot(state, rest, { speed: 26, arrive: 4 });
  return pilot(state, out, { arrive: 18, tol: 6 });
}

// ---------- aiming ----------
// Where to aim to hit a moving target with a shot that also carries the ship's own speed.
function leadAim(ship, from, t, speed) {
  const rx = t.x - from.x,
    ry = t.y - from.y;
  const vx = (t.vx || 0) - (ship ? ship.vx : 0),
    vy = (t.vy || 0) - (ship ? ship.vy : 0);
  const a = vx * vx + vy * vy - speed * speed;
  const b = 2 * (rx * vx + ry * vy);
  const c = rx * rx + ry * ry;
  let tt = Math.sqrt(c) / speed;
  const disc = b * b - 4 * a * c;
  if (Math.abs(a) > 1e-6 && disc >= 0) {
    const pos = [(-b - Math.sqrt(disc)) / (2 * a), (-b + Math.sqrt(disc)) / (2 * a)].filter((x) => x > 0);
    if (pos.length) tt = Math.min(...pos);
  }
  return { x: from.x + rx + vx * tt, y: from.y + ry + vy * tt, t: tt };
}
const GUN_RANGE = B.BOLT_SPEED * B.BOLT_TTL;

// ---------- metrics ----------
const SOURCES = ['pirater', 'bärgning', 'vrak', 'stationsvalv', 'pods', 'malm', 'uppdrag', 'nödanrop', 'sålt', 'annat'];
export function newMetrics(game) {
  return {
    ...game,
    end: null,
    endTime: 0,
    cause: null,
    income: Object.fromEntries(SOURCES.map((s) => [s, 0])),
    incomeByMin: [],
    spend: {},
    spendByRole: { captain: 0, gunner: 0, engineer: 0 },
    purchases: [],
    installs: [],
    minutes: [],
    damage: {},
    damageByTier: {},
    jumps: 0,
    systems: 1,
    maxTier: 0,
    tierAt: [0, null, null, null],
    kills: {},
    boarded: { wreck: 0, pod: 0, station: 0, hulk: 0 },
    lockFails: { wreck: 0, pod: 0, station: 0 },
    teleported: 0,
    wrecksBlown: 0,
    jobs: { taken: 0, done: 0, failed: 0, pay: 0, byKind: {} },
    bossChartAt: null,
    bossSystemAt: null,
    stuck: null,
    adriftSeconds: 0,
    fuelBought: 0,
    shieldOnSeconds: 0,
    notes: {},
    timeIn: {},
  };
}
const note = (m, k, n = 1) => (m.notes[k] = (m.notes[k] || 0) + n);

// ---------- the crew ----------
// Player 0 is the Captain, 1 the Gunner and 2 the Engineer. The Gunner and the Engineer go aboard wrecks; all three
// walk into a trading station, since each buys for their own role (R-1106).
export class Crew {
  constructor(state, style, seed, m, trace = false) {
    this.state = state;
    this.style = STYLES[style];
    this.rng = makeRng(seed * 7919 + style.length * 104729 + 17);
    this.m = m;
    this.trace = trace;
    this.goal = null;
    this.thinkAt = 0;
    this.lock = null;
    this.inside = {};
    this.banned = new Map(); // thing id -> until when it is left alone
    this.trade = null;
    this.explored = {}; // sector -> list of spots looked at
    this.lastProgress = 0;
    this.lastMoney = 0;
    this.aimErr = { t: 0, x: 0, y: 0 };
    this.shieldWant = false;
    this.leaveFor = null;
    this.mineUntil = 0;
    this.sectorSince = 0;
    this.lastSector = 0;
    this.stationVisits = {};
    this.fightSince = null;
  }
  log(...a) {
    if (this.trace) console.log(`[${this.state.time.toFixed(1)} s${this.state.sector}]`, ...a);
  }
  holder(post) {
    return this.state.players.find((p) => p.post === post) || null;
  }
  ban(id, seconds) {
    this.banned.set(id, this.state.time + seconds);
  }
  isBanned(id) {
    return (this.banned.get(id) || 0) > this.state.time;
  }

  // ----- what the crew knows of this system -----
  known(kind) {
    const out = [];
    for (const k of this.state.known) {
      if (k.kind !== kind) continue;
      const t = findThing(this.state, k.id);
      if (t) out.push(t);
    }
    return out;
  }
  tradingStations() {
    return this.known('station').filter((st) => isTrading(st));
  }
  power() {
    return strength(this.state.ship);
  }
  allowedTier() {
    const s = this.power();
    let t = 0;
    for (let i = 0; i < 4; i++) if (s >= this.style.tier[i]) t = i;
    return t;
  }
  money(role) {
    return this.state.purses[role];
  }

  // ----- each step: what every player asks for -----
  inputs() {
    const state = this.state;
    const ship = state.ship;
    const ins = Object.fromEntries(state.players.map((p) => [p.id, {}]));
    if (state.time >= this.thinkAt) {
      this.thinkAt = state.time + 0.25;
      this.decide();
    }
    const goal = this.goal || { kind: 'idle' };
    const foes = hostileVessels(state).filter((v) => shipDist(state, v) < 1300);
    // ---- Captain ----
    const cap = this.holder('captain');
    let captain = null;
    if (cap) captain = this.captainCmd(goal, foes);
    // ---- Gunner, or the Captain at the guns while the Gunner is away ----
    const gun = this.gunnerCmd(foes, goal);
    const gunHolder = this.holder('gunner');
    // ---- Engineer ----
    const eng = this.holder('engineer') ? this.engineerCmd(foes, goal) : null;
    for (const p of state.players) {
      const input = ins[p.id];
      if (p.post === 'captain' && captain) input.captain = captain;
      if (p.post === 'gunner') input.gunner = gun;
      if (p.post === 'captain' && !gunHolder) input.gunner = gun;
      if (p.post === 'engineer' && eng) input.engineer = eng;
      if (p.inside !== null) {
        const place = findDock(state, p.inside);
        if (place && place.interior) Object.assign(input, this.insideCmd(p, place, goal));
      }
    }
    // Boarding and locks, by those on the ship.
    if (ship.docked && goal.kind === 'docked') this.dockedWork(goal, ins);
    return ins;
  }

  // ----- the plan, a few times a second -----
  decide() {
    const state = this.state;
    const ship = state.ship;
    if (state.time - this.sectorSince > 0.5) this.markSeen();
    if (state.sector !== this.lastSector) {
      this.lastSector = state.sector;
      this.sectorSince = state.time;
      this.goal = null;
    }
    // Docked: stay until the work there is done.
    if (ship.docked) {
      const at = findThing(state, ship.docked);
      if (!this.goal || this.goal.kind !== 'docked' || this.goal.id !== ship.docked) {
        this.goal = { kind: 'docked', id: ship.docked, what: this.whatAt(at), since: state.time };
        this.trade = null;
        this.visit = null;
        this.lock = null;
        this.inside = {};
        this.walks = {};
      }
      return;
    }
    if (state.jump) return;
    // Pirates near: deal with them first.
    const foes = hostileVessels(state).filter((v) => shipDist(state, v) < 900);
    const boss = foes.find((v) => v.kind === 'cruiser');
    if (foes.length && !(boss && this.goal && this.goal.kind === 'boss')) {
      // A ship that cannot turn its gun, or is badly hurt, or a crew that keeps out of fights, makes for a base
      // that will shield it, when there is one near.
      const weak = !level(ship, 'nose');
      const avoid = this.style.fight === 'avoid' || ship.hull < hullMax(ship) * 0.35 || weak;
      const refuge = avoid ? this.refuge(weak ? 2600 : 1800) : null;
      if (refuge && (foes.length >= 2 || weak || ship.hull < hullMax(ship) * 0.35))
        this.goal = { kind: 'dock', id: refuge.id, why: 'refuge' };
      else this.goal = { kind: 'fight' };
      if (this.fightSince === null) this.fightSince = state.time;
      return;
    }
    this.fightSince = null;
    if (this.goal && this.goal.kind === 'dock' && this.goal.why === 'refuge') this.goal = null;
    // Keep on with what is being done, unless it is done or gone.
    if (this.goal && !this.goalDone(this.goal)) return;
    this.goal = this.choose();
    if (this.goal) this.log('goal', this.goal.kind, this.goal.why || '', this.goal.id || '');
  }
  whatAt(t) {
    if (!t) return 'none';
    if (t.kind === 'pod') return 'pod';
    if (t.kind === 'wreck') return t.crew ? 'hulk' : 'wreck';
    if (t.kind === 'station') return isTrading(t) ? 'trade' : t.side === PIRATE ? 'raid' : 'none';
    return 'none';
  }
  goalDone(g) {
    const state = this.state;
    if (g.kind === 'dock') {
      const t = findDock(state, g.id);
      if (!t) return true;
      if (g.since === undefined) g.since = state.time;
      if (state.time - g.since > 120 && !(g.why === 'raid' && this.gunsUp(t))) {
        note(this.m, 'dockGaveUp');
        this.ban(g.id, 180);
        return true;
      }
      if (g.why === 'trade' && !isTrading(t)) return true;
      return this.isBanned(g.id);
    }
    if (g.kind === 'goto' && g.look) {
      const spot = this.explorePlan().spots.find((q) => q.x === g.x && q.y === g.y);
      return !spot || spot.seen || state.time > g.until;
    }
    if (g.kind === 'goto') return shipDist(state, g) < (g.tol || 120) || state.time > (g.until || Infinity);
    if (g.kind === 'salvage') return !findThing(state, g.id) || state.time > g.until;
    if (g.kind === 'mine') return state.time > g.until || state.ship.ore >= B.ORE_MAX;
    if (g.kind === 'jump') return state.sector === g.to || !!this.jumpBlockedHard(g.to);
    if (g.kind === 'boss') return !state.vessels.some((v) => v.kind === 'cruiser');
    if (g.kind === 'bounty') return !state.jobs.taken.some((j) => j.id === g.job);
    if (g.kind === 'wait') return state.time > g.until;
    return true;
  }
  jumpBlockedHard(to) {
    const sec = this.state.sectors[this.state.sector];
    if (!sec.links.includes(to)) return 'NO ROUTE';
    if (this.state.sectors[to].boss && !this.state.charts.includes(to)) return 'SEALED';
    return null;
  }
  refuge(reach = 1800) {
    const ship = this.state.ship;
    const list = this.tradingStations().filter((st) => !st.closed);
    const best = nearest(list, ship.x, ship.y);
    return best && shipDist(this.state, best) < reach ? best : null;
  }

  // What to do next, when nothing is going on.
  choose() {
    const state = this.state;
    const ship = state.ship;
    const style = this.style;
    const jf = jumpFuel(ship);
    const hurt = ship.hull < hullMax(ship) * 0.6 || ship.nodes.some((n) => nodeStatus(n.hp) === 'critical');
    const stations = this.tradingStations();
    const nearStation = nearest(
      stations.filter((st) => !this.isBanned(st.id)),
      ship.x,
      ship.y,
    );
    // Salvage that is drifting near by.
    const salvage = nearest(
      state.things.filter((t) => t.kind === 'salvage' && !t.ore && shipDist(state, t) < 900 && t.ttl > 8),
      ship.x,
      ship.y,
    );
    if (salvage) return { kind: 'salvage', id: salvage.id, until: state.time + 25 };
    // A station when the ship is hurt, or the purses hold enough for what is wanted next.
    if (nearStation) {
      const visit = this.stationVisits[nearStation.id] || -1e9;
      const wants = this.wantsToShop(nearStation);
      const thirsty = ship.fuel < Math.min(fuelMax(ship) - 4, jf * 1.2) && this.money('captain') >= 15;
      if (hurt || wants || thirsty) {
        if (state.time - visit > 90 || (hurt && state.time - visit > 20))
          return { kind: 'dock', id: nearStation.id, why: 'trade' };
      }
    }
    // The end, once its lane is open.
    const sec = state.sectors[state.sector];
    if (sec.boss && state.vessels.some((v) => v.kind === 'cruiser')) return { kind: 'boss' };
    // Side missions to be done here.
    for (const job of state.jobs.taken) {
      if (job.to.sector !== state.sector) continue;
      if (job.kind === 'cargo' || job.kind === 'smuggle') {
        const st = stations.find((s) => s.name === job.to.name);
        if (st) return { kind: 'dock', id: st.id, why: 'job' };
      }
      if (job.kind === 'bounty') {
        const p = jobSpot(state, job);
        return { kind: 'bounty', job: job.id, x: p.x, y: p.y };
      }
      if (job.kind === 'rescue') {
        const w = job.spawned !== null ? findDock(state, job.spawned) : null;
        if (w && !this.isBanned(w.id)) return { kind: 'dock', id: w.id, why: 'rescue' };
        if (!w) {
          const p = jobSpot(state, job);
          if (shipDist(state, p) > 300)
            return { kind: 'goto', x: p.x, y: p.y, tol: 250, why: 'rescue', until: state.time + 120 };
        }
      }
    }
    // A job with a time limit elsewhere: off at once.
    const urgent = state.jobs.taken.find(
      (j) =>
        j.deadline !== null && j.to.sector !== state.sector && state.sectors[j.to.sector].tier <= this.allowedTier(),
    );
    if (urgent) {
      const hop = this.firstHop(urgent.to.sector);
      if (hop !== null && this.readyFor(hop)) return { kind: 'jump', to: hop, why: 'job' };
    }
    // The vault of a pirate base holds the chart to the end.
    const end = state.sectors.find((x) => x.boss);
    if (!state.charts.includes(end.id) && this.power() >= style.boss - 0.6) {
      const base = nearest(
        this.known('station').filter((st) => st.side === PIRATE && !this.isBanned(st.id)),
        ship.x,
        ship.y,
      );
      if (base) return { kind: 'dock', id: base.id, why: 'raid' };
    }
    // Pods and wrecks the crew knows of, as long as the crew has not stayed here too long.
    const waiting = Object.keys(CATALOG).some((id) => kindOf(id) === 'part' && stored(ship, id) > 0);
    const yardHere = this.known('station').some((st) => st.shipyard && isTrading(st));
    const stay = state.time - this.sectorSince + (waiting && !yardHere && sec.kind !== 'sanctuary' ? 300 : 0);
    const loot =
      stay > 480
        ? []
        : [
            ...this.known('pod').filter((p) => !p.looted),
            ...this.known('wreck').filter(
              (w) => (w.crew ? !w.crew.beaten || w.interior : true) && w.difficulty <= style.board,
            ),
          ].filter((t) => !this.isBanned(t.id) && !t.job);
    const target = nearest(loot, ship.x, ship.y);
    if (target) return { kind: 'dock', id: target.id, why: target.kind };
    // A system the crew knows too little of is looked over first.
    const look = stay > 480 ? null : this.exploreSpot();
    if (look) return look;
    // Ore for fuel or for money, when a jump cannot be paid for.
    if (ship.fuel < jf) {
      const canBuy = nearStation && this.money('captain') >= Math.ceil(jf - ship.fuel) * 1.1;
      if (canBuy) return { kind: 'dock', id: nearStation.id, why: 'trade' };
      return { kind: 'mine', until: state.time + 60 };
    }
    // The sanctuary is safe: ore is mined and sold there for the first purchases before the crew sets out.
    const poor =
      Math.min(state.purses.captain, state.purses.gunner, state.purses.engineer) < 320 &&
      fuelMax(ship) > jumpFuel(ship);
    if (sec.kind === 'sanctuary' && poor && state.time < 1200 && ship.ore < B.ORE_MAX)
      return { kind: 'mine', until: state.time + 90, why: 'money' };
    if (
      sec.kind === 'sanctuary' &&
      ship.ore >= 12 &&
      nearStation &&
      state.time - (this.stationVisits[nearStation.id] || -1e9) > 30
    )
      return { kind: 'dock', id: nearStation.id, why: 'trade' };
    // On to another system, but not without fuel to get about in it there: the ship arrives by a base it knows of,
    // and otherwise anywhere, where ore in the hold is turned into fuel. A probe sent ahead tells what is there.
    const to = this.nextSystem();
    if (to !== null) {
      const sec = state.sectors[to];
      if (!viewOf(state, to) && !sec.visited && ship.probeStock > 0 && this.holder('engineer')) {
        this.probeSystem = to;
        return { kind: 'wait', until: state.time + 1.5, why: 'probe' };
      }
      if (!this.readyFor(to)) {
        const canBuy = nearStation && ship.fuel < fuelMax(ship) - 2 && this.money('captain') >= 10;
        if (canBuy && state.time - (this.stationVisits[nearStation.id] || -1e9) > 90)
          return { kind: 'dock', id: nearStation.id, why: 'trade' };
        if (ship.ore < B.ORE_MAX) return { kind: 'mine', until: state.time + 60, why: 'fuel' };
      }
      if (ship.fuel >= jf) return { kind: 'jump', to };
    }
    return { kind: 'mine', until: state.time + 45 };
  }

  // Whether the ship has fuel for the jump and for getting about after it: it arrives by a base it knows of, and
  // otherwise anywhere, where ore in the hold is turned into fuel.
  readyFor(to) {
    const ship = this.state.ship;
    const jf = jumpFuel(ship);
    if (ship.fuel < jf) return false;
    return ship.fuel - jf + ship.ore * B.ORE_FUEL >= 12 || this.baseKnownIn(to);
  }
  // Whether the crew knows of a base it may dock at in a system: the ship then arrives next to it.
  baseKnownIn(id) {
    const v = viewOf(this.state, id);
    return !!v && !!v.stations && v.stations.some((st) => st.side !== PIRATE && st.align !== 'hostile');
  }
  // Whether the crew would buy or fit something at this station now.
  wantsToShop(st) {
    const state = this.state;
    const ship = state.ship;
    for (const role of ROLES) {
      const id = this.nextBuy(role, st);
      if (id) return true;
    }
    if (
      st.shipyard &&
      Object.keys(CATALOG).some((id) => kindOf(id) === 'part' && stored(ship, id) > 0 && !installBlocked(ship, id))
    )
      return true;
    if (ship.ore >= 10) return true;
    if (state.jobs.taken.length < 2 && state.time - (this.stationVisits[st.id] || -1e9) > 400) return true;
    return false;
  }
  // The next thing a role wants and can pay for here, keeping some back for fuel and repairs.
  nextBuy(role, st) {
    const state = this.state;
    const ship = state.ship;
    const list = [...this.style.buy[role], ...TAIL[role]];
    const times = {};
    for (const plain of list) {
      const id = forBuyer(plain, role);
      times[id] = (times[id] || 0) + 1;
      if (owned(ship, id) >= times[id]) continue;
      if (owned(ship, id) >= levelsOf(id)) continue;
      const why = blockedReason(state, id, priceFactor(state, st), role);
      if (why === 'NO FREE SLOT' || why === 'MAXED' || why === 'CARRIED') continue;
      if (st && notSoldHere(state, st, id)) return null;
      const reserve = role === 'captain' ? 60 : 40;
      if (state.purses[role] < priceOf(ship, id, priceFactor(state, st)) + reserve) return null;
      return why ? null : id;
    }
    return null;
  }

  // A spot in this system that nobody has looked at, while there is nothing better to do: rings of spots over the
  // system, each seen when the ship or a probe has been near it. The crew looks for a while in a system, longer
  // in the sanctuary where nothing attacks, and gives up when it has seen it all.
  explorePlan() {
    const state = this.state;
    const plans = (this.plans ||= {});
    if (plans[state.sector]) return plans[state.sector];
    const R = state.sectors[state.sector].radius;
    const spots = [];
    const rings = [];
    for (let r = 650; r < R * 0.95; r += 760) rings.push(r / R);
    for (const ring of rings) {
      const n = Math.max(3, Math.round((2 * Math.PI * ring * R) / 760));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + ring * 3;
        spots.push({ x: Math.sin(a) * ring * R, y: -Math.cos(a) * ring * R, seen: false });
      }
    }
    return (plans[state.sector] = { spots, spent: 0 });
  }
  exploreSpot() {
    const state = this.state;
    const plan = this.explorePlan();
    const sec = state.sectors[state.sector];
    const budget = sec.kind === 'sanctuary' ? 900 : 360;
    if (state.time - this.sectorSince > budget) return null;
    // A ship with a gun that cannot turn keeps near a base it can shelter at.
    const bases = this.tradingStations();
    const weak = !level(state.ship, 'nose') && sec.kind !== 'sanctuary' && bases.length;
    const left = plan.spots.filter((p) => !p.seen && (!weak || bases.some((b) => dist(b.x, b.y, p.x, p.y) < 1800)));
    if (!left.length) return null;
    // The nearest, with a little weight on keeping to the inner rings first.
    let best = null;
    for (const p of left) {
      const d = shipDist(state, p) + Math.hypot(p.x, p.y) * 0.3;
      if (!best || d < best.d) best = { d, p };
    }
    return { kind: 'goto', x: best.p.x, y: best.p.y, tol: 150, why: 'explore', until: state.time + 90, look: true };
  }
  markSeen() {
    const state = this.state;
    const plan = this.explorePlan();
    const eyes = [state.ship, ...state.probes];
    for (const p of plan.spots) {
      if (p.seen) continue;
      if (eyes.some((e) => dist(e.x, e.y, p.x, p.y) < 400)) p.seen = true;
    }
  }

  // Which system to go to next: the end when its lane is open and the ship is ready, a job's system, or the nearest
  // system not yet seen that is no more dangerous than the ship is ready for.
  nextSystem() {
    const state = this.state;
    const sectors = state.sectors;
    const here = state.sector;
    const hops = hopsFrom(sectors, here);
    const allowed = this.allowedTier();
    const end = sectors.find((x) => x.boss);
    const ready = this.power() >= this.style.boss;
    const way = (to) => this.firstHop(to);
    if (state.charts.includes(end.id) && ready) return way(end.id);
    const pirateBases = sectors.filter((x) => {
      const v = viewOf(state, x.id);
      return x.id !== here && v && v.stations && v.stations.some((s) => s.side === PIRATE) && !x.boss;
    });
    if (!state.charts.includes(end.id) && this.power() >= this.style.boss - 0.6 && pirateBases.length) {
      const t = pirateBases.sort((a, b) => hops[a.id] - hops[b.id])[0];
      if (t.tier <= allowed + 1) return way(t.id);
    }
    const hunting = this.power() >= this.style.boss - 0.6 && !state.charts.includes(end.id);
    for (const job of state.jobs.taken) {
      const t = sectors[job.to.sector];
      if (job.to.sector !== here && t.tier <= allowed && (!hunting || job.deadline !== null)) return way(job.to.sector);
    }
    // Ready for the end but no pirate base known: further out, where the pirates hold the systems.
    if (hunting) {
      const out = sectors.filter((x) => x.id !== here && !x.boss && !x.visited && x.tier <= allowed);
      if (out.length) return way(out.sort((a, b) => b.tier - a.tier || hops[a.id] - hops[b.id] || a.id - b.id)[0].id);
    }
    const ok = (x) => x.id !== here && !x.boss && x.tier <= allowed;
    const fresh = sectors.filter((x) => ok(x) && !x.visited);
    if (fresh.length) {
      // Inhabited first: a known system with trade counts as nearer.
      const score = (x) => hops[x.id] - (viewOf(state, x.id) && viewOf(state, x.id).kind === 'inhabited' ? 0.5 : 0);
      return way(fresh.sort((a, b) => score(a) - score(b) || a.id - b.id)[0].id);
    }
    // Everything within reach is seen: go where trade and wrecks are, a little further out.
    const lived = sectors.filter((x) => ok(x) && x.kind !== 'empty' && x.id !== here);
    if (!lived.length) return null;
    const pick = lived[Math.floor(this.rng() * lived.length)];
    return way(pick.id);
  }
  // The first jump on the shortest way to a system, through systems the crew may go to.
  firstHop(to) {
    const state = this.state;
    const sectors = state.sectors;
    const back = new Map([[state.sector, null]]);
    const queue = [state.sector];
    while (queue.length) {
      const i = queue.shift();
      if (i === to) break;
      for (const j of sectors[i].links) {
        if (back.has(j)) continue;
        if (sectors[j].boss && !state.charts.includes(j)) continue;
        back.set(j, i);
        queue.push(j);
      }
    }
    if (!back.has(to)) return null;
    let i = to;
    while (back.get(i) !== state.sector && back.get(i) !== null) i = back.get(i);
    return i === state.sector ? null : i;
  }

  // ----- the Captain -----
  captainCmd(goal, foes) {
    const state = this.state;
    const ship = state.ship;
    if (ship.docked) return null;
    // Stuck against a rock with the engines on: back off and turn a little.
    if (this.unstick > state.time) return { throttle: -1, turn: 0.6 };
    const pushing = ship.throttle > 0.3 && Math.hypot(ship.vx, ship.vy) < 6 && ship.fuel > 0;
    if (!pushing) this.pushSince = null;
    else if (this.pushSince === null || this.pushSince === undefined) this.pushSince = state.time;
    if (pushing && state.time - this.pushSince > 4) {
      this.pushSince = null;
      this.unstick = state.time + 1.5;
      note(this.m, 'unstick');
    }
    if (goal.kind === 'fight' || goal.kind === 'boss' || (goal.kind === 'bounty' && foes.length)) {
      const target =
        goal.kind === 'boss'
          ? state.vessels.find((v) => v.kind === 'cruiser') || nearest(foes, ship.x, ship.y)
          : nearest(foes, ship.x, ship.y);
      if (!target) return pilot(state, goal, {});
      return this.fightMove(target);
    }
    if (goal.kind === 'dock') {
      const t = findDock(state, goal.id);
      if (!t) return { throttle: -1 };
      // A hostile base: its guns reach 460 from where they stand. Its own hull is shot to nothing from just outside
      // their reach, which silences every gun, and only then does the ship go in.
      if (this.gunsUp(t)) {
        const d = shipDist(state, t) || 1;
        const p = { x: t.x + ((ship.x - t.x) / d) * 655, y: t.y + ((ship.y - t.y) / d) * 655 };
        if (shipDist(state, p) > 60) return pilot(state, p, { tol: 20 });
        const want = headingTo(t.x - ship.x, t.y - ship.y);
        return { turn: clamp(angleDiff(want, ship.heading) * 3, -1, 1), stop: true };
      }
      return dockCmd(state, t);
    }
    if (goal.kind === 'goto' || goal.kind === 'bounty') {
      return pilot(state, goal, { tol: goal.tol ? goal.tol * 0.5 : 0, boost: true });
    }
    if (goal.kind === 'salvage') {
      const t = findThing(state, goal.id);
      if (!t) return null;
      return pilot(state, t, { arrive: 30 });
    }
    if (goal.kind === 'mine') return this.mineMove();
    if (goal.kind === 'jump') {
      if (state.sector === goal.to) return { stop: true };
      if (!state.jump) {
        if (ship.fuel < jumpFuel(ship)) return { stop: true };
        return { jump: goal.to, stop: true };
      }
      return { stop: true };
    }
    return { stop: true };
  }
  // In a fight: a fixed gun means pointing the ship at the enemy; a turret lets the Captain circle it.
  fightMove(target) {
    const state = this.state;
    const ship = state.ship;
    const d = shipDist(state, target);
    if (!level(ship, 'nose')) {
      const aim = leadAim(ship, ship, target, B.BOLT_SPEED);
      const want = headingTo(aim.x - ship.x, aim.y - ship.y);
      // Fast passes at the enemy, never standing still for it.
      const T = d > 260 ? 1 : 0.7;
      const gap = T - ship.throttle;
      return {
        turn: clamp(angleDiff(want, ship.heading) * 3, -1, 1),
        throttle: Math.abs(gap) < 0.04 ? 0 : Math.sign(gap),
      };
    }
    const orbit = target.kind === 'cruiser' ? 380 : 260;
    const out = headingTo(ship.x - target.x, ship.y - target.y);
    const way = Math.floor(state.time / 6) % 2 ? 1 : -1;
    const off = clamp((d - orbit) / orbit, -1, 1);
    const want = out + way * (Math.PI / 2) + way * off * (Math.PI / 3);
    const gap = 0.75 - ship.throttle;
    return {
      turn: clamp(angleDiff(want, ship.heading) * 2.5, -1, 1),
      throttle: Math.abs(gap) < 0.04 ? 0 : Math.sign(gap),
    };
  }
  // Mining: a rock away from the stations is shot to bits, standing off from it (the Gunner shoots), and then the
  // ore is picked up by flying over it.
  mineMove() {
    const state = this.state;
    const ship = state.ship;
    const rock = this.mineRock();
    const site = this.mineSite;
    if (!rock && site) {
      const ore = nearest(
        state.things.filter((t) => t.kind === 'salvage' && t.ore && dist(t.x, t.y, site.x, site.y) < 300),
        ship.x,
        ship.y,
      );
      if (ore && ship.ore < B.ORE_MAX) return pilot(state, ore, { arrive: 16, speed: 45, noAvoid: true });
      this.mineSite = null;
    }
    if (!rock) {
      const R = state.sectors[state.sector].radius;
      const a = headingTo(ship.x, ship.y);
      return pilot(state, { x: Math.sin(a) * R * 0.63, y: -Math.cos(a) * R * 0.63 }, {});
    }
    const d = shipDist(state, rock) || 1;
    const p = { x: rock.x + ((ship.x - rock.x) / d) * 230, y: rock.y + ((ship.y - rock.y) / d) * 230 };
    if (shipDist(state, p) > 45) return pilot(state, p, { tol: 10, speed: 90 });
    const want = headingTo(rock.x - ship.x, rock.y - ship.y);
    return { turn: clamp(angleDiff(want, ship.heading) * 3, -1, 1), stop: true };
  }
  // Whether a station that is not an enemy is near enough to be hit by a stray shot.
  stationNear(x, y, r) {
    return thingsOf(this.state, 'station').some((st) => st.align !== 'hostile' && dist(st.x, st.y, x, y) < r);
  }
  mineRock() {
    const state = this.state;
    const ship = state.ship;
    const rocks = state.things.filter((t) => t.kind === 'rock');
    // The pieces of the rock being mined come first.
    if (this.mineSite && state.time - this.mineSite.t > 40) {
      const site = this.mineSite;
      for (const t of rocks) if (dist(t.x, t.y, site.x, site.y) < 140) this.ban(t.id, 600);
      this.mineSite = null;
    }
    if (this.mineSite) {
      const site = this.mineSite;
      const piece = nearest(
        rocks.filter((t) => dist(t.x, t.y, site.x, site.y) < 110),
        ship.x,
        ship.y,
      );
      return piece;
    }
    let best = null;
    let bd = Infinity;
    for (const t of rocks) {
      if (Math.hypot(t.x, t.y) < STAR_KEEP + 150 || this.stationNear(t.x, t.y, 500) || this.isBanned(t.id)) continue;
      const d = dist(t.x, t.y, ship.x, ship.y) - (t.variant === 1 ? 0 : 150);
      if (d < bd) {
        bd = d;
        best = t;
      }
    }
    if (best) this.mineSite = { x: best.x, y: best.y, t: state.time };
    return best;
  }

  // ----- the Gunner -----
  gunnerCmd(foes, goal) {
    const state = this.state;
    const ship = state.ship;
    const cmd = { aim: null, fire: false, weapon: null };
    // The shield goes on in a fight and near the star, and off again when it is quiet, since it burns fuel.
    const danger = foes.some((v) => shipDist(state, v) < 900) || Math.hypot(ship.x, ship.y) < B.STAR_BURN + 150;
    const hostileNear = thingsOf(state, 'station').some(
      (st) => st.align === 'hostile' && shipDist(state, st) < B.STATION_RANGE + 250,
    );
    // Docked at a place to be boarded the shield stays on: the Gunner cannot switch it on from inside.
    const boarding =
      goal.kind === 'docked' && goal.what !== 'trade' && state.sectors[state.sector].kind !== 'sanctuary';
    const want = (danger || hostileNear || boarding) && ship.fuel > 1;
    if (want !== ship.shieldOn && state.time > (this.shieldAt || 0)) {
      cmd.shield = true;
      this.shieldAt = state.time + 1;
    }
    let target = null;
    const mount = toWorld(ship, SHIP_GEOM.turret);
    const inRange = foes.filter((v) => dist(v.x, v.y, mount.x, mount.y) < GUN_RANGE * 0.95);
    if (goal.kind === 'boss') target = inRange.find((v) => v.kind === 'cruiser') || nearest(inRange, ship.x, ship.y);
    else target = nearest(inRange, ship.x, ship.y);
    // At a raided base the base itself comes first when it is about to mend its guns.
    const base = goal.kind === 'docked' || goal.kind === 'dock' ? this.stationGun(goal) : null;
    if (base) {
      const st = findThing(state, goal.id);
      if (!target || (st && state.time - st.lastHit > 12)) target = base;
    }
    if (!target && (goal.kind === 'mine' || goal.kind === 'goto')) {
      const rock = goal.kind === 'mine' ? this.mineRock() : this.rockAhead();
      if (rock && shipDist(state, rock) < GUN_RANGE * 0.8) target = rock;
    }
    if (!target) return cmd;
    // A person aims well, but not perfectly: a new target takes a moment to find, and the aim drifts to and fro
    // around where it should be (about two thirds of the ship's computer's error, B.COMPUTER_AIM_ERROR).
    const tid = target.id ?? -1;
    if (tid !== this.aimErr.target) this.aimErr = { target: tid, since: state.time, t: 0, x: 0, y: 0 };
    if (state.time > this.aimErr.t) {
      this.aimErr.t = state.time + 0.3;
      this.aimErr.x = gauss(this.rng) * 4;
      this.aimErr.y = gauss(this.rng) * 4;
    }
    const aim = leadAim(ship, mount, target, B.BOLT_SPEED);
    const sway = 12 * Math.sin(state.time * 2.1 + tid * 1.7);
    const h = headingTo(aim.x - mount.x, aim.y - mount.y);
    cmd.aim = { x: aim.x + this.aimErr.x + Math.cos(h) * sway, y: aim.y + this.aimErr.y + Math.sin(h) * sway };
    const ready = state.time - this.aimErr.since >= 0.3;
    const turretWay = level(ship, 'nose') ? ship.turretAngle : ship.heading;
    const wantWay = headingTo(cmd.aim.x - mount.x, cmd.aim.y - mount.y);
    cmd.fire = ready && Math.abs(angleDiff(wantWay, turretWay)) < 0.12 && this.lineClear(mount, turretWay, target);
    if (this.trace && goal.kind === 'mine' && Math.floor(state.time) !== Math.floor(state.time - 1 / 30))
      this.log(
        'mine',
        target.kind,
        Math.round(shipDist(state, target)),
        angleDiff(wantWay, turretWay).toFixed(2),
        cmd.fire,
      );
    // Rockets for the bigger ships, while there are any.
    const big = target.kind === 'gunboat' || target.kind === 'cruiser';
    const wantWeapon = level(ship, 'rockets') && ship.rockets > 0 && big ? 'rockets' : 'pulse';
    if (ship.weapon !== wantWeapon) cmd.weapon = wantWeapon;
    if (level(ship, 'bay') && foes.length && !ship.dartsOut && ship.dartStock > 0) cmd.darts = true;
    if (ship.dartsOut && !foes.length) cmd.darts = true;
    return cmd;
  }
  // Whether a shot that way would pass by everyone who is not an enemy: a station, or a ship of a faction.
  lineClear(from, way, target) {
    const state = this.state;
    const f = forward(way);
    const reach = Math.min(GUN_RANGE, dist(from.x, from.y, target.x, target.y) + 40);
    const inWay = (x, y, r) => {
      const rx = x - from.x,
        ry = y - from.y;
      const along = rx * f.x + ry * f.y;
      if (along < -r || along > reach + r) return false;
      return Math.abs(-rx * f.y + ry * f.x) < r;
    };
    for (const st of thingsOf(state, 'station')) if (st.align !== 'hostile' && inWay(st.x, st.y, 230)) return false;
    for (const v of state.vessels) if (v.hp > 0 && !enemies(state, v.side, CREW) && inWay(v.x, v.y, 45)) return false;
    return true;
  }
  rockAhead() {
    const state = this.state;
    const ship = state.ship;
    const f = forward(ship.heading);
    for (const t of state.things) {
      if (t.kind !== 'rock' || t.variant === 1) continue;
      const rx = t.x - ship.x,
        ry = t.y - ship.y;
      const ahead = rx * f.x + ry * f.y;
      if (ahead < 0 || ahead > 300) continue;
      if (Math.abs(-rx * f.y + ry * f.x) < t.r + 40) return t;
    }
    return null;
  }
  // Whether a hostile base has a gun that works.
  gunsUp(st) {
    return st.kind === 'station' && st.align === 'hostile' && st.guns.some((g) => g.hp > 0);
  }
  // The hostile base being raided: its hull is shot at, to silence its guns and to keep them from being mended
  // (a base mends after a while without hits).
  stationGun(goal) {
    const state = this.state;
    const id = goal.kind === 'docked' ? goal.id : goal.kind === 'dock' && goal.why === 'raid' ? goal.id : null;
    const st = id !== null ? findThing(state, id) : null;
    if (!st || st.kind !== 'station' || st.align !== 'hostile') return null;
    if (!this.gunsUp(st) && state.time - st.lastHit < 6 && st.hp <= 0) return null;
    if (goal.kind === 'dock' && !this.gunsUp(st)) return null;
    return { x: st.x, y: st.y, vx: 0, vy: 0, kind: 'station' };
  }

  // ----- the Engineer -----
  engineerCmd(foes, goal) {
    const state = this.state;
    const ship = state.ship;
    const cmd = { power: [], repair: null, tool: null };
    // Power: to the guns and the shield in a fight, to the engines and repairs when it is quiet.
    const fight = foes.length > 0 || goal.kind === 'boss';
    const total = powerAvailable(ship);
    const want = fight
      ? { weapons: 3, shields: 3, engines: 2, repair: 0 }
      : { weapons: 1, shields: 1, engines: 3, repair: 3 };
    let extra = total - 8;
    for (const sys of fight ? ['weapons', 'shields', 'repair'] : ['repair', 'engines', 'weapons']) {
      while (extra > 0 && want[sys] < B.POWER_MAX_PER_SYSTEM) {
        want[sys]++;
        extra--;
      }
    }
    while (extra < 0) {
      const sys = ['repair', 'engines', 'weapons', 'shields'].find((s) => want[s] > 0);
      want[sys]--;
      extra++;
    }
    for (const sys of ['repair', 'engines', 'weapons', 'shields']) {
      if (ship.power[sys] > want[sys]) cmd.power.push({ sys, delta: -1 });
    }
    if (powerUsed(ship) - cmd.power.length <= total) {
      for (const sys of ['weapons', 'shields', 'engines', 'repair']) {
        if (ship.power[sys] < want[sys]) {
          cmd.power.push({ sys, delta: 1 });
          break;
        }
      }
    }
    // Repairs: the worst part first.
    if (!ship.crew.queue.length && !ship.crew.moving) {
      let worst = -1;
      for (let i = 0; i < ship.nodes.length; i++) {
        if (ship.nodes[i].hp < 100 && (worst < 0 || ship.nodes[i].hp < ship.nodes[worst].hp)) worst = i;
      }
      if (worst >= 0) cmd.repair = { node: worst };
    }
    // The scanner pulse on coming into a system, and again when there is nothing known to go to.
    if (level(ship, 'scanner') && ship.pulseCool <= 0 && ship.fuel > 8) {
      const fresh = state.time - this.sectorSince < 5 && state.time - this.sectorSince > 0.5;
      const lost = goal.kind === 'goto' && goal.why === 'explore';
      if ((fresh || lost) && !this.scannedIn(state.sector)) {
        cmd.tool = { type: 'pulse' };
        this.scanned = { sector: state.sector, t: state.time };
      }
    }
    // A probe to the system the crew means to jump to, to see what is there.
    if (!cmd.tool && this.probeSystem !== null && this.probeSystem !== undefined && ship.probeStock > 0) {
      if (state.sectors[state.sector].links.includes(this.probeSystem))
        cmd.tool = { type: 'probe', system: this.probeSystem };
      this.probeSystem = null;
    }
    // A probe ahead to where the Captain is going to look.
    if (
      !cmd.tool &&
      goal.kind === 'goto' &&
      goal.why === 'explore' &&
      ship.probeStock > 1 &&
      state.time > (this.probeAt || 0)
    ) {
      // The unseen spot furthest from where the ship is going, within the probe's reach.
      const far = this.explorePlan()
        .spots.filter((q) => !q.seen && shipDist(state, q) < B.PROBE_RANGE && dist(q.x, q.y, goal.x, goal.y) > 900)
        .sort((a, b) => shipDist(state, b) - shipDist(state, a))[0];
      if (far) {
        cmd.tool = { type: 'probe', x: far.x, y: far.y };
        this.probeAt = state.time + 20;
      }
    }
    return cmd;
  }
  scannedIn(sector) {
    return this.scanned && this.scanned.sector === sector && this.state.time - this.scanned.t < 240;
  }

  // ----- docked: locks, boarding, trade -----
  dockedWork(goal, ins) {
    const state = this.state;
    const ship = state.ship;
    const place = findThing(state, ship.docked);
    if (!place) return;
    const what = goal.what;
    const time = state.time - goal.since;
    const undock = () => {
      // A ship with a gun that cannot turn waits at a base for its guns to deal with the pirates about.
      const about = hostileVessels(state).some((v) => shipDist(state, v) < 1500);
      if (what === 'trade' && about && !level(ship, 'nose') && time < 240) return;
      const cap = this.holder('captain');
      if (cap && state.players.every((p) => p.inside === null)) {
        ins[cap.id].captain = { dock: true };
        this.stationVisits[place.id] = state.time;
        this.goal = null;
      }
    };
    if (what === 'trade') {
      if (!this.trade || this.trade.id !== place.id) this.trade = this.planTrade(place);
      for (const p of state.players) {
        if (p.inside === null && !this.trade.done[p.id] && state.time > (this.boardAt || 0)) {
          ins[p.id].board = true;
        }
      }
      if (state.time > (this.boardAt || 0)) this.boardAt = state.time + 0.6;
      if (this.trade.finished && state.players.every((p) => p.inside === null)) undock();
      if (time > 120) {
        note(this.m, 'tradeTimeout');
        this.trade.finished = true;
        for (const p of state.players) this.trade.done[p.id] = true;
        undock();
      }
      return;
    }
    if (what === 'pod') {
      if (place.looted || !findDock(state, place.id)) return undock();
      if (place.alarm > 0) {
        this.ban(place.id, 150);
        return undock();
      }
      this.workLock(place, ins);
      if (time > 60) {
        this.ban(place.id, 1e9);
        undock();
      }
      return;
    }
    if (what === 'wreck' || what === 'hulk' || what === 'raid') {
      const boarders = this.boarders();
      const inside = state.players.filter((p) => p.inside === place.id);
      const plan =
        (this.visit && this.visit.id === place.id && this.visit) ||
        (this.visit = { id: place.id, out: false, since: state.time });
      if (place.lock !== 'open') {
        if (plan.out) return undock();
        this.workLock(place, ins);
        if (place.lockFails >= 2 || time > 150) {
          this.ban(place.id, 1e9);
          plan.out = true;
        }
        return;
      }
      const shieldReady = ship.shieldOn || ship.fuel <= 1 || state.sectors[state.sector].kind === 'sanctuary';
      if (!plan.out && shieldReady) {
        for (const p of boarders) {
          if (p.inside === null && p.lockedOut !== place.id && p.tele <= 0 && !plan.home?.[p.id])
            ins[p.id].board = true;
        }
      }
      // Pirates gather while the ship lies docked with a gun that cannot turn: the boarders come back before there
      // are too many of them to fight.
      const near = hostileVessels(state).filter((v) => shipDist(state, v) < 1400).length;
      if (!plan.out && what !== 'raid' && near >= 2 && !level(ship, 'nose') && inside.length) {
        plan.out = true;
        note(this.m, 'recallPirates');
      }
      // The ship is in trouble: call everyone home.
      if (ship.hull < hullMax(ship) * 0.3 && inside.length) {
        plan.out = true;
        note(this.m, 'recallHull');
        return undock();
      }
      const allHome = boarders.every((p) => p.inside === null && (plan.home?.[p.id] || p.lockedOut === place.id));
      const end = state.sectors.find((x) => x.boss);
      if (what === 'raid' && state.charts.includes(end.id)) plan.out = true;
      if ((plan.out || allHome) && !inside.length) {
        // A pirate base is tried again: the guards that fell stay down. A boarder who walked out goes back in at
        // once, one who was sent home by the teleporter only after a new docking.
        const tries = (this.raidTries ||= {});
        if (what === 'raid' && !plan.out && (tries[place.id] = (tries[place.id] || 0) + 1) < 4) {
          note(this.m, 'raidRetry');
          if (boarders.some((p) => p.lockedOut === place.id)) {
            this.ban(place.id, 3);
            return undock();
          }
          plan.home = {};
          this.inside = {};
          return;
        }
        this.ban(place.id, 1e9);
        return undock();
      }
      if (time > (what === 'raid' ? 600 : 420)) {
        note(this.m, 'boardTimeout');
        plan.out = true;
        this.ban(place.id, 1e9);
        return undock();
      }
      return;
    }
    if (what === 'none') return undock();
  }
  boarders() {
    const state = this.state;
    const ship = state.ship;
    // Who goes aboard: the Gunner and the Engineer. With pirates about and a gun that turns, the Gunner stays at it.
    const pirates = hostileVessels(state).some((v) => shipDist(state, v) < 1400);
    const gunnerStays = pirates && level(ship, 'nose') > 0 && state.players.length >= 3;
    return state.players.filter((p) => p.own === 'engineer' || (p.own === 'gunner' && !gunnerStays));
  }

  // The lock of a wreck, a pod or a hostile station, as a person works it.
  workLock(place, ins) {
    const state = this.state;
    const bk = place.breakin;
    const opener = this.holder('gunner') || this.holder('captain');
    if (!opener) return;
    const plan = this.lock && this.lock.id === place.id && this.lock.bk === bk ? this.lock : null;
    if (!bk || !bk.started) {
      if (state.time > (this.lockAt || 0)) {
        ins[opener.id].board = true;
        this.lockAt = state.time + 1;
      }
      return;
    }
    if (!plan) {
      this.lock = {
        id: place.id,
        bk,
        start: state.time + 3 + this.rng() * 3,
        next: 0,
        wrong: 0,
        press: null,
        entered: 0,
      };
      return;
    }
    if (state.time < plan.start) return;
    const order = (o) => (ins[opener.id].hack ||= []).push({ wreck: place.id, ...o });
    if (bk.kind === 'pipes') {
      if (state.time < plan.next) return;
      // One turn at a time, at a person's pace, now and then a wrong one that has to be turned back.
      plan.next = state.time + 0.9 + this.rng() * 0.8;
      const i = bk.tiles.findIndex((t, j) => t.rot !== bk.solution[j]);
      if (i < 0) return;
      const x = i % bk.w,
        y = Math.floor(i / bk.w);
      if (this.rng() < 0.15) {
        const j = Math.floor(this.rng() * bk.tiles.length);
        order({ x: j % bk.w, y: Math.floor(j / bk.w), dir: 1 });
        return;
      }
      const need = (bk.solution[i] - bk.tiles[i].rot + 4) % 4;
      order({ x, y, dir: need === 3 ? -1 : 1 });
      return;
    }
    if (bk.kind === 'dial') {
      this.needle(plan, bk, () => order({ stop: true }));
      return;
    }
    if (bk.kind === 'code') {
      // The Engineer finds the digits on the ring; the one at the lock types them in.
      const eng = this.holder('engineer');
      if (bk.stage < B.CODE_LEN) {
        if (eng) this.needle(plan, bk, () => ((ins[eng.id].engineer ||= {}).ring = true));
        return;
      }
      if (state.time < plan.next) return;
      plan.next = state.time + 0.5 + this.rng() * 0.4;
      const k = bk.entered.length;
      order({ digit: bk.code[k] });
    }
  }
  // Stopping a needle in its mark: a person presses when they see it come, a little early or late.
  needle(plan, bk, press) {
    const state = this.state;
    if (plan.stage !== bk.stage) {
      plan.stage = bk.stage;
      plan.press = null;
    }
    if (plan.press === null) {
      const way = dialWay(bk);
      let gap = ((bk.mark - bk.angle) * way) % (2 * Math.PI);
      if (gap < 0) gap += 2 * Math.PI;
      const t = gap / bk.speed;
      if (t < 0.25) return;
      plan.press = state.time + t + gauss(this.rng) * 0.06;
      return;
    }
    if (state.time >= plan.press) {
      press();
      plan.press = null;
      plan.stage = -1;
    }
  }

  // ----- trade -----
  planTrade(st) {
    return { id: st.id, done: {}, queue: {}, finished: false, jobs: false, start: this.state.time };
  }
  // What a player in a trading station asks for: one order at a time, then home through the airlock.
  tradeCmd(p, st, it, av) {
    const state = this.state;
    const ship = state.ship;
    const trade = this.trade && this.trade.id === st.id ? this.trade : (this.trade = this.planTrade(st));
    const role = p.own;
    // In a crew of two the Gunner's player also has the Engineer's role, which nobody else holds (R-1111).
    const roles = state.players.length < 3 && role === 'gunner' ? ['gunner', 'engineer'] : [role];
    const cmd = { mx: 0, my: 0 };
    if (trade.finished || trade.done[p.id]) {
      const h = this.goHome(p, it, av);
      if (this.trace && state.time - trade.start > 100 && Math.floor(state.time) !== Math.floor(state.time - 1 / 30))
        this.log(
          'home?',
          role,
          Math.round(av.x),
          Math.round(av.y),
          'entry',
          it.entry.x,
          it.entry.y,
          JSON.stringify(it.locks),
          JSON.stringify(h),
          JSON.stringify(this.walks[p.id] && { f: this.walks[p.id].found, n: this.walks[p.id].path.length }),
        );
      return h;
    }
    if (state.time < (trade.queue[p.id] || 0)) return cmd;
    trade.queue[p.id] = state.time + 0.4;
    if (this.trace && state.time - trade.start > 100)
      this.log('trade stuck', role, JSON.stringify(trade.asked), Math.round(av.x), Math.round(av.y));
    const prices = servicePrices(state, st);
    const orders = [];
    if (roles.includes('captain')) {
      // Ore is kept as fuel for the next jump while the tank holds no more than one.
      const keep = fuelMax(ship) > jumpFuel(ship) || state.sectors[state.sector].kind === 'sanctuary' ? 1 : 16;
      if (ship.ore >= keep) orders.push({ action: 'ore' });
      if (prices.refuel.need > 0 && state.purses.captain >= 1) orders.push({ action: 'refuel' });
    }
    if (roles.includes('engineer') && prices.repair.need > 2 && state.purses.engineer >= prices.repair.price)
      orders.push({ action: 'repair' });
    if (roles.includes('engineer') && ship.probeStock < 2 && state.purses.engineer >= prices.probes.price + 150)
      orders.push({ action: 'probes' });
    if (roles.includes('gunner') && prices.rockets.need > 0 && state.purses.gunner >= prices.rockets.price + 60)
      orders.push({ action: 'rockets' });
    if (
      roles.includes('captain') &&
      this.style.charts &&
      prices.chart.need &&
      state.purses.captain >= prices.chart.price + 300
    )
      orders.push({ action: 'chart' });
    if (orders.length) {
      // A service the ship no longer needs is not asked for again.
      const o = orders.find((x) => !(trade.asked ||= {})[role + x.action]);
      if (o) {
        trade.asked[role + o.action] = true;
        return { ...cmd, shop: [o] };
      }
    }
    // Parts in the stores go in at a shipyard.
    if (st.shipyard) {
      const fit = Object.keys(CATALOG).find(
        (id) =>
          roles.includes(CATALOG[id].role) &&
          kindOf(id) === 'part' &&
          stored(ship, id) > 0 &&
          !installBlocked(ship, id),
      );
      if (fit) return { ...cmd, shop: [{ action: 'install', item: fit }] };
    }
    for (const r of roles) {
      const buy = this.nextBuy(r, st);
      // Boarding gear is bought by its plain name, for the buyer's own role.
      if (buy && (!buy.includes('.') || r === role))
        return { ...cmd, shop: [{ action: 'buy', item: buy.split('.')[0] }] };
    }
    // The Captain looks at the jobs at the table in the bar.
    const hunting =
      this.power() >= this.style.boss - 0.6 && !state.charts.includes(state.sectors.find((x) => x.boss).id);
    if (roles.includes('captain') && !trade.jobs && !hunting) {
      const desk = it.desks.find((d) => d.type === 'jobs');
      if (desk) {
        const walk = this.walkTo(p, it, av, desk, { avoidStaff: true });
        if (walk.arrived || dist(av.x, av.y, desk.x, desk.y) < 18) {
          trade.queue[p.id] = 0;
          const list = listedAt(state, st);
          this.log('jobs desk', list.length, trade.lookedAt);
          if (trade.lookedAt) {
            trade.jobs = true;
            return this.takeJobs(st, list);
          }
          trade.lookedAt = true;
          return { mx: 0, my: 0, usePressed: true };
        }
        trade.queue[p.id] = 0;
        if (state.time - trade.start > 60) trade.jobs = true;
        return walk.cmd;
      }
      trade.jobs = true;
    }
    // Done: back to the airlock and out.
    trade.done[p.id] = true;
    if (Object.keys(trade.done).length >= state.players.length) trade.finished = true;
    trade.queue[p.id] = 0;
    return this.goHome(p, it, av);
  }
  takeJobs(st, list) {
    const state = this.state;
    const allowed = this.allowedTier();
    const want = [];
    const room = B.JOBS.max - state.jobs.taken.length;
    const hops = hopsFrom(state.sectors, state.sector);
    const kinds = this.style.jobs;
    const fits = list
      .filter((j) => kinds.includes(j.kind) && state.sectors[j.to.sector].tier <= allowed)
      .filter((j) => !j.limit || j.limit > 200 + hops[j.to.sector] * 160)
      .sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || b.pay - a.pay);
    for (const j of fits.slice(0, Math.min(room, 2))) want.push({ take: j.id });
    if (want.length) this.log('jobs', want.length, fits.map((j) => j.kind + j.pay).join(' '));
    return { mx: 0, my: 0, jobs: want };
  }

  // ----- inside -----
  insideCmd(p, place, goal) {
    const it = place.interior;
    const av = it.avatars.find((a) => a.player === p.id);
    if (!av) return {};
    if (it.trade) return { away: this.tradeCmd(p, place, it, av) };
    return { away: this.raidCmd(p, place, it, av, goal) };
  }
  // A boarder in a wreck or a hostile base: fight what sees them, take the loot home in trips, cut the vault open,
  // and leave before the reactor goes.
  raidCmd(p, place, it, av) {
    const state = this.state;
    const ship = state.ship;
    const plan =
      (this.inside[p.id] && this.inside[p.id].id === place.id && this.inside[p.id]) ||
      (this.inside[p.id] = { id: place.id, since: state.time, target: null });
    const visit = this.visit && this.visit.id === place.id ? this.visit : null;
    // Danger first: a guard or a turret in sight is shot at.
    const foes = [
      ...it.guards.filter((g) => awake(g) && g.hp > 0),
      ...it.turrets.filter((t) => t.hp > 0 && t.turned <= 0 && t.out <= 0),
    ];
    let foe = null;
    let fd = 200;
    const shot = (this.shotAt ||= new WeakMap());
    for (const g of foes) {
      const d = dist(g.x, g.y, av.x, av.y);
      const seen = shot.get(g);
      if (seen && seen.ignore > state.time) continue;
      if (d < fd && los(it, av.x, av.y, g.x, g.y)) {
        fd = d;
        foe = g;
      }
    }
    // A foe that takes no harm however long it is shot at (behind a corner, in a wall) is left be for a while.
    if (foe) {
      const seen = shot.get(foe);
      if (!seen || seen.hp !== foe.hp) shot.set(foe, { hp: foe.hp, since: state.time, ignore: 0 });
      else if (state.time - seen.since > 5) {
        seen.ignore = state.time + 30;
        note(this.m, 'foeIgnored');
      }
    }
    const home = { x: it.entry.x, y: it.entry.y };
    const carrying = av.carry.length;
    const full = carrying >= carryMax(ship, av);
    // How long the way home takes, against how long the reactor has.
    const backSeconds = (dist(av.x, av.y, home.x, home.y) * 1.6) / B.CREW_SPEED_FOOT + 10;
    const hurry = it.timer !== null && it.timer < backSeconds + 12;
    plan.hp0 = Math.max(plan.hp0 || 0, p.hp);
    const hurt = p.hp < 0.45 * plan.hp0;
    const done = visit && visit.out;
    const leave = hurry || hurt || done || state.time - plan.since > 300;
    if (this.trace && state.time - plan.since < 0.2)
      this.log(
        'inside',
        p.id,
        place.kind,
        'loot',
        it.loot.length,
        'leave',
        hurry,
        hurt,
        done,
        'full',
        full,
        'door',
        it.doorOpen,
        'vault',
        it.vault,
      );
    if (leave) return this.withFight(this.goHome(p, it, av, visit), foe, av, it);
    if (full) return this.withFight(this.goHome(p, it, av, null, false), foe, av, it);
    const reachable = this.reach(it, av);
    const survivor = it.loot.find((l) => l.type === 'survivor');
    const items = it.loot.filter((l) => reachable(l) && !(l.type === 'survivor' && carrying));
    const target = survivor && reachable(survivor) && !carrying ? survivor : nearest(items, av.x, av.y);
    if (target) {
      const d = dist(av.x, av.y, target.x, target.y);
      if (d < 10) {
        const press = state.time > (plan.useAt || 0);
        if (press) plan.useAt = state.time + 0.3;
        return this.withFight({ mx: 0, my: 0, usePressed: press }, foe, av, it);
      }
      return this.withFight(this.walkTo(p, it, av, target).cmd, foe, av, it);
    }
    const locked = !it.doorOpen && it.rooms[it.vault] && it.loot.some((l) => !reachable(l));
    if (locked) {
      const door = it.rooms[it.vault].door;
      if (dist(av.x, av.y, door.x, door.y) < 20)
        return this.withFight({ mx: 0, my: 0, use: true, aim: door }, foe, av, it);
      return this.withFight(this.walkTo(p, it, av, door, { near: 14 }).cmd, foe, av, it);
    }
    if (carrying) return this.withFight(this.goHome(p, it, av, null, false), foe, av, it);
    return this.withFight(this.goHome(p, it, av, visit), foe, av, it);
  }
  homeSpot(it) {
    const e = it.entry;
    const l = Math.hypot(e.nx || 0, e.ny || 0) || 1;
    return { x: e.x + (e.nx / l) * 10, y: e.y + (e.ny / l) * 10 };
  }
  // Shoot at a foe in sight while doing the rest; stand still to shoot when it is close.
  withFight(cmd, foe, av) {
    if (!foe) return cmd;
    const aim = leadAim(null, av, foe, B.RIFLE_SPEED);
    const err = gauss(this.rng) * 3;
    const out = { ...cmd, aim: { x: aim.x + err, y: aim.y - err }, fire: true };
    if (dist(av.x, av.y, foe.x, foe.y) < 150) {
      out.mx = 0;
      out.my = 0;
      out.usePressed = false;
      out.use = false;
    }
    if (
      av.grenades > 0 &&
      dist(av.x, av.y, foe.x, foe.y) > 60 &&
      dist(av.x, av.y, foe.x, foe.y) < 120 &&
      this.rng() < 0.02
    )
      out.grenade = { x: foe.x, y: foe.y };
    return out;
  }
  // Which loot can be walked to from where the boarder stands.
  reach(it, av) {
    // Worked out again every second or so, or when the boarder has moved to another tile far off.
    const c = (this.reachCache ||= new Map());
    const key = av.player;
    const tx = Math.floor(av.x / TILE),
      ty = Math.floor(av.y / TILE);
    let e = c.get(key);
    if (
      !e ||
      e.it !== it ||
      this.state.time > e.until ||
      Math.abs(e.tx - tx) + Math.abs(e.ty - ty) > 6 ||
      e.tiles !== it.tiles
    ) {
      e = { it, tx, ty, tiles: it.tiles, until: this.state.time + 1, ways: waysFrom(it, tx, ty) };
      c.set(key, e);
    }
    const ways = e.ways;
    return (l) => ways.steps[Math.floor(l.y / TILE) * it.w + Math.floor(l.x / TILE)] < Infinity;
  }
  // Walk to a spot along the floor, taking the lift or the stairs where the way goes to another floor.
  walkTo(p, it, av, spot, o = {}) {
    const state = this.state;
    const key = `${Math.floor(spot.x)},${Math.floor(spot.y)}`;
    const w = (this.walks ||= {});
    let walk = w[p.id];
    const d = dist(av.x, av.y, spot.x, spot.y);
    if (d < (o.near || 6)) return { arrived: true, cmd: { mx: 0, my: 0, aim: spot } };
    if (!walk || walk.key !== key || state.time > walk.until || !walk.path.length) {
      const cost = o.avoidStaff ? (x, y) => (inStaff(it, { x: x * TILE + 8, y: y * TILE + 8 }) ? 40 : 1) : null;
      const ways = waysFrom(it, Math.floor(av.x / TILE), Math.floor(av.y / TILE), cost);
      const path = wayTo(it, ways, Math.floor(spot.x / TILE), Math.floor(spot.y / TILE));
      walk = w[p.id] = {
        key,
        path: [...path, { x: spot.x, y: spot.y }],
        until: state.time + 1.5,
        found: path.length > 0,
      };
    }
    while (walk.path.length > 1 && dist(av.x, av.y, walk.path[0].x, walk.path[0].y) < 5) walk.path.shift();
    const next = walk.path[0];
    const cmd = { mx: 0, my: 0, aim: next };
    // A way to another floor: the next spot is far off, and the use key takes the boarder there.
    if (
      walk.path.length > 1 &&
      dist(next.x, next.y, walk.path[1].x, walk.path[1].y) > TILE * 3 &&
      dist(av.x, av.y, next.x, next.y) < 8
    ) {
      if (linkAt(it, av) && state.time > (walk.used || 0)) {
        walk.used = state.time + 1;
        walk.path.shift();
        return { arrived: false, cmd: { ...cmd, usePressed: true } };
      }
    }
    if (!walk.found && it.locks.length) {
      // The way in is shut: the inner door of the airlock opens with its button, from beside it.
      const k = it.airlocks.indexOf(it.entry);
      const door = it.doors.find((x) => x.kind === 'lock' && x.room === it.entry.room);
      if (door && k >= 0) {
        if (dist(av.x, av.y, door.x, door.y) > 20) {
          // To the floor next to the door, on this side of it.
          const ways = waysFrom(it, Math.floor(av.x / TILE), Math.floor(av.y / TILE));
          let best = null;
          for (const i of door.tiles) {
            const tx = i % it.w,
              ty = Math.floor(i / it.w);
            for (const [ax, ay] of [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ]) {
              const j = (ty + ay) * it.w + tx + ax;
              if (ways.steps[j] < (best ? best.s : Infinity)) best = { s: ways.steps[j], tx: tx + ax, ty: ty + ay };
            }
          }
          if (best) {
            const path = wayTo(it, ways, best.tx, best.ty);
            const next = path.find((q) => dist(q.x, q.y, av.x, av.y) > 5) || {
              x: best.tx * TILE + 8,
              y: best.ty * TILE + 8,
            };
            const dx = next.x - av.x,
              dy = next.y - av.y;
            const l = Math.hypot(dx, dy) || 1;
            return { arrived: false, cmd: { mx: dx / l, my: dy / l, aim: next } };
          }
        }
        if (it.locks[k].open === 'outer' && !it.locks[k].busy && state.time > (walk.pressed || 0)) {
          walk.pressed = state.time + 2.5;
          walk.until = state.time + 2;
          return { arrived: false, cmd: { mx: 0, my: 0, usePressed: true } };
        }
        walk.until = Math.min(walk.until, state.time + 0.3);
        return { arrived: false, cmd: { mx: 0, my: 0 } };
      }
    }
    const dx = next.x - av.x,
      dy = next.y - av.y;
    const l = Math.hypot(dx, dy) || 1;
    cmd.mx = dx / l;
    cmd.my = dy / l;
    return { arrived: false, cmd };
  }
  // Back to the airlock and out through it, with what is carried.
  goHome(p, it, av, visit = null, out = true) {
    const state = this.state;
    const e = it.entry;
    const d = dist(av.x, av.y, e.x, e.y);
    if (d < TILE * 1.5) {
      if (!hatchOpen(it)) {
        const k = lockNear(it, av);
        if (k >= 0 && !it.locks[k].busy && state.time > (this.cycleAt || 0)) {
          this.cycleAt = state.time + 2;
          return { mx: 0, my: 0, usePressed: true };
        }
        return { mx: 0, my: 0 };
      }
      if (!out) return { mx: 0, my: 0 };
      if (visit) (visit.home ||= {})[p.id] = true;
      return { mx: 0, my: 0, usePressed: true };
    }
    return this.walkTo(p, it, av, this.homeSpot(it), { avoidStaff: it.trade }).cmd;
  }
}

// ---------- one game ----------
export function runGame({
  seed,
  size,
  style,
  crew: players = 3,
  start = null,
  minutes = 90,
  dt = 1 / 30,
  trace = false,
}) {
  const state = createState(seed, { size });
  // A what-if, not the game as it is: the ship starts with the nose turret fitted (--start nose).
  if (start === 'nose') {
    state.ship.mods.nose = 1;
    state.ship.owned.nose = 1;
  }
  addPlayer(state, 'GUNNER');
  if (players >= 3) addPlayer(state, 'ENGINEER');
  state.events.length = 0;
  const m = newMetrics({ seed, size, style, crew: players, start });
  const crew = new Crew(state, style, seed, m, trace);
  const end = minutes * 60;
  let lastMin = -1;
  let lastSector = state.sector;
  const visited = new Set([0]);
  let lastHull = state.ship.hull,
    lastShield = state.ship.shield;
  const damageLog = [];
  let moneyAt = 0,
    lastMoney = 0,
    lastMove = { x: 0, y: 0, t: 0 };
  const coarse = dt;
  while (!state.over && !state.won && state.time < end) {
    const t = state.time;
    // The game's own step inside a hostile place and in a fight, where small and fast things meet; a longer one
    // otherwise, to be quick enough for many games.
    const fine =
      state.players.some((p) => {
        if (p.inside === null) return false;
        const place = findThing(state, p.inside);
        return !!place && !!place.interior && !place.interior.trade;
      }) || state.vessels.some((v) => v.hp > 0 && enemies(state, v.side, CREW) && shipDist(state, v) < 800);
    dt = fine ? 1 / 60 : coarse;
    if (minute(t) !== lastMin) {
      lastMin = minute(t);
      const ship = state.ship;
      m.minutes.push({
        t: lastMin,
        purses: { ...state.purses },
        tier: state.sectors[state.sector].tier,
        strength: strength(ship),
        hull: Math.round((ship.hull / hullMax(ship)) * 100) / 100,
        fuel: Math.round(ship.fuel),
        sector: state.sector,
        parts: Object.keys(ship.mods).filter((id) => ship.mods[id] > 0 && kindOf(id) === 'part').length,
      });
    }
    const ins = crew.inputs(dt);
    if (trace && Math.floor(state.time / 5) !== Math.floor((state.time - dt) / 5)) {
      const sh = state.ship;
      const g = crew.goal || {};
      console.log(
        `  t=${state.time.toFixed(0)} pos=${sh.x.toFixed(0)},${sh.y.toFixed(0)} v=${Math.hypot(sh.vx, sh.vy).toFixed(0)} ` +
          `goal=${g.kind}/${g.why || g.what || ''} docked=${sh.docked} fuel=${sh.fuel.toFixed(1)} hull=${sh.hull.toFixed(0)} ` +
          `purses=${ROLES.map((r) => state.purses[r]).join('/')} inside=${state.players.map((p) => p.inside).join(',')} ` +
          `foes=${hostileVessels(state).length} ore=${sh.ore} str=${strength(sh)}`,
      );
    }
    const shop = [];
    for (const p of state.players) {
      for (const o of (ins[p.id].away && ins[p.id].away.shop) || []) shop.push({ ...o, role: p.own });
      if (ins[p.id].away && ins[p.id].away.shop) {
        ins[p.id].shop = ins[p.id].away.shop;
        delete ins[p.id].away.shop;
      }
      if (ins[p.id].away && ins[p.id].away.jobs) {
        ins[p.id].jobs = ins[p.id].away.jobs;
        delete ins[p.id].away.jobs;
      }
    }
    const before = { ...state.purses };
    const insideBefore = Object.fromEntries(state.players.map((p) => [p.id, p.inside]));
    const docked = state.ship.docked;
    stepPlayers(state, ins, dt);
    // What was paid this step, by the order that paid it.
    for (const role of ROLES) {
      const paid = before[role] - state.purses[role];
      if (paid <= 0) continue;
      const o = shop.find((x) => x.role === role) || { action: 'annat' };
      const cat = o.action === 'buy' ? 'köp' : o.action;
      m.spend[cat] = (m.spend[cat] || 0) + paid;
      m.spendByRole[role] += paid;
      if (o.action === 'buy') {
        const id = forBuyer(o.item, role);
        m.purchases.push({
          t: Math.round(state.time),
          item: id,
          role,
          price: paid,
          tier: state.sectors[state.sector].tier,
        });
      }
    }
    // Damage, and what it came from.
    const ship = state.ship;
    // A shield that is switched off runs down by itself: that is no damage.
    const lost = Math.max(0, lastHull - ship.hull) + (ship.shieldOn ? Math.max(0, lastShield - ship.shield) : 0);
    if (lost > 0.001) {
      const cause = damageCause(state, docked);
      m.damage[cause] = (m.damage[cause] || 0) + lost;
      const tier = state.sectors[state.sector].tier;
      m.damageByTier[tier] = (m.damageByTier[tier] || 0) + lost;
      if (lastHull > ship.hull) damageLog.push({ t: state.time, cause, hull: lastHull - ship.hull });
    }
    lastHull = ship.hull;
    lastShield = ship.shield;
    if (ship.shieldOn) m.shieldOnSeconds += dt;
    {
      const g = crew.goal || { kind: 'idle' };
      const k =
        g.kind === 'docked'
          ? 'vid ' + g.what
          : g.kind === 'dock'
            ? 'på väg: ' + (g.why || '')
            : g.kind + (g.why ? ' ' + g.why : '');
      m.timeIn[k] = (m.timeIn[k] || 0) + dt;
    }
    if (ship.fuel <= 0 && !ship.docked) m.adriftSeconds += dt;
    for (const e of state.events) {
      if (
        trace &&
        ![
          'shot',
          'shieldHit',
          'tileTurned',
          'rifle',
          'hullHit',
          'refined',
          'pickup',
          'ore',
          'found',
          'dialMiss',
          'lockWait',
          'packFull',
          'pirateShot',
          'otherShot',
          'rockBroken',
          'scanStart',
          'scanClear',
          'ringTurning',
          'lockCycling',
          'lockOpen',
          'returned',
          'boarded',
          'dialHit',
          'deskUsed',
          'ringDone',
          'probe',
          'repaired',
          'shieldOn',
          'shieldOff',
          'scanOver',
          'wave',
          'digitFound',
          'lockBlocked',
          'rearmed',
          'pdHit',
          'rocketHit',
          'heavyFired',
          'dartBuilt',
          'hit',
          'turretShot',
          'guardShot',
          'footstep',
          'takeDown',
          'floor',
          'breached',
          'doorOpen',
          'noPower',
          'powerLost',
          'partCritical',
          'weaponsOffline',
          'jumpBroken',
          'cannotBuy',
          'teleCharging',
          'lockedOut',
          'breakinOpened',
        ].includes(e.type)
      )
        console.log('    ev', JSON.stringify(e));
      observe(state, m, e, insideBefore, crew);
    }
    state.events.length = 0;
    if (state.sector !== lastSector) {
      lastSector = state.sector;
      m.jumps++;
      if (!visited.has(state.sector)) {
        visited.add(state.sector);
        m.systems++;
      }
      const tier = state.sectors[state.sector].tier;
      if (tier > m.maxTier) m.maxTier = tier;
      if (m.tierAt[tier] === null) m.tierAt[tier] = Math.round(state.time);
      if (state.sectors[state.sector].boss && m.bossSystemAt === null) m.bossSystemAt = Math.round(state.time);
    }
    // A crew that gets nowhere for a long while is stuck: the game is stopped and counted as such.
    const money = state.purses.captain + state.purses.gunner + state.purses.engineer;
    if (money !== lastMoney || state.sector !== lastMove.sector) {
      lastMoney = money;
      moneyAt = state.time;
    }
    if (dist(ship.x, ship.y, lastMove.x, lastMove.y) > 200 || state.sector !== lastMove.sector) {
      lastMove = { x: ship.x, y: ship.y, t: state.time, sector: state.sector };
    }
    if (state.time - moneyAt > 900 && state.time - lastMove.t > 300) {
      m.stuck = {
        t: Math.round(state.time),
        goal: crew.goal && crew.goal.kind,
        fuel: Math.round(ship.fuel),
        docked: !!ship.docked,
      };
      break;
    }
    if (state.time - moneyAt > 1500) {
      m.stuck = {
        t: Math.round(state.time),
        goal: crew.goal && crew.goal.kind,
        fuel: Math.round(ship.fuel),
        noMoney: true,
      };
      break;
    }
  }
  m.endTime = Math.round(state.time);
  m.end = state.won ? 'won' : state.over ? 'lost' : m.stuck ? 'stuck' : 'time';
  if (state.over) {
    const recent = damageLog.filter((d) => d.t > state.time - 20);
    const by = {};
    for (const d of recent) by[d.cause] = (by[d.cause] || 0) + d.hull;
    m.cause = Object.entries(by).sort((a, b) => b[1] - a[1])[0]?.[0] || 'okänt';
  }
  m.final = {
    purses: { ...state.purses },
    strength: strength(state.ship),
    tier: state.sectors[state.sector].tier,
    mods: Object.fromEntries(Object.entries(state.ship.mods).filter(([, v]) => v > 0)),
    stored: Object.keys(CATALOG).filter((id) => stored(state.ship, id) > 0),
    charts: state.charts.length,
    standing: { ...state.standing },
  };
  m.earned = Object.values(m.income).reduce((a, b) => a + b, 0);
  return m;
}

// What the damage of this step came from, as well as it can be told.
function damageCause(state, docked) {
  const ship = state.ship;
  if (ship.heat > 0) return 'stjärnan';
  if (state.events.some((e) => e.type === 'wreckExploded') && docked) return 'vrak som sprängdes';
  const near = (v, r) => dist(v.x, v.y, ship.x, ship.y) < r;
  if (
    thingsOf(state, 'station').some(
      (st) => st.align === 'hostile' && near(st, B.STATION_RANGE + 60) && st.guns.some((g) => g.hp > 0),
    )
  )
    return 'stationskanoner';
  const foes = hostileVessels(state).filter((v) => near(v, 1300));
  if (foes.some((v) => v.kind === 'cruiser')) return 'kryssaren';
  if (foes.some((v) => v.side === PIRATE))
    return foes.some((v) => v.kind === 'gunboat') ? 'pirater (med gunboat)' : 'pirater';
  if (foes.length) return 'jägare eller fraktioner';
  if (ship.ramCooldown > 0.9) return 'asteroider';
  if (hostileVessels(state).length) return 'pirater';
  return 'okänt';
}

function observe(state, m, e, insideBefore, crew) {
  const add = (src, n) => {
    if (!n) return;
    m.income[src] += n;
    const k = minute(state.time);
    const row = (m.incomeByMin[k] ||= {});
    row[src] = (row[src] || 0) + n;
  };
  switch (e.type) {
    case 'kill':
      add('pirater', e.bounty);
      if (e.by === undefined || e.bounty || e.side === PIRATE)
        m.kills[e.kind] = (m.kills[e.kind] || 0) + (e.side === PIRATE ? 1 : 0);
      break;
    case 'crewBeaten':
      add('pirater', e.bounty);
      break;
    case 'salvage':
      add('bärgning', e.value);
      break;
    case 'deposit': {
      const place = insideBefore[e.player] !== undefined ? findThing(state, insideBefore[e.player]) : null;
      add(place && place.kind === 'station' ? 'stationsvalv' : 'vrak', e.credits);
      break;
    }
    case 'podLooted':
      add('pods', e.credits);
      m.boarded.pod++;
      break;
    case 'oreSold':
      add('malm', e.credits);
      break;
    case 'jobDone':
      add('uppdrag', e.pay);
      m.jobs.done++;
      m.jobs.pay += e.pay;
      m.jobs.byKind[e.kind] = (m.jobs.byKind[e.kind] || 0) + 1;
      break;
    case 'jobFailed':
      m.jobs.failed++;
      break;
    case 'jobTaken':
      m.jobs.taken++;
      break;
    case 'distressSaved':
      add('nödanrop', e.reward || 0);
      m.notes.distress = (m.notes.distress || 0) + 1;
      break;
    case 'sold':
      add('sålt', e.credits);
      break;
    case 'boarded':
      if (!e.trade) {
        const t = findThing(state, e.wreck);
        if (t && crew.visit && !crew.visit.counted) {
          crew.visit.counted = true;
          m.boarded[t.kind === 'station' ? 'station' : t.crew ? 'hulk' : 'wreck']++;
        }
      }
      break;
    case 'lockFailed': {
      const t = findThing(state, e.wreck);
      const k = e.kind || (t && t.kind) || 'wreck';
      m.lockFails[k] = (m.lockFails[k] || 0) + 1;
      break;
    }
    case 'teleported':
      m.teleported++;
      break;
    case 'wreckExploded':
      m.wrecksBlown++;
      break;
    case 'refuelled':
      m.fuelBought += e.amount;
      break;
    case 'installed':
      m.installs.push({ t: Math.round(state.time), item: e.item });
      break;
    case 'laneOpen':
      m.bossChartAt = Math.round(state.time);
      break;
    case 'chart':
      if (state.sectors[e.sector].boss && m.bossChartAt === null) m.bossChartAt = Math.round(state.time);
      break;
    default:
  }
}

// ---------- many games, on all cores ----------
function parseArgs(argv) {
  const a = {
    crew: '3',
    start: null,
    games: 4,
    size: 'all',
    styles: STYLE_NAMES.join(','),
    minutes: 90,
    workers: 4,
    seed: 1,
    dt: 30,
    out: null,
    trace: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--games') a.games = +v;
    else if (k === '--size') a.size = v;
    else if (k === '--styles') a.styles = v;
    else if (k === '--minutes') a.minutes = +v;
    else if (k === '--workers') a.workers = +v;
    else if (k === '--seed') a.seed = +v;
    else if (k === '--dt') a.dt = +v;
    else if (k === '--out') a.out = v;
    else if (k === '--tables') a.tables = v;
    else if (k === '--crew') a.crew = v;
    else if (k === '--start') a.start = v;
    else if (k === '--trace') {
      a.trace = true;
      continue;
    } else continue;
    i++;
  }
  return a;
}

export function gameList(a) {
  const sizes = a.size === 'all' ? ['short', 'medium', 'long'] : [a.size];
  const styles = a.styles.split(',');
  const games = [];
  for (let g = 0; g < a.games; g++)
    for (const size of sizes)
      for (const style of styles)
        for (const crew of String(a.crew).split(',').map(Number))
          games.push({ seed: a.seed + g, size, style, crew, start: a.start, minutes: a.minutes, dt: 1 / a.dt });
  return games;
}

async function runAll(a) {
  const games = gameList(a);
  const results = [];
  const t0 = Date.now();
  if (a.workers <= 1 || games.length === 1) {
    for (const g of games) {
      results.push(runGame({ ...g, trace: a.trace }));
      process.stderr.write(`\r${results.length}/${games.length}`);
    }
  } else {
    let next = 0;
    await Promise.all(
      Array.from(
        { length: Math.min(a.workers, games.length) },
        () =>
          new Promise((resolve, reject) => {
            const w = new Worker(SELF, { workerData: { worker: true } });
            const feed = () => {
              if (next >= games.length) {
                w.terminate();
                resolve();
                return;
              }
              w.postMessage(games[next++]);
            };
            w.on('message', (r) => {
              results.push(r);
              process.stderr.write(`\r${results.length}/${games.length}  ${Math.round((Date.now() - t0) / 1000)} s`);
              feed();
            });
            w.on('error', reject);
            feed();
          }),
      ),
    );
  }
  process.stderr.write('\n');
  return { args: a, seconds: Math.round((Date.now() - t0) / 1000), results };
}

// ---------- the tables for docs/economy-sim.md ----------
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const median = (xs) => {
  if (!xs.length) return NaN;
  const v = [...xs].sort((a, b) => a - b);
  return v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
};
const r0 = (x) => (Number.isFinite(x) ? String(Math.round(x)) : '–');
const r1 = (x) => (Number.isFinite(x) ? (Math.round(x * 10) / 10).toString().replace('.', ',') : '–');
const pct = (a, b) => (b ? Math.round((a / b) * 100) + ' %' : '–');
const SIZE_SV = { short: 'kort', medium: 'mellan', long: 'lång' };
const row = (cells) => '| ' + cells.join(' | ') + ' |';
const head = (cells) => [row(cells), row(cells.map(() => '---'))];

export function tables(results) {
  const L = [];
  const sizes = ['short', 'medium', 'long'].filter((z) => results.some((r) => r.size === z));
  const styles = STYLE_NAMES.filter((st) => results.some((r) => r.style === st));
  const groups = [];
  for (const size of sizes)
    for (const style of styles)
      groups.push({ size, style, rs: results.filter((r) => r.size === size && r.style === style) });
  const name = (g) => `${SIZE_SV[g.size]}, ${STYLES[g.style].name}`;
  // 1. how the games ended
  L.push('### Hur spelen slutade', '');
  L.push(
    ...head([
      'Karta, stil',
      'Spel',
      'Vann',
      'Förlorade',
      'Tiden tog slut',
      'Fastnade',
      'Längd, min (medel)',
      'Högsta farlighet (medel)',
      'Nådde nivå 2',
      'Nådde nivå 3',
      'Tog kartan till slutet',
      'Nådde slutet',
    ]),
  );
  for (const g of groups) {
    const n = g.rs.length;
    const c = (k) => g.rs.filter((r) => r.end === k).length;
    L.push(
      row([
        name(g),
        n,
        c('won'),
        c('lost'),
        c('time'),
        c('stuck'),
        r0(mean(g.rs.map((r) => r.endTime / 60))),
        r1(mean(g.rs.map((r) => r.maxTier))),
        pct(g.rs.filter((r) => r.maxTier >= 2).length, n),
        pct(g.rs.filter((r) => r.maxTier >= 3).length, n),
        pct(g.rs.filter((r) => r.bossChartAt !== null).length, n),
        pct(g.rs.filter((r) => r.bossSystemAt !== null).length, n),
      ]),
    );
  }
  // 2. income by source, per minute, over time
  const buckets = [
    [0, 10],
    [10, 20],
    [20, 30],
    [30, 45],
    [45, 60],
    [60, 75],
    [75, 90],
  ];
  L.push('', '### Inkomst per minut och källa över tid (alla spel, krediter per kassa och minut)', '');
  L.push(...head(['Minuter', 'Spel med', ...SOURCES.filter((x) => x !== 'annat'), 'Summa']));
  for (const [a, b] of buckets) {
    const alive = results.filter((r) => r.endTime / 60 > a);
    if (!alive.length) continue;
    const per = {};
    let mins = 0;
    for (const r of alive) {
      const until = Math.min(b, r.endTime / 60);
      mins += until - a;
      for (let k = a; k < until; k++)
        for (const [src, v] of Object.entries(r.incomeByMin[k] || {})) per[src] = (per[src] || 0) + v;
    }
    const cells = SOURCES.filter((x) => x !== 'annat').map((src) => r0((per[src] || 0) / mins));
    const sum = Object.values(per).reduce((x, y) => x + y, 0) / mins;
    L.push(row([`${a}–${b}`, alive.length, ...cells, r0(sum)]));
  }
  // 3. income share by style
  L.push('', '### Varifrån pengarna kom, per stil (andel av allt som tjänades)', '');
  L.push(...head(['Stil', ...SOURCES.filter((x) => x !== 'annat'), 'Tjänat per kassa (medel)', 'Per minut']));
  for (const style of styles) {
    const rs = results.filter((r) => r.style === style);
    const tot = {};
    for (const r of rs) for (const [k, v] of Object.entries(r.income)) tot[k] = (tot[k] || 0) + v;
    const all = Object.values(tot).reduce((a, b) => a + b, 0);
    const minutes = rs.reduce((a, r) => a + r.endTime / 60, 0);
    L.push(
      row([
        STYLES[style].name,
        ...SOURCES.filter((x) => x !== 'annat').map((k) => pct(tot[k] || 0, all)),
        r0(all / rs.length),
        r0(all / minutes),
      ]),
    );
  }
  // 4. credits on hand over time
  L.push('', '### Pengar i kassan över tid (medel av de tre kassorna; median över spelen som pågick)', '');
  const at = [5, 10, 15, 20, 30, 45, 60, 75, 89];
  L.push(...head(['Karta, stil', ...at.map((t) => `${t} min`)]));
  for (const g of groups) {
    const cells = at.map((t) => {
      const v = g.rs
        .map((r) => r.minutes[t])
        .filter(Boolean)
        .map((m) => (m.purses.captain + m.purses.gunner + m.purses.engineer) / 3);
      return v.length ? r0(median(v)) : '–';
    });
    L.push(row([name(g), ...cells]));
  }
  L.push('', '### Hur mycket av det tjänade som spenderades', '');
  L.push(
    ...head([
      'Stil',
      'Tjänat per kassa',
      'Spenderat per kassa',
      'Andel spenderad',
      'varav köp',
      'varav bränsle',
      'varav lagning',
      'varav annat',
    ]),
  );
  for (const style of styles) {
    const rs = results.filter((r) => r.style === style);
    const earned = mean(rs.map((r) => r.earned));
    const spent = mean(rs.map((r) => (r.spendByRole.captain + r.spendByRole.gunner + r.spendByRole.engineer) / 3));
    const cat = (k) => mean(rs.map((r) => (r.spend[k] || 0) / 3));
    const other = spent - cat('köp') - cat('refuel') - cat('repair');
    L.push(
      row([
        STYLES[style].name,
        r0(earned),
        r0(spent),
        pct(spent, earned),
        r0(cat('köp')),
        r0(cat('refuel')),
        r0(cat('repair')),
        r0(other),
      ]),
    );
  }
  // 5. when each thing is bought
  L.push('', '### När sakerna köptes (första köpet; minuter från start)', '');
  L.push(
    ...head(['Sak', 'Köpt i andel av spelen', 'Median, min', 'Tidigast', 'Senast', 'Pris (medel)', 'Farlighet då']),
  );
  const items = {};
  for (const r of results) {
    const seen = new Set();
    for (const p of r.purchases) {
      const id = p.item.split('.')[0];
      if (seen.has(id)) continue;
      seen.add(id);
      (items[id] ||= []).push(p);
    }
  }
  const names = (id) =>
    CATALOG[id] ? CATALOG[id].name : CATALOG[id + '.captain'] ? CATALOG[id + '.captain'].name : id;
  const order = Object.entries(items).sort((a, b) => median(a[1].map((p) => p.t)) - median(b[1].map((p) => p.t)));
  for (const [id, ps] of order)
    L.push(
      row([
        `${names(id)} (${id})`,
        pct(ps.length, results.length),
        r0(median(ps.map((p) => p.t / 60))),
        r0(Math.min(...ps.map((p) => p.t / 60))),
        r0(Math.max(...ps.map((p) => p.t / 60))),
        r0(mean(ps.map((p) => p.price))),
        r1(mean(ps.map((p) => p.tier))),
      ]),
    );
  const never = Object.keys(CATALOG)
    .map((id) => id.split('.')[0])
    .filter((id, i, a) => a.indexOf(id) === i && !items[id]);
  L.push('', `Aldrig köpta: ${never.map((id) => `${names(id)} (${id})`).join(', ')}.`);
  // 6. losses
  L.push('', '### Förlorade skepp', '');
  const lost = results.filter((r) => r.end === 'lost');
  const byCause = {};
  for (const r of lost) byCause[r.cause] = (byCause[r.cause] || 0) + 1;
  L.push(...head(['Orsak (det som gjorde mest skada de sista 20 sekunderna)', 'Antal', 'Andel']));
  for (const [k, v] of Object.entries(byCause).sort((a, b) => b[1] - a[1])) L.push(row([k, v, pct(v, lost.length)]));
  L.push('', ...head(['Farlighet där skeppet förlorades', 'Antal', 'Minut (median)', 'Styrka (medel)']));
  for (let t = 0; t <= 3; t++) {
    const rs = lost.filter((r) => r.final.tier === t);
    if (rs.length)
      L.push(row([t, rs.length, r0(median(rs.map((r) => r.endTime / 60))), r1(mean(rs.map((r) => r.final.strength)))]));
  }
  // 7. danger and strength
  L.push('', '### Farlighet och skeppets styrka', '');
  L.push(
    ...head([
      'Farlighet',
      'Speltimmar där',
      'Styrka (medel)',
      'Skrov kvar (medel)',
      'Förluster per timme där',
      'Skada per minut där',
      'Första ankomst, min (median)',
      'Styrka vid ankomst',
    ]),
  );
  for (let t = 0; t <= 3; t++) {
    const ms = results.flatMap((r) => r.minutes.filter((m) => m.tier === t));
    if (!ms.length) continue;
    const hours = ms.length / 60;
    const deaths = lost.filter((r) => r.final.tier === t).length;
    const dmg = results.reduce((a, r) => a + (r.damageByTier ? r.damageByTier[t] || 0 : 0), 0);
    const arrivals = results.filter((r) => r.tierAt[t] !== null && t > 0);
    const arrStr = arrivals.map((r) => (r.minutes[Math.floor(r.tierAt[t] / 60)] || r.minutes.at(-1)).strength);
    L.push(
      row([
        t,
        r1(hours),
        r1(mean(ms.map((m) => m.strength))),
        pct(mean(ms.map((m) => m.hull)), 1),
        r1(deaths / hours),
        r0(dmg / ms.length),
        t ? r0(median(arrivals.map((r) => r.tierAt[t] / 60))) : '0',
        t ? r1(mean(arrStr)) : '1',
      ]),
    );
  }
  // 8. the end
  L.push('', '### Vägen till slutet', '');
  const charted = results.filter((r) => r.bossChartAt !== null);
  const reached = results.filter((r) => r.bossSystemAt !== null);
  const won = results.filter((r) => r.end === 'won');
  L.push(...head(['', 'Spel', 'Minut (median)', 'Tidigast', 'Senast']));
  for (const [label, rs, f] of [
    ['Kartan till slutet tagen', charted, (r) => r.bossChartAt],
    ['Framme i slutsystemet', reached, (r) => r.bossSystemAt],
    ['Kryssaren nedskjuten (vunnit)', won, (r) => r.endTime],
  ])
    L.push(
      row([
        label,
        rs.length,
        r0(median(rs.map((r) => f(r) / 60))),
        r0(Math.min(...rs.map((r) => f(r) / 60))),
        r0(Math.max(...rs.map((r) => f(r) / 60))),
      ]),
    );
  const raids = results.reduce((a, r) => a + (r.boarded.station || 0), 0);
  L.push('', `Bordningar av piratbaser: ${raids} i ${results.filter((r) => r.boarded.station).length} spel.`);
  // 9. time
  L.push('', '### Vad tiden gick till (andel av all speltid)', '');
  const time = {};
  let total = 0;
  for (const r of results)
    for (const [k, v] of Object.entries(r.timeIn)) {
      const key = k.startsWith('på väg')
        ? k.includes('trade')
          ? 'flyga till station'
          : 'flyga till vrak, pod, uppdrag'
        : k;
      time[key] = (time[key] || 0) + v;
      total += v;
    }
  L.push(...head(['Vad', 'Andel']));
  for (const [k, v] of Object.entries(time).sort((a, b) => b[1] - a[1]))
    if (v / total > 0.005) L.push(row([k, pct(v, total)]));
  // 10. other counts
  const sum = (f) => results.reduce((a, r) => a + f(r), 0);
  const hours = sum((r) => r.endTime) / 3600;
  L.push('', '### Övrigt, per speltimme', '');
  L.push(...head(['', 'Per timme']));
  L.push(row(['Nedskjutna fighters', r1(sum((r) => r.kills.fighter || 0) / hours)]));
  L.push(row(['Nedskjutna gunboats', r1(sum((r) => r.kills.gunboat || 0) / hours)]));
  L.push(row(['Vrak bordade', r1(sum((r) => r.boarded.wreck) / hours)]));
  L.push(row(['Utslagna skepp bordade', r1(sum((r) => r.boarded.hulk) / hours)]));
  L.push(row(['Pods öppnade', r1(sum((r) => r.boarded.pod) / hours)]));
  L.push(row(['Bordare hemskickade av teleportern', r1(sum((r) => r.teleported) / hours)]));
  L.push(
    row([
      'Uppdrag tagna / klara / misslyckade',
      `${r1(sum((r) => r.jobs.taken) / hours)} / ${r1(sum((r) => r.jobs.done) / hours)} / ${r1(sum((r) => r.jobs.failed) / hours)}`,
    ]),
  );
  L.push(
    row([
      'Betalning per klart uppdrag (medel)',
      r0(
        sum((r) => r.jobs.pay) /
          Math.max(
            1,
            sum((r) => r.jobs.done),
          ),
      ),
    ]),
  );
  L.push(row(['Hopp', r1(sum((r) => r.jobs && r.jumps) / hours)]));
  L.push(row(['Bränsle köpt (enheter)', r0(sum((r) => r.fuelBought) / hours)]));
  L.push(row(['Sekunder utan bränsle', r0(sum((r) => r.adriftSeconds) / hours)]));
  L.push(row(['Sekunder med skölden på', r0(sum((r) => r.shieldOnSeconds) / hours)]));
  return L.join('\n') + '\n';
}

// A short summary on the console.
export function summary(results) {
  const by = {};
  for (const r of results) {
    const k = `${r.size} ${r.style}`;
    const s = (by[k] ||= { n: 0, won: 0, lost: 0, stuck: 0, time: 0, earned: 0, minutes: 0, tier: 0 });
    s.n++;
    s[r.end] = (s[r.end] || 0) + 1;
    s.earned += r.earned;
    s.minutes += r.endTime / 60;
    s.tier += r.maxTier;
  }
  const lines = [];
  for (const [k, s] of Object.entries(by))
    lines.push(
      `${k.padEnd(18)} n=${s.n} won=${s.won} lost=${s.lost} stuck=${s.stuck} time=${s.time} ` +
        `earned/min=${Math.round(s.earned / s.minutes)} maxTier=${(s.tier / s.n).toFixed(1)} min=${Math.round(s.minutes / s.n)}`,
    );
  return lines.join('\n');
}

if (!isMainThread && workerData && workerData.worker) {
  parentPort.on('message', (g) => parentPort.postMessage(runGame(g)));
} else if (isMainThread && process.argv[1] === SELF) {
  const a = parseArgs(process.argv.slice(2));
  if (a.tables) {
    const files = a.tables.split(',');
    const results = files.flatMap((f) => JSON.parse(readFileSync(f, 'utf8')).results);
    process.stdout.write(tables(results));
    process.exit(0);
  }
  const out = await runAll(a);
  console.log(summary(out.results));
  console.log(`${out.results.length} games in ${out.seconds} s`);
  if (a.out) writeFileSync(a.out, JSON.stringify(out));
}
