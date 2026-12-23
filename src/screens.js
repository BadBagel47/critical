// What the player is looking at and working with. There is always exactly one mode, worked out by modeOf().
// Each mode is one entry in SCREENS that says how it is drawn, what the keys and the mouse do in it, and how
// a gamepad is read. A new mode is one more entry there, plus the rule in modeOf() for when it applies.
import { VIEW_W, VIEW_H, ZOOM, COL } from './config.js';
import { toast } from './events.js';
import { toggleMute, soundWaiting } from './audio.js';
import { createMenu, openPage, drawMenu, menuButtons, menuRows } from './menu.js';
import { POSTS, playerById, holderOf } from './sim/players.js';
import { findDock } from './sim/things.js';
import { isTrading } from './sim/stations.js';
import { turretMount } from './sim/weapons.js';
import { CREW, enemies } from './sim/sides.js';
import { createEffects, drawFlash } from './render/effects.js';
import { drawSpace, drawStars } from './render/space.js';
import { drawHud, drawOverlay, drawHelp, drawFoot, tabRects, statusKeepOut } from './render/hud.js';
import { drawComms, commsRect, toggleComms, COMMS_KEY } from './render/comms.js';
import { setKeepOut, setTouchPlaces } from './render/zones.js';
import { nextCourse } from './render/instruments.js';
import { drawRadar, radarPlace, radarPoint } from './render/radar.js';
import { drawBoarding, insideOrigin, deckBox } from './render/boarding.js';
import { drawBreakin, breakinAction, breakinButtons } from './render/breakin.js';
import { drawMap, mapPoint, chartClick, mapButtons } from './render/map.js';
import { drawStarMap, starClick, starButtons } from './render/stars.js';
import { drawShop, shopClick, shopButtons, shopScroll, createShopView } from './render/shop.js';
import { drawMainframe, mainframeClick, mainframeButtons } from './render/mainframe.js';
import { drawStoryLog, drawStoryCard } from './render/story.js';
import { drawJobs, jobRows } from './render/jobs.js';
import { atMainframe } from './sim/mainframe.js';
import {
  drawEngineer,
  engineerClick,
  engineerSystemAt,
  engineerButtons,
  SYSTEM_KEYS,
  hackTarget,
  hackBox,
} from './render/engineer.js';
import { drawActions, actionButtons } from './render/actions.js';
import { drawTouch } from './render/touch.js';
import { drawScan, myScanTurn, scanButtons, scanRect } from './render/scan.js';
import { pursesLine } from './sim/purses.js';

// What is kept about the screen. None of it is part of the game: two players look at the same game differently.
//   panel  what the player has opened on top of their place in the game: 'map', 'stars', 'stores', 'lock',
//          'shop', 'mainframe', 'menu' or null
//   starPick  the system the player has picked on the star map, or null for the one the ship is in
//   mfArm  whether the player has clicked once to take a trading station from its mainframe, and must click again
//   menu   which page of the menu is open and which row is picked, see menu.js
export function createView(input) {
  return {
    started: false,
    playerId: 0,
    panel: null,
    starPick: null,
    // What the shop, the stores and the shipyard show, see render/shop.js.
    shop: createShopView(),
    mfArm: false,
    menu: createMenu(),
    help: false,
    // The story's log (K), and how many of the story's steps the player has seen the card of (render/story.js).
    log: false,
    storySeen: null,
    storyButtons: [],
    // A choice in the story made on the card, sent with the next input (B-336).
    storyPick: null,
    wonSeen: false,
    engRow: 0,
    // The Engineer's own screen is folded away from the start, so that they see space like the others.
    engOpen: false,
    // The place the Captain has set a course for, see render/instruments.js.
    course: null,
    // Light in space: lights that fall on hulls, and shadows on stations and wrecks.
    lights: true,
    padAim: 0,
    cam: { x: 0, y: 0 },
    mouse: input.mouse,
    toasts: [],
    fx: createEffects(),
  };
}

// The one mode the player is in right now. A panel only counts while the game still has a use for it.
export function modeOf(game) {
  const { state, view } = game;
  if (!view.started) return 'title';
  if (view.panel === 'menu') return 'menu';
  const me = playerById(state, view.playerId);
  const docked = findDock(state, state.ship.docked);
  if (me.inside !== null) {
    if (view.panel === 'shop' && isTrading(docked)) return 'shop';
    if (view.panel === 'jobs' && isTrading(docked)) return 'jobs';
    const at = mainframeAt(game);
    return view.panel === 'mainframe' && at ? 'mainframe' : 'away';
  }
  if (view.panel === 'lock' && docked && docked.breakin && docked.lock !== 'open') return 'lock';
  if (view.panel === 'map') return 'map';
  if (view.panel === 'stars') return 'stars';
  if (view.panel === 'stores') return 'stores';
  if (view.panel === 'radar' && me.post === 'captain' && radarPlace(state)) return 'radar';
  // On board the ship: the post the player holds, or 'crew' when they hold none.
  return me.post || 'crew';
}
// The station the player is in and their boarder, while they stand at its mainframe. Otherwise null.
export function mainframeAt(game) {
  const { state, view } = game;
  const me = playerById(state, view.playerId);
  const st = me && findDock(state, me.inside);
  const it = st && st.kind === 'station' ? st.interior : null;
  const av = it && it.avatars.find((a) => a.player === me.id);
  return av && atMainframe(it, av) ? { st, av } : null;
}
// Work out the mode and forget a panel that no longer applies.
export function settle(game) {
  setTouchPlaces(!!(game.keys && game.keys.touch));
  const mode = modeOf(game);
  if (game.view.panel !== mode) game.view.panel = null;
  if (mode !== 'mainframe') game.view.mfArm = false;
  return mode;
}

