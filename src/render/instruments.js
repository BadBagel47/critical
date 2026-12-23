// What each post has that the others do not: the Gunner's list of targets and the Captain's course.
import { edgeSpot, claimNear, placesNow } from './zones.js';
import { VIEW_W, VIEW_H, ZOOM, COL } from '../config.js';
import { B } from '../sim/balance.js';
import { SHIPS } from '../sim/kinds.js';
import { isVisible, visionSources } from '../sim/map.js';
import { CREW, enemies } from '../sim/sides.js';
import { nameOf, findThing } from '../sim/things.js';
import { level } from '../sim/upgrades.js';
import { dist, headingTo, angleDiff } from '../sim/util.js';
import { SURGE_BY } from '../sim/teamwork.js';
import { rect, bar, brackets, label } from './draw.js';

const onScreen = (cam, x, y) => ({ x: (x - cam.x) * ZOOM + VIEW_W / 2, y: (y - cam.y) * ZOOM + VIEW_H / 2 });
const metres = (d) => Math.round(d / 10) + ' M';

// ---------- the Gunner: targets ----------
// The enemies that the ship knows of, the most dangerous first: those that hit hardest and are nearest.
export function targetsOf(state) {
  const ship = state.ship;
  const sources = visionSources(state);
  const alarm = B.ALARM_RANGE[level(ship, 'alarm')];
  return state.vessels
    .filter((v) => enemies(state, v.side, CREW))
    .map((v) => ({ v, far: dist(v.x, v.y, ship.x, ship.y) }))
    .filter((t) => t.far < alarm || isVisible(state, t.v.x, t.v.y, sources))
    .map((t) => ({ ...t, danger: (SHIPS[t.v.kind].dmg + 2) / Math.max(80, t.far) }))
    .sort((a, b) => b.danger - a.danger);
}
const ROWS = 4;
// Where the Gunner's list of targets lies, under the sensor lines at `top` (KG8, B-353), or null with none.
export function targetsRect(state, top) {
  const n = targetsOf(state).length;
  return n ? { x: VIEW_W - 128, y: top, w: 120, h: 14 + Math.min(ROWS, n) * 11 } : null;
}
export function drawTargets(ctx, font, state, cam, top = 122) {
  const list = targetsOf(state);
  if (!list.length) return;
  const x = VIEW_W - 128,
    y = top;
  rect(ctx, x, y, 120, 14 + Math.min(ROWS, list.length) * 11, COL.panel, COL.line);
  font.draw(ctx, 'TARGETS', x + 4, y + 3, COL.dim);
  if (list.length > ROWS) font.draw(ctx, '+' + (list.length - ROWS), x + 116, y + 3, COL.dim, { align: 'r' });
  list.slice(0, ROWS).forEach((t, i) => {
    const ry = y + 14 + i * 11;
    const first = i === 0;
    font.draw(ctx, SHIPS[t.v.kind].name, x + 4, ry, first ? COL.ember[2] : COL.text);
    font.draw(ctx, metres(t.far), x + 84, ry, COL.dim, { align: 'r' });
    bar(ctx, x + 88, ry, 28, t.v.hp / SHIPS[t.v.kind].hp, first ? COL.ember[1] : COL.steel[2], 5);
  });
  // The most dangerous one is picked out in space as well.
  const p = onScreen(cam, list[0].v.x, list[0].v.y);
  if (p.x > 0 && p.x < VIEW_W && p.y > 0 && p.y < VIEW_H) brackets(ctx, p.x, p.y, 12, COL.ember[2], 5);
}

// A label at the edge of the play area, moved a little where it would lie on the words of an arrow there.
function edgeLabel(ctx, font, at, text, color) {
  const w = font.width(text) + 8;
  const y = claimNear(at.x - w / 2, at.y - 7, w, 14);
  label(ctx, font, at.x, y, text, { anchor: 'c', fg: color, border: color });
}

// ---------- the Captain: a course ----------
// What a course can be set for: everything the map knows of, the nearest first.
const places = (state) =>
  state.known
    .map((k) => ({ k, far: dist(k.x, k.y, state.ship.x, state.ship.y) }))
    .sort((a, b) => a.far - b.far)
    .map((p) => p.k);
