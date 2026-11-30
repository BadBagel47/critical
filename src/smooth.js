// Drawing between two steps (found 2026-11-30). The game steps 60 times a second, but many screens show 120 frames
// a second or more. Drawn as it is, every other frame would show the same picture, and the motion would not look as
// smooth as the screen can make it. So what moves is drawn part of the way from where it was one step ago to where it
// is now, by how far the time has come toward the next step, and put back right after the picture is drawn. The game
// itself is never changed by it.
//
// What moves is known by a key that stays the same from one copy of the game to the next (render/keep.js), since a
// guest online draws a new copy nearly every frame (F-312). Shots have no such key: they are drawn back along their
// own speed instead, which is where they were one step ago, as a shot flies straight.
import { keyOf } from './render/keep.js';

// A thing that is further than this from where it was one step ago has jumped (a jump between systems, a teleport,
// the guest put right by the host), and is drawn where it is.
const JUMP = 120;

// The short way round from one heading to another.
const turn = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

export function createSmoother() {
  let before = new Map();
  let moved = [];
  return {
    // Where everything is before a step: `list` is [key, thing] pairs, see movers below.
    remember(list) {
      before = new Map();
      for (const [k, o] of list) before.set(k, { x: o.x, y: o.y, heading: o.heading });
    },
    // Draw everything `t` (0 to 1) of the way from one step ago to now. `steps` is how many steps the game took
    // since `remember`: with more than one, one step ago is taken as the same part of the way. `step` is the
    // length of a step, in seconds, for the shots.
    apply(list, t, step, steps = 1) {
      moved = [];
      const back = 1 - t;
      for (const [k, o] of list) {
        const b = before.get(k);
        if (!b) {
          // Something without a key, or new since the step: a shot is drawn back along its speed.
          if (typeof k === 'string' || typeof o.vx !== 'number' || typeof o.vy !== 'number') continue;
          if (!o.vx && !o.vy) continue;
          moved.push([o, o.x, o.y, o.heading]);
          o.x -= o.vx * step * back;
          o.y -= o.vy * step * back;
          continue;
        }
        if (b.x === o.x && b.y === o.y && b.heading === o.heading) continue;
        const n = Math.max(1, steps);
        if (Math.abs(o.x - b.x) + Math.abs(o.y - b.y) > JUMP * n) continue;
        moved.push([o, o.x, o.y, o.heading]);
        o.x -= ((o.x - b.x) / n) * back;
        o.y -= ((o.y - b.y) / n) * back;
        if (typeof o.heading === 'number' && typeof b.heading === 'number') {
          o.heading -= (turn(b.heading, o.heading) / n) * back;
        }
      }
    },
    // Everything back where the game has it.
    restore() {
      for (const [o, x, y, heading] of moved) {
        o.x = x;
        o.y = y;
        o.heading = heading;
      }
      moved = [];
    },
  };
}

// What is drawn moving, each with its key: the ship, the camera, the other ships and the shots in space, and the
// people and shots inside the place the player is in.
export function movers(state, cam, inside) {
  const list = [
    ['ship', state.ship],
    ['cam', cam],
  ];
  // Each kind keeps its keys to itself, as a guard and a ship can have the same number.
  const add = (kind, things) => {
    for (const o of things) {
      const k = keyOf(o);
      list.push([typeof k === 'string' ? kind + ':' + k : k, o]);
    }
  };
  add('vessel', state.vessels);
  add('bolt', state.bolts);
  add('rocket', state.rockets);
  add('dart', state.darts);
  if (inside) {
    add('avatar', inside.avatars);
    add('guard', inside.guards);
    add('civilian', inside.civilians);
    add('shot', inside.bolts);
    add('grenade', inside.grenades);
  }
  return list;
}