// ---------- what the keys and the mouse do in each mode ----------
const axis = (keys, plus, minus) => (keys.down(...plus) ? 1 : 0) - (keys.down(...minus) ? 1 : 0);
// The sticks on a touch screen (touch.js, F-090), or none.
const NO_STICKS = { lx: 0, ly: 0, rx: 0, ry: 0, left: null, right: null, fire: false };
const sticksOf = (keys) => keys.sticks || NO_STICKS;
const stickAim = (view, pad) => {
  if (Math.hypot(pad.rx, pad.ry) > 0.35) view.padAim = Math.atan2(pad.rx, -pad.ry);
  return { x: Math.sin(view.padAim), y: -Math.cos(view.padAim) };
};

// Shared by every mode on board the ship: F uses what the ship is docked at, and the post keys change post.
function onBoard(game, out) {
  const { keys, state, me } = game;
  if (keys.hit('KeyE') && state.ship.docked) out.board = true;
  const at = POSTS.indexOf(me.post);
  if (keys.hit('Digit1')) out.take = 'captain';
  if (keys.hit('Digit2')) out.take = 'gunner';
  if (keys.hit('Digit3')) out.take = 'engineer';
  if (keys.hit('Tab')) out.take = POSTS[(at + 1) % POSTS.length];
  if (keys.hit('PadPrevPost')) out.take = POSTS[(at + POSTS.length - 1) % POSTS.length];
  // On a touch screen a tap on a post tab takes that post (F-090).
  if (keys.touch && keys.mouse.clicked) {
    const m = keys.mouse;
    const tab = tabRects(state, game.view, game.assets.font).find(
      (t) => m.x >= t.x && m.x < t.x + t.w && m.y >= t.y - 4 && m.y < t.y + t.h + 4,
    );
    if (tab && !tab.mine) out.take = tab.post;
  }
  // K: the ship's computer on or off on this post, where it may run it (R-1257).
  if (keys.hit('KeyK')) out.auto = true;
  // A Warden scan with goods to hide, and this player's turn: F and G turn the first dial, V and B the second, and
  // the Engineer's arrow keys do as well (R-1262).
  if (myScanTurn(game)) {
    const eng = me.post === 'engineer';
    out.scan = {
      a: axis(keys, eng ? ['KeyG', 'ArrowRight'] : ['KeyG'], eng ? ['KeyF', 'ArrowLeft'] : ['KeyF']),
      b: axis(keys, eng ? ['KeyB', 'ArrowUp'] : ['KeyB'], eng ? ['KeyV', 'ArrowDown'] : ['KeyV']),
    };
  }
}

