// Online play under stress (D-331): two or three players in one process play the real game together, each with their
// own copy of src/online.js, src/sim and network-kit's client, over network-kit's real room (server/room-core.js,
// with the options of rooms-options.js). Only the clock, the network between them and the players are made up. It looks
// for the ways the players can come out of step. docs/online-check.md says what it found.
//
//   node tools/onlinestress.mjs [--profiles wifi,mobile,...|all] [--seeds 4] [--seed 1] [--minutes 30] [--workers 4]
//                               [--test 0|1|mixed] [--guess] [--every 60] [--out file.json] [--verbose]
//
// Everything is drawn from the seed, so a session that went wrong can be run again as it was. With --every 1 every
// step is compared, to find the very step where two games part.
//
// How it works:
//   - Time is made up: Date.now, performance.now and the timers of the whole process follow a clock that jumps from one
//     event to the next. A page gets a frame 60 times a second, as main.js does it, unless it is hidden or slow.
//   - Each player's modules are loaded by themselves (a loader hook that carries ?client=N along), so that nothing kept
//     in a module is shared by mistake, or hides a difference.
//   - A connection is as a WebSocket: in order, nothing lost while it is open. A lost packet is a wait until it is sent
//     again, and a connection that goes away loses what was on its way.
//   - The players are the bots of tools/econsim.mjs, one for each player, each on its own copy of the game, with much
//     else pressed at random: posts, tools, purchases, orders, votes to pause, choices in the story.
//   - Every --every steps the whole game of each page is written as a save is, and compared with the host's text.
import { fork } from 'node:child_process';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';

const SELF = fileURLToPath(import.meta.url);
const ROOT = new URL('../', import.meta.url);
const STEP = 1 / 60;
const ADDRESS = 'https://room.test';

// ---------- random numbers of the harness's own ----------
function makeRng(seed) {
  let s = seed >>> 0 || 1;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (a, b) => a + next() * (b - a),
    int: (n) => Math.floor(next() * n),
    pick: (list) => list[Math.floor(next() * list.length)],
    chance: (p) => next() < p,
  };
}

// ---------- the profiles ----------
// Seconds and bytes. `every` is how far apart, about, the things that go wrong are.
//   ms, jitter    one way, in milliseconds     loss    part of the messages that have to be sent again
//   bps           bytes a second each way      cut     { every, secs: [from, to] } the connection is gone
//   stall         { every, secs } nothing gets through, but the connection stays
//   hide          { every, secs, who: 'host'|'any' } the page is in the background and gets no frames
//   aim           the host is lost in the middle of 'board', 'jump', 'shop' or 'fight'
//   late          the last player comes in the middle of a fight, leaves the page now and then, and opens it again
//   engines       the players' browsers count sine and its like a little differently, as Chrome and Safari do
//   fps           frames a second for each player
export const PROFILES = {
  wifi: { players: 2, ms: 12, jitter: 6, loss: 0.001 },
  three: { players: 3, ms: 25, jitter: 15, loss: 0.003 },
  mobile: { players: 2, ms: 80, jitter: 70, loss: 0.03, bps: 60_000, stall: { every: 60, secs: [0.5, 3] } },
  hidden: { players: 2, ms: 25, jitter: 15, loss: 0.003, hide: { every: 90, secs: [5, 15], who: 'host' } },
  away: { players: 3, ms: 25, jitter: 15, loss: 0.003, hide: { every: 150, secs: [20, 200], who: 'any' } },
  reconnect: { players: 3, ms: 35, jitter: 25, loss: 0.01, cut: { every: 75, secs: [0.5, 25] } },
  gone: { players: 3, ms: 35, jitter: 25, loss: 0.01, cut: { every: 180, secs: [50, 100] } },
  hostlost: { players: 3, ms: 35, jitter: 25, loss: 0.01, aim: { every: 100, secs: [1, 30] } },
  late: { players: 3, ms: 35, jitter: 25, loss: 0.01, late: true },
  slow: { players: 2, ms: 60, jitter: 30, loss: 0.01, fps: [60, 14] },
  slowhost: { players: 2, ms: 60, jitter: 30, loss: 0.01, fps: [24, 120] },
  engines: { players: 2, ms: 12, jitter: 6, loss: 0.001, engines: true },
  chaos: {
    players: 3,
    ms: 70,
    jitter: 60,
    loss: 0.02,
    bps: 100_000,
    stall: { every: 90, secs: [0.5, 4] },
    cut: { every: 150, secs: [0.5, 80] },
    hide: { every: 170, secs: [5, 60], who: 'any' },
    aim: { every: 240, secs: [2, 20] },
    late: true,
  },
};

// ---------- the modules of each player ----------
// Math as another browser's: the last bit of a sine, a power and the like is not promised by the language, and Chrome
// and Safari differ there. About one answer in eight is one bit off.
function otherMath() {
  const out = Object.create(null);
  for (const k of Object.getOwnPropertyNames(Math)) out[k] = Math[k];
  const f = new Float64Array(1);
  const u = new Uint32Array(f.buffer);
  const off = (v) => {
    f[0] = v;
    if (v !== 0 && Number.isFinite(v) && Math.imul(u[0], 0x9e3779b1) >>> 29 === 0) u[0] ^= 1;
    return f[0];
  };
  for (const k of ['sin', 'cos', 'tan', 'atan', 'atan2', 'hypot', 'exp', 'log', 'pow'])
    out[k] = (...a) => off(Math[k](...a));
  return out;
}

