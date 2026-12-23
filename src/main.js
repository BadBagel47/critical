// Boot and the main loop: read input, step the game, draw the screen.
import { VIEW_W, VIEW_H, STEP, COL } from './config.js';
import { setLightStill } from './render/gl-light.js';
import { loadAssets } from './assets.js';
import { createInput } from './input.js';
import { createTouch } from './touch.js';
import { createSmoother, movers } from './smooth.js';
import { tabRects } from './render/hud.js';
import { initAudio, isMuted } from './audio.js';
import { readEvents, toast } from './events.js';
import { openPage, menuInput } from './menu.js';
import { AUTO, listSaves, latestSlot, readSlot, writeSlot, packSave, parseSave, clearRun } from './saves.js';
import { sceneOf, foundOutFor } from './scene.js';
import { updateMusic } from './music.js';
import { starPicturesPerSecond } from './render/system.js';
import {
  createView,
  settle,
  playerInput,
  viewKeys,
  claimPresses,
  covered,
  drawScreen,
  buttonsOf,
  drawsPointer,
  SCREENS,
} from './screens.js';
import { createState } from './sim/state.js';
import { tryBoard } from './sim/boarding.js';
import { step, stepPlayers } from './sim/step.js';
import { summon } from './sim/testing.js';
import { findThing, thingsOf } from './sim/things.js';
import { holderOf, playerById, takeUpAlone } from './sim/players.js';
import { resetEffects, updateEffects, updateInside } from './render/effects.js';
import { pressActions } from './render/actions.js';
import { label } from './render/draw.js';
import { pickScale, speedWatch } from './render/scale.js';
import { lyingDown } from './turn.js';
import { createOnline, onlineAvailable } from './online.js';
import { ask, invite, tell } from './dialog.js';

const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('game'));
const ctx = canvas.getContext('2d');
let scale = 2;

// The picture always fills the window, as far as its shape allows. It is drawn at a whole, even number of screen
// pixels per game pixel, at most four, and fewer while the frames come too slowly (render/scale.js, B-282). The
// browser then fits it to the window. When that fit is exact the pixels are left untouched, otherwise smoothed.
// On a phone or a tablet the game always lies down (R-1320, SG5). Not every browser lets a page hold the screen that
// way, and Safari on an iPhone never does, so when it stands up the picture is turned, and the player turns the phone.
const speed = speedWatch();
const fingers = window.matchMedia('(pointer: coarse)');
function resize() {
  const turned = lyingDown(window.innerWidth, window.innerHeight, fingers.matches);
  const [w, h] = turned ? [window.innerHeight, window.innerWidth] : [window.innerWidth, window.innerHeight];
  const fit = Math.min(w / VIEW_W, h / VIEW_H);
  const wanted = fit * (window.devicePixelRatio || 1);
  scale = pickScale(wanted, speed.limit);
  canvas.width = VIEW_W * scale;
  canvas.height = VIEW_H * scale;
  canvas.style.width = Math.floor(VIEW_W * fit) + 'px';
  canvas.style.height = Math.floor(VIEW_H * fit) + 'px';
  canvas.style.imageRendering = Math.abs(wanted - scale) < 0.01 ? 'pixelated' : 'auto';
  canvas.style.transform = turned ? 'rotate(90deg)' : '';
  canvas.classList.toggle('turned', turned);
}
window.addEventListener('resize', resize);
resize();

const keys = createInput(canvas);
keys.onGesture = initAudio;
// Fingers on a touch screen (F-090): the sticks and buttons, read by the screens through `keys`.
const touch = createTouch(canvas, keys);
keys.sticks = touch.sticks;
keys.touchLayer = touch;

