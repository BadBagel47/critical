// The part of the screen check (tools/screencheck.mjs, D-330) that runs in the page: it notes every text and every
// box that is drawn during one frame, looks for faults among them, and sets up the scenes to look at. It arranges the
// game in the page that the check has opened; the game itself does not know of it.
import { VIEW_W, VIEW_H, COL } from '../src/config.js';
import { BitmapFont } from '../src/font.js';
import { SCREENS } from '../src/screens.js';
import { toast } from '../src/events.js';
import { tabRects } from '../src/render/hud.js';
import { openPage } from '../src/menu.js';
import { createComms } from '../src/render/comms.js';
import { addPlayer, POSTS } from '../src/sim/players.js';
import { startRaid, createStation, remountGuns } from '../src/sim/stations.js';
import { startSiege } from '../src/sim/siege.js';
import { makeVessel } from '../src/sim/vessels.js';
import { CATALOG, MAX_SLOTS, levelsOf, kindOf } from '../src/sim/upgrades.js';
import { mapInfo, thingsOf } from '../src/sim/things.js';
import { createBreakin } from '../src/sim/breakin.js';
import { offersAt, jobText } from '../src/sim/jobs.js';
import { turnOnCrew } from '../src/sim/mainframe.js';
import { cutPower } from '../src/sim/pressure.js';
import { setMood } from '../src/sim/interior.js';
import { knockOut } from '../src/sim/hulks.js';
import { storyOf, stepOf } from '../src/sim/questline.js';
import { learn } from '../src/sim/intel.js';

// ---------- what is drawn ----------
// While `on`, every text and every box of some size drawn on the canvas `cv` is kept in `items`, in order.
const seen = { on: false, cv: null, items: [] };
const alphaOf = (style) => {
  if (typeof style !== 'string') return 0;
  const m = /^rgba\(.*,\s*([\d.]+)\)$/.exec(style);
  return m ? Number(m[1]) : 1;
};
// A box in the canvas's own numbers, as the 640 x 360 the game is drawn in.
function onScreen(ctx, x, y, w, h) {
  const t = ctx.getTransform();
  const k = VIEW_W / ctx.canvas.width;
  const px = [x, x + w, x, x + w].map((a, i) => (t.a * a + t.c * (i < 2 ? y : y + h) + t.e) * k);
  const py = [x, x + w, x, x + w].map((a, i) => (t.b * a + t.d * (i < 2 ? y : y + h) + t.f) * k);
  const x0 = Math.min(...px);
  const y0 = Math.min(...py);
  return { x: x0, y: y0, w: Math.max(...px) - x0, h: Math.max(...py) - y0 };
}
const meet = (a, b) => {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y };
};
const area = (r) => (r && r.w > 0 && r.h > 0 ? r.w * r.h : 0);

function watchCanvas(win) {
  const proto = win.CanvasRenderingContext2D.prototype;
  if (proto.watched) return;
  proto.watched = true;
  const mine = (ctx) => seen.on && ctx.canvas === seen.cv;
  const wrapped = (name, before) => {
    const was = proto[name];
    proto[name] = function (...args) {
      if (mine(this)) before(this, args);
      return was.apply(this, args);
    };
  };
  const clips = () => (seen.clips ||= [null]);
  wrapped('save', () => clips().push(clips().at(-1)));
  wrapped('restore', () => clips().length > 1 && clips().pop());
  wrapped('beginPath', () => (seen.path = null));
  wrapped('rect', (ctx, a) => (seen.path = { k: 'box', ...onScreen(ctx, ...a) }));
  wrapped('arc', (ctx, [x, y, r]) => (seen.path = { k: 'disc', ...onScreen(ctx, x - r, y - r, r * 2, r * 2) }));
  wrapped('clip', () => {
    if (!seen.path || seen.path.k !== 'box') return;
    const c = clips();
    c[c.length - 1] = c.at(-1) ? meet(c.at(-1), seen.path) : seen.path;
  });
  const cover = (ctx, box, k) => {
    const alpha = ctx.globalAlpha * alphaOf(ctx.fillStyle);
    if (alpha < 0.3 || ctx.globalCompositeOperation !== 'source-over' || box.w * box.h < 60) return;
    const c = clips().at(-1);
    const b = c ? meet(box, c) : box;
    if (area(b)) seen.items.push({ k, alpha, x: b.x, y: b.y, w: b.w, h: b.h });
  };
  wrapped('fillRect', (ctx, a) => cover(ctx, onScreen(ctx, ...a), 'box'));
  wrapped('fill', (ctx) => {
    if (seen.path && seen.path.k === 'disc' && seen.path.w > 20) cover(ctx, seen.path, 'disc');
  });
}
const drawText = BitmapFont.prototype.draw;
BitmapFont.prototype.draw = function (ctx, text, x, y, color, opts = {}) {
  if (seen.on && ctx.canvas === seen.cv && String(text).trim()) {
    const scale = opts.scale || 1;
    const w = this.width(text, scale);
    const left = opts.align === 'c' ? x - w / 2 : opts.align === 'r' ? x - w : x;
    const box = onScreen(ctx, left, y, w, this.meta.capHeight * this.unit * scale);
    const t = ctx.getTransform();
    const k = VIEW_W / ctx.canvas.width;
    seen.items.push({
      k: 'text',
      text: String(text),
      color,
      align: opts.align || 'l',
      alpha: ctx.globalAlpha,
      // A text that moves with space or with the inside of a place, and not one that has a place of its own.
      world: Math.abs(t.e) > 0.01 || Math.abs(t.f) > 0.01 || Math.abs(t.a * k - 1) > 0.01,
      clip: (seen.clips || [null]).at(-1),
      ...box,
    });
  }
  return drawText.call(this, ctx, text, x, y, color, opts);
};

// What was drawn in the next whole frame. The game asks for its frame before this does, so by the second time here
// the game has drawn one from beginning to end.
export function nextFrame(win = window, cv = document.getElementById('game')) {
  watchCanvas(win);
  return new Promise((ok) =>
    win.requestAnimationFrame(() => {
      Object.assign(seen, { on: true, cv, items: [], clips: [null], path: null });
      win.requestAnimationFrame(() => {
        seen.on = false;
        ok(seen.items);
      });
    }),
  );
}
export const frames = (n, win = window) =>
  new Promise((ok) => {
    const next = () => (n-- > 0 ? win.requestAnimationFrame(next) : ok());
    next();
  });

// ---------- the faults ----------
const OPAQUE = 0.65;
const plain = (t) => ({ x: Math.round(t.x), y: Math.round(t.y), w: Math.round(t.w), h: Math.round(t.h) });