let hooked = false;
function hookModules() {
  if (hooked) return;
  hooked = true;
  registerHooks({
    resolve(specifier, context, next) {
      const out = next(specifier, context);
      const from = /[?&]client=([\w.-]+)/.exec(context.parentURL || '');
      if (from && out.url.startsWith('file:') && !out.url.includes('client='))
        return { ...out, url: `${out.url}?client=${from[1]}` };
      return out;
    },
    load(url, context, next) {
      const out = next(url, context);
      const own = /\/src\/sim\/([\w-]+)\.js\?client=([\w.-]+)/.exec(url);
      if (!own) return out;
      let text = String(out.source);
      // Told after every step, with the game that was stepped and what it was stepped with.
      if (own[1] === 'step') {
        const was = 'export function stepPlayers(state, inputs, dt) {';
        if (!text.includes(was)) throw new Error('src/sim/step.js has changed: the harness does not know stepPlayers');
        text = text.replace(was, 'function stepPlayersReal(state, inputs, dt) {');
        text += `
export function stepPlayers(state, inputs, dt) {
  const out = stepPlayersReal(state, inputs, dt);
  if (globalThis.__stress) globalThis.__stress.stepped(state, inputs);
  return out;
}`;
      }
      if (/other/.test(own[2])) text = `const Math = globalThis.__otherMath; ${text}`;
      return { ...out, source: text };
    },
  });
}

// ---------- what a player asks for ----------
const POST_KEYS = ['captain', 'gunner', 'engineer'];
const SYSTEMS = ['engines', 'shields', 'weapons', 'sensors', 'repair'];
const BUYS =
  'tank jumpcoil solar tractor nose twin pack suit rockets rifle armor scanner emit drones pd core bay heavy alarm'.split(
    ' ',
  );
class Player {
  constructor(rng, econ, seed) {
    this.rng = rng;
    this.econ = econ;
    this.seed = seed;
    this.crew = null;
    this.style = rng.pick(econ.STYLE_NAMES);
    this.idleUntil = 0;
    this.errors = 0;
    this.sweep = rng.range(0, 6);
  }
  // `now` is in seconds. Gives an input as playerInput in src/screens.js would.
  input(state, pid, now) {
    const { rng } = this;
    const me = state.players.find((p) => p.id === pid);
    if (!me || state.paused || state.over) return {};
    let out = {};
    if (now < this.idleUntil) return out; // in the menu
    if (rng.chance(1 / 60 / 90)) this.idleUntil = now + rng.range(1, 6);
    try {
      if (!this.crew) this.crew = new this.econ.Crew(state, this.style, this.seed, this.econ.newMetrics({}));
      this.crew.state = state;
      out = this.crew.inputs(STEP)[pid] || {};
      // The bots keep some orders with what a boarder does (econsim's runGame moves them the same way).
      if (out.away) for (const k of ['shop', 'jobs']) if (out.away[k]) out[k] = out.away[k];
      if (out.away) out.away = { ...out.away, shop: undefined, jobs: undefined };
    } catch {
      this.errors++;
      this.crew = null;
      out = {};
    }
    const often = (secs) => rng.chance(STEP / secs);
    if (state.story && state.story.choosing && often(2)) out.story = rng.int(2);
    if (me.inside === null) {
      if (often(45)) out.take = rng.pick(POST_KEYS);
      if (often(120)) out.auto = true;
      if (state.ship.docked && often(25)) out.board = true;
      if (state.scan) out.scan = { a: rng.int(3) - 1, b: rng.int(3) - 1 };
      const ship = state.ship;
      const near = () => ({ x: ship.x + rng.range(-400, 400), y: ship.y + rng.range(-400, 400) });
      if (me.post === 'captain') {
        const c = { throttle: 0, turn: 0, ...(out.captain || {}) };
        if (often(20)) c.surge = true;
        if (often(15)) c.mark = true;
        if (often(20)) c.markAt = near();
        if (often(8)) c.boost = true;
        if (often(150)) c.stop = true;
        if (often(200) && !ship.docked) c.jump = rng.pick(state.sectors[state.sector].links);
        if (often(40)) c.course = state.known.length ? rng.pick(state.known).id : null;
        out.captain = c;
      }
      if (me.post === 'gunner' || out.gunner) {
        const g = { aim: near(), fire: false, weapon: null, ...(out.gunner || {}) };
        if (often(12)) g.weapon = rng.pick([1, -1]);
        if (often(20)) g.surge = true;
        if (often(15)) g.mark = near();
        if (often(25)) g.shield = true;
        if (often(30)) g.darts = true;
        if (often(3)) g.fire = true;
        out.gunner = g;
      }
      if (me.post === 'engineer') {
        const e = { power: [], repair: null, tool: null, surge: null, ...(out.engineer || {}) };
        if (often(12)) e.power = [...e.power, { sys: rng.pick(SYSTEMS), delta: rng.pick([1, -1]) }];
        if (often(20)) e.tool = rng.pick([{ type: 'pulse' }, { type: 'buoy' }, { type: 'probe', ...near() }]);
        if (often(15)) e.surge = rng.pick(SYSTEMS);
        if (often(15)) e.repair = { node: rng.int(6), queue: rng.chance(0.5) };
        if (often(60)) e.refinery = true;
        if (often(5)) e.ring = true;
        out.engineer = e;
      }
    } else {
      const a = { mx: 0, my: 0, aim: null, ...(out.away || {}) };
      this.sweep += STEP * 0.8;
      const spot = a.aim ? { x: a.aim.x, y: a.aim.y } : null;
      if (often(6)) a.grenade = spot;
      if (often(8)) a.flare = spot;
      if (often(10)) a.swap = true;
      if (often(10)) a.lampPressed = true;
      if (often(20)) a.charge = true;
      if (often(20)) a.deploy = true;
      if (often(60)) a.drop = true;
      if (often(3)) a.usePressed = true;
      if (often(2)) a.fire = true;
      a.sprint = Math.sin(this.sweep) > 0;
      out.away = a;
      if (often(4)) out.shop = [...(out.shop || []), { action: 'buy', item: rng.pick(BUYS) }];
      if (often(20))
        out.shop = [...(out.shop || []), rng.pick([{ action: 'refuel' }, { action: 'repair' }, { action: 'chart' }])];
      if (often(30)) out.jobs = [{ take: rng.int(6) + 1 }];
      if (often(8)) out.mainframe = [{ hack: rng.int(3) }];
    }
    return out;
  }
}
const isOnce = (i) =>
  !!(i.shop || i.jobs || i.mainframe || i.take || i.board || i.auto || i.summon) || i.story === 0 || i.story === 1;

