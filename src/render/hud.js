// Heads-up display on top of the space view, plus overlays shared by all screens.
import { VIEW_W, VIEW_H, COL } from '../config.js';
import { B } from '../sim/balance.js';
import { THINGS } from '../sim/kinds.js';
import { nodeStatus, speedOf, weaponPower } from '../sim/ship.js';
import { WEAPONS, weaponsOf } from '../sim/weapons.js';
import { POSTS, playerById, holderOf } from '../sim/players.js';
import { computerAllowed, computerOn } from '../sim/computer.js';
import { findDock, findThing, nameOf } from '../sim/things.js';
import { isTrading, allStations } from '../sim/stations.js';
import { RISK_NAMES } from '../sim/siege.js';
import { has, hullMax, shieldMax, dockShieldMax, fuelMax, jumpCharge, fuelMarks, dartsMax } from '../sim/upgrades.js';
import { dist } from '../sim/util.js';
import { rect, label, bar } from './draw.js';
import { placesNow } from './zones.js';
import { drawMiniMap } from './map.js';
import { drawEngineerStrip } from './engineer.js';
import { RISK } from './looks.js';
import { drawTargets, drawCourse, drawMarks, surgeLine, targetsRect } from './instruments.js';
import { shownPurse, ROLE_NAME } from '../sim/purses.js';
import { wrap } from './story.js';

const fmtTime = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
// Colours for the status lines at the top: calm, a warning, an alarm, good news.
const CALM = { color: COL.ion[2], border: COL.ion[0] };
const READY = { color: COL.ion[3], border: COL.ion[1] };
const WARM = { color: COL.ochre[2], border: COL.ochre[0] };
const ALARM = { color: COL.ember[2], border: COL.ember[0] };

// The three posts. The player's own is lit, and one held by someone else carries their name.
// What a post's tab says after its name (F-296, OL9): every tab names its holder, the own too, once there is a
// crew; a post nobody holds says FREE, or AUTO when the ship's computer runs it (R-815, R-822); a post taken for a
// while, while its owner is aboard or gone, names both.
// `cut` is how many letters of a name there is room for.
export function tabText(state, post, me, cut = 8) {
  const crew = state.players.length > 1;
  const short = (name) => name.slice(0, cut);
  const holder = holderOf(state, post);
  const owner = state.players.find((p) => p.own === post && p !== holder);
  const auto = !holder && computerOn(state, post);
  let who = '';
  if (holder && (crew || me.post !== post)) who = short(holder.name);
  if (holder && owner && holder.own !== post) who += ` FOR ${short(owner.name)}`;
  if (!holder) who = auto ? 'AUTO' : crew ? 'FREE' : '';
  return { who, auto };
}

// Where the post tabs lie at the top left, each as { post, x, y, w, h, text, mine, auto }. A tap on one on a touch
// screen takes that post (F-090).
export function tabRects(state, view, font) {
  // With every post taken for someone else the names are cut shorter, so that the last tab ends before the purse
  // (D-330).
  const room = state.test ? 440 : 500;
  let tabs = [];
  for (const cut of [8, 6, 4, 3]) {
    tabs = tabsWith(state, view, font, cut);
    const last = tabs[tabs.length - 1];
    if (last.x + last.w <= room) break;
  }
  return tabs;
}
function tabsWith(state, view, font, cut) {
  const me = playerById(state, view.playerId);
  let x = 8;
  return POSTS.map((post, i) => {
    const { who, auto } = tabText(state, post, me, cut);
    const text = `${i + 1}  ${post.toUpperCase()}${who ? '  ' + who : ''}`;
    const w = font.width(text) + 8;
    const r = { post, x, y: 8, w, h: 14, text, mine: me.post === post, auto };
    x += w + 4;
    return r;
  });
}

export function drawTabs(ctx, font, state, view) {
  let x = 8;
  for (const t of tabRects(state, view, font)) {
    const look = t.mine
      ? { fg: COL.out, bg: COL[t.post], border: null }
      : { fg: COL.dim, bg: COL.panel, border: COL.line };
    if (t.auto) look.fg = COL.ion[2];
    x = label(ctx, font, t.x, t.y, t.text, look) + 4;
  }
  return x;
}

