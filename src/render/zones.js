// Fixed places on the screen (D-321, R-1297): each kind of text has a place of its own that nothing else draws in.
//   posts    top left: the post tabs, and the line for the post's own state
//   danger   top middle: at most two lines of danger and of the ship's state
//   status   top right: the purse, the mini map and the sensor strip
//   comms    left, under the posts: the comms panel, see comms.js
//   panels   along the bottom: hull and fuel, the post's panel, the buttons
// What moves with the game, such as the arrows at the edge and the names of the rooms, stays inside the play area
// and out of the places that lie over it this frame.
import { VIEW_W } from '../config.js';

// The play area: below the rows at the top and above the panels at the bottom.
export const PLAY = { x: 8, y: 44, w: VIEW_W - 16, h: 238 };

// Where the panels at the edges lie. On a touch screen the round buttons (touch.js) stand along the left and the right
// edge and in a row under the post tabs, so there the panels lie beside them and not under them (D-330).
//   comms    the comms panel at its biggest       scan     the left edge of the box for a Warden scan
//   course   the corner of the Captain's course   sensors  where the lines of the sensor strip end
//   hack     the corner of a station's lock, beside the comms panel, and `hackIn` on the Engineer's own screen
const WITH_KEYS = {
  comms: { x: 8, y: 56, w: 172, h: 136 },
  scan: 8,
  course: { x: 8, y: 26 },
  sensors: VIEW_W - 8,
  hack: { x: 188, y: 56 },
  hackIn: { x: 8, y: 28 },
};
const WITH_TOUCH = {
  comms: { x: 46, y: 74, w: 172, h: 122 },
  scan: 46,
  course: { x: 146, y: 26 },
  sensors: VIEW_W - 44,
  hack: { x: 226, y: 74 },
  hackIn: { x: 44, y: 76 },
};
let places = WITH_KEYS;
export const placesNow = () => places;
// Set each frame by screens.js, before anything is worked out or drawn.
export const setTouchPlaces = (touch) => (places = touch ? WITH_TOUCH : WITH_KEYS);
export const COMMS = WITH_KEYS.comms;

// What lies over the play area this frame, as rectangles. Set once a frame by screens.js before anything is drawn.
let keepOut = [];
// The words already put at the edge this frame, so that two never lie on each other.
let taken = [];
export const setKeepOut = (list) => {
  keepOut = list;
  taken = [];
};
// Claim a place for words at the edge: false when it would lie on words already there.
export function claim(x, y, w, h) {
  if (taken.some((r) => x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + h > r.y)) return false;
  taken.push({ x, y, w, h });
  return true;
}
// The middle, across, for words that would lie under one of those: beside it instead, on the side that faces the middle
// of the screen (D-330).
export function besidePanels(x, y, w, h) {
  let at = x;
  for (const r of keepOut) {
    if (at - w / 2 >= r.x + r.w || at + w / 2 <= r.x || y >= r.y + r.h || y + h <= r.y) continue;
    at = r.x + r.w / 2 < VIEW_W / 2 ? r.x + r.w + w / 2 + 4 : r.x - w / 2 - 4;
  }
  return at;
}
export const keptOut = () => keepOut;
// The nearest free place for words that have to be shown, where they were meant to be or straight above or below, and
// claims it. With nothing free near by they stay where they were meant to be (D-330). Answers the y.
export function claimNear(x, y, w, h) {
  for (const step of [0, -1, 1, -2, 2]) {
    const at = y + step * (h + 2);
    if (at >= PLAY.y && at + h <= PLAY.y + PLAY.h && claim(x, at, w, h)) return at;
  }
  return y;
}

const inside = (r, x, y, pad = 0) => x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad && y < r.y + r.h + pad;

// Whether a rectangle on the screen meets something that lies over the play area, or is outside it.
export function covered(x, y, w, h) {
  if (x < PLAY.x || x + w > PLAY.x + PLAY.w || y < PLAY.y || y + h > PLAY.y + PLAY.h) return true;
  return keepOut.some((r) => x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + h > r.y);
}

// Inside a place: the lines at the top lie above the first of these, and the boarder's health and weapons or the
// visitor's keys below the second.
const INSIDE = { top: 40, bottom: 318 };
// A name inside a place, with its middle at `x`, where the place's own numbers lie on the screen as `ctx` says. It is
// left out where something on the screen lies over it, as the names of the rooms are (R-1297, D-330).
export function placeName(ctx, font, text, x, y, color) {
  const w = font.width(text) + 4;
  if (ctx.getTransform) {
    const t = ctx.getTransform();
    const k = ctx.canvas.width / VIEW_W;
    const sx = (t.e + (x - w / 2) * t.a) / k;
    const sy = (t.f + (y - 2) * t.d) / k;
    if (sy < INSIDE.top || sy + 10 > INSIDE.bottom) return;
    if (keepOut.some((r) => sx < r.x + r.w && sx + w > r.x && sy < r.y + r.h && sy + 10 > r.y)) return;
  }
  font.draw(ctx, text, x, y, color, { align: 'c' });
}

// Where to put a mark for something off the play area that lies at screen point (sx, sy): on the edge of the play
// area on the way to it, and beside a panel rather than on it. `inset` keeps a label of that half width and half
// height inside. Answers { x, y, a } with `a` the direction to it.
export function edgeSpot(sx, sy, inset = { w: 6, h: 6 }) {
  const cx = PLAY.x + PLAY.w / 2;
  const cy = PLAY.y + PLAY.h / 2;
  const dx = sx - cx;
  const dy = sy - cy;
  const k = Math.min((PLAY.w / 2 - inset.w) / Math.abs(dx || 1e-6), (PLAY.h / 2 - inset.h) / Math.abs(dy || 1e-6));
  let x = cx + dx * k;
  const y = cy + dy * k;
  for (const r of keepOut) {
    if (!inside(r, x, y, Math.max(inset.w, inset.h))) continue;
    // Beside the panel, on the side that faces the middle.
    x = r.x + r.w / 2 < cx ? r.x + r.w + inset.w + 4 : r.x - inset.w - 4;
  }
  return { x, y, a: Math.atan2(dy, dx) };
}

// Whether a point on the screen can be seen: on the play area and not under something that lies over it.
export const inSight = (x, y) =>
  x > PLAY.x && x < PLAY.x + PLAY.w && y > PLAY.y && y < PLAY.y + PLAY.h && !keepOut.some((r) => inside(r, x, y));