// ---------- the difference between two games ----------
function differences(a, b, path = '', out = [], most = 12) {
  if (out.length >= most) return out;
  if (Object.is(a, b)) return out;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) differences(a[k], b[k], `${path}.${k}`, out, most);
    return out;
  }
  const short = (v) => (v === undefined ? 'nothing' : JSON.stringify(v)).slice(0, 60);
  out.push(`${path.slice(1)}: ${short(a)} / ${short(b)}`);
  return out;
}

// ---------- one session ----------
export async function runSession({
  seed = 1,
  profile = 'wifi',
  minutes = 5,
  test = false,
  guess = false,
  every = 60,
  verbose = false,
} = {}) {
  hookModules();
  const P = typeof profile === 'string' ? PROFILES[profile] : profile;
  const rng = makeRng(seed * 7919 + 13);
  const tag = `${seed}x${Math.floor(process.hrtime()[1] / 1000)}`;
  const { RoomCore } = await import(new URL('vendor/network-kit/server/room-core.js', ROOT).href);
  const roomOptions = (await import(new URL('rooms-options.js', ROOT).href)).default;
  const load = (id, file) => import(new URL(`${file}?client=${id}`, ROOT).href);

  // ----- the clock -----
  let now = 1_800_000_000_000 + seed * 1000;
  const start = now;
  const heap = [];
  let order = 0;
  const less = (a, b) => a.at < b.at || (a.at === b.at && a.order < b.order);
  function push(e) {
    let i = heap.push(e) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (!less(heap[i], heap[up])) break;
      [heap[i], heap[up]] = [heap[up], heap[i]];
      i = up;
    }
  }
  function pop() {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        let k = 2 * i + 1;
        if (k >= heap.length) break;
        if (k + 1 < heap.length && less(heap[k + 1], heap[k])) k++;
        if (!less(heap[k], heap[i])) break;
        [heap[i], heap[k]] = [heap[k], heap[i]];
        i = k;
      }
    }
    return top;
  }
  const at = (time, fn, client = null) => {
    const e = { at: Math.max(now, time), order: order++, fn, client, off: false };
    push(e);
    return e;
  };
  const after = (ms, fn, client = null) => at(now + ms, fn, client);

  // ----- the globals of the page that is running right now -----
  let page = null;
  const real = {};
  const names = 'setTimeout clearTimeout setInterval clearInterval fetch window document sessionStorage localStorage';
  const all = [...names.split(' '), 'WebSocket', 'BroadcastChannel', 'structuredClone'];
  for (const k of all) real[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  const realNow = Date.now;
  const realPerf = performance.now;
  const realRandom = Math.random;
  const realError = console.error;
  const breathe = globalThis.setImmediate;
  const clone = globalThis.structuredClone;
  const put = (k, get) => Object.defineProperty(globalThis, k, { configurable: true, get });
  const setT = (fn, ms = 0) => after(Math.max(0, +ms || 0), fn, page);
  const clearT = (e) => {
    if (e) e.off = true;
  };
  const setI = (fn, ms) => {
    const me = page;
    const handle = { off: false };
    const tick = () => {
      if (handle.off) return;
      fn();
      if (!handle.off) after(ms, tick, me);
    };
    after(ms, tick, me);
    return handle;
  };
  const clock = { setTimeout: setT, clearTimeout: clearT, setInterval: setI, clearInterval: clearT };
  const settle = async (n = 12) => {
    for (let i = 0; i < n; i++) await new Promise((r) => breathe(r));
  };

  // ----- what is counted -----
  const log = [];
  const stamp = () => `${((now - start) / 1000).toFixed(1)}s`;
  const say = (...a) => {
    const line = `${stamp()} ${a.join(' ')}`;
    if (log.length < 4000) log.push(line);
    if (verbose) console.log(line);
  };
  const R = {
    seed,
    profile: typeof profile === 'string' ? profile : 'own',
    test,
    guess,
    minutes: 0, // of the game, as the host stepped it
    guestMinutes: 0,
    compared: 0,
    outOfStep: 0, // told to the player
    deep: 0, // moments compared where the whole game was not the same
    missed: 0, // of those, the ones where the fingerprint was the same
    parted: [], // the first moment of each parting, and what was not the same
    crashes: [],
    hostChanges: 0,
    rollback: [], // seconds of the game that were lost at each change of host
    joins: 0,
    stuck: [],
    waits: [], // seconds from losing the game to having it again
    ordered: 0,
    lost: 0,
    undone: 0, // orders the host took, and a new host had not seen
    lag: [], // milliseconds from an input made to the host stepping it, sampled
    lagWorst: 0,
    lagAtEnd: [],
    inboxWorst: 0,
    guessOff: 0, // how many of its own inputs, at most, a guest's guess had forgotten or kept too long
    doubles: 0,
    turnedAway: [],
    happened: {}, // what the players got up to: the events of the game, by type
    biggest: 0, // bytes of the largest whole game sent
    over: false,
    botErrors: 0,
  };
  const crash = (where, e) => {
    const text = `${where}: ${(e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : String(e)).slice(0, 400)}`;
    say('CRASH', text);
    if (R.crashes.length < 20) R.crashes.push(`${stamp()} ${text}`);
  };

  // ----- the room -----
  const store = new Map();
  const sockets = [];
  let alarm = null;
  const jobs = [];
  let busy = false;
  // The room does one thing at a time, as a Durable Object does while it waits for its storage.
  const roomDo = (fn) => jobs.push(fn);
  async function drainRoom() {
    if (busy) return;
    busy = true;
    while (jobs.length) {
      try {
        await jobs.shift()();
      } catch (e) {
        crash('the room', e);
      }
    }
    busy = false;
  }
  const core = new RoomCore(
    {
      now: () => now,
      storage: {
        get: async (k) => store.get(k),
        put: async (k, v) => void store.set(k, clone(v)),
        delete: async (k) => store.delete(k),
        deleteAll: async () => store.clear(),
      },
      setAlarm(t) {
        if (alarm) alarm.off = true;
        alarm = t === null ? null : at(t, () => roomDo(() => core.alarm()));
      },
      defer(ms, fn) {
        const e = after(ms, () => roomDo(fn));
        return () => (e.off = true);
      },
      env: {},
      sockets: () => sockets.filter((s) => s.server),
      getAttachment: (s) => s.attachment ?? null,
      setAttachment: (s, v) => (s.attachment = v),
      send: (s, text) => s.fromRoom(text),
      close: (s, code, reason) => s.closedByRoom(code, reason),
      lastPingAt: (s) => s.lastPing,
    },
    roomOptions,
  );
  await core.load();

  // ----- the network of one player -----
  const rto = () => rng.range(200, 450);
  class Link {
    constructor(client) {
      this.client = client;
      this.until = 0; // nothing gets through before this
      this.gone = 0; // no connection before this
    }
    get off() {
      return now < this.gone;
    }
  }
  function socketFor(client) {
    return class FakeSocket {
      constructor() {
        this.readyState = 0;
        this.client = client;
        this.lastPing = null;
        this.server = false; // the room has it
        this.upAt = this.downAt = 0;
        this.dead = false;
        this.onopen = this.onmessage = this.onclose = this.onerror = null;
        const link = client.link;
        if (link.off) {
          after(rng.range(300, 3000), () => this.end(1006, ''), client);
          return;
        }
        after(P.ms * 3 + 10, () => this.opened(), client);
      }
      opened() {
        if (this.dead || this.readyState !== 0) return;
        if (this.client.link.off) return this.end(1006, '');
        this.readyState = 1;
        this.server = true;
        sockets.push(this);
        roomDo(() => core.opened(this));
        if (this.onopen) this.onopen();
      }
      // What the page can see of what has not left it: the system hides the first of it.
      get bufferedAmount() {
        return P.bps ? Math.max(0, ((this.upAt - now) / 1000) * P.bps - 64_000) : 0;
      }
      // When a message sent now is there. In order, and never through a connection that is gone.
      when(dir, size) {
        let t = Math.max(now, this.client.link.until) + P.ms + rng.next() * P.jitter;
        if (rng.chance(P.loss)) t += rto();
        const last = this[dir];
        if (P.bps) t = Math.max(t, last) + (size / P.bps) * 1000;
        else t = Math.max(t, last);
        this[dir] = t;
        return t;
      }
      send(text) {
        if (this.readyState !== 1 || this.dead) return;
        if (this.client.link.off) return; // goes nowhere
        at(this.when('upAt', text.length), () => {
          if (this.dead || !this.server) return;
          if (this.client.link.off) return;
          if (text === 'ping') {
            this.lastPing = now;
            this.fromRoom('pong');
            return;
          }
          roomDo(() => core.message(this, text));
        });
      }
      fromRoom(text) {
        if (this.dead || this.client.link.off) return;
        at(
          this.when('downAt', text.length),
          () => {
            if (this.dead || this.readyState !== 1 || this.client.link.off) return;
            if (this.onmessage) this.onmessage({ data: text });
          },
          this.client,
        );
      }
      closedByRoom(code, reason) {
        this.server = false;
        if (this.client.link.off) return;
        at(this.when('downAt', 20), () => this.end(code, reason), this.client);
      }
      // The page closes it.
      close() {
        if (this.dead) return;
        this.dead = true;
        this.readyState = 3;
        if (this.server && !this.client.link.off) at(this.when('upAt', 20), () => this.leftRoom());
      }
      leftRoom() {
        if (!this.server) return;
        roomDo(async () => {
          await core.closed(this);
          this.server = false;
        });
      }
      // The connection is no more, and both ends are told.
      end(code, reason) {
        if (this.dead) return;
        this.dead = true;
        this.readyState = 3;
        this.leftRoom();
        if (this.onclose) this.onclose({ code, reason });
      }
    };
  }

  // ----- the players -----
  const clients = [];
  const epochs = new Map(); // epoch -> { host, from, ticks: Map(tick -> { text, seen: Set }) , last }
  let epoch = null; // the host's, the newest
  let epochNo = 0;
  const orders = new Map(); // id -> { made, by, epoch, tick }
  let orderNo = 0;

  function newEpoch(client) {
    const o = client.o;
    const was = epoch;
    epoch = { name: `${client.name}#${++epochNo}`, client, from: o.tick, ticks: new Map(), last: o.tick };
    epochs.set(epoch.name, epoch);
    client.epoch = epoch;
    if (was) {
      R.hostChanges++;
      const back = (was.last - o.tick) * STEP;
      R.rollback.push(+Math.max(0, back).toFixed(2));
      let undone = 0;
      for (const v of orders.values())
        if (v.epoch === was && v.tick > o.tick) {
          v.epoch = null;
          undone++;
        }
      R.undone += undone;
      say('HOST', was.client.name, '->', client.name, `back ${back.toFixed(2)} s, ${undone} orders undone`);
    }
    for (const k of [...epochs.keys()].slice(0, -3)) epochs.delete(k);
  }

  class Client {
    constructor(name, k) {
      this.name = name;
      this.k = k;
      this.id = `${tag}-${name}${P.engines && k % 2 ? '-other' : ''}`;
      this.link = new Link(this);
      this.storage = new Map();
      this.local = new Map();
      this.life = 0;
      this.o = null;
      this.hidden = false;
      this.player = null;
      this.rng = makeRng(seed * 104729 + k * 31 + 5);
      const kept = (map) => ({
        getItem: (key) => (map.has(key) ? map.get(key) : null),
        setItem: (key, v) => map.set(key, String(v)),
        removeItem: (key) => map.delete(key),
      });
      this.session = kept(this.storage);
      this.localStore = kept(this.local);
      this.Socket = socketFor(this);
    }
    // The page opened anew: nothing is kept but the tab's storage.
    fresh() {
      this.life++;
      const listeners = { win: new Map(), doc: new Map() };
      const add = (m) => (type, fn) => {
        if (!m.has(type)) m.set(type, new Set());
        m.get(type).add(fn);
      };
      const drop = (m) => (type, fn) => m.get(type)?.delete(fn);
      this.listeners = listeners;
      const me = this;
      this.document = {
        get hidden() {
          return me.hidden;
        },
        querySelector: () => null,
        addEventListener: add(listeners.doc),
        removeEventListener: drop(listeners.doc),
      };
      this.window = {
        location: { origin: ADDRESS, href: ADDRESS + '/' },
        navigator: { onLine: true },
        addEventListener: add(listeners.win),
        removeEventListener: drop(listeners.win),
      };
      this.game = { state: null, view: { playerId: 0, started: false } };
      this.epoch = null;
      this.acc = 0;
      this.last = now;
      this.lines = new Set();
      this.waitFrom = null;
      this.parted = false;
      this.wasRole = null;
      this.sent = []; // a guest's inputs that its real game has not shown yet
      this.player = new Player(this.rng, this.econ, seed + this.k);
      this.o = this.online.createOnline(this.game, {
        play: (state, pid) => {
          this.game.state = state;
          this.game.view.playerId = pid;
          this.game.view.started = true;
          this.parted = false;
          const hostId = this.o.room && this.o.room.room && this.o.room.room.hostId;
          const host = clients.find((c) => c.o && c.o.room && c.o.room.me === hostId);
          this.epoch = host && host !== this ? host.epoch : null;
          this.gotAt = now;
          if (this.waitFrom !== null) {
            R.waits.push(+((now - this.waitFrom) / 1000).toFixed(2));
            this.waitFrom = null;
          }
          say(this.name, 'has the game');
        },
        stepped() {},
        ended: () => {
          const why = this.o.closed || (this.o.lines.at(-1) || {}).text || 'left';
          say(this.name, 'IS OUT OF THE ROOM', why);
          if (!this.leaving) R.turnedAway.push(`${stamp()} ${this.name}: ${why}`);
          this.outAt = now;
        },
      });
    }
    async open() {
      this.online = await load(this.id, 'src/online.js');
      this.econ = await load(this.id, 'tools/econsim.mjs');
      this.saves = await load(this.id, 'src/saves.js');
      this.step = await load(this.id, 'src/sim/step.js');
      await load(this.id, 'vendor/network-kit/client/index.js');
      await load(this.id, 'vendor/network-kit/shared/protocol.js');
    }
    get online_() {
      return !!(this.o && this.o.room);
    }
    // The game as the host's steps have made it.
    real() {
      return this.o.role === 'host' ? this.game.state : this.o.confirmed;
    }
    text() {
      return JSON.stringify(this.saves.packState({ ...this.real(), events: [] }));
    }
    hide(on) {
      if (this.hidden === on || !this.o) return;
      this.hidden = on;
      say(this.name, on ? 'HIDDEN' : 'SHOWN');
      for (const fn of [...(this.listeners.doc.get('visibilitychange') || [])]) fn();
      this.last = now;
    }
    // One frame, as frame() and runOnline() in src/main.js.
    frame() {
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      const { o, game } = this;
      if (!this.online_) return;
      // main.js waits for the game before it runs frames of it.
      if (!game.view.started) {
        if (this.waitFrom === null) this.waitFrom = now;
        if (o.wait) o.wait();
        return;
      }
      this.acc += dt;
      const inputs = [];
      while (this.acc >= STEP) {
        inputs.push(this.ask(inputs.length > 0));
        this.acc -= STEP;
      }
      o.run(inputs, STEP);
      if (!this.online_) return;
      if (game.state) {
        if (o.role === 'host') for (const e of game.state.events) R.happened[e.type] = (R.happened[e.type] || 0) + 1;
        game.state.events.length = 0;
      }
      for (const l of o.lines) {
        if (this.lines.has(l)) continue;
        this.lines.add(l);
        if (/OUT OF STEP/.test(l.text)) {
          R.outOfStep++;
          say(this.name, 'OUT OF STEP');
        } else if (!/WANTS TO/.test(l.text)) say(this.name, 'sees:', l.text);
      }
      if (o.role === 'guest') {
        if (!o.ready && this.waitFrom === null) this.waitFrom = now;
        if (o.ready) this.waitFrom = null;
        R.inboxWorst = Math.max(R.inboxWorst, o.inbox.length);
        if (o.ready && this.calm()) R.guessOff = Math.max(R.guessOff, this.offBy());
      } else this.waitFrom = null;
      this.votes();
    }
    ask() {
      const { game, o } = this;
      const pid = game.view.playerId;
      const input = game.state ? this.player.input(game.state, pid, now / 1000) : {};
      if (test && this.rng.chance(STEP / 60))
        if (o.ask) o.ask({ summon: this.rng.pick(['fighters', 'gunboat', 'raid', 'traffic', 'siege', 'clear']) });
      input.z = ++this.no || (this.no = 1);
      input.made = now;
      if (o.role === 'guest') this.sent.push(input.z);
      if (isOnce(input)) {
        const id = ++orderNo;
        input.ord = [id];
        orders.set(id, { made: now, by: this.name, epoch: null, tick: null, what: `${o.role} ${o.ready}` });
        R.ordered++;
      }
      return input;
    }
    // Nothing has been wrong with the network for a while, nor with the host's.
    calm() {
      const h = this.epoch && this.epoch.client;
      const since = Math.max(this.wellFrom || 0, (h && h.wellFrom) || 0, this.gotAt || 0);
      return !!h && now - since > 20_000;
    }
    // How far what online.js thinks the host has not taken yet is from what it really has not.
    offBy() {
      return Math.abs(this.sent.length - this.o.mine.length);
    }
    // Looked at after everything that happens to the page.
    look() {
      if (!this.online_ || this.o.role === this.wasRole) return;
      this.wasRole = this.o.role;
      if (this.wasRole === 'host') newEpoch(this);
    }
    votes() {
      const { game, o, rng: r } = this;
      if (!game.state || game.state.over) return;
      const paused = game.state.paused;
      if (r.chance(STEP / (paused ? 4 : 400))) o.pause();
      if (o.lines.some((l) => /WANTS TO/.test(l.text)) && r.chance(STEP / 2)) o.pause();
    }
    schedule() {
      const life = this.life;
      const fps = (P.fps && P.fps[this.k]) || 60;
      const next = () => {
        if (this.life !== life) return;
        if (!this.hidden) {
          try {
            this.frame();
          } catch (e) {
            crash(this.name + ' (frame)', e);
          }
        }
        after(1000 / fps, next, this);
      };
      after(this.k * 3 + 1, next, this);
    }
    // The page is closed, with no goodbye.
    shut() {
      this.life++;
      this.leaving = true;
      const o = this.o;
      if (o && o.room) {
        o.room.stopped = true;
        if (o.room.ws) o.room.ws.close();
        o.room.stopTimers();
        o.room = null;
      }
      this.o = null;
      this.hidden = false;
    }
  }

  // After each step of any game, the guesses among them.
  globalThis.__stress = {
    stepped(state, inputs) {
      const c = page;
      if (!c || !c.o || !c.o.room) return;
      const o = c.o;
      if (o.role === 'host') {
        if (state !== c.game.state || !c.epoch || c.epoch.client !== c) return;
        const tick = o.tick + 1;
        c.epoch.last = tick;
        R.minutes += STEP / 60;
        for (const input of Object.values(inputs)) {
          if (!input) continue;
          for (const id of input.ord || []) {
            const it = orders.get(id);
            if (it) Object.assign(it, { epoch: c.epoch, tick, done: true });
          }
          if (input.made && input !== inputs[c.game.view.playerId] && tick % 20 === 0) {
            const ms = now - input.made;
            if (R.lag.length < 20000) R.lag.push(Math.round(ms));
            R.lagWorst = Math.max(R.lagWorst, Math.round(ms));
          }
        }
        if (tick % every === 0) {
          c.epoch.ticks.set(tick, { text: c.text(), print: printOf(state) });
          if (c.epoch.ticks.size > Math.max(40, 2400 / every)) c.epoch.ticks.delete(c.epoch.ticks.keys().next().value);
        }
        return;
      }
      if (state !== o.confirmed) return;
      const tick = o.tick + 1;
      R.guestMinutes += STEP / 60;
      const own = inputs && inputs[c.game.view.playerId];
      if (own && own.z) while (c.sent.length && c.sent[0] <= own.z) c.sent.shift();
      if (tick % every !== 0 || !c.epoch || c.parted) return;
      const mark = c.epoch.ticks.get(tick);
      if (!mark) return;
      R.compared++;
      const text = c.text();
      if (text === mark.text) return;
      const diff = differences(JSON.parse(mark.text), JSON.parse(text));
      if (!diff.length) return;
      R.deep++;
      const seen = printOf(state) !== mark.print;
      if (!seen) R.missed++;
      // One parting is told once; it is over when the page gets the whole game again.
      c.parted = true;
      const line = `${stamp()} ${c.name} step ${tick}${seen ? '' : ' (not seen by the fingerprint)'}: ${diff.join('; ')}`;
      say('PARTED', line);
      if (R.parted.length < 40) R.parted.push(line);
    },
  };
  // The fingerprint of the first player's src/online.js; an older one has none to lend.
  let ownPrint = null;
  const printOf = (s) => (ownPrint || oldPrint)(s);
  const oldPrint = (s) =>
    [s.time, s.rng, s.nextId, s.ship.x, s.ship.y, s.ship.hull, s.vessels.length, s.things.length].join('|');

  async function enter(c, host) {
    c.leaving = false;
    page = c;
    c.fresh();
    if (host) {
      const { createState } = await load(c.id, 'src/sim/state.js');
      const { applyTestLoadout } = await load(c.id, 'src/sim/upgrades.js');
      const state = createState(seed, { size: rng.pick(['short', 'medium', 'long']), test });
      // A strong ship and full purses, so that the game goes on for long and there is much to buy.
      for (const role of Object.keys(state.purses)) state.purses[role] = 4000;
      if (!test) {
        applyTestLoadout(state);
        state.test = false;
        // Some of it lies in the stores or is still to be bought.
        for (const id of Object.keys(state.ship.mods)) {
          if (['nose', 'armor', 'emit'].includes(id) || rng.chance(0.6)) continue;
          state.ship.mods[id] = 0;
          if (rng.chance(0.6)) state.ship.owned[id] = 0;
        }
      }
      state.players[0].name = c.name;
      c.game.state = state;
      c.game.view.started = true;
      page = c;
      const done = c.o.host(c.name).catch((e) => crash('host', e));
      c.starting = done;
    } else {
      R.joins++;
      say(c.name, 'JOINS');
      c.o.join(core.state.code, c.name).catch((e) => {
        say(c.name, 'COULD NOT JOIN', e && e.message);
        if (!c.leaving) c.outAt = now;
      });
    }
    await settle();
    page = null;
    c.schedule();
  }

  Date.now = () => now;
  performance.now = () => now - start + 5000;
  Math.random = () => rng.next();
  globalThis.__otherMath = otherMath();
  console.error = (...a) => crash('console.error', a.map((x) => (x && x.stack) || x).join(' '));
  const swap = () => {
    for (const [k, v] of Object.entries(clock)) put(k, () => v);
    put('fetch', () => async () => {
      const body = await core.create({}, 'ABCDEF');
      return { ok: true, status: 200, json: async () => body };
    });
    // Outside a page only the address is asked for, by what goes on after a wait.
    put('window', () => (page ? page.window : { location: { origin: ADDRESS, href: ADDRESS + '/' } }));
    put('document', () => (page ? page.document : undefined));
    put('sessionStorage', () => (page ? page.session : undefined));
    put('localStorage', () => (page ? page.localStore : undefined));
    put('WebSocket', () => (page ? page.Socket : undefined));
    put('BroadcastChannel', () => undefined);
    // The guess is dear, and never touches the real game: without --guess the guest draws the real one.
    put('structuredClone', () => (guess ? clone : noClone));
  };
  const refusal = new Error('no guess');
  const noClone = () => {
    throw refusal;
  };
  const restore = () => {
    for (const k of all) {
      if (real[k]) Object.defineProperty(globalThis, k, real[k]);
      else delete globalThis[k];
    }
    Date.now = realNow;
    performance.now = realPerf;
    Math.random = realRandom;
    console.error = realError;
    delete globalThis.__stress;
    delete globalThis.__otherMath;
  };

  const t0 = process.hrtime.bigint();
  try {
    for (const [k, name] of ['ADA', 'BO', 'CY'].slice(0, P.players).entries()) clients.push(new Client(name, k));
    for (const c of clients) await c.open();
    ownPrint = clients[0].online.printOf || null;
    swap();
    const hostOf = () => clients.find((c) => c.o && c.o.role === 'host' && c.online_ && c === (epoch && epoch.client));
    const until = start + minutes * 60_000;
    let end = null;
    // Things that have to wait for modules or for the room run between two events of the clock.
    const todo = [];

    // ----- what goes wrong -----
    const often = (every_, fn) => {
      const next = () => {
        fn();
        after(rng.range(0.4, 1.6) * every_ * 1000, next);
      };
      after(rng.range(0.4, 1.6) * every_ * 1000, next);
    };
    const secs = (range) => rng.range(range[0], range[1]) * 1000;
    // Gone: sometimes the ends are told at once, sometimes nobody is told and each has to find out.
    const cut = (c, ms) => {
      if (!c || !c.online_ || c.link.off) return;
      const told = rng.chance(0.5);
      say(c.name, `OFF THE NET ${(ms / 1000).toFixed(1)} s${told ? '' : ', untold'}`);
      const ws = c.o.room.ws;
      c.link.gone = now + ms;
      if (told && ws) {
        const s = ws;
        after(1, () => s.end(1006, ''), c);
      } else if (ws) {
        // What was sent into nothing never comes, so the connection is not the same after.
        const s = ws;
        after(ms + 1, () => s.end(1006, ''), c);
      }
    };
    if (P.cut) often(P.cut.every, () => cut(rng.pick(clients), secs(P.cut.secs)));
    if (P.stall) {
      often(P.stall.every, () => {
        const c = rng.pick(clients);
        c.link.until = now + secs(P.stall.secs);
        say(c.name, `STALLED ${((c.link.until - now) / 1000).toFixed(1)} s`);
      });
    }
    if (P.hide) {
      often(P.hide.every, () => {
        const c = P.hide.who === 'host' ? hostOf() : rng.pick(clients);
        if (!c || c.hidden || !c.online_) return;
        c.hide(true);
        after(secs(P.hide.secs), () => c.hide(false), c);
      });
    }
    if (P.aim) {
      const moments = {
        board: (s) => s.players.some((p) => p.inside !== null),
        jump: (s) => !!s.jump,
        shop: (s) => s.players.some((p) => p.inside !== null) && s.ship.docked,
        fight: (s) => s.vessels.length > 1,
      };
      let want = rng.pick(Object.keys(moments));
      let from = now + P.aim.every * 500;
      setIntervalOf(500, () => {
        const h = hostOf();
        if (!h || now < from || clients.filter((c) => c.online_ && !c.link.off).length < 2) return;
        if (!moments[want](h.game.state) && now < from + 120_000) return;
        say('THE HOST IS LOST, WANTED:', want);
        if (rng.chance(0.25)) {
          h.hide(true);
          after(secs([12, 40]), () => h.hide(false), h);
        } else cut(h, secs(P.aim.secs));
        want = rng.pick(Object.keys(moments));
        from = now + rng.range(0.5, 1.5) * P.aim.every * 1000;
      });
    }
    function setIntervalOf(ms, fn) {
      const next = () => {
        fn();
        after(ms, next);
      };
      after(ms, next);
    }

    // ----- the start, and who comes when -----
    await enter(clients[0], true);
    const comes = clients.slice(1);
    comes.forEach((c, i) => {
      if (P.late && i === comes.length - 1) return;
      after(3000 + i * rng.range(100, 9000), () => todo.push(() => enter(c, false)));
    });
    if (P.late) {
      const c = comes.at(-1);
      let from = now + 20_000;
      setIntervalOf(500, () => {
        const h = hostOf();
        if (!h || now < from) return;
        if (!c.o) {
          if (h.game.state.vessels.length < 2 && now < from + 100_000) return;
          from = now + rng.range(60, 240) * 1000;
          todo.push(() => enter(c, false));
        } else if (now >= from) {
          say(c.name, 'CLOSES THE PAGE');
          c.shut();
          from = now + rng.range(2, 90) * 1000;
        }
      });
    }
    // Someone turned away, or who could not join, opens the link again.
    setIntervalOf(2000, () => {
      for (const c of clients.slice(1)) {
        if (!c.outAt || now - c.outAt < 5000 || c.leaving || !hostOf()) continue;
        c.outAt = null;
        c.shut();
        todo.push(() => enter(c, false));
      }
    });
    // Looked at twice a second: who has waited for the game for long with everything else well, and doubles.
    setIntervalOf(500, () => {
      const h = hostOf();
      for (const c of clients) {
        if (!c.o || !c.online_ || c.hidden || c.link.off || now < c.link.until) c.wellFrom = now;
        const hostWell = h && !h.hidden && !h.link.off && now - (h.wellFrom || 0) > 12_000;
        if (c.waitFrom === null || c.waitFrom === undefined) c.told = false;
        else if (hostWell && now - Math.max(c.waitFrom, c.wellFrom || 0) > 12_000 && !c.told) {
          c.told = true;
          say(c.name, 'STUCK WITHOUT THE GAME');
          R.stuck.push(`${stamp()} ${c.name}`);
        }
      }
      if (!h || !h.game.state) return;
      const names = h.game.state.players.map((p) => p.name);
      const seats = Object.values(h.o.table);
      if (new Set(names).size !== names.length || new Set(seats).size !== seats.length) {
        if (!h.doubled) say('DOUBLE', names.join(','), JSON.stringify(h.o.table));
        h.doubled = true;
        R.doubles = Math.max(R.doubles, 1);
      }
      if (h.game.state.over && end === null) end = now + 15_000;
    });

    // ----- the run -----
    while (heap.length) {
      const e = pop();
      if (e.at > until || (end !== null && e.at > end)) break;
      now = e.at;
      if (e.off) continue;
      page = e.client;
      try {
        e.fn();
      } catch (err) {
        crash(e.client ? e.client.name : 'the harness', err);
      }
      if (e.client) e.client.look();
      page = null;
      if (jobs.length) await drainRoom();
      while (todo.length) await todo.shift()();
    }
    // ----- the end -----
    for (const it of orders.values()) {
      if (it.done || now - it.made < 45_000) continue;
      R.lost++;
      if (R.lost < 50) log.push(`LOST: ${it.by} at ${((it.made - start) / 1000).toFixed(1)}s, ${it.what}`);
    }
    const h = hostOf();
    R.over = !!(h && h.game.state && h.game.state.over);
    if (h) for (const q of h.o.queues.values()) R.lagAtEnd.push(q.length);
    R.botErrors = clients.reduce((n, c) => n + (c.player ? c.player.errors : 0), 0);
    R.players = h ? h.game.state.players.map((p) => p.name) : [];
    if (h) R.biggest = h.text().length;
  } finally {
    restore();
  }
  R.lag.sort((a, b) => a - b);
  const q = (p) => (R.lag.length ? R.lag[Math.min(R.lag.length - 1, Math.floor(p * R.lag.length))] : null);
  R.lagMid = q(0.5);
  R.lag95 = q(0.95);
  delete R.lag;
  R.seconds = Math.round(Number(process.hrtime.bigint() - t0) / 1e9);
  R.log = log;
  return R;
}