// Saves are kept in the browser. Some browsers do not allow that, and then the game runs without saving.
function findStorage() {
  try {
    window.localStorage.getItem('critical-save-auto');
    return window.localStorage;
  } catch {
    return null;
  }
}
// ?still keeps the game the same every time it is opened, for screenshots that can be compared (F-226): a fixed
// seed, random numbers on the screen from a seed of their own, and a clock that moves one sixtieth of a second for
// every frame, whatever the machine. It is only for tests.
const still = /[?&]still\b/.test(window.location.search);
if (still) {
  let r = 7;
  Math.random = () => {
    r = (r * 1103515245 + 12345) % 2147483648;
    return r / 2147483648;
  };
  // The star works on its next picture for a set time each frame. Here that time is counted, not measured.
  let ticks = 0;
  performance.now = () => (ticks += 0.25);
}
// The screen tests draw the light with the light map, so that their pictures stay the same (F-294).
setLightStill(still);
let stillFrame = 0;
const newSeed = () => (still ? 1 : Date.now() % 100000);
// Everything the screen code needs: the game itself, how this player looks at it, what they are pressing,
// where saves are kept and what they hold, and the things the menu can do.
const game = {
  ctx,
  online: null,
  keys,
  assets: null,
  state: createState(newSeed()),
  view: createView(keys),
  me: null,
  storage: findStorage(),
  saves: {},
  loss: null,
  actions: null,
};
const refreshSaves = () => (game.saves = listSaves(game.storage));

// Put a game on the screen: a new one, or one that was saved.
function play(state) {
  const view = game.view;
  game.state = state;
  game.loss = null;
  const cam = { x: state.ship.x, y: state.ship.y };
  Object.assign(view, { started: true, panel: null, toasts: [], wonSeen: state.won, cam });
  // Nothing of the game before is carried over: who the player was in a room, the story cards seen, the log, the
  // course and the messages (B-335). Online, the room sets the player again after this.
  Object.assign(view, { playerId: 0, storySeen: null, log: false, course: null, starPick: null, touchLock: null });
  Object.assign(view, { messages: [], comms: undefined });
  resetEffects(view.fx);
  keys.endFrame();
}

// A saved game put on the screen by one player: they are the player of that name in it, or the first, and the others
// are away until they come back online, so that their posts are free (KG1, KG7, B-339, B-348).
function playSaved(state, name = storedName()) {
  play(state);
  game.view.playerId = takeUpAlone(state, name).id;
}
// Online, the game is the room's: a guest cannot change it, and the host leaves the room first (KG6, B-347).
const inRoom = () => !!(game.online && game.online.active());

function load(slot) {
  if (inRoom()) {
    game.view.menu.note = 'LEAVE THE ROOM FIRST';
    return;
  }
  const save = readSlot(game.storage, slot);
  if (!save) {
    game.view.menu.note = 'THAT SAVE COULD NOT BE READ';
    return;
  }
  playSaved(save.state);
  toast(game.view, game.state, 'GAME LOADED', COL.acid[2]);
}

function save(slot) {
  // Online, a guest draws a guess of the game (D-264); what is saved is the real one.
  const real = (game.online && game.online.confirmed) || game.state;
  const ok = writeSlot(game.storage, slot, real, Date.now());
  refreshSaves();
  if (slot !== AUTO) game.view.menu.note = ok ? 'SAVED' : 'THE BROWSER HAS NO ROOM FOR THE SAVE';
  else if (ok) toast(game.view, game.state, 'GAME SAVED', COL.dim, 2);
  // Hardcore has no other save: a save that fails is told (B-357).
  else toast(game.view, game.state, 'COULD NOT SAVE  ·  THE BROWSER HAS NO ROOM', COL.ochre[2], 4);
  return ok;
}