// Faults among what was drawn. `buttons` are the boxes that can be pressed.
export function faultsIn(items, buttons, circles, wantFull, cv) {
  const out = [];
  const add = (kind, text, box, other = '') => out.push({ kind, text, other, box: plain(box) });
  // What lies under a shade over the whole screen, or under a new background, is only something to look back at.
  let from = 0;
  items.forEach((it, i) => {
    if (it.k === 'box' && it.alpha >= 0.5 && it.w * it.h > VIEW_W * VIEW_H * 0.9) from = i;
  });
  const list = items.map((it, i) => ({ ...it, i })).slice(from);
  const boxes = list.filter((it) => it.k !== 'text');
  const texts = [];
  for (const t of list.filter((it) => it.k === 'text')) {
    const inClip = t.clip ? meet(t, t.clip) : t;
    const shown = area(inClip) / area(t);
    if (shown <= 0) continue;
    if (shown < 0.98 && !t.world) add('cut off', t.text, t, 'the edge of its area');
    let light = t.alpha;
    let hidden = null;
    let behind = false;
    for (const b of boxes) {
      if (b.i < t.i) continue;
      // A panel over much of the screen is opened on top of what is there, and may lie over it.
      if (b.k === 'box' && b.alpha >= 0.8 && area(b) > VIEW_W * VIEW_H * 0.35) {
        if (area(meet(t, b)) > 0) behind = true;
        continue;
      }
      const over = b.k === 'disc' ? { x: b.x + b.w * 0.1, y: b.y + b.h * 0.1, w: b.w * 0.8, h: b.h * 0.8 } : b;
      const part = area(meet(t, over)) / area(t);
      if (part >= 0.9) light *= 1 - b.alpha;
      if (part > 0.04 && b.alpha >= OPAQUE) hidden = { part, b };
    }
    if (behind) continue;
    if (hidden) {
      const by = `${hidden.b.k} ${Math.round(hidden.b.x)},${Math.round(hidden.b.y)} ${Math.round(hidden.b.w)}x${Math.round(hidden.b.h)}`;
      // The line that explains a button the first times it comes up lies just above the buttons, and is soon gone.
      const top = Math.min(...buttons.filter((x) => /^action/.test(x.name)).map((x) => x.y));
      const tip = Math.abs(hidden.b.y + 17 - top) < 1 && Math.abs(hidden.b.h - 14) < 1;
      const what = tip ? 'a line of explanation' : hidden.b.k === 'disc' ? 'a button' : 'a box';
      add((t.world ? 'name in the world under ' : 'text under ') + what, t.text, t, by);
      if (hidden.part >= 0.9) continue;
    }
    if (light < 0.3) continue;
    texts.push({ ...t, light });
  }
  // Text on text, where nothing solid lies between them.
  for (let a = 0; a < texts.length; a++)
    for (let b = a + 1; b < texts.length; b++) {
      const p = texts[a];
      const q = texts[b];
      const both = meet(p, q);
      if (both.w <= 1 || both.h <= 1) continue;
      if (p.text === q.text && Math.abs(p.x - q.x) <= 2 && Math.abs(p.y - q.y) <= 2) continue;
      const between = boxes.some(
        (x) => x.i > p.i && x.i < q.i && x.alpha >= OPAQUE && area(meet(x, both)) >= area(both) * 0.9,
      );
      if (!between) add(p.world && q.world ? 'names in the world on each other' : 'text on text', p.text, p, q.text);
    }
  for (const t of texts) {
    if (t.world) continue;
    if (t.x < -0.01 || t.y < -0.01 || t.x + t.w > VIEW_W + 0.01 || t.y + t.h > VIEW_H + 0.01)
      add('outside the screen', t.text, t);
    // The box the text stands in: the last one drawn before it that its own end lies in.
    const at = t.align === 'c' ? t.x + t.w / 2 : t.align === 'r' ? t.x + t.w - 1 : t.x + 1;
    const home = boxes.findLast(
      (b) =>
        b.k === 'box' &&
        b.i < t.i &&
        b.w >= 20 &&
        b.h >= 9 &&
        b.alpha >= 0.5 &&
        at > b.x &&
        at < b.x + b.w &&
        t.y + t.h / 2 > b.y &&
        t.y + t.h / 2 < b.y + b.h,
    );
    if (home && (t.x < home.x - 0.6 || t.x + t.w > home.x + home.w + 0.6)) {
      const out2 = Math.max(home.x - t.x, t.x + t.w - home.x - home.w);
      add(
        'wider than its box',
        t.text,
        t,
        `box ${Math.round(home.x)},${Math.round(home.y)} ${Math.round(home.w)}x${Math.round(home.h)}, ${out2.toFixed(1)} too wide`,
      );
    }
  }
  for (const b of buttons)
    if (b.x < 0 || b.y < 0 || b.x + b.w > VIEW_W || b.y + b.h > VIEW_H) add('button outside the screen', b.name, b);
  // The buttons for what can be done here against what the panel under them is worked with.
  for (const a of buttons.filter((b) => /^action/.test(b.name)))
    for (const b of buttons)
      if (!/^(action|tab|comms|dial)/.test(b.name) && area(meet(a, b)) > 4)
        add('buttons on each other', a.name, a, b.name);
  // The round buttons of a touch screen against each other and against everything else that is tapped.
  circles.forEach((c, i) => {
    const box = { x: c.x - c.r, y: c.y - c.r, w: c.r * 2, h: c.r * 2 };
    if (box.x < 0 || box.y < 0 || box.x + box.w > VIEW_W || box.y + box.h > VIEW_H)
      add('button outside the screen', c.word, box);
    for (const d of circles.slice(i + 1))
      if (Math.hypot(c.x - d.x, c.y - d.y) < c.r + d.r - 0.5) add('buttons on each other', c.word, box, d.word);
    for (const b of buttons) {
      // The nearest point of the box to the middle of the button.
      const nx = Math.max(b.x, Math.min(c.x, b.x + b.w));
      const ny = Math.max(b.y, Math.min(c.y, b.y + b.h));
      if (Math.hypot(nx - c.x, ny - c.y) < c.r - 1) add('buttons on each other', c.word, box, b.name);
    }
  });
  // What should be readable to its end.
  const all = texts
    .map((t) => t.text)
    .join(' ')
    .replace(/\s+/g, ' ');
  for (const w of wantFull)
    if (!all.includes(w.replace(/\s+/g, ' '))) add('not shown to its end', w, { x: 0, y: 0, w: 0, h: 0 });
  out.push(...weakIn(texts, cv));
  return { texts: texts.length, faults: out };
}