// ---------- many sessions ----------
export function tally(list) {
  const rows = {};
  for (const r of list) {
    const s = (rows[r.profile] ||= {
      sessions: 0,
      hours: 0,
      guestHours: 0,
      compared: 0,
      outOfStep: 0,
      deep: 0,
      missed: 0,
      crashes: 0,
      hostChanges: 0,
      stuck: 0,
      doubles: 0,
      turnedAway: 0,
      ordered: 0,
      lost: 0,
      undone: 0,
      lagMid: 0,
      lagWorst: 0,
      worstWait: 0,
      worstBack: 0,
      inboxWorst: 0,
      guessOff: 0,
      biggest: 0,
    });
    s.sessions++;
    s.hours += r.minutes / 60;
    s.guestHours += r.guestMinutes / 60;
    for (const k of ['compared', 'outOfStep', 'deep', 'missed', 'hostChanges', 'doubles', 'ordered', 'lost', 'undone'])
      s[k] += r[k];
    for (const k of ['crashes', 'stuck', 'turnedAway']) s[k] += r[k].length;
    for (const k of ['lagWorst', 'inboxWorst', 'guessOff', 'biggest', 'lagMid']) s[k] = Math.max(s[k], r[k] || 0);
    s.worstWait = Math.max(s.worstWait, ...r.waits, 0);
    s.worstBack = Math.max(s.worstBack, ...r.rollback, 0);
  }
  for (const s of Object.values(rows)) {
    s.hours = +s.hours.toFixed(2);
    s.guestHours = +s.guestHours.toFixed(2);
  }
  return rows;
}

