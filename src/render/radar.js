// The boarding radar: what the Captain sees of the place the ship is docked at while others are inside it.
// It looks like an old terminal: the plan and the crew in green, and enemies that are after someone in red.
// It is for warning and for showing the way, not for aiming. A click sets a mark that the boarders see.
import { VIEW_W, VIEW_H } from '../config.js';
import { B } from '../sim/balance.js';
import { TILE, tileAt, los } from '../sim/boarding.js';
import { findDock, nameOf } from '../sim/things.js';
import { playerById } from '../sim/players.js';
import { crewHpMax } from '../sim/upgrades.js';
import { dist } from '../sim/util.js';
import { deckOf } from '../sim/floor.js';
import { DECK } from '../sim/base.js';
import { rect, bar } from './draw.js';

const GREEN = ['#0a2a14', '#145a28', '#2fae52', '#9cf7b0'];
// What the names of the rooms and the explanations are written in: lighter than the walls, so that it can be read.
const WORDS = '#23964a';
const RED = '#ff5a48';
const SIDE = 150;

// The place that the radar looks into: what the ship is docked at, once someone has been inside it.
export function radarPlace(state) {
  const at = findDock(state, state.ship.docked);
  return at && at.interior && !at.interior.trade ? at : null;
}
// A room is called by a letter, on the radar and at its door.
export const roomName = (i) => String.fromCharCode(65 + (i % 26)) + (i >= 26 ? Math.floor(i / 26) : '');
// The enemies that are after someone: guards that have seen an intruder, and turrets with one in their sights.
export function hunters(it) {
  const tracking = (t) =>
    it.avatars.some((a) => dist(t.x, t.y, a.x, a.y) < B.TURRET_SIGHT && los(it, t.x, t.y, a.x, a.y));
  return [...it.guards.filter((g) => g.mode === 'alert'), ...it.turrets.filter(tracking)];
}

// The part of the plan the radar shows: all of it, or on a base the floor that the first boarder is on.
function shown(it) {
  if (!it.decks) return { x0: 0, w: it.w, name: '' };
  const a = it.avatars[0];
  const d = it.decks[a ? deckOf(it, a.x) : 1];
  return { x0: d.x0, w: DECK, name: d.name };
}
// How the plan lies on the screen: its corner and how many pixels a tile is. `x` is where tile 0 would be.
function frame(it) {
  const part = shown(it);
  const k = Math.max(2, Math.min(5, Math.floor(Math.min((VIEW_W - SIDE - 24) / part.w, (VIEW_H - 60) / it.h))));
  const left = Math.round((VIEW_W - SIDE - part.w * k) / 2);
  return { k, x: left - part.x0 * k, y: Math.round(34 + (VIEW_H - 60 - it.h * k) / 2), part };
}
// The spot inside the place that a point on the radar screen stands for, or null outside the plan.
export function radarPoint(state, mx, my) {
  const place = radarPlace(state);
  if (!place) return null;
  const it = place.interior,
    f = frame(it);
  const tx = (mx - f.x) / f.k,
    ty = (my - f.y) / f.k;
  if (tx < f.part.x0 || ty < 0 || tx >= f.part.x0 + f.part.w || ty >= it.h) return null;
  const c = tileAt(it, Math.floor(tx), Math.floor(ty));
  return c === '.' || c === ',' || c === 'A' ? { x: tx * TILE, y: ty * TILE } : null;
}

