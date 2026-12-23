// The buttons for what the player can do right here, see actions.js. They sit in the same corner on every
// screen. With a keyboard each shows its key, with a gamepad its button, and on a touch screen it is a round
// button with a symbol and a word. All of them can be clicked or tapped.
import { VIEW_W, COL } from '../config.js';
import { actionsOf } from '../actions.js';
import { padButtonFor } from '../input.js';
import { rect } from './draw.js';
import { scanButtons } from './scan.js';

// Symbols for the touch buttons, drawn by hand on an 11 x 11 grid.
const ICON = {
  dock: [
    '.....#.....',
    '....###....',
    '...#####...',
    '.....#.....',
    '.....#.....',
    '.....#.....',
    '...........',
    '##.......##',
    '#.........#',
    '#.........#',
    '###########',
  ],
  undock: [
    '###########',
    '#.........#',
    '#.........#',
    '##.......##',
    '...........',
    '.....#.....',
    '.....#.....',
    '.....#.....',
    '...#####...',
    '....###....',
    '.....#.....',
  ],
  aboard: [
    '...########',
    '...#......#',
    '...#......#',
    '.#.#......#',
    '..##......#',
    '#####.....#',
    '..##......#',
    '.#.#......#',
    '...#......#',
    '...#......#',
    '...########',
  ],
  leave: [
    '########...',
    '#......#...',
    '#......#...',
    '#......#.#.',
    '#......##..',
    '#.....#####',
    '#......##..',
    '#......#.#.',
    '#......#...',
    '#......#...',
    '########...',
  ],
  lock: [
    '...#####...',
    '..#.....#..',
    '..#.....#..',
    '..#.....#..',
    '.#########.',
    '.#########.',
    '.####.####.',
    '.####.####.',
    '.#########.',
    '.#########.',
    '...........',
  ],
  trade: [
    '...........',
    '#..........',
    '.#########.',
    '.#.#.#.#.#.',
    '.#########.',
    '.#.#.#.#.#.',
    '.########..',
    '.#.........',
    '.#########.',
    '..##...##..',
    '..##...##..',
  ],
  cut: [
    '......##...',
    '.....##....',
    '....##.....',
    '...##......',
    '..#######..',
    '.....##....',
    '....##.....',
    '...##......',
    '..##.......',
    '.##........',
    '.#.........',
  ],
  mainframe: [
    '..#.#.#.#..',
    '.#########.',
    '##.......##',
    '.#.#####.#.',
    '##.#####.##',
    '.#.#####.#.',
    '##.#####.##',
    '.#.#####.#.',
    '##.......##',
    '.#########.',
    '..#.#.#.#..',
  ],
  blow: [
    '#....#....#',
    '.#...#...#.',
    '..#.....#..',
    '....###....',
    '...#####...',
    '##.#####.##',
    '...#####...',
    '....###....',
    '..#.....#..',
    '.#...#...#.',
    '#....#....#',
  ],
  back: [
    '...........',
    '.#.......#.',
    '..#.....#..',
    '...#...#...',
    '....#.#....',
    '.....#.....',
    '....#.#....',
    '...#...#...',
    '..#.....#..',
    '.#.......#.',
    '...........',
  ],
};
ICON.board = ICON.aboard;
ICON.panel = [
  '###########',
  '#.........#',
  '#.###.###.#',
  '#.........#',
  '#.#####...#',
  '#.........#',
  '#.###.....#',
  '#.........#',
  '###########',
  '....###....',
  '..#######..',
];

// What a key is called on its button: the letter of it. Every action's key is a letter, so that none is left out: one
// without a name here stopped the whole game as its button was drawn (D-330).
export const keyName = (code) => code.replace(/^Key/, '');
// How the player is playing right now: 'touch', 'pad' or 'keys'.
const styleOf = (keys) => (keys.touch ? 'touch' : keys.pad.used ? 'pad' : 'keys');
// Where the lowest button ends: above the HUD in space and inside, and at the bottom edge beside a panel.
// The Captain and the Gunner have the state of their own parts of the ship in that corner, which the buttons lie above
// (D-330).
const FLOOR = {
  captain: 306,
  gunner: 317,
  lock: 354,
  shop: 354,
  jobs: 354,
  stores: 354,
  radar: 354,
  map: 358,
  stars: 358,
};
// The Engineer's own screen has its free corner lower down than the view of space has.
const floorOf = (game, mode) => (mode === 'engineer' && game.view.engOpen ? 354 : FLOOR[mode] || 322);