function captainInput(game, out) {
  const { keys, state } = game;
  onBoard(game, out);
  // The course is the Captain's own instrument. It changes nothing in the game, so it lives in the view.
  const course = keys.hit('KeyC');
  if (course) game.view.course = nextCourse(game.state, game.view);
  out.captain = {
    // On a touch screen the left stick: up and down the throttle, as W and S, and the sides turn (P3).
    throttle: axis(keys, ['KeyW', 'ArrowUp'], ['KeyS', 'ArrowDown']) + keys.pad.rt - keys.pad.lt - sticksOf(keys).ly,
    turn: axis(keys, ['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) + keys.pad.lx + sticksOf(keys).lx,
    stop: keys.hit('KeyX'),
    dock: keys.hit('KeyQ'),
    boost: keys.down('ShiftLeft', 'ShiftRight'),
    surge: keys.hit('KeyZ'),
    mark: keys.hit('KeyT'),
    // A right click marks the ship under the pointer (F-297).
    markAt: keys.mouse.rightClicked ? pointer(game) : null,
  };
  // The ship's computer follows the course when it flies the ship (R-827), so the game is told it too.
  if (course) out.captain.course = game.view.course === undefined ? null : game.view.course;
  // No one on the Gunner's post: the Captain aims with the mouse and fires with a click or Space, and the wheel
  // changes the weapon (R-1256, F-291). The keys stay the Captain's own.
  if (!holderOf(state, 'gunner')) out.gunner = captainGuns(game);
}

// Where the pointer is, in space.
const pointer = (game) => ({
  x: game.view.cam.x + (game.keys.mouse.x - VIEW_W / 2) / ZOOM,
  y: game.view.cam.y + (game.keys.mouse.y - VIEW_H / 2) / ZOOM,
});

function captainGuns(game) {
  const { keys, view, state } = game;
  const m = keys.mouse;
  const st = sticksOf(keys);
  // On a touch screen the right stick aims the guns and fires them, while the left one flies the ship.
  if (st.right !== null) {
    const dir = stickAim(view, st);
    const mount = turretMount(state.ship);
    return { aim: { x: mount.x + dir.x * 220, y: mount.y + dir.y * 220 }, fire: st.fire, weapon: null };
  }
  return {
    aim: { x: view.cam.x + (m.x - VIEW_W / 2) / ZOOM, y: view.cam.y + (m.y - VIEW_H / 2) / ZOOM },
    fire: pulled(game) || keys.down('Space'),
    weapon: m.wheel > 0 ? 1 : m.wheel < 0 ? -1 : null,
  };
}

function gunnerInput(game, out) {
  const { keys, state, view } = game;
  const m = keys.mouse;
  onBoard(game, out);
  let aim = { x: view.cam.x + (m.x - VIEW_W / 2) / ZOOM, y: view.cam.y + (m.y - VIEW_H / 2) / ZOOM };
  const st = sticksOf(keys);
  if (keys.pad.used || st.right !== null) {
    // With a gamepad, or the right stick on a touch screen, the stick points the turret.
    const dir = stickAim(view, st.right !== null ? st : keys.pad);
    const mount = turretMount(state.ship);
    aim = { x: mount.x + dir.x * 220, y: mount.y + dir.y * 220 };
  }
  // On a touch screen with a target tapped (P6, the third way): the turret follows it and fires while it is there.
  const locked = touchLocked(game);
  if (locked) aim = { x: locked.x, y: locked.y };
  out.gunner = {
    aim,
    fire: pulled(game) || keys.down('Space') || keys.pad.rt > 0.5 || st.fire || !!locked,
    // Q goes round the weapons, and the wheel goes either way (R-1239).
    weapon:
      keys.hit('KeyQ') || keys.mouse.wheel > 0 ? 1 : keys.hit('PadPrevWeapon') || keys.mouse.wheel < 0 ? -1 : null,
    surge: keys.hit('KeyZ'),
    // T marks the enemy nearest the aim, a right click the one under the pointer (F-297).
    mark: keys.hit('KeyT') ? aim : keys.mouse.rightClicked ? pointer(game) : null,
    // X switches the shield on and off (R-1129), and R sends the Darts out and calls them home (R-1187).
    shield: keys.hit('KeyX'),
    darts: keys.hit('KeyR'),
  };
}

// The target the Gunner tapped on a touch screen, while it is there and an enemy. A tap where there is none lets go.
function touchLocked(game) {
  const { keys, state, view } = game;
  const touch = keys.touchLayer;
  if (touch && touch.lockAt) {
    const at = touch.lockAt;
    touch.lockAt = null;
    const p = { x: view.cam.x + (at.x - VIEW_W / 2) / ZOOM, y: view.cam.y + (at.y - VIEW_H / 2) / ZOOM };
    let best = null;
    let bestD = 60;
    for (const v of state.vessels) {
      const d = Math.hypot(v.x - p.x, v.y - p.y);
      if (d < bestD && enemies(state, CREW, v.side)) {
        best = v;
        bestD = d;
      }
    }
    view.touchLock = best ? best.id : null;
  }
  if (view.touchLock === undefined || view.touchLock === null) return null;
  const v = state.vessels.find((x) => x.id === view.touchLock);
  if (!v || v.hp <= 0) view.touchLock = null;
  return view.touchLock === null ? null : v;
}

const quickTool = (keys) => (keys.hit('KeyQ') ? { type: 'pulse' } : keys.hit('KeyB') ? { type: 'buoy' } : null);

function engineerInput(game, out) {
  const { keys, state, view } = game;
  const rows = SYSTEM_KEYS.length;
  onBoard(game, out);
  // While the Engineer hides goods from a scan, the arrow keys and B work the dials instead (R-1262).
  const dials = myScanTurn(game);
  const cmd = { power: [], repair: null, tool: dials ? null : quickTool(keys), surge: null };
  // The keys follow how the systems are laid out. On the panel they are in a column: up and down pick one,
  // left and right set its power. In the strip beside the view of space they are in a row, so there left and
  // right pick one, and up and down raise and lower its power.
  const [before, after, more, less] = view.engOpen
    ? [
        ['ArrowUp', 'KeyW'],
        ['ArrowDown', 'KeyS'],
        ['ArrowRight', 'KeyD'],
        ['ArrowLeft', 'KeyA'],
      ]
    : [
        ['ArrowLeft', 'KeyA'],
        ['ArrowRight', 'KeyD'],
        ['ArrowUp', 'KeyW'],
        ['ArrowDown', 'KeyS'],
      ];
  const free = (codes) => (dials ? codes.filter((c) => !c.startsWith('Arrow')) : codes);
  if (keys.hit(...free(before))) view.engRow = (view.engRow + rows - 1) % rows;
  if (keys.hit(...free(after))) view.engRow = (view.engRow + 1) % rows;
  if (keys.hit(...free(more))) cmd.power.push({ sys: SYSTEM_KEYS[view.engRow], delta: 1 });
  if (keys.hit(...free(less))) cmd.power.push({ sys: SYSTEM_KEYS[view.engRow], delta: -1 });
  // While a station's code lock is being worked on, Space or a click on it stops the needle of the hack.
  const m = keys.mouse;
  const box = hackBox(view.engOpen);
  const onHack = m.clicked && m.x >= box.x && m.x < box.x + box.w && m.y >= box.y && m.y < box.y + box.h;
  if (hackTarget(state) && (keys.hit('Space') || onHack)) cmd.ring = true;
  // Z builds up an overcharge for the system that is picked.
  if (keys.hit('KeyZ')) cmd.surge = SYSTEM_KEYS[view.engRow];
  // R switches the refinery off and on, so that ore can be kept to be sold (EN4).
  if (keys.hit('KeyR')) cmd.refinery = true;
  // The mouse wheel: up gives more power, down less, to the system the pointer is on on the panel, or in the strip
  // beside the view of space to the one that is picked (F-285).
  if (keys.mouse.wheel) {
    const sys = view.engOpen ? engineerSystemAt(keys.mouse.x, keys.mouse.y) : SYSTEM_KEYS[view.engRow];
    if (sys) cmd.power.push({ sys, delta: keys.mouse.wheel < 0 ? 1 : -1 });
  }
  if (keys.mouse.clicked && view.engOpen) {
    const click = engineerClick(state, keys.mouse.x, keys.mouse.y, keys.mouse.shift);
    if (click && click.power) cmd.power.push(...click.power);
    if (click && click.repair) cmd.repair = click.repair;
  }
  out.engineer = cmd;
}

// Looking at the boarding radar: the ship keeps running as set, and a click marks a spot for the boarders.
function radarInput(game, out) {
  const { keys, state } = game;
  const m = keys.mouse;
  onBoard(game, out);
  const at = m.clicked ? radarPoint(state, m.x, m.y) : null;
  if (at) out.captain = { pin: at };
}

// Looking at the map: the posts keep running as set. The Engineer uses the tools, the Captain starts a jump.
function mapInput(game, out) {
  const { keys, state, view, me } = game;
  const m = keys.mouse;
  onBoard(game, out);
  if (me.post === 'engineer') {
    const at = m.clicked ? mapPoint(state, m.x, m.y) : null;
    const tool = at ? { type: 'probe', x: at.x, y: at.y } : quickTool(keys);
    if (tool) out.engineer = { power: [], repair: null, tool };
  }
  const to = m.clicked ? chartClick(state, m.x, m.y) : null;
  if (to === null) return;
  if (me.post === 'captain') out.captain = { jump: to };
  else toast(view, state, 'ONLY THE CAPTAIN CAN START A JUMP', COL.ochre[2], 3);
}

// On the star map: a click picks a system. For a system next to this one, the Captain starts the jump by
// picking where to arrive, and the Engineer sends a probe.
function starsInput(game, out) {
  const { keys, state, view, me } = game;
  const m = keys.mouse;
  onBoard(game, out);
  const row = m.clicked ? starClick(state, view, m.x, m.y) : null;
  if (!row) return;
  if (row.star !== null) view.starPick = row.star;
  else if (row.probe !== null) {
    if (me.post === 'engineer') out.engineer = { power: [], repair: null, tool: { type: 'probe', system: row.probe } };
    else toast(view, state, 'ONLY THE ENGINEER SENDS PROBES', COL.ochre[2], 3);
  } else if (row.jump !== null) {
    if (me.post === 'captain') out.captain = { jump: row.jump, arriveAt: row.at };
    else toast(view, state, 'ONLY THE CAPTAIN CAN START A JUMP', COL.ochre[2], 3);
  }
}

// At the break-in panel: clicks work the lock. E steps away from it.
function lockInput(game, out) {
  const { keys, state, view } = game;
  const m = keys.mouse;
  if (keys.hit('KeyE')) {
    view.panel = null;
    return;
  }
  const target = findDock(state, state.ship.docked);
  const order = breakinAction(target, m.x, m.y, m.clicked, m.rightClicked, keys.hit('Space'));
  if (order) out.hack = [order];
}

// At a station desk: clicks buy things. E steps away from it.
function shopInput(game, out) {
  const { keys, state, view } = game;
  if (keys.hit('KeyE')) {
    view.panel = null;
    return;
  }
  workShop(game, findDock(state, state.ship.docked), out);
}
// The shop, the stores and the shipyard are worked with clicks, the wheel and the arrow keys.
function workShop(game, st, out) {
  const { keys, state, view } = game;
  const by = keys.mouse.wheel + (keys.hit('ArrowDown') ? 1 : 0) - (keys.hit('ArrowUp') ? 1 : 0);
  if (by) shopScroll(state, view.shop, view.playerId, by);
  if (!keys.mouse.clicked) return;
  const hit = shopClick(state, st, view.shop, keys.mouse.x, keys.mouse.y, view.playerId);
  if (hit && hit.set) Object.assign(view.shop, hit.set);
  if (hit && hit.order) out.shop = [hit.order];
}
// At the table in the bar (D-073): a click or a number takes a job. E or Escape steps away from it.
function jobsInput(game, out) {
  const { keys, state, view } = game;
  if (keys.hit('KeyE') || keys.hit('Escape')) {
    view.panel = null;
    return;
  }
  const st = findDock(state, state.ship.docked);
  const rows = jobRows(state, st);
  let pick = rows.findIndex((r, k) => keys.hit('Digit' + (k + 1)));
  if (pick < 0 && keys.mouse.clicked) {
    const m = keys.mouse;
    pick = rows.findIndex((r) => m.x >= r.x && m.x < r.x + r.w && m.y >= r.y && m.y < r.y + r.h);
  }
  if (pick >= 0) out.jobs = [{ take: rows[pick].job.id }];
}
// The stores, opened with I anywhere on board (R-1171). What is there is seen, but nothing is bought here.
// E leaves it like any panel (R-1239), which is also what CLOSE on a touch screen and B on a pad send (B-337).
function storesInput(game, out) {
  if (game.keys.hit('KeyE')) {
    game.view.panel = null;
    return;
  }
  onBoard(game, out);
  workShop(game, null, out);
}

// At a station's mainframe: clicks give orders. E steps away from it.
function mainframeInput(game, out) {
  const { keys, state, view } = game;
  if (keys.hit('KeyE')) {
    view.panel = null;
    return;
  }
  if (!keys.mouse.clicked) return;
  const at = mainframeAt(game);
  const hit = at && mainframeClick(state, at.st, at.av, view.mfArm, keys.mouse.x, keys.mouse.y);
  if (!hit) return;
  if (hit.arm) view.mfArm = true;
  else {
    view.mfArm = false;
    out.mainframe = [hit.order];
  }
}

// Away from the ship, inside a wreck or a station.
const MOUSE_IDLE_MS = 1200;
function awayInput(game, out) {
  const { keys, state, view, me } = game;
  const m = keys.mouse;
  const place = findDock(state, me.inside);
  const av = place && place.interior.avatars.find((a) => a.player === me.id);
  // The pointer is on the screen. Where that is inside the place depends on where the camera is.
  const origin = place ? insideOrigin(place.interior, av) : { x: 0, y: 0 };
  let aim = { x: m.x - origin.x, y: m.y - origin.y };
  let lob = aim;
  const st = sticksOf(keys);
  const mx = axis(keys, ['KeyD', 'ArrowRight'], ['KeyA', 'ArrowLeft']) + keys.pad.lx + st.lx;
  const my = axis(keys, ['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']) + keys.pad.ly + st.ly;
  // The mouse has lain still a while: the boarder looks the way they walk, and keeps looking that way when they
  // stop, instead of turning toward a pointer that the moving view carries along (B-298).
  const idle = !m.movedAt || performance.now() - m.movedAt > MOUSE_IDLE_MS;
  if (idle && av && !keys.pad.used && !m.down) {
    aim = mx || my ? { x: av.x + mx * 60, y: av.y + my * 60 } : null;
    if (aim) lob = { x: av.x + mx * 95, y: av.y + my * 95 };
  }
  if (keys.pad.used || st.right !== null) {
    // With a gamepad, or the right stick on a touch screen (P5), the stick aims, from where the boarder stands.
    const dir = stickAim(view, st.right !== null ? st : keys.pad);
    if (av) {
      aim = { x: av.x + dir.x * 60, y: av.y + dir.y * 60 };
      lob = { x: av.x + dir.x * 95, y: av.y + dir.y * 95 };
    }
  }
  out.away = {
    mx,
    my,
    aim,
    fire: pulled(game) || keys.down('Space') || keys.pad.rt > 0.5 || st.fire,
    grenade: keys.hit('KeyG') || m.rightClicked ? lob : null,
    flare: keys.hit('KeyQ') ? lob : null,
    // R or the mouse wheel changes between the rifle and the tranq gun (F-285).
    swap: keys.hit('KeyR') || m.wheel !== 0,
    lampPressed: keys.hit('KeyF'),
    use: keys.down('KeyE'),
    usePressed: keys.hit('KeyE'),
    charge: keys.hit('KeyC'),
    deploy: keys.hit('KeyT'),
    // Shift runs while nothing is carried (F-292), and X puts down all that is carried (F-293).
    sprint: keys.down('ShiftLeft', 'ShiftRight'),
    drop: keys.hit('KeyX'),
  };
}

// ---------- how each mode is drawn ----------
// What a player on board the ship sees: the Engineer's own screen, or space with the HUD.
function drawOnBoard(game) {
  const { ctx, state, view, assets } = game;
  if (game.me.post === 'engineer' && view.engOpen) {
    drawEngineer(ctx, state, view, assets);
    drawScan(ctx, assets.font, game);
    return;
  }
  const dock = drawSpace(ctx, state, view, assets);
  drawHud(ctx, state, view, assets, dock);
  drawScan(ctx, assets.font, game);
}
function drawTitleScreen(game, t) {
  drawStars(game.ctx, { x: t * 12, y: -t * 20 });
  drawMenu(game, t);
  // Browsers let a page make a sound only after a key press or click (B-281). Until then the title says so.
  // Below the line under the rows, however many rows there are.
  const rows = menuRows(game);
  const y = rows.length ? rows[rows.length - 1].y + 44 : 282;
  if (soundWaiting() && Math.floor(t * 1.5) % 2 === 0)
    game.assets.font.draw(game.ctx, 'PRESS ANY KEY FOR SOUND', VIEW_W / 2, y, COL.ochre[2], { align: 'c' });
}
// The game menu lies on top of wherever the player is. The game goes on behind it.
function drawGameMenu(game, t) {
  if (game.me.inside !== null) drawAway(game);
  else drawOnBoard(game);
  drawMenu(game, t);
}
const drawAway = (game) => drawBoarding(game.ctx, game.state, game.view, game.assets);
function drawLock(game) {
  drawOnBoard(game);
  if (game.state.over) return;
  drawBreakin(game.ctx, game.assets.font, findDock(game.state, game.state.ship.docked), game.keys.mouse);
}
function drawShopScreen(game) {
  const { ctx, state, view, assets, keys } = game;
  drawAway(game);
  if (!state.over)
    drawShop(ctx, assets.font, state, findDock(state, state.ship.docked), view.shop, keys.mouse, view.playerId);
}

function drawJobsScreen(game) {
  const { ctx, state, assets, keys } = game;
  drawAway(game);
  if (!state.over) drawJobs(ctx, assets.font, state, findDock(state, state.ship.docked), keys.mouse);
}

function drawMainframeScreen(game) {
  const { ctx, state, view, assets, keys } = game;
  drawAway(game);
  const at = mainframeAt(game);
  if (!state.over && at) drawMainframe(ctx, assets.font, state, at.st, at.av, view.mfArm, keys.mouse);
}

const docked = (game) => findDock(game.state, game.state.ship.docked);

// pad: which gamepad layout applies (see input.js). cursor: the left stick moves a pointer.
// foot: the row at the bottom of a panel, a map or the menu where the latest message goes, clear of the button that
// closes it, as { x, w }.
// buttons: what can be clicked, as a list of { name, x, y, w, h }, for the modes that are worked with clicks.
const FOOT = { x: 16, w: 536 };
// On the maps it ends before the name of the other map.
const FOOT_MAP = { x: 12, w: 476 };
export const SCREENS = {
  title: { pad: 'menu', draw: drawTitleScreen, buttons: menuButtons },
  menu: { pad: 'menu', draw: drawGameMenu, foot: FOOT, buttons: menuButtons },
  captain: { pad: 'captain', input: captainInput, draw: drawOnBoard },
  gunner: { pad: 'gunner', input: gunnerInput, draw: drawOnBoard },
  engineer: {
    pad: 'engineer',
    cursor: true,
    input: engineerInput,
    draw: drawOnBoard,
    // On the Engineer's own screen, between the bars and the panel with the power.
    foot: { x: 148, w: 288 },
    buttons: (game) => [
      ...(game.view.engOpen ? engineerButtons(game.state) : []),
      ...(hackTarget(game.state) ? [hackBox(game.view.engOpen)] : []),
    ],
  },
  crew: { pad: 'captain', input: onBoard, draw: drawOnBoard },
  radar: {
    pad: 'radar',
    cursor: true,
    input: radarInput,
    draw: (game) => drawRadar(game.ctx, game.state, game.view, game.assets),
    foot: FOOT_MAP,
  },
  map: {
    pad: 'map',
    cursor: true,
    input: mapInput,
    draw: (game) => drawMap(game.ctx, game.state, game.view, game.assets),
    foot: FOOT_MAP,
    buttons: (game) => mapButtons(game.state),
  },
  stars: {
    pad: 'map',
    cursor: true,
    input: starsInput,
    draw: (game) => drawStarMap(game.ctx, game.state, game.view, game.assets),
    foot: FOOT_MAP,
    buttons: (game) => starButtons(game.state, game.view),
  },
  stores: {
    pad: 'panel',
    cursor: true,
    input: storesInput,
    draw: (game) => {
      drawOnBoard(game);
      game.view.shop.mode = 'stores';
      drawShop(game.ctx, game.assets.font, game.state, null, game.view.shop, game.keys.mouse, game.view.playerId);
    },
    foot: FOOT,
    buttons: (game) => shopButtons(game.state, null, game.view.shop, game.view.playerId),
  },
  lock: {
    pad: 'panel',
    cursor: true,
    input: lockInput,
    draw: drawLock,
    foot: FOOT,
    buttons: (game) => breakinButtons(docked(game)),
  },
  shop: {
    pad: 'panel',
    cursor: true,
    input: shopInput,
    draw: drawShopScreen,
    foot: FOOT,
    buttons: (game) => shopButtons(game.state, docked(game), game.view.shop, game.view.playerId),
  },
  jobs: {
    pad: 'panel',
    cursor: true,
    input: jobsInput,
    draw: drawJobsScreen,
    foot: FOOT,
    buttons: (game) => {
      const st = docked(game);
      return st ? jobRows(game.state, st).map(({ name, x, y, w, h }) => ({ name, x, y, w, h })) : [];
    },
  },
  mainframe: {
    pad: 'panel',
    cursor: true,
    input: mainframeInput,
    draw: drawMainframeScreen,
    foot: FOOT,
    buttons: (game) => {
      const at = mainframeAt(game);
      return at ? mainframeButtons(game.state, at.st, at.av, game.view.mfArm) : [];
    },
  },
  away: { pad: 'away', input: awayInput, draw: drawAway },
};
// Whether the screen draws a sight of its own where the pointer is: the Gunner's, a boarder's, and the
// Engineer's over the map. The pointer of the system is hidden then, so that there are not two of them.
export function drawsPointer(game, mode) {
  const { state, view, keys } = game;
  if (!view.started || state.paused || state.over || view.help) return false;
  const me = playerById(state, view.playerId);
  if (mode === 'gunner' || mode === 'radar') return true;
  if (mode === 'map') return me.post === 'engineer' && !!mapPoint(state, keys.mouse.x, keys.mouse.y);
  if (mode !== 'away') return false;
  const place = findDock(state, me.inside);
  return !!place && !place.interior.trade;
}

// What can be clicked right now, by name: what the screen itself offers, and what there is to do here.
export function buttonsOf(game) {
  const mode = settle(game);
  const screen = SCREENS[mode];
  game.me = game.view.started ? playerById(game.state, game.view.playerId) : null;
  return [
    ...(screen.buttons ? screen.buttons(game) : []),
    ...actionButtons(game, mode),
    ...scanButtons(game).map(({ name, x, y, w, h }) => ({ name, x, y, w, h })),
    ...overButtons(game, mode),
  ];
}

// The mouse button, or a finger, holds the trigger: only a press that began on the game itself, not one that a menu,
// a card or a button took, and not while the pointer rests on a button (B-314).
const pulled = (game) => game.keys.mouse.down && !game.keys.mouse.taken && !game.overAction;

// Something lies over the game and takes the clicks: the story's card or log, the help, the pause, a lost game or
// the card of a won one (R-1293, B-313). The buttons under it are not pressed, and a press that began on it is
// not a shot (B-314).
export function covered(game) {
  const { state, view } = game;
  if (!view.started) return false;
  return !!(
    state.paused ||
    state.over ||
    view.help ||
    view.log ||
    storyCard(game) !== null ||
    (state.won && !view.wonSeen)
  );
}

// Where the comms panel is (D-321): on the posts while looking at space, and while boarding. Not on the Engineer's own
// screen, the maps and the panels, which use the whole screen.
export const commsShown = (game, mode) =>
  game.view.started && PLAYING.has(mode) && !(mode === 'engineer' && game.view.engOpen);

// Modes where a press of the mouse is meant for the game, to shoot or to aim. Anywhere else it works a panel.
const PLAYING = new Set([...POSTS, 'crew', 'away']);
// Once a frame, after the screens have had the input and before the game takes it: a press that began on a menu,
// a card or a button, or on a panel, is kept from the game for as long as it is held (B-314). `fresh` says the
// button went down this frame.
export function claimPresses(game, mode, fresh) {
  const { keys } = game;
  if (fresh && (game.overCard || game.overAction || !PLAYING.has(mode))) keys.mouse.taken = true;
  if (game.overCard || !PLAYING.has(mode)) keys.take('Space', 'Enter', 'NumpadEnter');
}

// What this player asks the game for in one step. See crewCommands in sim/players.js.
export function playerInput(game) {
  const { keys, state } = game;
  const out = {};
  const mode = settle(game);
  // In the menu the keys work the menu, and the player's post keeps running as it was set.
  if (mode === 'menu') return out;
  // Escape closes the table in the bar, and does not pause as well (B-350).
  if (keys.hit('KeyP') || (keys.hit('Escape') && mode !== 'jobs')) out.pause = true;
  // A click or a tap on the pause goes on, the same as P (B-313).
  else if (state.paused && !state.over && keys.mouse.clicked) out.pause = true;
  if (state.paused || state.over) return out;
  // A choice in the story goes into the steps like anything else the player does, so that it is the same for the
  // whole crew online (B-336).
  if (game.view.storyPick === 0 || game.view.storyPick === 1) out.story = game.view.storyPick;
  game.view.storyPick = null;
  game.me = playerById(state, game.view.playerId);
  const screen = SCREENS[mode];
  if (screen.input) screen.input(game, out);
  return out;
}

// The story (D-052): the card of a step the player has not seen yet, or of a choice to make, and the log on L. While
// a card is open, the keys that close it or choose are kept from the posts.
const storyCard = (game) => {
  const { state, view } = game;
  const q = state.story;
  if (!q) return null;
  if (view.storySeen === null) view.storySeen = q.done.length;
  if (view.storySeen < q.done.length) return q.done[view.storySeen];
  return q.choosing ? q.at : null;
};
function storyKeys(game) {
  const { keys, state, view } = game;
  if (state.story && view.storySeen === null) {
    view.storySeen = state.story.done.length;
    if (state.story.at === 0)
      toast(view, state, 'SOMEONE IS WAITING FOR YOU AT THE SANCTUARY  ·  L  LOG', COL.captain, 6);
  }
  // The log has the side missions too, so it opens also in a game without a story (a test game).
  if (keys.hit('KeyL')) view.log = !view.log;
  // What lies over the game takes the clicks, so that none of them shoots or presses a button under it. A click
  // closes the log and goes on from a card, the same as its key (R-1293). A tap is a click.
  const clicked = keys.mouse.clicked;
  if (view.log || storyCard(game) !== null) keys.mouse.clicked = false;
  if (view.log) {
    if (clicked) view.log = false;
    return;
  }
  const card = storyCard(game);
  if (card === null) return;
  const q = state.story;
  if (q.choosing && card === q.at) {
    const click =
      clicked &&
      view.storyButtons.find(
        (b) => keys.mouse.x >= b.x && keys.mouse.x < b.x + b.w && keys.mouse.y >= b.y && keys.mouse.y < b.y + b.h,
      );
    const k = keys.hit('Digit1') ? 0 : keys.hit('Digit2') ? 1 : click ? Number(click.name.slice(6)) : null;
    keys.pressed.delete('Digit1');
    keys.pressed.delete('Digit2');
    if (k !== null) view.storyPick = k;
    return;
  }
  if (keys.hit('Enter', 'NumpadEnter', 'Space') || clicked) {
    view.storySeen++;
    for (const c of ['Enter', 'NumpadEnter', 'Space']) keys.pressed.delete(c);
  }
}
// Where a tap lands on what lies over the game, so that the touch layer takes it as a tap and not as a stick: the
// whole box of the log or of a card, the options of a choice, and the whole screen of a won game (R-1293).
const OVER = { x: 48, y: 22, w: VIEW_W - 96, h: VIEW_H - 44 };
function overButtons(game, mode) {
  const { state, view } = game;
  if (!view.started || state.over || mode === 'title' || mode === 'menu') return [];
  if (view.log) return [{ name: 'story.close', ...OVER }];
  const card = storyCard(game);
  if (card !== null) {
    const choosing = state.story.choosing && card === state.story.at;
    return choosing
      ? view.storyButtons.map(({ name, x, y, w, h }) => ({ name, x, y, w, h }))
      : [{ name: 'story.go', ...OVER }];
  }
  if (state.won && !view.wonSeen) return [{ name: 'won', x: 0, y: 0, w: VIEW_W, h: VIEW_H }];
  // A tap on the comms panel folds or opens it, and is not taken as a stick.
  const r = commsShown(game, mode) ? commsRect(view, state.time) : null;
  return r ? [{ name: 'comms', ...r }] : [];
}
function drawStory(game) {
  const { ctx, state, view, keys } = game;
  const font = game.assets.font;
  view.storyButtons = [];
  if (view.log) return drawStoryLog(ctx, font, state, view);
  if (!state.story) return;
  const card = storyCard(game);
  if (card !== null) view.storyButtons = drawStoryCard(ctx, font, state, card, keys.mouse);
}

// How long a view sent to the second screen stays there, and which of its views a mode sends (F-137).
export const SENT_MS = 20000;
export function sentView(game, mode) {
  if (mode === 'engineer') return game.view.engOpen ? 'engineer' : 'space';
  if (mode === 'map' || mode === 'stars' || mode === 'radar') return mode;
  if (mode === 'away' || mode === 'mainframe' || (game.me && game.me.inside !== null)) return 'boarding';
  return 'space';
}

// Keys that only change what is shown, and never reach the game.
export function viewKeys(game, mode) {
  const { keys, state, view } = game;
  if (keys.hit('KeyH')) view.help = !view.help;
  // A click closes the help as well (B-313). Once the ship is lost the help is not shown, and the click is the one
  // that goes on (B-358).
  if (view.help && keys.mouse.clicked && !state.over) {
    view.help = false;
    keys.mouse.clicked = false;
  }
  if (keys.hit('KeyN')) toast(view, state, toggleMute() ? 'SOUND OFF' : 'SOUND ON', COL.text, 2);
  if (mode === 'title' || mode === 'menu') return;
  // Story cards are not shown on a lost ship, and take no clicks there (B-358).
  if (!state.over) storyKeys(game);
  // The comms panel: U, or a click or a tap on it, folds and opens it (D-321, UI4). A click on it is not a shot.
  if (commsShown(game, mode) && !game.overCard) {
    const r = commsRect(view, state.time);
    const m = keys.mouse;
    const over = !!r && m.x >= r.x && m.x < r.x + r.w && m.y >= r.y && m.y < r.y + r.h;
    if (over) game.overAction = true;
    if (keys.hit(COMMS_KEY) || (over && m.clicked)) {
      toggleComms(view, state.time);
      if (over) m.clicked = false;
    }
  }
  if (keys.hit('KeyO')) {
    view.panel = 'menu';
    openPage(game, 'main');
    return;
  }
  if (state.won && !view.wonSeen && !state.over) {
    if (keys.hit('Enter', 'NumpadEnter') || keys.mouse.clicked) view.wonSeen = true;
    keys.mouse.clicked = false;
  }
  // Y sends what this player sees to the second screen for a while (F-137, VW2). Said only when one is open.
  if (keys.hit('KeyY')) {
    view.sent = { what: sentView(game, mode), playerId: view.playerId, by: view.playerId, until: Date.now() + SENT_MS };
    if (game.viewerOpen && game.viewerOpen()) toast(view, state, 'SENT TO THE SECOND SCREEN', COL.ion[2], 2);
  }
  // In a test game the number keys from 6 call in an attack on the own base, pirates and a raid, and 0 removes them, see sim/testing.js.
  if (state.test) {
    const calls = { Digit6: 'siege', Digit7: 'fighters', Digit8: 'gunboat', Digit9: 'raid', Digit0: 'clear' };
    for (const code of Object.keys(calls)) if (keys.hit(code)) game.actions.summon(calls[code]);
  }
  // V folds the Engineer's screen away and brings it back.
  const dials = myScanTurn(game);
  if (mode === 'engineer' && !dials && keys.hit('KeyV')) view.engOpen = !view.engOpen;
  // B opens the Captain's boarding radar, and closes it.
  if (mode === 'radar' && keys.hit('KeyB', 'KeyE', 'Escape')) {
    view.panel = null;
    // The key that closed it does nothing more this frame: E would board, Escape pause (B-350).
    for (const c of ['KeyB', 'KeyE', 'Escape']) keys.pressed.delete(c);
  } else if (mode === 'captain' && !dials && keys.hit('KeyB') && radarPlace(state)) view.panel = 'radar';
  const canOpenMap = mode === 'map' || mode === 'stars' || POSTS.includes(mode) || mode === 'crew';
  if (keys.hit('KeyM') && canOpenMap) view.panel = mode === 'map' ? null : 'map';
  // I opens the stores, and closes them (R-1171).
  if (keys.hit('KeyI') && (mode === 'stores' || canOpenMap)) {
    view.panel = mode === 'stores' ? null : 'stores';
    Object.assign(view.shop, { mode: 'stores', sel: null, scroll: 0 });
  }
  // J opens the star map, and closes it. It opens on the system the ship is in.
  if (keys.hit('KeyJ') && canOpenMap) {
    view.panel = mode === 'stars' ? null : 'stars';
    view.starPick = null;
  }
}

const fmtTime = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');

// A pointer for gamepad players on the screens that are worked with clicks.
function drawPointer(ctx, mouse) {
  const x = Math.round(mouse.x);
  const y = Math.round(mouse.y);
  ctx.fillStyle = COL.out;
  ctx.fillRect(x - 1, y - 5, 3, 11);
  ctx.fillRect(x - 5, y - 1, 11, 3);
  ctx.fillStyle = COL.white;
  ctx.fillRect(x, y - 4, 1, 9);
  ctx.fillRect(x - 4, y, 9, 1);
}

// Where the small plan lies while inside a place, with the name of the floor under it (inside-hud.js).
function planKeepOut(game) {
  const it = findDock(game.state, game.me.inside).interior;
  const av = it.avatars.find((a) => a.player === game.me.id);
  const w = deckBox(it, av || it.entry).w;
  return { x: VIEW_W - 16 - w, y: 40, w: w + 16, h: it.h + 24 };
}

// Draw the current mode, and on top of it what does not depend on the mode: messages, pause, help and the end.
export function drawScreen(game, mode, t) {
  const { ctx, state, view, keys } = game;
  const font = game.assets.font;
  const screen = SCREENS[mode];
  game.me = playerById(state, view.playerId);
  // What lies over the play area this frame, for the arrows at the edge and the names of the rooms (D-321).
  const comms = commsShown(game, mode) ? commsRect(view, state.time, font) : null;
  const status = !commsShown(game, mode)
    ? []
    : mode === 'away'
      ? [planKeepOut(game)]
      : statusKeepOut(state, font, game.me && game.me.post);
  const scan = scanRect(state);
  // The buttons lie over the play area as well (D-330).
  const buttons = (PLAYING.has(mode) ? actionButtons(game, mode) : []).map(({ x, y, w, h }) => ({ x, y, w, h }));
  if (keys.touch && keys.touchLayer && PLAYING.has(mode))
    for (const b of keys.touchLayer.layout.buttons)
      buttons.push({ x: b.x - b.r, y: b.y - b.r, w: b.r * 2, h: b.r * 2 + 11 });
  setKeepOut([...(comms ? [comms] : []), ...status, ...(scan ? [scan] : []), ...buttons]);
  screen.draw(game, t);
  if (mode === 'title') {
    if (view.help) drawHelp(ctx, font, 126);
    return;
  }
  // On the posts and while boarding, what happens goes to the comms panel at the left (D-321, UI3); on the panels and
  // the maps it is shown where it does not cover what is worked with, as before.
  if (comms || commsShown(game, mode)) {
    view.toasts = view.toasts.filter((x) => x.until > state.time);
    drawComms(ctx, font, view, state.time);
  } else drawFoot(ctx, font, view, state.time, screen.foot || FOOT);
  drawFlash(ctx, view.fx);
  if (mode === 'menu') return;
  if (state.over) {
    const what = game.loss ? game.loss.line : '';
    const lines = [`KILLS  ${state.kills}`, `TIME  ${fmtTime(state.time)}`, '', what];
    drawOverlay(ctx, font, 'SHIP LOST', lines, COL.ember[2]);
  } else if (state.won && !view.wonSeen) {
    const score = `KILLS  ${state.kills}     ${pursesLine(state)}`;
    const lines = ['THE PIRATE CRUISER IS DESTROYED', score, '', 'PRESS ENTER OR CLICK TO KEEP FLYING'];
    drawOverlay(ctx, font, 'THE MAW IS CLEAR', lines, COL.acid[2]);
  }
  if (state.paused && !state.over) {
    // Online, what the others ask for, such as to go on, is written here as well: this lies over the comms panel (SG2).
    const said = game.online ? game.online.lines.slice(-2).map((l) => l.text) : [];
    const lines = [`PAUSED BY ${state.pausedBy}`, ...said, '', 'PRESS P OR CLICK TO RESUME'];
    drawOverlay(ctx, font, 'PAUSED', lines, COL.text);
  }
  drawActions(ctx, game, mode, screen.pad);
  if (keys.touch && keys.touchLayer) drawTouch(ctx, font, keys.touchLayer, keys);
  // The story's card and log lie over everything else.
  if (!state.over && mode !== 'title' && mode !== 'menu') drawStory(game);
  if (view.help && !state.over) drawHelp(ctx, font);
  if (keys.pad.used && screen.cursor) drawPointer(ctx, keys.mouse);
}