// Weak contrast, read from the picture itself: the text's box against what is behind it.
const lum = (r, g, b) => {
  const f = (v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const WEAK = 3;
function weakIn(texts, cv) {
  const out = [];
  if (!cv) return out;
  const copy = document.createElement('canvas');
  copy.width = cv.width;
  copy.height = cv.height;
  const g = copy.getContext('2d', { willReadFrequently: true });
  g.drawImage(cv, 0, 0);
  const k = cv.width / VIEW_W;
  for (const t of texts) {
    const r = meet({ x: t.x - 1, y: t.y - 1, w: t.w + 2, h: t.h + 2 }, { x: 0, y: 0, w: VIEW_W, h: VIEW_H });
    if (area(r) <= 0) continue;
    const d = g.getImageData(Math.floor(r.x * k), Math.floor(r.y * k), Math.ceil(r.w * k), Math.ceil(r.h * k)).data;
    const l = [];
    for (let i = 0; i < d.length; i += 4) l.push(lum(d[i], d[i + 1], d[i + 2]));
    l.sort((a, b) => a - b);
    const back = l[Math.floor(l.length * 0.4)];
    const ratio = (v) => (Math.max(v, back) + 0.05) / (Math.min(v, back) + 0.05);
    const best = Math.max(ratio(l[Math.floor(l.length * 0.92)]), ratio(l[Math.floor(l.length * 0.04)]));
    const name = Object.keys(COL).find((c) => COL[c] === t.color) || t.color;
    if (best < WEAK)
      out.push({ kind: 'weak contrast', text: t.text, other: `${name} ${best.toFixed(1)}`, box: plain(t) });
  }
  return out;
}

// ---------- the scenes ----------
const crit = () => window['__critical'];
// The game's own object is not on the page's handle. The screens are given it each time they are drawn.
let game = null;
// While the check only waits for something to pass, the picture is not drawn, which saves most of the time.
let blind = false;
for (const s of Object.values(SCREENS)) {
  const draw = s.draw;
  s.draw = (g, t) => {
    game = g;
    if (!blind) draw(g, t);
  };
}
// Holds a value still, whatever the game writes to it.
const pin = (obj, key, value) =>
  Object.defineProperty(obj, key, { get: () => value, set() {}, enumerable: true, configurable: true });

// Names as long as the game's own can be (world.js).
const LONG = [
  'BRIGHT EXCHANGE',
  'SILENT EXCHANGE',
  'HOLLOW EXCHANGE',
  'NARROW EXCHANGE',
  'BROKEN EXCHANGE',
  'EMBER OUTPOST',
];
const SYSTEMS = ['BROKEN STRAND', 'SILENT HOLLOW', 'NARROW STRAND', 'BRIGHT HOLLOW', 'HOLLOW STRAND'];
const CREW_NAMES = ['MAXIMILIAN W', 'WILHELMINA M', 'GWENDOLYN MW'];

// A new test game with long names on its places, and nothing going on.
function fresh(options = { test: true }) {
  const c = crit();
  if (c.online || (game && game.online)) game.online = null;
  c.actions.newGame(options);
  const s = c.state;
  const v = c.view;
  Object.assign(v, { help: false, log: false, engOpen: false, engRow: 0, sent: null, toasts: [], messages: [] });
  v.comms = createComms();
  if (game) game.loss = null;
  Object.assign(c.input.mouse, { x: 320, y: 200, down: false, clicked: false });
  if (options.test) {
    s.spawn.timer = 1e9;
    s.raidTimer = 1e9;
    s.siegeTimer = 1e9;
    s.traffic.timer = 1e9;
    thingsOf(s, 'station').forEach((st, i) => (st.name = LONG[i % LONG.length]));
    s.known = s.known.map((k) => mapInfo(s.things.find((t) => t.id === k.id)));
    s.sectors[s.sector].name = SYSTEMS[0];
    s.sectors[s.sector].links.forEach((id, i) => (s.sectors[id].name = SYSTEMS[(i % 4) + 1]));
  }
  return s;
}
const me = (s) => s.players.find((p) => p.id === crit().view.playerId);
const station = (s, side) =>
  thingsOf(s, 'station').find((st) => (side === null ? String(st.side).startsWith('free') : st.side === side));
function dockAt(s, t) {
  Object.assign(s.ship, { x: t.x, y: t.y + 140, vx: 0, vy: 0, throttle: 0, heading: 0, docked: t.id });
  look(s);
}
const look = (s) => Object.assign(crit().view.cam, { x: s.ship.x, y: s.ship.y });
function goIn(s, t, post = 'captain') {
  t.lock = 'open';
  dockAt(s, t);
  if (t.kind === 'station') Object.assign(t, { ring: t.ringTo || 0 });
  me(s).post = post;
  crit().board();
  const it = t.interior;
  pin(me(s), 'hp', 100);
  return { it, av: it && it.avatars[0] };
}
const stand = (av, p, dx = 0, dy = 12) => Object.assign(av, { x: p.x + dx, y: p.y + dy });
const ships = (s, kinds, far = 200) =>
  kinds.forEach((kind, i) => {
    const a = (i / kinds.length) * Math.PI * 2 + 0.4;
    const d = far + (i % 3) * 170;
    s.vessels.push(makeVessel(s, kind, s.ship.x + Math.sin(a) * d, s.ship.y - Math.cos(a) * d));
  });

// ---------- the situations ----------
export const SITUATIONS = {
  plain() {},
  // A crew of three with long names, each at another's post.
  names(s) {
    const post = me(s).post || me(s).backTo;
    me(s).name = CREW_NAMES[0];
    addPlayer(s, CREW_NAMES[1]);
    addPlayer(s, CREW_NAMES[2]);
    const rest = POSTS.filter((p) => p !== post);
    s.players.forEach((p, i) => (p.own = POSTS[(i + 1) % 3]));
    s.players.slice(1).forEach((p, i) => (p.post = rest[i]));
    if (me(s).post) me(s).post = post;
  },
  // Many and long messages at once.
  messages(s) {
    const v = crit().view;
    const at = LONG[3];
    toast(v, s, `${at} IS YOURS  ·  ITS SECURITY BLEW ITS OWN GUNS`, COL.acid[2], 30);
    toast(v, s, 'THE BASE IS CALLING FOR HELP  ·  STOP IT IN COMMS ON TOP', COL.ember[2], 30);
    toast(
      v,
      s,
      'FREIGHTER KNOCKED OUT  ·  DOCK AND BOARD BEFORE THEY REPAIR IT  ·  SHOOT ON TO DESTROY',
      COL.acid[2],
      30,
    );
    toast(v, s, `${at} BOARDERS AT THE MAINFRAME  ·  DRIFTERS  ·  RISK MEDIUM  ·  12 MIN`, COL.ember[2], 30);
    toast(v, s, "SHIP'S COMPUTER ON  ·  ENGINEER  ·  IT RUNS THE POST WHEN NO ONE IS THERE", COL.ion[2], 30);
    v.comms.hold = 'open';
  },
  // Everything the sensors can tell, and the ship's computer allowed.
  sensors(s) {
    s.ship.mods.alarm = 3;
    pin(s, 'alarm', { count: 12, eta: 48 });
    if (!s.raid) startRaid(s);
    if (!s.siege) attackElsewhere(s, 1);
    pin(s, 'bounty', { amount: 3000, beaten: 0, from: LONG[1] });
    for (const p of POSTS) Object.assign(s.computer.allowed, { [p]: true });
    s.computer.on[me(s).post || 'captain'] = true;
  },
  // Everything bought and fitted.
  upgrades(s) {
    for (const id of Object.keys(CATALOG)) {
      if (kindOf(id) === 'slot') continue;
      s.ship.mods[id] = levelsOf(id);
      s.ship.owned[id] = levelsOf(id);
    }
    for (const r of Object.keys(s.ship.roleSlots)) s.ship.roleSlots[r] = { hull: MAX_SLOTS, system: MAX_SLOTS };
    Object.assign(s.ship, { rockets: 8, dartStock: 2, ore: 30, refined: 3, shieldOn: true, fuel: 60 });
    s.purses = { captain: 123456, gunner: 98765, engineer: 87654 };
  },
  // The ship in a bad way.
  damage(s) {
    const ship = s.ship;
    ship.nodes.forEach((n, i) => (n.hp = i % 2 ? 22 : 55));
    Object.assign(ship, { hull: 18, fuel: 0, shield: 0, lastHit: s.time + 5 });
    ship.crew.queue = ship.nodes.map((_, i) => i);
    ship.surge = { sys: 'engines', charge: 0.4, left: 0, cool: 0 };
    ship.power.engines = 0;
    ship.power.weapons = 0;
  },
  all(s) {
    SITUATIONS.names(s);
    SITUATIONS.upgrades(s);
    SITUATIONS.sensors(s);
    SITUATIONS.messages(s);
    SITUATIONS.damage(s);
  },
};
// An attack on a station of the crew's in another system.
function attackElsewhere(s, level) {
  const id = s.sectors[s.sector].links[0];
  const st = createStation(s, 0, 0, 'crew', false, LONG[0], false);
  s.sectors[id].saved = { ...(s.sectors[id].saved || {}), things: [st] };
  startSiege(s, st, id, 'pirate');
  pin(s.siege, 'level', level);
}

const withFight = (s) =>
  ships(s, ['gunboat', 'fighter', 'fighter', 'cruiser', 'fighter', 'gunboat', 'fighter', 'fighter', 'fighter']);
const post = (p) => () => {
  const s = fresh();
  me(s).post = p;
  return s;
};
const hostile =
  (p, more = () => {}) =>
  () => {
    const s = fresh();
    const st = station(s, 'pirate');
    const { it, av } = goIn(s, st, p);
    more(s, it, av, st);
    return s;
  };
const wreckOf = (i) => (s) => thingsOf(s, 'wreck')[i];
const inWreck =
  (i, p, more = () => {}) =>
  () => {
    const s = fresh();
    const w = wreckOf(i)(s);
    const { it, av } = goIn(s, w, p);
    more(s, it, av, w);
    return s;
  };
const inStation =
  (side, more = () => {}) =>
  () => {
    const s = fresh();
    const st = station(s, side);
    const { it, av } = goIn(s, st);
    more(s, it, av, st);
    return s;
  };
const panel = (what) => (crit().view.panel = what);
const lock = (find) => () => {
  const s = fresh();
  const t = find(s);
  t.lock = 'locked';
  dockAt(s, t);
  t.breakin = createBreakin(s, t);
  t.breakin.started = true;
  panel('lock');
  return s;
};
const menuPage =
  (page, started = true) =>
  () => {
    const s = fresh();
    if (!started) crit().actions.quit();
    else panel('menu');
    openPage(game, page);
    return s;
  };
const saves = () => {
  const s = fresh();
  Object.assign(s, { time: 45296, hardcore: false });
  s.purses.captain = 123456;
  for (const slot of ['1', '2', '3', '4', '5', 'auto']) crit().actions.save(slot);
  crit().view.toasts = [];
  return s;
};
const fakeRoom = () => {
  game.online = {
    code: 'WXYZQW',
    active: () => false,
    confirmed: null,
    crew: () => CREW_NAMES.map((name, i) => ({ name, away: i === 2 })),
    lines: [
      { text: `${CREW_NAMES[1]} LOST THE CONNECTION  ·  THEIR POST IS FREE`, color: 'warn' },
      { text: `${CREW_NAMES[2]} WANTS TO PAUSE  ·  P TO AGREE`, color: 'info' },
      { text: `WAITING FOR ${CREW_NAMES[1]}`, color: 'bad' },
    ],
  };
};
const scan = (hidden) => (s) => {
  s.scan = { by: -1, hidden, target: { a: 0.4, b: 0.3 }, dial: { a: 0.7, b: 0.8 }, held: 0.6 };
  pin(s.scan, 'left', 7);
  const v = makeVessel(s, 'gunboat', s.ship.x + 170, s.ship.y - 60, 'wardens');
  v.id = -1;
  s.vessels.push(v);
};
const jobsAt = (st, s) => {
  offersAt(s, st);
  const kinds = ['cargo', 'bounty', 'rescue', 'smuggle', 'rescue'];
  const id = s.sectors[s.sector].links[0];
  s.jobs.taken = kinds.map((kind, i) => ({
    id: 9000 + i,
    kind,
    side: 'wardens',
    from: { sector: s.sector, name: st.name },
    to: { sector: id, name: LONG[i] },
    target: kind === 'bounty' ? 'LANTERN MAE' : 'SOFT LANDING',
    pay: 800,
    limit: 600,
    deadline: s.time + 500 + i * 60,
    spawned: null,
    placed: false,
  }));
};

// Each scene: how it is set up, which of the situations it is looked at in, and `more`, a list of further things to
// look at one after another without setting it up again, as functions of the state that each change what is shown.
// `once` is a scene that is the same on every screen, so that only the first is needed.
const SPACE = ['plain', 'names', 'messages', 'sensors', 'upgrades', 'damage', 'all'];
const PANEL = ['plain', 'names', 'messages', 'upgrades', 'all'];
const INSIDE = ['plain', 'names', 'messages', 'upgrades', 'all'];
export const SCENES = {
  title: { in: ['plain'], set: menuPage('title', false) },
  'title-help': { in: ['plain'], set: () => (menuPage('title', false)(), (crit().view.help = true), crit().state) },
  'title-saved': { in: ['plain'], set: () => (saves(), crit().actions.quit(), crit().state) },
  'menu-computer': {
    in: ['plain'],
    set: () => (
      menuPage('computer', false)(),
      Object.assign(crit().view.menu.computer, { captain: true, gunner: true, engineer: true }),
      crit().state
    ),
  },
  'menu-online': { in: ['plain'], set: menuPage('online', false) },
  'menu-load': { in: ['plain'], set: () => (saves(), panel('menu'), openPage(game, 'load'), crit().state) },
  'menu-load-hardcore': {
    in: ['plain'],
    set: () => {
      const s = saves();
      for (const x of Object.values(game.saves)) Object.assign(x.summary, { hardcore: true, test: false });
      panel('menu');
      openPage(game, 'load');
      return s;
    },
  },
  'menu-save': { in: ['plain'], set: () => (saves(), panel('menu'), openPage(game, 'save'), crit().state) },
  'menu-main': { in: ['plain', 'all'], set: menuPage('main') },
  'menu-main-quit': {
    in: ['plain'],
    set: () => (menuPage('main')(), Object.assign(crit().view.menu, { row: 99 }), quitAsked(), crit().state),
  },
  'menu-main-room': {
    in: ['plain'],
    set: () => {
      const s = menuPage('main')();
      fakeRoom();
      // The menu asks whether the room is there; the game itself must not try to play in it.
      let asked = 0;
      game.online.active = () => /menu/.test(new Error().stack || '') || asked++ < 0;
      openPage(game, 'main');
      return s;
    },
  },
  'menu-sound': { in: ['plain'], set: menuPage('sound') },
  'menu-touch': { in: ['plain'], set: menuPage('touch') },
  'menu-testing': { in: ['plain'], set: menuPage('testing') },
  captain: { in: SPACE, set: post('captain') },
  'captain-course': {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      crit().view.course = station(s, 'drifters').id;
      return s;
    },
  },
  'captain-fight': {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      withFight(s);
      mark(s);
      return s;
    },
  },
  'captain-docking': {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      const st = station(s, 'charter');
      Object.assign(s.ship, { x: st.x, y: st.y + 330, heading: 0, vy: -20 });
      look(s);
      return s;
    },
  },
  'captain-docked': {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      dockAt(s, station(s, 'charter'));
      return s;
    },
  },
  'captain-docked-locked': {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      s.ship.mods.tscan = 1;
      const w = wreckOf(2)(s);
      dockAt(s, w);
      return s;
    },
  },
  'captain-docked-inside': {
    in: ['plain', 'names', 'messages', 'sensors', 'damage'],
    set: () => {
      const s = post('captain')();
      const w = wreckOf(2)(s);
      const p = addPlayer(s, CREW_NAMES[1]);
      w.lock = 'open';
      dockAt(s, w);
      s.players = s.players.filter((x) => x !== p);
      s.players.push({ ...p, inside: w.id, post: null, backTo: 'gunner' });
      return s;
    },
  },
  gunner: { in: SPACE, set: post('gunner') },
  'gunner-fight': {
    in: SPACE,
    set: () => {
      const s = post('gunner')();
      withFight(s);
      mark(s);
      return s;
    },
  },
  'gunner-darts': {
    in: ['plain', 'upgrades', 'all'],
    set: () => {
      const s = post('gunner')();
      SITUATIONS.upgrades(s);
      s.ship.dartsOut = true;
      s.ship.weapon = 'heavy';
      return s;
    },
  },
  engineer: { in: SPACE, set: post('engineer') },
  'engineer-fight': {
    in: SPACE,
    set: () => {
      const s = post('engineer')();
      withFight(s);
      mark(s);
      return s;
    },
  },
  'engineer-code': {
    in: SPACE,
    set: () => {
      const s = post('engineer')();
      codeAt(s);
      return s;
    },
  },
  'engineer-panel': {
    in: SPACE,
    set: () => {
      const s = post('engineer')();
      crit().view.engOpen = true;
      return s;
    },
  },
  'engineer-panel-code': {
    in: SPACE,
    set: () => {
      const s = post('engineer')();
      codeAt(s);
      crit().view.engOpen = true;
      return s;
    },
  },
  'no-post': {
    in: SPACE,
    set: () => {
      const s = fresh();
      me(s).post = null;
      return s;
    },
  },
  siege: {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      const st = station(s, 'crew');
      Object.assign(s.ship, { x: st.x + 40, y: st.y + 300 });
      look(s);
      startSiege(s, st, s.sector, 'pirate');
      pin(s.siege, 'level', 2);
      return s;
    },
  },
  'siege-elsewhere': {
    in: SPACE,
    set: () => {
      const s = post('gunner')();
      attackElsewhere(s, 2);
      return s;
    },
  },
  distress: {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      startRaid(s);
      return s;
    },
  },
  jumping: {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      s.ship.fuel = 60;
      s.jump = { to: s.sectors[s.sector].links[0], t: 0, at: null };
      return s;
    },
  },
  'boost-charging': {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      s.ship.surge = { sys: 'engines', charge: 0.3, left: 0, cool: 0 };
      return s;
    },
  },
  'scan-clean': {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      scan(false)(s);
      return s;
    },
  },
  'scan-captain': {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      scan(true)(s);
      return s;
    },
  },
  'scan-engineer': {
    in: SPACE,
    set: () => {
      const s = post('engineer')();
      scan(true)(s);
      return s;
    },
  },
  'scan-engineer-panel': {
    in: SPACE,
    set: () => {
      const s = post('engineer')();
      crit().view.engOpen = true;
      scan(true)(s);
      return s;
    },
  },
  star: {
    in: ['plain', 'messages', 'all'],
    set: () => {
      const s = post('captain')();
      Object.assign(s.ship, { x: -260, y: 250, heading: 0.6 });
      look(s);
      return s;
    },
  },
  room: {
    in: ['plain', 'names', 'messages', 'sensors', 'all'],
    set: () => {
      const s = post('captain')();
      fakeRoom();
      return s;
    },
  },
  'room-gunner': {
    in: ['plain', 'names', 'all'],
    set: () => {
      const s = post('gunner')();
      fakeRoom();
      return s;
    },
  },
  'room-engineer': {
    in: ['plain', 'names', 'all'],
    set: () => {
      const s = post('engineer')();
      fakeRoom();
      return s;
    },
  },
  'room-boarding': {
    in: ['plain', 'messages'],
    set: () => {
      const s = hostile('gunner')();
      fakeRoom();
      return s;
    },
  },
  'map-captain': {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      panel('map');
      jobsAt(station(s, 'drifters'), s);
      return s;
    },
  },
  'map-engineer': {
    in: SPACE,
    set: () => {
      const s = post('engineer')();
      panel('map');
      withFight(s);
      return s;
    },
  },
  'map-jumping': {
    in: ['plain', 'messages'],
    set: () => {
      const s = post('captain')();
      s.ship.fuel = 60;
      s.jump = { to: s.sectors[s.sector].links[0], t: 0, at: null };
      panel('map');
      return s;
    },
  },
  'star-map': {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      knowAll(s);
      panel('stars');
      return s;
    },
  },
  'star-map-next': {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      knowAll(s);
      panel('stars');
      jobsAt(station(s, 'drifters'), s);
      crit().view.starPick = s.sectors[s.sector].links[0];
      return s;
    },
    more: (s) => s.sectors.map((x) => () => (crit().view.starPick = x.id)),
  },
  'star-map-jumping': {
    in: ['plain', 'messages'],
    set: () => {
      const s = post('captain')();
      knowAll(s);
      s.ship.fuel = 60;
      const to = s.sectors[s.sector].links[0];
      s.jump = { to, t: 0, at: 'open' };
      panel('stars');
      crit().view.starPick = to;
      return s;
    },
  },
  shop: { in: PANEL, set: inStation('crew', () => shopIn('shop')) },
  'shop-neutral': {
    in: PANEL,
    set: inStation('wardens', (s, it, av, st) => {
      s.standing.wardens = -30;
      st.favor = 500;
      shopIn('shop');
      s.bounty = { amount: 300, beaten: 0, from: 'X' };
      s.ship.ore = 30;
      s.ship.fuel = 1;
      s.ship.hull = 20;
      s.ship.rockets = 0;
      s.ship.probeStock = 0;
      s.ship.buoyStock = 0;
      SITUATIONS.damage(s);
    }),
  },
  'shop-items': {
    once: true,
    in: ['plain', 'names'],
    set: inStation('crew', () => shopIn('shop')),
    more: () => Object.keys(CATALOG).map((id) => () => Object.assign(crit().view.shop, { sel: id })),
  },
  stores: {
    in: PANEL,
    set: () => {
      const s = post('captain')();
      panel('stores');
      Object.assign(crit().view.shop, { mode: 'stores', role: 'all', cat: 'all', sel: null, scroll: 0 });
      return s;
    },
  },
  'stores-items': {
    once: true,
    in: ['upgrades'],
    set: () => {
      const s = post('captain')();
      panel('stores');
      Object.assign(crit().view.shop, { mode: 'stores', role: 'all', cat: 'all', sel: null, scroll: 0 });
      return s;
    },
    more: () => Object.keys(CATALOG).map((id) => () => Object.assign(crit().view.shop, { sel: id })),
  },
  shipyard: {
    in: PANEL,
    set: inStation('crew', (s) => {
      shopIn('yard');
      storesFull(s);
    }),
  },
  'shipyard-slots': {
    once: true,
    in: ['plain', 'upgrades', 'names'],
    set: inStation('crew', (s) => {
      shopIn('yard');
      storesFull(s);
    }),
    more: () =>
      POSTS.flatMap((role) =>
        ['hull', 'system'].flatMap((kind) => [0, 1, 2].map((i) => () => (crit().view.shop.slot = { role, kind, i }))),
      ),
  },
  jobs: {
    in: ['plain', 'names', 'messages'],
    set: inStation('drifters', (s, it, av, st) => {
      jobsAt(st, s);
      s.jobs.taken.pop();
      panel('jobs');
    }),
    full: (s) => [...Object.values(s.jobs.offers).flatMap((o) => o.list), ...s.jobs.taken].map((j) => jobText(s, j)),
  },
  'jobs-full': {
    in: ['plain'],
    set: inStation('drifters', (s, it, av, st) => {
      jobsAt(st, s);
      panel('jobs');
    }),
    full: (s) => s.jobs.taken.map((j) => jobText(s, j)),
  },
  'mainframe-own': {
    in: PANEL,
    set: inStation('crew', (s, it, av, st) => {
      broken(st);
      stand(av, it.mainframe);
      panel('mainframe');
    }),
  },
  'mainframe-trade': {
    in: PANEL,
    set: inStation('charter', (s, it, av) => {
      stand(av, it.mainframe);
      panel('mainframe');
    }),
  },
  'mainframe-trade-sure': {
    in: ['plain'],
    set: inStation(null, (s, it, av) => {
      stand(av, it.mainframe);
      panel('mainframe');
      crit().view.mfArm = true;
    }),
  },
  'mainframe-enemy': {
    in: PANEL,
    set: hostile('gunner', (s, it, av) => {
      stand(av, it.mainframe);
      quiet(it);
      panel('mainframe');
    }),
  },
  'mainframe-enemy-working': {
    in: PANEL,
    set: hostile('engineer', (s, it, av) => {
      stand(av, it.mainframe);
      quiet(it);
      it.hack = { level: 1, by: av.player };
      it.trace = 0.8;
      panel('mainframe');
    }),
  },
  'mainframe-rows': {
    once: true,
    in: ['plain'],
    set: inStation('crew', (s, it, av, st) => {
      broken(st);
      stand(av, it.mainframe);
      panel('mainframe');
    }),
    more: () =>
      crit()
        .buttons()
        .map((b) => () => Object.assign(crit().input.mouse, { x: b.x + 5, y: b.y + 5 })),
  },
  'mainframe-rows-enemy': {
    once: true,
    in: ['plain'],
    set: hostile('engineer', (s, it, av) => {
      stand(av, it.mainframe);
      quiet(it);
      it.hack = { level: 0, by: av.player };
      panel('mainframe');
    }),
    more: () =>
      crit()
        .buttons()
        .map((b) => () => Object.assign(crit().input.mouse, { x: b.x + 5, y: b.y + 5 })),
  },
  'lock-wreck': { in: ['plain', 'messages', 'all'], set: lock(wreckOf(2)) },
  'lock-station': { in: ['plain', 'messages', 'all'], set: lock((s) => station(s, 'pirate')) },
  'lock-pod': { in: ['plain', 'messages', 'all'], set: lock((s) => thingsOf(s, 'pod')[0]) },
  'visit-floor': { in: INSIDE, set: inStation('charter') },
  'visit-desk': {
    in: INSIDE,
    set: inStation('charter', (s, it, av) => stand(av, it.desks[0], 0, 14)),
    more: (s) => {
      const it = station(s, 'charter').interior;
      return it.desks.map((d) => () => stand(it.avatars[0], d, 0, 14));
    },
  },
  'wreck-entry': { in: INSIDE, set: inWreck(2, 'captain') },
  'wreck-vault': {
    in: INSIDE,
    set: inWreck(2, 'captain', (s, it, av) => {
      quiet(it);
      stand(av, it.rooms[it.vault].door, 0, 16);
    }),
  },
  'wreck-loot': {
    in: INSIDE,
    set: inWreck(1, 'gunner', (s, it, av) => {
      quiet(it);
      const l = it.loot[0];
      if (l) stand(av, l, 6, 0);
      av.carry = [
        { type: 'crate', value: 1 },
        { type: 'cell', value: 1 },
      ];
      av.charges = 1;
      av.sentries = 1;
      av.flares = 3;
      av.darts = 6;
    }),
  },
  'wreck-reactor': {
    in: INSIDE,
    set: inWreck(2, 'engineer', (s, it, av) => {
      quiet(it);
      if (it.reactor) stand(av, it.reactor, 0, 18);
      it.timer = 20;
    }),
  },
  hulk: {
    in: INSIDE,
    set: () => {
      const s = fresh();
      const v = makeVessel(s, 'freighter', s.ship.x + 60, s.ship.y - 200, 'pirate');
      s.vessels.push(v);
      const { it } = goIn(s, knockOut(s, v), 'gunner');
      quiet(it);
      return s;
    },
  },
  'base-entry': { in: INSIDE, set: hostile('gunner') },
  'base-alarm': {
    in: INSIDE,
    set: hostile('captain', (s, it, av, st) => {
      setMood(it, 'alarm');
      cutPower(s, st, true);
      pin(it, 'call', { left: 75 });
      it.guards.forEach((g) => (g.mode = 'alert'));
      it.pin = { x: av.x + 60, y: av.y - 40 };
    }),
  },
  'base-places': {
    in: ['plain', 'all'],
    set: hostile('engineer', (s, it) => quiet(it)),
    more: (s) => {
      const it = station(s, 'pirate').interior;
      const av = it.avatars[0];
      const spots = [
        it.breaker,
        it.hangar,
        it.comms,
        it.mainframe,
        ...it.links.flatMap((l) => l.at),
        ...it.rooms
          .filter((r) => r.door)
          .slice(0, 12)
          .map((r) => r.door),
      ];
      return spots.filter(Boolean).map((p) => () => stand(av, p, 0, 14));
    },
  },
  'base-blackout': {
    in: INSIDE,
    set: hostile('gunner', (s, it) => {
      quiet(it);
      pin(it, 'blackout', 22);
      setMood(it, 'lockdown');
      av1(it);
    }),
  },
  'base-seized': {
    in: INSIDE,
    set: inStation('charter', (s, it, av, st) => {
      turnOnCrew(s, st, null, true);
      it.guards = [];
    }),
  },
  'base-boarders': {
    in: INSIDE,
    set: inStation('crew', (s, it, av, st) => {
      startSiege(s, st, s.sector, 'pirate');
      Object.assign(s.siege, { stage: 'boarding', inside: true });
      pin(s.siege, 'level', 2);
    }),
  },
  radar: {
    in: ['plain', 'names', 'messages', 'sensors', 'all'],
    set: () => {
      const s = fresh();
      const w = wreckOf(2)(s);
      goIn(s, w, 'gunner');
      const inside = me(s);
      const other = addPlayer(s, CREW_NAMES[2]);
      other.post = 'captain';
      inside.name = CREW_NAMES[1];
      crit().view.playerId = other.id;
      w.interior.pin = { x: w.interior.avatars[0].x + 60, y: w.interior.avatars[0].y };
      panel('radar');
      return s;
    },
  },
  'radar-base': {
    in: ['plain', 'messages'],
    set: () => {
      const s = fresh();
      goIn(s, station(s, 'pirate'), 'gunner');
      const other = addPlayer(s, CREW_NAMES[2]);
      other.post = 'captain';
      crit().view.playerId = other.id;
      panel('radar');
      return s;
    },
    more: (s) => {
      const it = station(s, 'pirate').interior;
      return it.decks.map(
        (d) => () =>
          Object.assign(
            it.avatars[0],
            stand(
              {},
              it.rooms.find((r) => r.mid.x / 16 >= d.x0 && r.mid.x / 16 < d.x0 + 40)
                ? it.rooms.find((r) => r.mid.x / 16 >= d.x0).mid
                : it.entry,
              0,
              0,
            ),
          ),
      );
    },
  },
  'story-cards': {
    once: true,
    in: ['plain'],
    set: () => {
      const s = fresh({ size: 'long' });
      holdStory(s);
      return s;
    },
    more: (s) => storyOf(s).steps.map((_, i) => () => cardAt(s, i, i % 2)),
    skipWeak: true,
  },
  'story-choice': {
    in: ['plain', 'names'],
    set: () => {
      const s = fresh({ size: 'long' });
      holdStory(s);
      choiceAt(s, 0);
      return s;
    },
  },
  'story-choice-2': {
    in: ['plain'],
    set: () => {
      const s = fresh({ size: 'long' });
      holdStory(s);
      choiceAt(s, 1);
      return s;
    },
  },
  'log-test': {
    in: ['plain', 'messages'],
    set: () => {
      const s = post('captain')();
      jobsAt(station(s, 'drifters'), s);
      crit().view.log = true;
      return s;
    },
    full: (s) => s.jobs.taken.map((j) => jobText(s, j)),
  },
  'log-story': {
    once: true,
    in: ['plain', 'messages'],
    set: () => {
      const s = fresh({ size: 'long' });
      holdStory(s);
      jobsAt(station(s, 'wardens') || thingsOf(s, 'station')[0], s);
      crit().view.log = true;
      return s;
    },
    more: (s) => storyOf(s).steps.map((_, i) => () => logAt(s, i)),
  },
  help: {
    in: ['plain', 'all'],
    set: () => {
      const s = post('captain')();
      crit().view.help = true;
      return s;
    },
  },
  paused: {
    in: SPACE,
    set: () => {
      const s = post('captain')();
      s.paused = true;
      s.pausedBy = CREW_NAMES[0];
      return s;
    },
  },
  lost: {
    in: ['plain', 'all'],
    set: () => {
      const s = post('captain')();
      s.over = true;
      return s;
    },
  },
  'lost-hardcore': {
    in: ['plain'],
    set: () => {
      const s = post('captain')();
      s.hardcore = true;
      s.over = true;
      return s;
    },
  },
  'lost-inside': {
    in: ['plain'],
    set: () => {
      const s = hostile('gunner')();
      s.over = true;
      return s;
    },
  },
  won: {
    in: ['plain', 'all'],
    set: () => {
      const s = post('captain')();
      s.won = true;
      s.kills = 214;
      return s;
    },
  },
};
const mark = (s) => (s.marks = { gunner: s.vessels[3].id, captain: s.vessels[8].id });
const av1 = (it) => Object.assign(it.avatars[0], { charges: 1, sentries: 1, flares: 3, darts: 6 });
const quiet = (it) => Object.assign(it, { guards: [], turrets: [], cameras: [] });
const knowAll = (s) => s.sectors.forEach((x) => learn(s, x.id));
const quitAsked = () => Object.assign(crit().view.menu, { row: 0, confirm: null, askQuit: true });
const shopIn = (mode) => {
  panel('shop');
  Object.assign(crit().view.shop, { mode, role: 'all', cat: 'all', sel: null, scroll: 0, slot: null });
};
const storesFull = (s) => {
  for (const id of ['twin', 'heavy', 'rockets', 'bay', 'armor', 'emit', 'tcomp', 'jumpcoil', 'dockfield'])
    s.ship.owned[id] = levelsOf(id);
};
const broken = (st) => {
  st.defense = { shield: 1, guns: 3, inner: 2, cannon: 1 };
  remountGuns(st);
  st.guns.forEach((g, i) => (g.hp = i % 3 ? g.hp / 2 : 0));
  Object.assign(st, { hp: 200, purse: 12345 });
};
const codeAt = (s) => {
  const st = station(s, 'pirate');
  st.lock = 'locked';
  st.breakin = createBreakin(s, st);
  Object.assign(st.breakin, { started: true, stage: 2 });
  dockAt(s, st);
};
// The story kept from going on by itself while its cards are looked at.
const holdStory = (s) => {
  crit().view.storySeen = 0;
  s.spawn.timer = 1e9;
};
const chooseAll = (s) => storyOf(s).steps.forEach((st, i) => (s.story.picks[i] = i % 2));
const cardAt = (s, i, pick) => {
  chooseAll(s);
  s.story.picks[i] = pick;
  Object.assign(s.story, { at: i + 1, done: Array.from({ length: i + 1 }, (_, k) => k), finished: false });
  crit().view.storySeen = i;
};
const logAt = (s, i) => {
  chooseAll(s);
  Object.assign(s.story, { at: i, done: Array.from({ length: i }, (_, k) => k), found: [i] });
  crit().view.storySeen = i;
};
const choiceAt = (s, n) => {
  chooseAll(s);
  const at = storyOf(s)
    .steps.map((_, i) => i)
    .filter((i) => stepOf(s, i) && stepOf(s, i).sort === 'choose')[n];
  Object.assign(s.story, { at, done: Array.from({ length: at }, (_, k) => k), finished: false });
  pin(s.story, 'choosing', true);
  crit().view.storySeen = at;
};

