// The faults that the screen check found and that can be checked without a browser (D-330, tools/screencheck.mjs).
// Texts are measured with the game's own font.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BitmapFont } from '../src/font.js';
import { COL, VIEW_W, VIEW_H } from '../src/config.js';
import { SCREENS } from '../src/screens.js';
import { hackBox } from '../src/render/engineer.js';
import { lyingDown, pointOn } from '../src/turn.js';
import { actionButtons, drawActions } from '../src/render/actions.js';
import { statusPlaces, tabRects, drawFoot } from '../src/render/hud.js';
import {
  setKeepOut,
  setTouchPlaces,
  claim,
  claimNear,
  besidePanels,
  placeName,
  placesNow,
  PLAY,
} from '../src/render/zones.js';
import { mainframeRows } from '../src/render/mainframe.js';
import { drawBreakin } from '../src/render/breakin.js';
import { drawRadar } from '../src/render/radar.js';
import { scanRect } from '../src/render/scan.js';
import { shopButtons, createShopView } from '../src/render/shop.js';
import { touchLayout } from '../src/touch.js';
import { createState } from '../src/sim/state.js';
import { addPlayer, POSTS } from '../src/sim/players.js';
import { thingsOf } from '../src/sim/things.js';
import { tryBoard } from '../src/sim/boarding.js';
import { createBreakin } from '../src/sim/breakin.js';
import { remountGuns } from '../src/sim/stations.js';

const meta = JSON.parse(readFileSync(new URL('../assets/font.json', import.meta.url), 'utf8'));
// The game's font, which notes what it writes and where instead of drawing it.
function noting() {
  const font = new BitmapFont({ width: 1, height: 1 }, meta);
  const written = [];
  font.draw = (ctx, text, x, y, color, o = {}) => {
    const w = font.width(text, o.scale || 1);
    const left = o.align === 'c' ? x - w / 2 : o.align === 'r' ? x - w : x;
    written.push({ text, x: left, y, w, h: 6 * (o.scale || 1) });
    return w;
  };
  return { font, written };
}
// A canvas that takes anything and draws nothing.
const canvas = () =>
  new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === 'getTransform' ? undefined : () => ({ addColorStop() {} })) });
const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const crew = (state) => {
  state.players[0].name = 'MAXIMILIAN W';
  addPlayer(state, 'WILHELMINA M');
  addPlayer(state, 'GWENDOLYN MW');
};
const game = (state, touch = false) => ({
  state,
  me: state.players[0],
  view: { started: true, playerId: 0, engOpen: false },
  keys: { touch, pad: { used: false }, mouse: { x: 0, y: 0 } },
  assets: { font: noting().font },
});

test('D-330: every button has a key to show, also the one that puts down what is carried', () => {
  const state = createState(1, { test: true });
  const wreck = thingsOf(state, 'wreck')[0];
  wreck.lock = 'open';
  state.ship.docked = wreck.id;
  assert.ok(tryBoard(state, 0));
  // In a room, away from the airlock.
  const av = wreck.interior.avatars[0];
  Object.assign(av, wreck.interior.rooms[1].mid);
  av.carry.push({ type: 'crate', value: 1 });
  const g = game(state);
  assert.ok(actionButtons(g, 'away').some((b) => b.name === 'action.drop'));
  const { font, written } = noting();
  g.assets.font = font;
  drawActions(canvas(), g, 'away', 'away');
  assert.ok(
    written.some((t) => t.text === 'X'),
    'the key of PUT DOWN ALL',
  );
  assert.ok(written.every((t) => typeof t.text === 'string' && t.text));
});

test('D-330: the lines at the top lie beside the post tabs and the purse, or a row further down', () => {
  assert.deepEqual(statusPlaces([124, 100], 190, 530), [
    { x: 258, y: 8 },
    { x: 270, y: 24 },
  ]);
  // Over the last tab it is moved aside, and with no room there it goes down a row.
  assert.deepEqual(statusPlaces([308], 190, 530), [{ x: 194, y: 8 }]);
  assert.deepEqual(statusPlaces([308], 420, 530), [{ x: 166, y: 24 }]);
  // Clear of the Captain's course under the tabs.
  assert.equal(statusPlaces([308], 420, 530, true)[0].x, 180);
});

test('D-330: the post tabs end before the purse, also with everyone at the post of another', () => {
  const state = createState(1);
  crew(state);
  const { font } = noting();
  assert.ok(tabRects(state, { playerId: 0 }, font)[0].text.includes('MAXIMILI'), 'eight letters where there is room');
  state.players.forEach((p, i) => (p.own = POSTS[(i + 1) % 3]));
  const last = tabRects(state, { playerId: 0 }, font)[2];
  assert.ok(last.x + last.w <= 500, 'no further than ' + (last.x + last.w));
});