export function shipAlert(state) {
  const ship = state.ship;
  const critical = ship.nodes.find((n) => nodeStatus(n.hp) === 'critical');
  if (critical) return { text: critical.name + ' CRITICAL', ...ALARM };
  if (ship.hull < hullMax(ship) * 0.3) return { text: 'HULL CRITICAL', ...ALARM };
  if (ship.fuel <= 0) return { text: 'OUT OF FUEL  ·  ADRIFT', ...ALARM };
  return null;
}

// The enemy alarm line, or null when there is nothing to warn about.
export function alarmText(state) {
  if (!has(state.ship, 'alarm') || state.alarm.count === 0) return null;
  const n = state.alarm.count;
  const eta = Math.round(state.alarm.eta);
  return `ENEMY ALARM  ·  ${n} ${n === 1 ? 'HOSTILE' : 'HOSTILES'}  ·  ${eta > 0 ? eta + ' S OUT' : 'HERE'}`;
}

export function drawBars(ctx, font, state, x = 8, y = 314) {
  const ship = state.ship;
  const rows = [
    ['FUEL', ship.fuel / fuelMax(ship), ship.fuel < fuelMax(ship) * 0.2 ? COL.ember[1] : COL.ochre[2]],
    // A shield that is switched off is shown dark (R-1129).
    [ship.shieldOn ? 'SHIELD' : 'SH OFF', ship.shield / shieldMax(ship), ship.shieldOn ? COL.ion[1] : COL.steel[1]],
    ['HULL', ship.hull / hullMax(ship), ship.hull < hullMax(ship) * 0.3 ? COL.ember[1] : COL.steel[2]],
  ];
  rect(ctx, x, y, 136, 40, COL.panel, COL.line);
  rows.forEach(([name, frac, color], i) => {
    font.draw(ctx, name, x + 4, y + 5 + i * 12, COL.dim);
    bar(ctx, x + 46, y + 5 + i * 12, 84, frac, color);
  });
  // The fuel gauge is marked where each jump's worth of fuel ends, so that it shows how many jumps the tank
  // holds without a number (F-229). The marks stand out from the bar in the dark, and are lit where it is full.
  for (const at of fuelMarks(ship)) {
    const mx = x + 46 + Math.round(84 * at);
    rect(ctx, mx, y + 4, 1, 8, ship.fuel / fuelMax(ship) >= at ? COL.out : COL.steel[2]);
  }
  // Ore in the hold, just above the panel. It turns into fuel by itself when the tank is too low for a jump.
  if (ship.ore > 0)
    label(ctx, font, x, y - 14, `ORE  ${ship.ore}${ship.refined > 0 ? '  ·  REFINING' : ''}`, { fg: COL.ochre[3] });
  // A docked ship is lent an extra shield. It shows as a bright line on top of the shield bar.
  if (ship.dockShield > 0) {
    const w = Math.round(82 * (ship.dockShield / dockShieldMax(ship)));
    rect(ctx, x + 47, y + 15, w, 1.5, COL.ion[3]);
    font.draw(ctx, '+', x + 38, y + 17, COL.ion[3]);
  }
}

// The latest messages, on the maps and the panels: with their middle at `x`, no wider than `w`, from `y` down. A long
// one goes on to a second line, and they start higher up where they would reach below the screen (D-330).
export function drawToasts(ctx, font, view, time, y = 44, x = VIEW_W / 2, w = VIEW_W - 16) {
  view.toasts = view.toasts.filter((t) => t.until > time);
  const list = view.toasts.slice(-3).map((t) => ({ t, lines: wrap(font, t.text, w - 8) }));
  const tall = list.reduce((sum, { lines }) => sum + 6 + lines.length * 10, 0);
  let at = Math.max(4, Math.min(y, VIEW_H - tall));
  for (const { t, lines } of list) {
    const wide = Math.max(...lines.map((l) => font.width(l))) + 8;
    rect(ctx, Math.round(x - wide / 2), at, wide, 4 + lines.length * 10, COL.panel, COL.line);
    lines.forEach((l, i) => font.draw(ctx, l, x, at + 4 + i * 10, t.color || COL.text, { align: 'c' }));
    at += 6 + lines.length * 10;
  }
}

