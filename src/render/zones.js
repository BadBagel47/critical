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
export const keptOut = () => keepOut;

const inside = (r, x, y, pad = 0) => x > r.x - pad && x < r.x + r.w + pad && y > r.y - pad && y < r.y + r.h + pad;

// Whether a rectangle on the screen meets something that lies over the play area, or is outside it.
export function covered(x, y, w, h) {
  if (x < PLAY.x || x + w > PLAY.x + PLAY.w || y < PLAY.y || y + h > PLAY.y + PLAY.h) return true;
  return keepOut.some((r) => x < r.x + r.w && x + w > r.x && y < r.y + r.h && y + h > r.y);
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