export function drawRadar(ctx, state, view, assets) {
  const { font } = assets;
  const place = radarPlace(state);
  ctx.fillStyle = '#020a05';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  if (!place) return;
  const it = place.interior,
    f = frame(it);
  const at = (p) => ({ x: f.x + (p.x / TILE) * f.k, y: f.y + (p.y / TILE) * f.k });
  for (let ty = 0; ty < it.h; ty++)
    for (let tx = f.part.x0; tx < f.part.x0 + f.part.w; tx++) {
      const c = tileAt(it, tx, ty);
      if (c === ' ' || c === 'X') continue;
      ctx.fillStyle = c === '#' || c === 'K' ? GREEN[1] : c === 'L' ? GREEN[3] : c === 'A' ? GREEN[2] : GREEN[0];
      ctx.fillRect(f.x + tx * f.k, f.y + ty * f.k, f.k, f.k);
    }
  const onShown = (p) => p.x >= f.part.x0 * TILE && p.x < (f.part.x0 + f.part.w) * TILE;
  // No name lies on another (D-330): the crew's are drawn last and have their places kept, a room's letter moves a
  // little to one that is free, and what the room is for is left out where there is no room for it.
  const taken = it.avatars.filter(onShown).map((a) => {
    const w = font.width(playerById(state, a.player).name);
    const p = at(a);
    return { x: p.x - w / 2, y: p.y - 12, w, h: 6 };
  });
  const free = (text, x, y) => {
    const w = font.width(text);
    const r = { x: x - w / 2, y, w, h: 6 };
    if (taken.some((t) => r.x < t.x + t.w + 2 && r.x + r.w + 2 > t.x && r.y < t.y + t.h && r.y + r.h > t.y))
      return false;
    taken.push(r);
    return true;
  };
  const rooms = it.rooms.map((r, i) => ({ i, p: at(r.mid) })).filter(({ i }) => onShown(it.rooms[i].mid));
  for (const r of rooms) {
    const spots = [
      [0, -3],
      [0, -10],
      [0, 4],
      [-12, -3],
      [12, -3],
    ];
    const spot = spots.find(([dx, dy]) => free(roomName(r.i), r.p.x + dx, r.p.y + dy)) || spots[0];
    r.p = { x: r.p.x + spot[0], y: r.p.y + spot[1] };
    font.draw(ctx, roomName(r.i), r.p.x, r.p.y, GREEN[2], { align: 'c' });
  }
  for (const { i, p } of rooms) {
    const use = it.uses && f.k >= 3 && it.uses[i];
    if (use && free(use, p.x, p.y + 8)) font.draw(ctx, use, p.x, p.y + 8, WORDS, { align: 'c' });
  }
  const dot = (p, r, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, r, 0, 7);
    ctx.fill();
  };
  // Enemies show only once they are after someone. They blink slowly.
  const lit = state.time % 1 < 0.6;
  for (const e of hunters(it).filter(onShown)) {
    const p = at(e);
    dot(p, 3, lit ? RED : '#7a2a22');
  }
  for (const a of it.avatars.filter(onShown)) {
    const p = at(a);
    dot(p, 3.5, GREEN[3]);
    font.draw(ctx, playerById(state, a.player).name, p.x, p.y - 12, GREEN[3], { align: 'c' });
  }
  // Doors with an alarm on them, which the boarders only see from close by.
  for (const d of it.alarmed) {
    if (d.off || !onShown(d)) continue;
    const p = at(d);
    ctx.fillStyle = '#e8c04a';
    ctx.fillRect(Math.round(p.x) - 2, Math.round(p.y) - 2, 5, 5);
  }
  if (it.pin) {
    const p = at(it.pin);
    ctx.strokeStyle = GREEN[3];
    ctx.lineWidth = 1;
    ctx.strokeRect(Math.round(p.x) - 4.5, Math.round(p.y) - 4.5, 9, 9);
    font.draw(ctx, 'MARK', p.x, p.y + 8, GREEN[3], { align: 'c' });
  }
  // Scan lines, as on an old screen.
  ctx.fillStyle = '#000';
  ctx.globalAlpha = 0.22;
  for (let y = 0; y < VIEW_H; y += 3) ctx.fillRect(0, y, VIEW_W - SIDE, 1);
  ctx.globalAlpha = 1;
  font.draw(ctx, 'BOARDING RADAR', 12, 10, GREEN[3]);
  font.draw(ctx, nameOf(place) + (f.part.name ? '  ·  ' + f.part.name : ''), 12, 22, GREEN[2]);
  if (it.timer !== null) {
    const t = Math.max(0, it.timer);
    const text = 'REACTOR  ' + Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
    font.draw(ctx, text, VIEW_W - SIDE - 12, 10, t < 30 ? RED : GREEN[2], { align: 'r' });
  }
  // Beside it: who is inside and how they are, and what the colours mean.
  const sx = VIEW_W - SIDE;
  rect(ctx, sx, 0, SIDE, VIEW_H, '#04140a');
  rect(ctx, sx, 0, 1, VIEW_H, GREEN[1]);
  font.draw(ctx, 'INSIDE', sx + 12, 14, GREEN[3]);
  if (!it.avatars.length) font.draw(ctx, 'NOBODY', sx + 12, 30, WORDS);
  it.avatars.forEach((a, i) => {
    const p = playerById(state, a.player);
    font.draw(ctx, p.name, sx + 12, 30 + i * 22, GREEN[3]);
    bar(ctx, sx + 12, 41 + i * 22, SIDE - 24, p.hp / crewHpMax(state.ship), p.hp < 40 ? RED : GREEN[2], 4);
  });
  const hunt = hunters(it).length;
  font.draw(ctx, hunt ? `${hunt} AFTER THEM` : 'NOBODY AFTER THEM', sx + 12, 130, hunt ? RED : GREEN[2]);
  const legend = [
    [GREEN[3], 'CREW'],
    [RED, 'ENEMY AFTER THEM'],
    [GREEN[2], 'AIRLOCK'],
    ['#e8c04a', 'ALARMED DOOR'],
  ];
  legend.forEach(([color, text], i) => {
    rect(ctx, sx + 12, 160 + i * 14, 5, 5, color);
    font.draw(ctx, text, sx + 22, 159 + i * 14, GREEN[2]);
  });
  font.draw(ctx, 'ENEMIES THAT HAVE SEEN', sx + 12, 214, WORDS);
  font.draw(ctx, 'NOBODY DO NOT SHOW', sx + 12, 225, WORDS);
  font.draw(ctx, 'CLICK  SET A MARK', sx + 12, 300, GREEN[2]);
  font.draw(ctx, 'B  BACK TO THE BRIDGE', sx + 12, 314, GREEN[2]);
  // The pointer, since the mouse is hidden on the game's own screens.
  const m = view.mouse;
  ctx.fillStyle = GREEN[3];
  ctx.fillRect(Math.round(m.x) - 5, Math.round(m.y), 11, 1);
  ctx.fillRect(Math.round(m.x), Math.round(m.y) - 5, 1, 11);
}