// ---------- looking ----------
let state = null;
let steps = [];
export function setScene(name, situation) {
  const scene = SCENES[name];
  state = scene.set();
  SITUATIONS[situation](state);
  steps = [];
  return frames(3).then(() => {
    if (scene.more) steps = scene.more(state);
    return steps.length;
  });
}
export const goStep = (i) => void steps[i]();

export async function lookNow(name, wait) {
  const cv = /** @type {HTMLCanvasElement} */ (document.getElementById('game'));
  blind = true;
  await frames(wait);
  blind = false;
  const items = await nextFrame();
  const c = crit();
  const touch = c.input.touch && c.input.touchLayer && c.mode !== 'title' ? c.input.touchLayer.layout.buttons : [];
  const tabs = game && game.me && c.view.started && items.some((i) => i.k === 'text' && /^1 {2}CAPTAIN/.test(i.text));
  const over = c.state.over || c.state.paused || c.view.help || c.view.log;
  const buttons = [
    ...c.buttons().filter((b) => !/^story\.|^won$|^map$/.test(b.name)),
    ...(tabs ? tabRects(c.state, c.view, c.assets.font).map((t) => ({ name: 'tab ' + t.post, ...t })) : []),
  ];
  const scene = SCENES[name];
  const found = faultsIn(items, buttons, over ? [] : touch, scene.full ? scene.full(state) : [], cv);
  // The smallest thing to press, in game pixels.
  const small = buttons.length ? Math.min(...buttons.map((b) => Math.min(b.w, b.h))) : null;
  return { mode: c.mode, small, items: items.length, ...found };
}