test('D-330: words at the edge move to a free place, or beside a panel', () => {
  setKeepOut([{ x: 8, y: 56, w: 172, h: 136 }]);
  assert.ok(claim(300, 200, 40, 10));
  const y = claimNear(290, 200, 60, 10);
  assert.ok(Math.abs(y - 200) >= 10 && Math.abs(y - 200) <= 24, 'near by, and not on the other');
  assert.equal(besidePanels(170, 100, 40, 6), 8 + 172 + 20 + 4);
  assert.equal(besidePanels(400, 100, 40, 6), 400);
  setKeepOut([]);
});

test('D-330, R-1297: a name inside a place is left out where something on the screen lies over it', () => {
  const { font, written } = noting();
  const ctx = { canvas: { width: 1280 }, getTransform: () => ({ a: 2, d: 2, e: 200, f: 100 }) };
  setKeepOut([{ x: 500, y: 40, w: 140, h: 112 }]);
  placeName(ctx, font, 'SEEN', 100, 100, '#fff');
  placeName(ctx, font, 'UNDER THE PLAN', 450, 60, '#fff');
  placeName(ctx, font, 'UNDER THE TOP', 100, -40, '#fff');
  placeName(ctx, font, 'UNDER THE KEYS', 100, 290, '#fff');
  assert.deepEqual(
    written.map((t) => t.text),
    ['SEEN'],
  );
  setKeepOut([]);
});

test("D-330: the rows of a station's mainframe keep inside its panel with all the guns there are", () => {
  const state = createState(1, { test: true });
  const st = thingsOf(state, 'station').find((x) => x.side === 'crew');
  st.defense = { shield: 1, guns: 3, inner: 0, cannon: 1 };
  st.guns = [];
  remountGuns(st);
  st.interior = {};
  const rows = mainframeRows(state, st, {}, false);
  assert.ok(rows.filter((r) => /^(fix|on)\.\d/.test(r.name)).length >= 11);
  // The foot of the panel begins at 294.
  assert.ok(Math.max(...rows.map((r) => r.y + r.h)) <= 292);
  rows.forEach((a, i) => rows.slice(i + 1).forEach((b) => assert.ok(!meet(a, b), a.name + ' on ' + b.name)));
});

test('R-1322: on a map or a panel the latest message has a row at the very bottom, clear of the button that closes it', () => {
  const text = 'FREIGHTER KNOCKED OUT  ·  DOCK AND BOARD BEFORE THEY REPAIR IT  ·  SHOOT ON TO DESTROY';
  const panels = Object.entries(SCREENS).filter(([, screen]) => screen.foot);
  assert.deepEqual(panels.map(([name]) => name).sort(), [
    'engineer',
    'jobs',
    'lock',
    'mainframe',
    'map',
    'menu',
    'radar',
    'shop',
    'stars',
    'stores',
  ]);
  for (const [name, { foot }] of panels) {
    const { font, written } = noting();
    drawFoot(canvas(), font, { toasts: [0, 1].map((i) => ({ text: text + ' ' + i, until: 9 })) }, 0, foot);
    assert.match(written.map((t) => t.text).join(' '), /DESTROY 1$/, 'only the latest');
    assert.ok(foot.x + foot.w <= VIEW_W - 82, name + ': clear of CLOSE');
    for (const t of written) {
      assert.ok(t.x >= foot.x && t.x + t.w <= foot.x + foot.w, name);
      assert.ok(t.y >= VIEW_H - 24 && t.y + t.h <= VIEW_H, name);
    }
  }
});

test("R-1318: the box with a station's lock lies beside the comms panel, and clear of the buttons of a touch screen", () => {
  for (const touch of [false, true]) {
    setTouchPlaces(touch);
    assert.ok(!meet(hackBox(false), placesNow().comms));
    if (!touch) continue;
    for (const engOpen of [false, true])
      for (const b of touchLayout('engineer', { gunnerFree: true, engOpen }).buttons)
        assert.ok(!meet(hackBox(engOpen), { x: b.x - b.r, y: b.y - b.r, w: b.r * 2, h: b.r * 2 + 11 }), b.word);
  }
  setTouchPlaces(false);
});

test('R-1321: the weakest grey is three times as light as the panels it is written on', () => {
  const light = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const [r, g, b] = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (const grey of [COL.faint, COL.dim])
    for (const under of [COL.panel, COL.bg]) assert.ok((light(grey) + 0.05) / (light(under) + 0.05) >= 3);
});

test('R-1320: on a phone that stands up the picture is turned, and a finger is still where it is on the picture', () => {
  assert.equal(lyingDown(390, 844, true), true);
  assert.equal(lyingDown(844, 390, true), false);
  assert.equal(lyingDown(390, 844, false), false, 'a narrow window on a computer');
  const on = (turned, box) => ({
    classList: { contains: () => turned },
    getBoundingClientRect: () => box,
  });
  // Lying down as it is: the corner at the top left is 0, 0.
  const flat = on(false, { left: 10, top: 0, width: 640, height: 360 });
  assert.deepEqual(pointOn(flat, { clientX: 10, clientY: 0 }), { x: 0, y: 0 });
  // Turned clockwise: the picture's top left corner is at the top right of the screen, and its top right at the bottom.
  const up = on(true, { left: 0, top: 20, width: 360, height: 640 });
  assert.deepEqual(pointOn(up, { clientX: 360, clientY: 20 }), { x: 0, y: 0 });
  assert.deepEqual(pointOn(up, { clientX: 360, clientY: 660 }), { x: 640, y: 0 });
  assert.deepEqual(pointOn(up, { clientX: 0, clientY: 20 }), { x: 0, y: 360 });
});

