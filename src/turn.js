// The game always lies down on a phone and a tablet (R-1320, SG5): where the browser cannot hold the screen that way,
// the picture is turned a quarter turn while the screen stands up. Everything that asks where on the picture a finger
// or the pointer is asks here.
import { VIEW_W, VIEW_H } from './config.js';

// Whether the picture is to be turned, in a window this wide and high. Never on a computer, where a narrow window is
// only a narrow window.
export const lyingDown = (width, height, fingers) => fingers && height > width;

// Where on the picture a pointer event is, in the game's own pixels.
export function pointOn(canvas, e) {
  const r = canvas.getBoundingClientRect();
  const across = (e.clientX - r.left) / r.width;
  const down = (e.clientY - r.top) / r.height;
  // Turned a quarter turn clockwise, the picture's left edge is at the top of the screen, and its top at the right.
  if (canvas.classList && canvas.classList.contains('turned')) return { x: down * VIEW_W, y: (1 - across) * VIEW_H };
  return { x: across * VIEW_W, y: down * VIEW_H };
}