// What a post depends on: the system whose power the Engineer sets, and the parts of the ship that run it.
// The Captain and the Gunner see only their own. The Engineer sets and mends them all, and sees them there.
const OWN = {
  captain: { sys: 'engines', power: 'ENGINE POWER', color: COL.captain, parts: ['steering', 'engines'] },
  gunner: { sys: 'weapons', power: 'WEAPON POWER', color: COL.gunner, parts: ['weapons'] },
};
const PART_COL = { ok: COL.engineer, damaged: COL.ochre[2], critical: COL.ember[2] };
// What the repair crew is doing about a part, or nothing.
function mending(ship, i) {
  const crew = ship.crew;
  if (crew.queue[0] === i) return crew.moving || crew.at !== i ? 'CREW ON THE WAY' : 'REPAIRING';
  return crew.queue.includes(i) ? 'REPAIR QUEUED' : null;
}
function drawOwnSystem(ctx, font, state, post) {
  const own = OWN[post];
  if (!own) return;
  const ship = state.ship;
  const power = ship.power[own.sys];
  const x = VIEW_W - 8 - B.POWER_MAX_PER_SYSTEM * 7;
  font.draw(ctx, power ? own.power : own.power + '  NONE', x - 5, 332, power ? COL.dim : COL.ember[2], { align: 'r' });
  for (let k = 0; k < B.POWER_MAX_PER_SYSTEM; k++) {
    rect(ctx, x + k * 7, 332, 6, 6, k < power ? own.color : '#1c1c28', COL.out);
  }
  // Above it, each part with how whole it is. A critical one blinks slowly, see "Lagar och regler" in HANDOFF.md.
  own.parts.forEach((id, row) => {
    const i = ship.nodes.findIndex((n) => n.id === id);
    const n = ship.nodes[i];
    const st = nodeStatus(n.hp);
    const y = 321 - (own.parts.length - 1 - row) * 11;
    const dimmed = st === 'critical' && state.time % 1.2 < 0.5;
    const color = dimmed ? COL.ember[0] : PART_COL[st];
    const work = mending(ship, i);
    const text = `${n.name}  ${Math.round(n.hp)}%` + (work ? '  ·  ' + work : '');
    font.draw(ctx, text, x - 5, y, work && st !== 'critical' ? COL.ochre[3] : color, { align: 'r' });
    bar(ctx, x, y, B.POWER_MAX_PER_SYSTEM * 7 - 1, n.hp / 100, color, 5);
  });
}

// What to show at the top when the ship is docked.
function dockedLine(state, me) {
  const ship = state.ship;
  const t = findDock(state, ship.docked);
  if (!t) return null;
  const inside = state.players.filter((p) => p.inside === t.id).length;
  if (inside && t.interior && t.interior.trade) {
    return { text: `${inside} ABOARD ${t.name}  ·  UNDOCKING CALLS THEM BACK`, ...WARM };
  }
  if (inside) {
    const who = inside === 1 ? 'THEM' : 'THEM ALL';
    return { text: `${inside} INSIDE  ·  UNDOCKING TELEPORTS ${who} HOME`, ...WARM };
  }
  if (isTrading(t)) return { text: `DOCKED AT ${t.name}`, ...CALM };
  if (t.closed) return { text: `DOCKED AT ${t.name}  ·  THEY WILL NOT LET YOU ABOARD`, ...WARM };
  const what = nameOf(t);
  const kind = THINGS[t.kind];
  if (t.lock !== 'open' && t.breakin && t.breakin.started) {
    const left = fmtTime(Math.max(0, Math.ceil(t.breakin.time)));
    return { text: `${what}  ·  THE LOCK IS RUNNING  ·  ${left}`, ...WARM };
  }
  if (t.lock !== 'open') {
    // The target scanner tells how dangerous it is in there.
    const risk = has(ship, 'tscan') && kind.inside ? `  ·  RISK ${RISK[t.difficulty]}` : '';
    return { text: `DOCKED AT ${what}  ·  LOCKED` + risk, ...CALM };
  }
  if (me.tele > 0) return { text: `DOCKED AT ${what}  ·  TELEPORTER CHARGING  ${Math.ceil(me.tele)} S`, ...CALM };
  return { text: `DOCKED AT ${what}  ·  THE LOCK IS OPEN`, ...CALM };
}