// A save file is the same text as a save in the browser, so that it can be moved to another computer.
function exportGame() {
  // Online, a guest draws a guess of the game; what is written is the real one, as in save (B-357).
  const real = (game.online && game.online.confirmed) || game.state;
  const text = JSON.stringify(packSave(real, Date.now()));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  link.download = `critical-st8-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
  game.view.menu.note = 'SAVE FILE WRITTEN';
}

const picker = document.createElement('input');
picker.type = 'file';
picker.accept = '.json,application/json';
picker.addEventListener('change', async () => {
  const file = picker.files[0];
  picker.value = '';
  if (!file) return;
  const { save: found, error } = parseSave(await file.text());
  if (error) game.view.menu.note = error;
  else if (inRoom()) game.view.menu.note = 'LEAVE THE ROOM FIRST';
  else {
    playSaved(found.state);
    toast(game.view, game.state, 'GAME LOADED FROM THE FILE', COL.acid[2]);
  }
});

// ---------- online play (F-040) ----------
const NAME_KEY = 'critical-name';
const storedName = () => {
  try {
    return (game.storage && game.storage.getItem(NAME_KEY)) || '';
  } catch {
    return '';
  }
};
async function askName() {
  const name = await ask('YOUR NAME', 'THE OTHERS IN THE ROOM SEE IT', {
    value: storedName(),
    max: 12,
    pattern: /^[A-Z0-9 ]+$/,
  });
  if (name) {
    try {
      game.storage.setItem(NAME_KEY, name);
    } catch {
      // kept for this time only
    }
  }
  return name;
}
function startSession() {
  game.online = createOnline(game, {
    play(state, pid) {
      // The whole game comes again to someone who has lost some of it: what they have read is still theirs.
      const { started, messages, comms, toasts } = game.view;
      play(state);
      if (started) Object.assign(game.view, { messages, comms, toasts });
      game.view.playerId = pid;
    },
    stepped: followShip,
    ended(o) {
      // Why the room is gone, before nothing is left to tell it.
      if (game.online === o) tellOnline();
      if (game.online === o) game.online = null;
      game.view.panel = null;
    },
  });
  return game.online;
}
// Host a room: a new game, or the latest save, with this player as the captain of the crew.
async function hostOnline(fromSave) {
  const name = storedName() || (await askName());
  if (!name) return;
  if (fromSave) {
    const latest = latestSlot(game.saves);
    const save = latest && readSlot(game.storage, latest);
    if (!save) return tell('NO SAVED GAME', 'START A NEW GAME ONLINE INSTEAD.');
    playSaved(save.state, name);
  } else play(createState(newSeed(), { size: game.view.menu.size, computer: { ...game.view.menu.computer } }));
  const me = playerById(game.state, game.view.playerId);
  if (me) me.name = name;
  const session = startSession();
  try {
    await session.host(name);
    showInvite();
  } catch (e) {
    game.online = null;
    tell('NO ROOM', String((e && e.message) || 'THE ROOM COULD NOT BE MADE').toUpperCase());
  }
}
async function joinOnline(code) {
  if (!code)
    code = await ask('JOIN WITH A CODE', 'THE HOST SEES THE CODE IN THE MENU UNDER INVITE', {
      max: 12,
      pattern: /^[A-Z0-9 -]+$/,
    });
  if (!code) return;
  const name = storedName() || (await askName());
  if (!name) return;
  const session = startSession();
  game.view.started = false;
  try {
    await session.join(code.replace(/[\s-]/g, ''), name);
  } catch (e) {
    game.online = null;
    openPage(game, 'title');
    tell('COULD NOT JOIN', String((e && e.message) || 'NO ROOM HAS THAT CODE').toUpperCase());
  }
}
async function showInvite() {
  const o = game.online;
  if (!o || !o.code) return;
  const kit = await import(new URL('../vendor/network-kit/client/index.js', import.meta.url).href);
  invite(o.code, o.link, kit.qrSvg(o.link, { margin: 2 }));
}
function leaveOnline() {
  if (game.online) game.online.leave();
  game.online = null;
}

// The second screen (F-137): a window of its own that draws the game, to be put on a TV or another screen. It reads
// the game from this window, so the page must not be opened without it (`noopener` is not used).
let viewer = null;
game.viewerOpen = () => !!viewer && !viewer.closed;
function openViewer() {
  if (game.viewerOpen()) viewer.focus();
  else viewer = window.open('viewer.html', 'critical-viewer', 'popup,width=1280,height=720');
  if (!viewer)
    toast(game.view, game.state, 'THE BROWSER STOPPED THE WINDOW  ·  ALLOW POP-UPS FOR THE GAME', COL.ochre[2], 4);
}

game.actions = {
  newGame: (options) => play(createState(newSeed(), options)),
  openViewer,
  hostOnline,
  joinOnline: () => joinOnline(null),
  invite: showInvite,
  leaveOnline,
  askName,
  votePause: () => game.online && game.online.pause(),
  load,
  save,
  exportGame,
  importGame: () => picker.click(),
  closeMenu: () => (game.view.panel = null),
  quit() {
    leaveOnline();
    game.view.started = false;
    game.view.panel = null;
    openPage(game, 'title');
  },
  // The game saves itself every time the ship docks.
  autosave: () => save(AUTO),
  // The crew picks who gets the item at a choice in the story (questline.js).
  // In a test game: call in pirates, a raid or traffic, and say what came.
  summon(what) {
    // Online it goes into a step, like all else a player does, or the others would not have it (B-336, D-331).
    if (inRoom()) {
      if (game.state.test) game.online.ask({ summon: what });
      return;
    }
    const came = summon(game.state, what);
    if (came) toast(game.view, game.state, 'TEST  ·  ' + came, COL.ochre[2], 3);
  },
};

const LOSS_CLICK_MS = 1500;
// What R does once the ship is lost. A hardcore run is over for good and takes its saves with it.
// Otherwise the last save is loaded, and without one a new game starts.
function planAfterLoss() {
  const state = game.state;
  if (state.hardcore) {
    clearRun(game.storage, state.seed);
    refreshSaves();
    return { line: 'HARDCORE  ·  THIS RUN IS OVER  ·  PRESS R OR CLICK FOR THE TITLE SCREEN', go: game.actions.quit };
  }
  if (inRoom()) return { line: 'THE SHIP IS LOST  ·  O FOR THE MENU TO LEAVE THE ROOM', go: () => {} };
  const latest = latestSlot(game.saves);
  if (latest) return { line: 'PRESS R OR CLICK TO LOAD THE LAST SAVE', go: () => load(latest) };
  const computer = state.computer ? { ...state.computer.allowed } : undefined;
  return {
    line: 'PRESS R OR CLICK TO TRY AGAIN',
    go: () => game.actions.newGame({ test: state.test, size: state.size, computer }),
  };
}

// The camera follows the ship, looking a little ahead of where it is going.
function followShip() {
  const ship = game.state.ship;
  const cam = game.view.cam;
  const lead = 0.3;
  cam.x += (ship.x + ship.vx * lead - cam.x) * 0.12;
  cam.y += (ship.y + ship.vy * lead - cam.y) * 0.12;
}

// One-frame inputs (key presses, clicks) only count for the first step of a frame.
function heldInput() {
  const pressed = new Set(keys.pressed);
  const { clicked, rightClicked } = keys.mouse;
  keys.endFrame();
  const out = playerInput(game);
  for (const k of pressed) keys.pressed.add(k);
  keys.mouse.clicked = clicked;
  keys.mouse.rightClicked = rightClicked;
  return out;
}

let acc = 0;
// Online (F-040): this player's inputs for the steps of this frame go to the session, which steps the game in time
// with the others. Effects and events are as on one computer.
function runOnline(dt) {
  const { view } = game;
  acc += dt;
  if (acc < STEP && (keys.pressed.size || keys.mouse.clicked || keys.mouse.rightClicked || keys.mouse.wheel))
    acc = STEP;
  const inputs = [];
  while (acc >= STEP) {
    inputs.push(inputs.length ? heldInput() : playerInput(game));
    acc -= STEP;
  }
  // Where everything was before this frame's steps, to draw between (F-312). The host steps once for each input,
  // and the guest's own ship as well; the others move about as much on the guest's screen.
  if (inputs.length) {
    smoother.remember(moversNow());
    smoothSteps = inputs.length;
  }
  game.online.run(inputs, STEP);
  const state = game.state;
  readEvents(game);
  state.events.length = 0;
  // The effects remember what they have shown by the very thing, so they must see the same things from frame to
  // frame: the real game. The guess is a new copy each frame, and showed every shot and blast again (2026-11-22).
  const real = game.online.confirmed || state;
  updateEffects(view.fx, real, view, dt);
  const me = playerById(real, view.playerId);
  const place = me && findThing(real, me.inside);
  if (place && place.interior) updateInside(view.fx, place.interior, dt, real.paused);
}

// Drawing between two steps, so that a screen faster than the game's 60 steps a second shows something new in every
// frame (src/smooth.js), also online (F-312). Not in the still mode of the screen tests.
const smoother = createSmoother();
function moversNow() {
  const { state, view } = game;
  const me = playerById(state, view.playerId);
  const place = me && findThing(state, me.inside);
  return movers(state, view.cam, place && place.interior ? place.interior : null);
}
// How many steps the game took since the smoother last remembered where everything was.
let smoothSteps = 1;
const smoothing = () => !still && game.view.started && !game.state.paused && !game.state.over;

function runGame(dt) {
  if (game.online && game.online.active()) return runOnline(dt);
  const { state, view } = game;
  acc += dt;
  // A key press or click must never be lost, so a frame that carries one always runs a step.
  if (acc < STEP && (keys.pressed.size || keys.mouse.clicked || keys.mouse.rightClicked || keys.mouse.wheel))
    acc = STEP;
  let first = true;
  while (acc >= STEP) {
    smoother.remember(moversNow());
    smoothSteps = 1;
    stepPlayers(state, { [view.playerId]: first ? playerInput(game) : heldInput() }, STEP);
    // The camera moves once for every step of the game, never more and never less. Moved once for every
    // frame instead, it would drift against the ship on frames with no step or with two, and at speed the
    // ship would look as if it shook.
    followShip();
    first = false;
    acc -= STEP;
  }
  readEvents(game);
  state.events.length = 0;
  // Effects follow real time and only watch the game. They never change it.
  updateEffects(view.fx, state, view, dt);
  const place = findThing(state, playerById(state, view.playerId).inside);
  if (place && place.interior) updateInside(view.fx, place.interior, dt, state.paused);
}

// For trying how fast the game runs, on a phone above all, where there is no other way to see it. Adding ?fps to
// the address shows how many frames a second are drawn, and how long the slowest of the last second took.
// Also when it is written after another question mark (?test?fps) or after the hash (#room=…&fps), which is easy to
// do by hand (found 2026-11-30).
const asked = new window.URLSearchParams(window.location.search.replace(/(?!^)\?/g, '&'));
const meter = /[?&#]fps(?=$|[&#=])/.test(window.location.search + window.location.hash)
  ? { times: [], fps: 0, worst: 0, shown: 0 }
  : null;
function drawMeter(now, dt) {
  meter.times.push(dt);
  if (meter.times.length > 60) meter.times.shift();
  // The numbers are brought up to date a few times a second, so that they can be read.
  if (now - meter.shown > 400) {
    meter.shown = now;
    const sum = meter.times.reduce((a, b) => a + b, 0);
    meter.fps = Math.round(meter.times.length / sum);
    meter.worst = Math.round(Math.max(...meter.times) * 1000);
  }
  const slow = meter.fps < 50;
  const opts = { fg: slow ? COL.ember[2] : COL.ion[2], border: slow ? COL.ember[0] : COL.ion[0] };
  label(ctx, game.assets.font, 8, 150, `FPS  ${meter.fps}`, opts);
  label(ctx, game.assets.font, 8, 166, `SLOWEST FRAME  ${meter.worst} MS`, opts);
  label(ctx, game.assets.font, 8, 182, `SCALE  ${scale}  ·  ${VIEW_W * scale} × ${VIEW_H * scale}`, opts);
  // How many new pictures of the star are made each second, when it is in sight (F-205).
  label(ctx, game.assets.font, 8, 198, `STAR PICTURES  ${starPicturesPerSecond()} / S`, opts);
  // Online, a guest's guess of the game (D-264): how long it takes, and how many steps it is ahead of the host's.
  const o = game.online;
  if (o && o.confirmed) {
    const ahead = `${o.mine.length} STEPS AHEAD`;
    label(ctx, game.assets.font, 8, 214, `GUESS  ${o.guessMs.toFixed(1)} MS  ·  ${ahead}`, opts);
  }
}

// Online: what has just happened is told in the comms panel, as all else is (R-1297, SG2). Before there is a game to
// tell it in, as while joining, it stands on the title. Who is in the room is in the menu.
const LINE_COL = { good: COL.acid[2], warn: COL.ochre[2], bad: COL.ember[2], info: COL.ion[2] };
function tellOnline() {
  const o = game.online;
  if (!o || !game.view.started) return;
  for (const l of o.lines) {
    if (l.told) continue;
    l.told = true;
    toast(game.view, game.state, l.text, LINE_COL[l.color] || COL.text, 5);
  }
}
function drawOnline() {
  if (game.view.started) return;
  game.online.lines.slice(-3).forEach((l, i) => {
    label(ctx, game.assets.font, VIEW_W / 2, 64 + i * 16, l.text, {
      anchor: 'c',
      fg: LINE_COL[l.color] || COL.text,
      border: COL.line,
    });
  });
}

// ?test&at=star starts a test game right by the star, ?test&at=haze at the edge of the system and
// ?test&at=rocks by the field of asteroids, so that the heaviest sights can be looked at without flying there.
function startAt(where) {
  const state = game.state;
  const radius = state.sectors[state.sector].radius;
  const field = state.field && state.field.clusters[0];
  const spots = {
    star: { x: -260, y: 250, heading: 0.6 },
    haze: { x: 0, y: radius + 120, heading: Math.PI },
    rocks: field && { x: field.x, y: field.y + 230, heading: 0 },
  };
  if (spots[where]) Object.assign(state.ship, spots[where]);
}

// What the fingers do this frame. A finger on something of the game's own that is tapped (a button of a panel, an
// action, a post tab) is a tap, and not a stick.
function touchFrame(mode) {
  const { state, view } = game;
  const playing = view.started && mode !== 'menu' && !state.paused && !state.over;
  game.me = view.started ? playerById(state, view.playerId) : null;
  const tapped = () => {
    const boxes = buttonsOf(game);
    if (view.started && game.me && game.me.inside === null) boxes.push(...tabRects(state, view, game.assets.font));
    return boxes;
  };
  let boxes = null;
  const isTap = (x, y) =>
    (boxes ??= tapped()).some((b) => x >= b.x - 4 && x < b.x + b.w + 4 && y >= b.y - 4 && y < b.y + b.h + 4);
  const on = { gunnerFree: view.started && !holderOf(state, 'gunner'), engOpen: !!view.engOpen };
  touch.update(playing ? mode : 'none', on, isTap);
}

let last = performance.now();
function frame(now) {
  if (still) now = ++stillFrame * (1000 / 60);
  const real = (now - last) / 1000;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  // The picture gets smaller while the frames come too slowly (B-282). Not in the still mode of the screen tests.
  if (!still && real > 0 && speed.seen(real, scale) !== null) resize();
  const mode = settle(game);
  keys.pollPad(SCREENS[mode].pad, !!SCREENS[mode].cursor, dt);
  touchFrame(mode);
  const fresh = keys.mouse.clicked;
  // What lies over the game takes the clicks, before the buttons under it would (R-1293, B-314).
  game.overCard = covered(game);
  game.me = game.view.started ? playerById(game.state, game.view.playerId) : null;
  pressActions(game, mode);
  viewKeys(game, mode);
  if (mode === 'title' || mode === 'menu') menuInput(game);
  claimPresses(game, mode, fresh);
  if (game.view.started) {
    if (game.state.over && !game.loss) game.loss = { ...planAfterLoss(), at: now };
    // A click or a tap does what R does, once the loss has been seen a moment, so that the shots of the fight that
    // was lost do not go on to it (B-313).
    const clickGo = keys.mouse.clicked && game.loss && now - game.loss.at > LOSS_CLICK_MS;
    if (game.loss && (keys.hit('KeyR') || clickGo) && mode !== 'menu') game.loss.go();
    else runGame(dt);
  } else if (inRoom()) game.online.wait();
  tellOnline();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingEnabled = false;
  const smooth = smoothing();
  if (smooth) smoother.apply(moversNow(), Math.min(1, acc / STEP), STEP, smoothSteps);
  drawScreen(game, settle(game), now / 1000);
  if (smooth) smoother.restore();
  if (meter && real > 0) drawMeter(now, real);
  if (game.online) drawOnline();
  // Where the game draws a sight of its own, the pointer of the system is hidden, so that there are not two.
  const pointer = drawsPointer(game, settle(game)) ? 'none' : 'crosshair';
  if (canvas.style.cursor !== pointer) canvas.style.cursor = pointer;
  // The button for fullscreen in the corner would lie on the purse: in the game it is in the menu instead (SG3).
  document.body.classList.toggle('in-game', game.view.started);
  const { state, view } = game;
  const scene = sceneOf(state, view.playerId, view.started);
  const alarm = foundOutFor(state, game.view.playerId);
  updateMusic({ scene, sector: state.sector, paused: state.paused, won: state.won, alarm }, dt);
  keys.endFrame();
  requestAnimationFrame(frame);
}

loadAssets()
  .then((assets) => {
    game.assets = assets;
    refreshSaves();
    openPage(game, 'title');
    // Adding ?test to the address starts straight in test mode. For the play-test list (F-222, playtest.html):
    // &at= where to start, &call= what to call in at once (fighters, gunboat, raid, siege, traffic), and
    // &nofuel an empty tank.
    if (/[?&]test\b/.test(window.location.search)) {
      game.actions.newGame({ test: true });
      startAt(asked.get('at'));
      if (asked.has('nofuel')) game.state.ship.fuel = 0;
      for (const what of (asked.get('call') || '').split(',').filter(Boolean)) game.actions.summon(what);
    }
    // Online play is offered where the game has rooms (its Worker), and a room's link opens it (F-040).
    onlineAvailable().then((yes) => {
      const link = /[#&]room=([A-Z0-9]+)/i.exec(window.location.hash);
      if (yes && link) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
        joinOnline(link[1].toUpperCase());
      }
    });
    // A handle for the browser smoke test and for trying things out in the console.
    window['__critical'] = {
      get state() {
        return game.state;
      },
      get mode() {
        return settle(game);
      },
      buttons: () => buttonsOf(game),
      get wrecks() {
        return thingsOf(game.state, 'wreck');
      },
      get stations() {
        return thingsOf(game.state, 'station');
      },
      get pods() {
        return thingsOf(game.state, 'pod');
      },
      get buoys() {
        return thingsOf(game.state, 'buoy');
      },
      view: game.view,
      input: keys,
      // The pictures and the font, for the second screen (F-137, src/viewer.js), which draws with them.
      get assets() {
        return game.assets;
      },
      actions: game.actions,
      get online() {
        return game.online;
      },
      audio: { isMuted },
      // How many frames have been drawn in the ?still mode, for the screenshot test to wait on.
      get frames() {
        return stillFrame;
      },
      // Go aboard what the ship is docked at, as F does. For tests.
      board: () => tryBoard(game.state, game.view.playerId),
      advance(seconds) {
        for (let i = 0; i < seconds / STEP; i++) step(game.state, {}, STEP);
      },
    };
    requestAnimationFrame((now) => {
      last = still ? 0 : now;
      frame(now);
    });
  })
  .catch((err) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#bfc2cd';
    ctx.font = '16px system-ui, sans-serif';
    ctx.fillText('Critical ST8 could not load: ' + err.message, 16, 32);
    console.error(err);
  });