function parseArgs(argv) {
  const a = { profiles: 'all', seeds: 4, seed: 1, minutes: 30, workers: 4, test: 'mixed', every: 60, out: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, '');
    if (k === 'guess' || k === 'verbose') a[k] = true;
    else if (k in a) a[k] = argv[++i];
  }
  return a;
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const profiles = a.profiles === 'all' ? Object.keys(PROFILES) : a.profiles.split(',');
  const list = [];
  for (let k = 0; k < +a.seeds; k++)
    for (const profile of profiles)
      list.push({
        seed: +a.seed + k,
        profile,
        minutes: +a.minutes,
        every: +a.every,
        test: a.test === 'mixed' ? k % 3 === 2 : a.test === '1',
        guess: !!a.guess,
        verbose: !!a.verbose,
      });
  const results = [];
  if (list.length === 1) results.push(await runSession(list[0]));
  else {
    let next = 0;
    const one = () =>
      new Promise((done) => {
        const feed = () => {
          if (next >= list.length) return done();
          const job = list[next++];
          const child = fork(SELF, ['--child'], { execArgv: ['--max-old-space-size=3000', '--no-warnings'] });
          let got = null;
          child.on('message', (r) => (got = r));
          child.on('exit', (code) => {
            results.push(got || { ...job, failed: `ended with ${code}` });
            const r = got;
            console.log(
              r && !r.failed
                ? `${job.profile} ${job.seed}${job.test ? ' test' : ''}: ${r.minutes.toFixed(0)} min in ${r.seconds} s` +
                    `${r.over ? ' (lost)' : ''}, out of step ${r.outOfStep}, parted ${r.deep} (${r.missed} unseen), ` +
                    `hosts ${r.hostChanges}, stuck ${r.stuck.length}, away ${r.turnedAway.length}, ` +
                    `double ${r.doubles}, lost ${r.lost}/${r.ordered}, undone ${r.undone}, crashes ${r.crashes.length}`
                : `${job.profile} ${job.seed}: ENDED WITH ${(r && r.failed) || code}`,
            );
            feed();
          });
          child.send(job);
        };
        feed();
      });
    await Promise.all(Array.from({ length: Math.min(+a.workers, list.length) }, one));
  }
  const good = results.filter((r) => !r.failed);
  const happened = {};
  for (const r of good) for (const [k, n] of Object.entries(r.happened)) happened[k] = (happened[k] || 0) + n;
  console.log(
    'what happened:',
    Object.entries(happened)
      .map(([k, n]) => `${k} ${n}`)
      .join(', '),
  );
  console.table(tally(good));
  for (const r of good) for (const line of r.parted.slice(0, 2)) console.log(`${r.profile} ${r.seed}: ${line}`);
  for (const r of good) for (const line of r.crashes.slice(0, 2)) console.log(`${r.profile} ${r.seed}: ${line}`);
  for (const r of good) for (const t of r.turnedAway.slice(0, 2)) console.log(`${r.profile} ${r.seed}: ${t}`);
  if (a.out) writeFileSync(a.out, JSON.stringify(results));
}

if (process.argv[2] === '--child' && process.send) {
  process.on('message', async (job) => {
    const r = await runSession(job).catch((e) => ({ ...job, failed: String(e && e.stack) }));
    process.send(r, () => process.exit(r.failed ? 1 : 0));
  });
} else if (process.argv[1] === SELF) {
  await main();
  process.exit(0);
}