// Where the lines at the top lie, for lines of these widths: in the middle, moved aside where the post tabs (which end
// at `left`) or the purse (which begins at `right`) would be under them, and a row further down where there is no room
// between those (D-330). `course` is whether the Captain's course lies under the tabs.
export function statusPlaces(widths, left, right, course = false) {
  const side = course ? placesNow().course.x + 172 : 8;
  // Each row: from where to where there is room. The mini map is beside the third, and the comms panel the fourth.
  const rows = [
    [left + 4, right - 4],
    [side, VIEW_W - 8],
    [side, VIEW_W - 78],
    [placesNow().comms.x + 176, VIEW_W - 78],
  ];
  let row = 0;
  return widths.map((w) => {
    while (row < rows.length - 1 && w > rows[row][1] - rows[row][0]) row++;
    const [from, to] = rows[row];
    const x = Math.round(Math.max(from, Math.min(to - w, VIEW_W / 2 - w / 2)));
    return { x, y: 8 + 16 * row++ };
  });
}

// The lines at the top centre (D-187, MD1, MD5): danger first, which nothing else can push away, then the state of
// things that concern this player's post. What the sensors know of the surroundings is in the strip at the right.
export function statusLines(state, me, dock) {
  return [...dangerLines(state), ...stateLines(state, me, dock)].filter(Boolean);
}

// Danger: what can cost the ship, a station of the crew's or someone aboard, for everyone.
function dangerLines(state) {
  const lines = [shipAlert(state)];
  const siege = state.siege;
  if (siege && siege.level >= RISK_NAMES.length - 1) lines.push(siegeLine(state));
  // The enemy alarm is no longer a box at the top once the enemies are here (TX34, D-321, which changed MD1): they
  // can be seen. While they are on the way it is in the sensor strip.
  return lines.filter(Boolean);
}

// The state of things: the post's own (MD5), and what the whole ship is doing.
function stateLines(state, me, dock) {
  const ship = state.ship;
  const captain = me.post === 'captain';
  const lines = [];
  // Why the ship does not answer when the engines have been given no power. The Gunner is told the same about
  // the weapons next to them, see drawGunnerPanel.
  if (captain && ship.power.engines <= 0) lines.push({ text: 'ENGINES OFFLINE  ·  NO POWER', ...ALARM });
  // An overcharge that waits for this post comes first.
  lines.push(surgeLine(state, me.post));
  if (state.jump) {
    const left = Math.ceil(jumpCharge(ship) - state.jump.t);
    lines.push({ text: `JUMPING TO ${state.sectors[state.jump.to].name} IN ${left} S`, ...READY });
  }
  // Docked is for everyone, since anyone may go aboard; getting there is the Captain's.
  if (dock && dock.docked) lines.push(dockedLine(state, me));
  else if (captain && dock && dock.ready) lines.push({ text: 'IN POSITION TO DOCK', ...READY });
  else if (captain && dock && dock.tooFast) lines.push({ text: 'TOO FAST TO DOCK', ...WARM });
  else if (dock && captain) lines.push({ text: 'DOCKING  ·  HOLD COURSE', ...CALM });
  return lines;
}

function siegeLine(state) {
  const siege = state.siege;
  const found = allStations(state).find((x) => x.st.id === siege.station);
  const where = found && found.sector !== state.sector ? '  ·  ' + state.sectors[found.sector].name : '';
  const text = `${found ? found.st.name : 'YOUR STATION'} UNDER ATTACK${where}  ·  RISK ${RISK_NAMES[siege.level]}`;
  return { text, color: COL.ember[2], border: COL.ember[0] };
}

// The sensor strip (D-187, MD2, MD3): what the ship knows of its surroundings, under the credits at the right. What
// can be seen on the screen is always there; what lies beyond needs the sensors bought for it, as before.
export function sensorLines(state) {
  const ship = state.ship;
  const lines = [];
  // How many enemies are in sight is not told: they can be seen, and the arrows show those beyond (TX3, D-321,
  // which changed MD2).
  if (has(ship, 'alarm') && state.alarm.count > 0 && state.alarm.eta > 0)
    lines.push({ text: alarmText(state), color: COL.ochre[2] });
  const raided = state.raid && findThing(state, state.raid.station);
  if (raided) {
    const far = Math.round(dist(ship.x, ship.y, raided.x, raided.y) / 10);
    lines.push({
      text: `DISTRESS  ·  ${raided.name}  ·  ${far} M  ·  ${fmtTime(state.raid.timer)}`,
      color: COL.ochre[3],
    });
  }
  const siege = state.siege;
  if (siege && siege.level >= 0 && siege.level < RISK_NAMES.length - 1)
    lines.push({ ...siegeLine(state), border: null });
  if (state.bounty) lines.push({ text: `BOUNTY ON YOU  ·  ${state.bounty.amount} CR`, color: COL.ochre[2] });
  return lines;
}
// Where the status at the top right lies over the play area (D-321): the mini map and the sensor strip.
// The Gunner's targets go under the sensor lines, never over them (KG8, B-353).
const targetsTop = (state) => {
  const n = sensorLines(state).slice(0, 4).length;
  return n ? 118 + n * 12 + 10 : 122;
};
export function statusKeepOut(state, font, post = null) {
  const lines = sensorLines(state).slice(0, 4);
  const wide = Math.max(0, ...lines.map((l) => font.width(l.text)));
  const out = [{ x: VIEW_W - 74, y: 40, w: 74, h: 70 }];
  if (lines.length) out.push({ x: placesNow().sensors - 4 - wide, y: 118, w: wide + 12, h: lines.length * 12 + 6 });
  const targets = post === 'gunner' && targetsRect(state, targetsTop(state));
  if (targets) out.push(targets);
  return out;
}
function drawSensors(ctx, font, state) {
  sensorLines(state)
    .slice(0, 4)
    .forEach((l, i) => font.draw(ctx, l.text, placesNow().sensors, 124 + i * 12, l.color, { align: 'r' }));
}