// The next place to set a course for, or null after the last one.
export function nextCourse(state, view) {
  const list = places(state);
  const at = list.findIndex((k) => k.id === view.course);
  const next = list[at + 1];
  return next ? next.id : null;
}
export function drawCourse(ctx, font, state, view, cam) {
  const ship = state.ship;
  const k = state.known.find((x) => x.id === view.course);
  // Without a course nothing is shown; C is in the help on H (TX8, D-321).
  if (!k) return;
  const thing = findThing(state, k.id);
  const name = thing ? nameOf(thing) : k.name || 'MARK';
  const far = dist(k.x, k.y, ship.x, ship.y);
  // How fast the ship is closing on it, and so how long it will take.
  const closing = far > 1 ? (ship.vx * (k.x - ship.x) + ship.vy * (k.y - ship.y)) / far : 0;
  const secs = closing > 4 ? Math.round(far / closing) : null;
  const eta = secs === null || secs > 3599 ? '--:--' : Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
  const off = angleDiff(headingTo(k.x - ship.x, k.y - ship.y), ship.heading);
  const deg = Math.round((Math.abs(off) * 180) / Math.PI);
  const turn = deg < 6 ? 'AHEAD' : (off > 0 ? 'RIGHT ' : 'LEFT ') + deg;
  const { x, y } = placesNow().course;
  rect(ctx, x, y, 168, 26, COL.panel, COL.captain);
  font.draw(ctx, 'COURSE', x + 4, y + 4, COL.dim);
  font.draw(ctx, name, x + 46, y + 4, COL.white);
  font.draw(ctx, `${metres(far)}  ·  ${eta}  ·  ${turn}`, x + 4, y + 15, deg < 6 ? COL.captain : COL.text);
  font.draw(ctx, 'C', x + 164, y + 4, COL.faint, { align: 'r' });
  // In space it is picked out with brackets, or with a marker at the edge of the screen when it is far off.
  const p = onScreen(cam, k.x, k.y);
  if (p.x > 0 && p.x < VIEW_W && p.y > 24 && p.y < VIEW_H - 24) {
    brackets(ctx, p.x, p.y, 20, COL.captain, 6);
    return;
  }
  const at = edgeSpot(p.x, p.y, { w: font.width(name) / 2 + 6, h: 9 });
  edgeLabel(ctx, font, at, name, COL.captain);
}

// ---------- the speed boost and the marks ----------
// The line that tells the Captain about the boost (F-197): charging, ready, or running.
export function surgeLine(state, post) {
  const s = state.ship.surge;
  if (!s.sys || SURGE_BY[s.sys] !== post) return null;
  if (s.left > 0) return { text: `BOOST  ·  ${Math.ceil(s.left)} S`, color: COL.ion[3], border: COL.ion[1] };
  if (s.charge >= 1) return { text: 'Z  ·  BOOST READY', color: COL.ion[3], border: COL.ion[1] };
  return {
    text: `BOOST CHARGING  ·  ${Math.round(s.charge * 100)}%  ·  A HIT EMPTIES IT`,
    color: COL.ochre[2],
    border: COL.ochre[0],
  };
}
// What the Engineer sees of it: that it is charging, ready, running or cooling.
export function surgeNote(state) {
  const s = state.ship.surge;
  if (s.left > 0) return { text: `BOOST  ${Math.ceil(s.left)} S`, color: COL.ion[3] };
  if (s.cool > 0) return { text: `BOOST COOLING  ${Math.ceil(s.cool)} S`, color: COL.dim };
  if (!s.sys) return { text: 'Z  CHARGE BOOST FOR THE CAPTAIN', color: COL.faint };
  if (s.charge < 1) return { text: `BOOST CHARGING  ${Math.round(s.charge * 100)}%`, color: COL.ochre[2] };
  return { text: 'BOOST READY  ·  CAPTAIN PRESSES Z', color: COL.ion[3] };
}
// The marks that the other posts have set, drawn for the one who is looking: the ship that the Gunner wants
// kept in sight, and the one that the Captain has marked for harder hits.
export function drawMarks(ctx, font, state, cam, post) {
  const draw = (id, color, text) => {
    const v = state.vessels.find((x) => x.id === id);
    if (!v) return;
    const p = onScreen(cam, v.x, v.y);
    if (p.x > 0 && p.x < VIEW_W && p.y > 24 && p.y < VIEW_H - 24) {
      brackets(ctx, p.x, p.y, 15, color, 5);
      const w = font.width(text) + 4;
      font.draw(ctx, text, p.x, claimNear(p.x - w / 2, p.y - 26, w, 10) + 2, color, { align: 'c' });
      return;
    }
    const at = edgeSpot(p.x, p.y, { w: font.width(text) / 2 + 6, h: 9 });
    edgeLabel(ctx, font, at, text, color);
  };
  const m = state.marks;
  if (m.gunner !== null) draw(m.gunner, COL.gunner, post === 'gunner' ? 'YOUR MARK' : "GUNNER'S MARK");
  if (m.captain !== null) draw(m.captain, COL.captain, post === 'captain' ? 'YOUR MARK' : 'MARKED  ·  HIT HARDER');
}
