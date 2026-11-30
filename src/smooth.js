// Drawing between two steps (found 2026-11-30). The game steps 60 times a second, always the same length of time, so
// that every computer plays it the same. A screen that shows 120 frames a second would then show every picture twice,
// unevenly, and walking looked uneven though the meter said 120. So each frame draws what moves where it is between
// the last two steps, as far as the time since the last step has come, and puts it back right after drawing. The
// game itself is never changed.
export function createSmoother() {
  let before = new Map();
  let moved = [];
  return {
    // Where everything that moves is, just before a step.
    remember(list) {
      before = new Map();
      for (const o of list) before.set(o, { x: o.x, y: o.y, heading: o.heading });
    },
    // Moves what moves to `t` of the way from where it was before the last step to where it is now, 0 to 1. Something
    // that jumped (came in through an airlock, was teleported) is left where it is.
    apply(list, t) {
      moved = [];
      for (const o of list) {
        const b = before.get(o);
        if (!b || (b.x === o.x && b.y === o.y && b.heading === o.heading)) continue;
        if (Math.abs(o.x - b.x) + Math.abs(o.y - b.y) > 120) continue;
        moved.push([o, o.x, o.y, o.heading]);
        o.x = b.x + (o.x - b.x) * t;
        o.y = b.y + (o.y - b.y) * t;
        if (typeof o.heading === 'number' && typeof b.heading === 'number') {
          const d = Math.atan2(Math.sin(o.heading - b.heading), Math.cos(o.heading - b.heading));
          o.heading = b.heading + d * t;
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

// What moves and is drawn: the ships, shots and rockets, the camera, and inside the place the player is in, the
// people, the shots and the grenades. `inside` is that place's inside, or null.
export function movers(state, cam, inside) {
  const list = [state.ship, cam, ...state.vessels, ...state.bolts, ...state.rockets, ...state.darts];
  if (inside) list.push(...inside.avatars, ...inside.guards, ...inside.civilians, ...inside.bolts, ...inside.grenades);
  return list;
}