function drawCaptainPanel(ctx, font, state) {
  const ship = state.ship;
  rect(ctx, 150, 326, 150, 28, COL.panel, COL.line);
  font.draw(ctx, 'THROTTLE', 154, 331, COL.dim);
  // The throttle bar has a mark at zero, with reverse to the left of it.
  const bx = 208;
  const bw = 86;
  const zero = bx + Math.round((bw * B.REVERSE) / (1 + B.REVERSE));
  rect(ctx, bx, 331, bw, 6, '#1c1c28', COL.out);
  const ahead = Math.round((bw - zero + bx - 1) * Math.max(0, ship.throttle));
  const astern = Math.round(((zero - bx - 1) * Math.max(0, -ship.throttle)) / B.REVERSE);
  if (ahead > 0) rect(ctx, zero, 332, ahead, 4, COL.captain);
  if (astern > 0) rect(ctx, zero - astern, 332, astern, 4, COL.ochre[1]);
  rect(ctx, zero, 330, 1, 8, COL.text);
  font.draw(ctx, 'SPEED', 154, 343, COL.dim);
  font.draw(ctx, String(Math.round(speedOf(ship))), 208, 343, COL.text);
  // The keys are in the help on H (TX9, D-321). While the afterburner burns, that is said here.
  if (ship.boosting) font.draw(ctx, 'AFTERBURNER', VIEW_W - 8, 346, COL.ion[2], { align: 'r' });
  // With no one on the Gunner's post the Captain has the guns too (R-1256, F-291).
  if (!holderOf(state, 'gunner') && weaponsOf(ship).length) {
    const w = WEAPONS[ship.weapon];
    const name = w ? (w.ammo ? `${w.name}  ${w.ammo(ship)}` : w.name) : 'NO WEAPON';
    const off = weaponPower(ship) <= 0;
    const wide = font.draw(
      ctx,
      `GUNS  ${name}${off ? '  ·  NO POWER' : ''}`,
      154,
      314,
      off ? COL.ember[2] : COL.gunner,
    );
    font.draw(ctx, '  ·  CLICK FIRE  ·  WHEEL WEAPON', 154 + wide, 314, COL.faint);
  }
}