// The buttons as boxes, the main one first. Each is { name, x, y, w, h, action }.
export function actionButtons(game, mode) {
  const style = styleOf(game.keys);
  // The buttons at the edge of a touch screen (touch.js) already close a panel and turn to the Engineer's own screen
  // and back. A second one here lay over what the panel is worked with, such as SELL in the shop (D-330).
  const actions = actionsOf(game, mode).filter((a) => style !== 'touch' || !['back', 'panel'].includes(a.name));
  if (!actions.length) return [];
  const font = game.assets.font;
  const list = [...actions].sort((a, b) => (b.main ? 1 : 0) - (a.main ? 1 : 0));
  if (style === 'touch') {
    // Round buttons where the right thumb rests: the main one in the corner, the other one beside it.
    // The word goes under the button, so the buttons end a line of text above the floor.
    const floor = floorOf(game, mode) - 12;
    return list.map((action, i) => {
      const size = i === 0 ? 46 : 38;
      const x = VIEW_W - 14 - 46 - (i === 0 ? 0 : 12 + 38);
      return { name: 'action.' + action.name, x, y: floor - size, w: size, h: size, action };
    });
  }
  let y = floorOf(game, mode) - 18;
  return list.map((action) => {
    const text = (action.hold ? 'HOLD  ' : '') + action.label;
    const w = 6 + 13 + 6 + font.width(text) + 7;
    const box = { name: 'action.' + action.name, x: VIEW_W - 8 - w, y, w, h: 18, action, text };
    y -= 21;
    return box;
  });
}

const within = (m, b) => m.x >= b.x && m.x < b.x + b.w && m.y >= b.y && m.y < b.y + b.h;

// A click or tap on a button presses its key, and holding it holds the key. Returns nothing, but leaves
// `game.overAction` set while the pointer rests on a button, so that the click is not also taken as a shot.
export function pressActions(game, mode) {
  const { keys } = game;
  keys.virtual.clear();
  game.overAction = false;
  if (!game.view.started) return;
  // Under the story's card or log, or the card of a won game, the buttons are not there to be pressed (R-1293).
  if (game.overCard) {
    game.overAction = true;
    return;
  }
  for (const b of actionButtons(game, mode)) {
    if (!within(keys.mouse, b)) continue;
    game.overAction = true;
    if (b.action.off) continue;
    if (keys.mouse.clicked) keys.pressed.add(b.action.code);
    if (keys.mouse.down) keys.virtual.add(b.action.code);
  }
  // The arrows on the box for a Warden scan (R-1262) work the same way.
  for (const b of scanButtons(game)) {
    if (!within(keys.mouse, b)) continue;
    game.overAction = true;
    if (keys.mouse.clicked) keys.pressed.add(b.code);
    if (keys.mouse.down) keys.virtual.add(b.code);
  }
  if (game.overAction) keys.mouse.clicked = false;
}

function drawIcon(ctx, name, cx, cy, px, color) {
  const rows = ICON[name] || ICON.back;
  ctx.fillStyle = color;
  const x0 = Math.round(cx - (rows[0].length * px) / 2);
  const y0 = Math.round(cy - (rows.length * px) / 2);
  rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) if (row[i] === '#') ctx.fillRect(x0 + i * px, y0 + j * px, px, px);
  });
}

function disc(ctx, cx, cy, r, fill, stroke) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 7);
  ctx.fillStyle = fill;
  ctx.fill();
  if (!stroke) return;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1;
  ctx.stroke();
}

// What a button looks like, from what it does and whether the pointer is on it.
function look(action, over) {
  if (action.off) return { fg: COL.faint, edge: COL.line, cap: COL.steel[0], capText: COL.dim };
  if (action.main)
    return { fg: over ? COL.white : COL.ion[3], edge: COL.ion[over ? 2 : 1], cap: COL.ion[2], capText: COL.out };
  return {
    fg: over ? COL.white : COL.text,
    edge: over ? COL.steel[2] : COL.steel[1],
    cap: COL.steel[3],
    capText: COL.out,
  };
}

function drawTouchButton(ctx, font, b, over) {
  const { action } = b;
  const c = look(action, over);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  const r = b.w / 2;
  ctx.globalAlpha = 0.88;
  disc(ctx, cx, cy, r, COL.panel, c.edge);
  ctx.globalAlpha = 1;
  if (action.hold && action.progress > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, r - 2.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, action.progress));
    ctx.strokeStyle = COL.ion[3];
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  drawIcon(ctx, action.name, cx, cy, action.main ? 2 : 1.5, c.fg);
  // The word sits under the button on a dark strip, so that it reads against anything.
  const word = (action.hold ? 'HOLD  ' : '') + action.short;
  const w = font.width(word) + 6;
  const x = Math.min(VIEW_W - 3 - w, Math.round(cx - w / 2));
  ctx.globalAlpha = 0.8;
  rect(ctx, x, b.y + b.h + 1, w, 10, COL.panel);
  ctx.globalAlpha = 1;
  font.draw(ctx, word, x + 3, b.y + b.h + 3, c.fg);
}