// The second screen (F-137), in a window of its own that this page opens: what it shows by itself, and what a post
// has sent to it.
export async function lookAtSecond(what, situation) {
  const s = what === 'boarding' ? hostile('gunner')() : post(what === 'engineer' ? 'engineer' : 'captain')();
  if (what === 'fight') withFight(s);
  if (what === 'stars' || what === 'map') knowAll(s);
  if (what === 'radar') goIn(s, wreckOf(2)(s), 'gunner');
  SITUATIONS[situation](s);
  const c = crit();
  if (!['fight', 'boarding', 'stars'].includes(what))
    c.view.sent = { what, playerId: 0, by: 0, until: Date.now() + 60000 };
  const win = window.open('viewer.html', 'critical-viewer', 'popup,width=1280,height=720');
  while (!win.document.getElementById('viewer') || win.document.readyState !== 'complete')
    await new Promise((r) => setTimeout(r, 50));
  // A view it has chosen stays a while before it takes another.
  await new Promise((r) => setTimeout(r, 4300));
  toast(c.view, s, 'SOMETHING NEW', COL.text, 30);
  await frames(4, win);
  const cv = win.document.getElementById('viewer');
  const items = await nextFrame(win, cv);
  return { mode: 'second screen', small: null, items: items.length, ...faultsIn(items, [], [], [], cv) };
}