const CROSSHAIR = [
  [-7, 0, 4, 1],
  [4, 0, 4, 1],
  [0, -7, 1, 4],
  [0, 4, 1, 4],
];
function drawGunnerPanel(ctx, font, state, view) {
  const ship = state.ship;
  const offline = weaponPower(ship) <= 0;
  const weapons = weaponsOf(ship);
  let x = 150;
  for (const id of weapons) {
    const w = WEAPONS[id];
    const picked = ship.weapon === id;
    const lit = picked && !offline;
    const text = w.ammo ? `${w.name}  ${w.ammo(ship)}` : w.name;
    const look = lit ? { fg: COL.out, bg: COL.gunner, border: null } : { fg: picked ? COL.dim : COL.text };
    x = label(ctx, font, x, 333, text, { ...look, pad: 6 }) + 4;
  }
  if (WEAPONS[ship.weapon].charges && !offline) {
    const full = ship.charge >= 1;
    bar(ctx, x + 4, 337, 60, ship.charge, full ? COL.ion[3] : COL.ion[1], 7);
    font.draw(ctx, full ? 'RELEASE' : 'HOLD', x + 70, 338, full ? COL.ion[3] : COL.dim);
  }
  let above = 146;
  // The Gunner sends the Darts out and calls them home (R-1187). Darts cannot leave the bay while docked.
  if (has(ship, 'bay')) {
    const out = ship.dartsOut;
    const launch = ship.docked ? 'UNDOCK TO LAUNCH' : 'R LAUNCH';
    // How many are whole, and when the next lost one is built again (F-255).
    const whole = ship.dartStock + state.darts.length;
    const max = dartsMax(ship);
    const next = whole < max ? `  ·  NEXT IN ${Math.ceil(B.DART_REGEN - ship.dartRegen)} S` : '';
    const text = out
      ? `DARTS OUT  ${state.darts.length} OF ${max}  ·  R RECALL${next}`
      : `DARTS  ${ship.dartStock} OF ${max}  ·  ${launch}${next}`;
    above = label(ctx, font, 150, 314, text, { fg: out ? COL.ion[2] : COL.text, border: out ? COL.ion[0] : COL.line });
  }
  if (offline) {
    // Beside the weapons, or over them where many weapons leave no room before the state of the weapon system (D-330).
    const text = 'WEAPONS OFFLINE  ·  NO POWER';
    const beside = x + 12 + font.width(text) < 520;
    const look = { fg: ALARM.color, border: ALARM.border };
    label(ctx, font, beside ? x + 4 : above + 4, beside ? 333 : 314, text, look);
  }
  const keys =
    weapons.length > 1 ? 'MOUSE AIM  ·  CLICK FIRE  ·  Q OR WHEEL WEAPON' : 'MOUSE AIM  ·  CLICK OR SPACE TO FIRE';
  font.draw(ctx, keys, VIEW_W - 8, 346, COL.faint, { align: 'r' });
  ctx.fillStyle = COL.ochre[3];
  for (const [dx, dy, w, h] of CROSSHAIR)
    ctx.fillRect(Math.round(view.mouse.x) + dx, Math.round(view.mouse.y) + dy, w, h);
}

export function drawHud(ctx, state, view, assets, dock) {
  const { font } = assets;
  const ship = state.ship;
  const me = playerById(state, view.playerId);
  const tabsEnd = drawTabs(ctx, font, state, view) - 4;
  const purse = shownPurse(state, me);
  const credits = (state.test ? 'TEST MODE   ' : '') + `${ROLE_NAME[purse.role]}  ${purse.credits} CR`;
  label(ctx, font, VIEW_W - 8, 8, credits, { anchor: 'r', fg: COL.ochre[2] });
  // The system, the kills and the clock are not shown while playing (TX1, D-321): the system is on the map and in
  // the message on arrival, and the kills and the time when the game ends.
  const lines = statusLines(state, me, dock).slice(0, 2);
  const course = me.post === 'captain' && state.known.some((k) => k.id === view.course);
  const wide = lines.map((l) => font.width(l.text) + 8);
  statusPlaces(wide, tabsEnd, VIEW_W - 16 - font.width(credits), course).forEach(({ x, y }, i) =>
    label(ctx, font, x, y, lines[i].text, { fg: lines[i].color, border: lines[i].border }),
  );
  drawBars(ctx, font, state);
  drawMarks(ctx, font, state, view.cam, me.post);
  if (me.post === 'captain') {
    drawCaptainPanel(ctx, font, state);
    drawCourse(ctx, font, state, view, view.cam);
  } else if (me.post === 'gunner') {
    drawTargets(ctx, font, state, view.cam, targetsTop(state));
    drawGunnerPanel(ctx, font, state, view);
  } else if (me.post === 'engineer') {
    drawEngineerStrip(ctx, font, state, view);
    font.draw(ctx, 'Q PULSE  ·  B BUOY', VIEW_W - 8, 346, COL.faint, { align: 'r' });
  } else if (!me.post) font.draw(ctx, '1 2 3  TAKE A FREE POST', VIEW_W - 8, 346, COL.faint, { align: 'r' });
  drawOwnSystem(ctx, font, state, me.post);
  // Where the computer may run this post: K switches it, and whether it is on (R-1257).
  if (me.post && computerAllowed(state, me.post)) {
    const on = computerOn(state, me.post);
    const text = `K  SHIP'S COMPUTER ${on ? 'ON  ·  RUNS THIS POST WHEN YOU LEAVE' : 'OFF'}`;
    // Above the ore in the hold, when there is some.
    font.draw(ctx, text, 8, ship.ore > 0 ? 291 : 298, on ? COL.ion[2] : COL.faint);
  }
  drawMiniMap(ctx, state, VIEW_W - 70, 44);
  drawSensors(ctx, font, state);
}