function drawKeyButton(ctx, font, b, over, glyph, round) {
  const { action } = b;
  const c = look(action, over);
  ctx.globalAlpha = 0.92;
  rect(ctx, b.x, b.y, b.w, b.h, COL.panel, c.edge);
  ctx.globalAlpha = 1;
  if (action.hold && action.progress > 0) {
    rect(ctx, b.x + 1, b.y + b.h - 3, Math.round((b.w - 2) * Math.min(1, action.progress)), 2, COL.ion[3]);
  }
  // The key, drawn as a key cap, or the gamepad button as a disc.
  const kx = b.x + 5;
  const ky = b.y + 3;
  if (round) disc(ctx, kx + 6.5, ky + 6, 6.5, c.cap);
  else {
    rect(ctx, kx, ky, 13, 12, c.cap);
    rect(ctx, kx, ky + 11, 13, 1, COL.steel[1]);
  }
  font.draw(ctx, glyph, kx + 6.5, ky + 3, c.capText, { align: 'c' });
  font.draw(ctx, b.text, b.x + 24, b.y + 6, c.fg);
}

// `layout` is the gamepad layout of the screen, see input.js.
// Beside a button: which posts can do the thing. A post that can is lit in its own colour, one that is best
// at it has a mark over it, and one that cannot is dark. So nobody has to know the rules by heart, and a
// player who is alone sees which post is worth changing to.
const POST_MARK = [
  ['captain', 'C', COL.captain],
  ['gunner', 'G', COL.gunner],
  ['engineer', 'E', COL.engineer],
];
function drawWho(ctx, font, b) {
  const who = b.action.who;
  if (Object.values(who).every((v) => v === 'can')) return;
  POST_MARK.forEach(([post, letter, color], i) => {
    const x = b.x - 40 + i * 12;
    const can = who[post] !== 'no';
    rect(ctx, x, b.y + 4, 10, 10, can ? COL.panel : '#101018', can ? color : COL.line);
    font.draw(ctx, letter, x + 5, b.y + 6, can ? color : COL.faint, { align: 'c' });
    if (who[post] === 'best') {
      rect(ctx, x + 2, b.y + 1, 6, 2, color);
      // What that post gains, in a word or two.
      if (b.action.gain) font.draw(ctx, b.action.gain, b.x - 45, b.y + 6, color, { align: 'r' });
    }
  });
}
// How many times each kind of button has come up, to show its line of explanation only the first times.
const shown = new Map();
let lastNames = '';
const TIP_TIMES = 3;

export function drawActions(ctx, game, mode, layout) {
  const { keys } = game;
  const font = game.assets.font;
  const style = styleOf(keys);
  const buttons = actionButtons(game, mode);
  // A button counts as having come up when it is new on the screen.
  const names = buttons.map((b) => b.action.name).join();
  if (names !== lastNames) {
    for (const b of buttons)
      if (!lastNames.split(',').includes(b.action.name)) shown.set(b.action.name, (shown.get(b.action.name) || 0) + 1);
    lastNames = names;
  }
  const first = buttons.find((b) => b.action.tip && (shown.get(b.action.name) || 0) <= TIP_TIMES);
  if (first && style !== 'touch') {
    const top = Math.min(...buttons.map((b) => b.y));
    const w = font.width(first.action.tip) + 12;
    rect(ctx, VIEW_W - 8 - w, top - 17, w, 14, COL.panel, COL.line);
    font.draw(ctx, first.action.tip, VIEW_W - 14, top - 13, COL.text, { align: 'r' });
  }
  for (const b of buttons) {
    if (style !== 'touch') drawWho(ctx, font, b);
    const over = within(keys.mouse, b) && !b.action.off;
    if (style === 'touch') drawTouchButton(ctx, font, b, over);
    else if (style === 'pad') {
      const button = padButtonFor(layout, b.action.code);
      drawKeyButton(ctx, font, b, over, button || keyName(b.action.code), !!button);
    } else drawKeyButton(ctx, font, b, over, keyName(b.action.code), false);
  }
}
