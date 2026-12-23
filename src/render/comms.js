// The comms panel (D-321, R-1297, UI2–UI5): what happens, what is said on the radio and what the story tells, in a
// panel at the left under the posts, instead of lines in the middle of the screen. The newest is on top and lights up
// a moment as it comes in; the older ones fade. After a while without news the panel folds to a small tab with the
// number of messages not yet seen, and opens again by itself when something comes. U, or a click or a tap on it,
// folds and opens it by hand. Everything stays in the log on L too (MD4).
import { COL } from '../config.js';
import { rect, label } from './draw.js';
import { wrap } from './story.js';
import { COMMS, placesNow } from './zones.js';

export { COMMS };
// Seconds without news before the panel folds by itself.
export const COMMS_QUIET = 8;
export const COMMS_KEY = 'KeyU';
const GLOW = 1.5;

// What the player has done with the panel: 'auto' opens with news and folds when quiet; 'open' keeps it open.
// `closedAt` is when it was folded by hand, so that only news after that opens it again, and `seenAt` when it was
// last seen open, for the count of new ones on the tab.
export const createComms = () => ({ hold: 'auto', closedAt: -Infinity, seenAt: -Infinity });

const newest = (view) => {
  const list = view.messages || [];
  return list.length ? list[list.length - 1] : null;
};

export function commsIsOpen(view, time) {
  const c = (view.comms ||= createComms());
  if (c.hold === 'open') return true;
  const n = newest(view);
  return !!n && n.at > c.closedAt && time - n.at < COMMS_QUIET;
}

// Where the panel is this frame: the whole panel when open, the tab when folded, or nothing before any news.
export function commsRect(view, time, font = measure) {
  measure = font;
  const at = placesNow().comms;
  if (commsIsOpen(view, time)) {
    const h = Math.min(at.h, panelHeight(view));
    return { x: at.x, y: at.y, w: at.w, h };
  }
  if (!newest(view)) return null;
  return { x: at.x, y: at.y, w: 96, h: 14 };
}

// Fold or open it by hand.
export function toggleComms(view, time) {
  const c = (view.comms ||= createComms());
  if (commsIsOpen(view, time)) Object.assign(c, { hold: 'auto', closedAt: time });
  else c.hold = 'open';
}

// The panel holds as many of the newest as fit; it is no taller than they need.
const ROW = 10;
const TEXT_W = COMMS.w - 40;
let measure = null;
function entries(view) {
  const list = (view.messages || []).slice(-8).reverse();
  return measure ? list.map((m) => ({ m, lines: wrap(measure, m.text, TEXT_W) })) : [];
}
function panelHeight(view) {
  let h = 22;
  for (const e of entries(view)) {
    const add = e.lines.length * ROW + 5;
    if (h + add > placesNow().comms.h - 4) break;
    h += add;
  }
  return h + 4;
}

const age = (s) => (s < 60 ? Math.max(0, Math.floor(s)) + ' S' : Math.floor(s / 60) + ' MIN');

// `tv` is for the second screen, which has no keys.
export function drawComms(ctx, font, view, time, tv = false) {
  measure = font;
  const c = (view.comms ||= createComms());
  const r = commsRect(view, time);
  if (!r) return;
  if (!commsIsOpen(view, time)) {
    const unseen = (view.messages || []).filter((m) => m.at > c.seenAt).length;
    const text = unseen ? `U  COMMS  ·  ${unseen} NEW` : 'U  COMMS';
    label(ctx, font, r.x, r.y, text, { fg: unseen ? COL.ochre[2] : COL.dim, border: unseen ? COL.ochre[0] : COL.line });
    return;
  }
  c.seenAt = time;
  ctx.globalAlpha = 0.88;
  rect(ctx, r.x, r.y, r.w, r.h, COL.panel, COL.line);
  ctx.globalAlpha = 1;
  font.draw(ctx, 'COMMS', r.x + 6, r.y + 6, COL.text);
  if (!tv) font.draw(ctx, c.hold === 'open' ? 'U  FOLD' : 'U', r.x + r.w - 6, r.y + 6, COL.faint, { align: 'r' });
  rect(ctx, r.x + 4, r.y + 16, r.w - 8, 0.5, COL.line);
  let y = r.y + 21;
  entries(view).forEach(({ m, lines }, i) => {
    const h = lines.length * ROW + 5;
    if (y + h > r.y + r.h - 2) return;
    const old = time - m.at;
    const glow = Math.max(0, 1 - old / GLOW);
    if (glow > 0) rect(ctx, r.x + 3, y - 2, r.w - 6, h, `rgba(219,164,69,${(0.16 * glow).toFixed(3)})`);
    ctx.globalAlpha = i === 0 ? 1 : old > 30 ? 0.55 : 0.8;
    rect(ctx, r.x + 5, y - 1, 1, h - 3, m.color || COL.text);
    lines.forEach((l, k) => font.draw(ctx, l, r.x + 10, y + 1 + k * ROW, i === 0 ? COL.text : COL.dim));
    font.draw(ctx, age(old), r.x + r.w - 6, y + 1, COL.faint, { align: 'r' });
    ctx.globalAlpha = 1;
    y += h;
  });
}