export function drawOverlay(ctx, font, title, lines, color = COL.text) {
  ctx.globalAlpha = 0.72;
  ctx.fillStyle = '#05050a';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.globalAlpha = 1;
  font.draw(ctx, title, VIEW_W / 2, 130, color, { align: 'c', scale: 3 });
  lines.forEach((text, i) => {
    font.draw(ctx, text, VIEW_W / 2, 176 + i * 14, i === lines.length - 1 ? COL.text : COL.dim, { align: 'c' });
  });
}

// One line each, short enough for the box (R-1239).
const HELP = [
  ['ALL POSTS', '1 2 3 OR TAB  SWITCH POST     P  PAUSE     H  HELP     M  MAP     J  STAR MAP'],
  ['', 'I  STORES     L  LOG     U  COMMS     E  GO ABOARD     O  MENU     N  SOUND'],
  ['', "K  THE SHIP'S COMPUTER ON OR OFF ON THIS POST, WHERE IT WAS ALLOWED AT THE START"],
  ['', 'Z  CHARGE THE BOOST, THE CAPTAIN LETS IT GO     T OR RIGHT CLICK  MARK A SHIP FOR THE OTHERS'],
  ['CAPTAIN', 'W S  THROTTLE     A D  TURN     X  FULL STOP     Q  DOCK AND UNDOCK'],
  ['', 'SHIFT  AFTERBURNER     C  COURSE TO THE NEXT PLACE ON THE MAP'],
  ['', 'ON THE STAR MAP  PICK A SYSTEM NEXT TO THIS ONE, AND WHERE TO ARRIVE'],
  ['', 'NO ONE ON GUNNER  MOUSE  AIM     CLICK OR SPACE  FIRE     WHEEL  WEAPON'],
  ['GUNNER', 'MOUSE  AIM     CLICK OR SPACE  FIRE     Q OR THE WHEEL  CHANGE WEAPON'],
  ['', 'X  SHIELD ON AND OFF     R  DARTS OUT AND HOME'],
  ['ENGINEER', 'CLICK A PIP  SET POWER     CLICK A NODE  REPAIR CREW     SHIFT CLICK  QUEUE'],
  ['', 'V  FOLD THE PANEL     Q  SCANNER PULSE     B  BUOY     CLICK THE MAP  PROBE     R  REFINERY'],
  ['', 'LEFT RIGHT  PICK A SYSTEM     UP DOWN OR WHEEL  MORE OR LESS POWER TO IT'],
  ['BOARDING', 'W A S D  MOVE     MOUSE  AIM     CLICK  FIRE     G  GRENADE     E  USE'],
  ['', 'C  CHARGE     T  TURRET     F  LAMP     Q  FLARE     R OR WHEEL  TRANQ GUN AND BACK'],
  ['', 'E  PICK UP ONE THING     X  PUT DOWN ALL     SHIFT  RUN, WITH NOTHING CARRIED'],
  ['', 'E BY A SLEEPING GUARD  TAKE IT DOWN     A GAMEPAD WORKS TOO'],
  ['TEST MODE', '6  ATTACK ON YOUR BASE   7  FIGHTERS   8  GUNBOAT   9  RAID   0  NO PIRATES'],
  ['', 'A POST YOU LEAVE KEEPS DOING WHAT YOU SET IT TO.'],
];
export function drawHelp(ctx, font, y0 = 96) {
  // The box grows with the list, and is moved up when it would reach below the screen.
  const h = HELP.length * 15 + 44;
  const top = Math.min(y0 - 18, VIEW_H - 6 - h);
  rect(ctx, 30, top, 580, h, COL.panel, COL.line);
  font.draw(ctx, 'CONTROLS', 42, top + 12, COL.text);
  HELP.forEach(([who, text], i) => {
    const y = top + 30 + i * 15;
    if (who) font.draw(ctx, who, 42, y, COL[who.toLowerCase()] || COL.text);
    font.draw(ctx, text, 110, y, COL.dim);
  });
}