// The boxes for typing and for the invitation (src/dialog.js), and the button for fullscreen, which are not on the
// canvas: whether they fit the window, and what of the game the button lies on.
export async function lookAtDialogs() {
  const { ask, tell, invite } = await import('../src/dialog.js');
  const out = [];
  const code = 'WXYZQW';
  const link = `https://critical.example.workers.dev/#room=${code}`;
  const all = {
    'your name': () => void ask('YOUR NAME', 'THE OTHERS IN THE ROOM SEE IT', { value: CREW_NAMES[0], max: 12 }),
    'join with a code': () => void ask('JOIN WITH A CODE', 'THE HOST SEES THE CODE IN THE MENU UNDER INVITE', {}),
    'a message': () =>
      tell('COULD NOT JOIN', 'THE ROOM HAS ANOTHER VERSION OF THE GAME. RELOAD THE PAGE AND TRY AGAIN.'),
    'the invitation': () => invite(code, link, '<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'),
  };
  for (const [name, open] of Object.entries(all)) {
    open();
    await frames(2);
    const box = document.querySelector('.crit-dialog .box');
    const r = box.getBoundingClientRect();
    const wide = [...box.querySelectorAll('*')].some((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0);
    if (r.left < 0 || r.top < 0 || r.right > window.innerWidth || r.bottom > window.innerHeight)
      out.push({ kind: 'box outside the window', text: name, other: '', box: { x: 0, y: 0, w: 0, h: 0 } });
    if (wide) out.push({ kind: 'wider than its box', text: name, other: '', box: { x: 0, y: 0, w: 0, h: 0 } });
    if (box.scrollHeight > box.clientHeight + 1)
      out.push({ kind: 'box has to be scrolled', text: name, other: '', box: { x: 0, y: 0, w: 0, h: 0 } });
    document.querySelector('.crit-dialog').remove();
  }
  return out;
}
// What the button for fullscreen (src/fullscreen.js) lies on in the game, in this window.
export async function underFullscreen() {
  const b = document.querySelector('.critical-fullscreen');
  if (!b) return [];
  const cv = document.getElementById('game');
  const r = b.getBoundingClientRect();
  const c = cv.getBoundingClientRect();
  const k = VIEW_W / c.width;
  const box = { x: (r.left - c.left) * k, y: (r.top - c.top) * k, w: r.width * k, h: r.height * k };
  const items = await nextFrame();
  return items
    .filter((t) => t.k === 'text' && !t.world && area(meet(t, box)) > 1)
    .map((t) => ({ kind: 'text under the fullscreen button', text: t.text, other: '', box: plain(t) }));
}