test('D-330: what is written at a lock fits the panel', () => {
  const state = createState(1, { test: true });
  for (const t of [thingsOf(state, 'wreck')[0], thingsOf(state, 'pod')[0]]) {
    const { font, written } = noting();
    t.breakin = createBreakin(state, t);
    drawBreakin(canvas(), font, t, null);
    for (const w of written) assert.ok(w.x >= 158 && w.x + w.w <= 482, w.text);
  }
});

test('D-330: no name on the boarding radar lies on another', () => {
  for (const side of ['pirate', null]) {
    const state = createState(1, { test: true });
    crew(state);
    const place = side
      ? thingsOf(state, 'station').find((x) => x.side === side)
      : thingsOf(state, 'wreck').find((x) => x.hull === 'freighter');
    place.lock = 'open';
    state.ship.docked = place.id;
    assert.ok(tryBoard(state, 1));
    const { font, written } = noting();
    drawRadar(canvas(), state, { mouse: { x: 0, y: 0 } }, { font });
    const names = written.filter((t) => t.x < 470 && t.y > 34);
    assert.ok(names.length > 8);
    const hits = names.flatMap((a, i) =>
      names
        .slice(i + 1)
        .filter((b) => meet(a, b))
        .map((b) => a.text + ' ' + b.text),
    );
    assert.deepEqual(hits, []);
  }
});

test('D-330: on a touch screen the panels lie beside the round buttons, and no button on what is worked with', () => {
  setTouchPlaces(true);
  const { comms, course, sensors } = placesNow();
  const state = createState(1, { test: true });
  state.scan = { left: 5 };
  const on = { gunnerFree: true, engOpen: false };
  for (const mode of ['captain', 'gunner', 'engineer', 'away']) {
    const round = touchLayout(mode, on).buttons.map((b) => ({
      x: b.x - b.r,
      y: b.y - b.r,
      w: b.r * 2,
      h: b.r * 2 + 11,
    }));
    const panels = [comms, { ...course, w: 168, h: 26 }, scanRect(state), { x: sensors - 150, y: 124, w: 150, h: 48 }];
    for (const p of panels) for (const b of round) assert.ok(!meet(p, b), `${mode}: ${JSON.stringify(p)}`);
    for (const b of round) assert.ok(b.x >= 0 && b.x + b.w <= VIEW_W && b.y + b.h <= PLAY.y + PLAY.h + 10);
  }
  assert.ok(comms.y + comms.h <= scanRect(state).y, 'the scan under the messages');
  setTouchPlaces(false);
  assert.equal(placesNow().comms.x, 8, 'and as before with a mouse');
  // One way to close a panel: the button at the edge, which is not on the list of the shop.
  const g = game(state, true);
  for (const mode of ['shop', 'jobs', 'lock', 'mainframe', 'stores']) {
    assert.deepEqual(actionButtons(g, mode), [], mode);
    assert.ok(touchLayout(mode, on).buttons.some((b) => b.word === 'CLOSE'));
  }
  const close = touchLayout('shop', on).buttons[0];
  const box = { x: close.x - close.r, y: close.y - close.r, w: close.r * 2, h: close.r * 2 };
  for (const mode of ['shop', 'yard', 'stores'])
    for (const b of shopButtons(state, thingsOf(state, 'station')[0], { ...createShopView(), mode }, 0))
      assert.ok(!meet(box, b), mode + ' ' + b.name);
});

test("D-330: the buttons lie above the state of the Captain's and the Gunner's parts of the ship", () => {
  const state = createState(1, { test: true });
  state.ship.docked = thingsOf(state, 'station').find((x) => x.side === 'charter').id;
  const lowest = (mode) => {
    state.players[0].post = mode;
    return Math.max(...actionButtons(game(state), mode).map((b) => b.y + b.h));
  };
  assert.ok(lowest('captain') <= 309, 'STEERING is written at 310');
  assert.ok(lowest('gunner') <= 320, 'WEAPONS is written at 321');
});

test('R-1319: the button for fullscreen is hidden while a game is played, and the menu has it', () => {
  const read = (file) => readFileSync(new URL('../src/' + file, import.meta.url), 'utf8');
  assert.match(read('fullscreen.js'), /\.in-game \.critical-fullscreen \{ display: none; \}/);
  assert.match(read('main.js'), /classList\.toggle\('in-game', game\.view\.started\)/);
  assert.match(read('menu.js'), /\.\.\.fullscreenRow\(\),\n\s+\.\.\.lightRow\(\)/);
});
