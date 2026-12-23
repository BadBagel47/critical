// Online play (F-040, docs/proposal-online.md), over network-kit's rooms on the game's own Worker (/rooms).
//
// The game is run in step in every browser (lockstep). The game logic is the same everywhere and only changes by
// its steps, so it is enough to send what each player asks for in each step:
//   - The host's browser decides the steps. For each step it takes its own player's input and the next input that
//     each other player has sent, steps the game with them, and sends the list of inputs to everyone, a few steps
//     to a message, about 20 times a second.
//   - The others send what their player asks for, step by step, and step the game with the host's lists in order.
// Who joins, drops out or comes back is put into the steps too, so that it happens in the same step everywhere
// (R-1241 to R-1244). A newcomer, or someone who has fallen out of step, gets the whole game from the host, packed as
// a save is (D-263). Now and then the host sends a short fingerprint of the game, and a browser that has come out of
// step asks for the whole game again. The game logic counts the same way in every browser (src/sim/maths.js), so
// that is a safeguard, not something that should happen.
//
// The steps are only right in one unbroken row. After a connection that was lost some of them may be missing: a
// browser that sees a gap steps no further, and waits for the whole game (D-331). Each input of a guest has a number,
// and the host's steps say how far they have taken them, so that the guest's guess knows what is still on its way.
// While the host is not heard, a guest gathers what its player asks for into one input instead of sending a row of
// old ones that would arrive late.
//
// Pausing is for everyone or no one (R-1250, F-037): a player asks, the others agree with P within ten seconds, and
// only then does the host put the pause into a step. Alone, the pause is at once.
//
// Nothing here is part of the game logic: the logic only sees the inputs, as on one computer. network-kit is loaded
// only when online play is used, by its address, so that the type check leaves its copy alone.
import { packState, unpackState } from './saves.js';
import { stepPlayers } from './sim/step.js';
import { addPlayer, backPlayer, dropPlayer, isAway, mayBeTaken, playerById, takePlace } from './sim/players.js';

const SEND_EVERY = 3; // steps to a message from the host: 20 messages a second at 60 steps
// Steps to a message while no one is heard. A connection that stands still for some seconds lets everything through at
// once afterwards, and the room throws out a page that sends more than about 80 messages in a moment (D-331).
const SEND_QUIET = 30;
const BUSY = 30_000; // bytes that wait to leave this page: a slow connection with a whole game on its way
const PRINT_EVERY = 120; // steps between fingerprints
const SNAPSHOT_EVERY = 10; // seconds between the states the room keeps for a takeover
const VOTE_TIME = 10; // seconds to agree to a pause (R-1250)
const QUEUE_KEEP = 8; // inputs a player may have waiting at the host before it takes several in one step (B-333)
const QUEUE_CATCH = 10; // the most inputs of one player taken in one step
const QUEUE_SPARE = 3; // inputs that wait longer than they have to, for this many or more, are taken in a little faster
const QUEUE_LOOK = 120; // steps between looking at that
const ORDERS_MOST = 20; // orders of a kind kept while the host is not heard: more than the room takes, and none would come
const QUIET = 1; // seconds without a word from the other side before less is sent, see SEND_QUIET and `held`
const BEHIND = 600; // steps a guest may be behind before it gets the whole game instead of stepping them all
const HIDDEN_MOST = 3600; // steps kept for a page that has no frames
const ASK_AGAIN = 5; // seconds to wait for the whole game before asking for it (again)
const STILL_COMING = 12; // seconds the host takes a whole game it has sent to be on its way
const BACK_AFTER = 1.5; // seconds before a page that was thrown out knocks again, at most BACK_TIMES in BACK_WITHIN
const BACK_TIMES = 3;
const BACK_WITHIN = 120;
const PIECE = 100_000; // characters of the whole game in one message: the room takes 256 kB (D-331)

let kit = null;
async function loadKit() {
  if (!kit) kit = await import(new URL('../vendor/network-kit/client/index.js', import.meta.url).href);
  return kit;
}

// Whether this address has rooms: the game on its Worker has, the copy on GitHub Pages has not. The page on the
// Worker says so (tools/site.mjs), so that elsewhere nothing is asked for that is not there.
let roomsHere = null;
export async function onlineAvailable() {
  if (roomsHere !== null) return roomsHere;
  if (!document.querySelector('meta[name="critical-rooms"]')) return (roomsHere = false);
  try {
    const res = await fetch(new URL('rooms', window.location.origin + '/').href, { cache: 'no-store' });
    roomsHere = res.ok && typeof (await res.json()).codeLength === 'number';
  } catch {
    roomsHere = false;
  }
  return roomsHere;
}
export const knownAvailable = () => roomsHere === true;

// Which build of the game this page is (tools/site.mjs), so that two builds do not play together: their games would
// step differently and never stay in step (B-352). A copy run from the folder has none, and plays with anyone.
function buildHere() {
  try {
    const meta = document.querySelector('meta[name="critical-build"]');
    return (meta && meta.getAttribute('content')) || null;
  } catch {
    return null;
  }
}

// A short fingerprint of the game, to find a browser that has come out of step: the clock and the random numbers, the
// ship, the crew and their money, and where everything that moves is.
export function printOf(state) {
  const s = state.ship;
  const all = [state.time, state.rng, state.nextId, state.sector, state.vessels.length, state.things.length];
  all.push(s.x, s.y, s.vx, s.vy, s.heading, s.hull, s.shield, s.fuel, s.docked, ...Object.values(state.purses));
  for (const p of state.players) all.push(p.id, p.post, p.inside, p.hp, p.away);
  for (const v of state.vessels) all.push(v.id, v.x, v.y, v.hp);
  for (const b of state.bolts) all.push(b.x, b.y);
  for (const t of state.things) {
    if (!t.interior || !t.interior.avatars.length) continue;
    for (const q of [...t.interior.avatars, ...t.interior.guards]) all.push(q.x, q.y, q.hp);
  }
  const text = all.join('|');
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

// The game as it is sent, and made whole again: packed as a save is.
export const slimState = (state) => packState({ ...state, events: [] });
export const wholeState = unpackState;

// Several inputs of one player made into one, for a host that has fallen behind with them (B-333): what is held
// is taken from the latest, and what is pressed once is kept from any of them. Some presses are always in the input,
// as false or null when nothing was pressed: those were lost to the next input before (D-331).
const PRESSED = new Set(
  (
    'stop dock surge mark markAt weapon shield darts repair tool ring refinery grenade flare swap lampPressed ' +
    'usePressed charge deploy drop'
  ).split(' '),
);
export function mergeInput(a, b) {
  if (!a || typeof a !== 'object') return b;
  if (!b || typeof b !== 'object') return b === undefined ? a : b;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const was = a[k];
    if (Array.isArray(was) && Array.isArray(v)) out[k] = [...was, ...v].slice(-ORDERS_MOST);
    else if (was && v && typeof was === 'object' && typeof v === 'object') out[k] = mergeInput(was, v);
    else if (v !== undefined && !(PRESSED.has(k) && !v && was)) out[k] = v;
  }
  return out;
}

// What joining, dropping out and coming back do, in the step they are put in.
function applyOps(state, ops) {
  for (const op of ops || []) {
    if (op.take !== undefined) takePlace(state, op.take, op.name);
    else if (op.join) {
      const p = addPlayer(state, op.join);
      if (p && op.id !== undefined && p.id !== op.id) p.id = op.id;
    } else if (op.drop !== undefined) dropPlayer(state, op.drop);
    else if (op.back !== undefined) backPlayer(state, op.back);
  }
}

// One online session. `game` is main.js's game, and `hooks` what main.js lends it: play(state, playerId), the
// camera's follow, and what to do after each step and when the session ends.
export function createOnline(game, hooks) {
  /** @type {any} */
  const o = {
    room: null,
    role: null, // 'host' or 'guest'
    code: null,
    link: null,
    tick: 0,
    pending: [], // the host's steps not sent yet
    queues: new Map(), // the host's: player id -> inputs that player has sent, in order, as { input, q }
    taken: {}, // the host's: player id -> the number of the last input of theirs that has been stepped
    spare: {}, // the host's: player id -> the fewest inputs that have waited since it was last looked at
    told: {}, // the host's: participant id -> the last whole game sent to them, { tick, at }
    tellAll: false, // a new host's: everyone gets the whole game after the next step
    outbox: [], // a guest's: inputs not sent yet
    inbox: [], // a guest's: steps from the host not yet stepped
    ready: false, // a guest has the whole game
    table: {}, // participant id -> player id
    ops: [], // the host's: what goes into the next step
    lines: [], // what the screen shows for a while: { text, until, color }
    vote: null, // { by, yes: Set of player ids, until }
    confirmed: null, // a guest's: the game as the host's steps have made it; game.state is the guess drawn (D-264)
    mine: [], // a guest's: its own inputs sent, or about to be, that the host's steps have not taken yet
    made: 0, // a guest's: how many inputs it has made, the number of the last one
    held: null, // a guest's: what its player has asked for while the host is not heard, as one input
    heardAt: 0, // when the host, or for the host anyone, was last heard
    askAt: 0, // a guest's: when to ask for the whole game (again), while it has none
    askWait: ASK_AGAIN,
    saidAt: 0, // a guest's: when it last said that it is there
    had: -1, // a guest's: the step of the last whole game it got
    pieces: null, // a guest's: the whole game as it comes in pieces
    asks: null, // what the menu asks for, put into the next input
    guessMs: 0, // a guest's: how long the guess took, on average
    sinceSnap: 0,
    closed: null,
    thrown: [], // when the room threw this page out for sending too much, see comeBack
    build: buildHere(),
    dt: 1 / 60, // the length of a step, as main.js runs them
  };
  const clock = () => performance.now() / 1000;
  const say = (text, color = 'warn', secs = 5) => o.lines.push({ text, color, until: performance.now() / 1000 + secs });
  const nameOf = (pid) => {
    // Someone who is still getting the game has none to look in (D-331).
    const p = game.state && playerById(game.state, pid);
    return p ? p.name : 'SOMEONE';
  };

  // ----------------------------------------------------------------- the host
  function sendWhole(to) {
    flush();
    for (const id of to === 'all' ? Object.keys(o.table) : to) o.told[id] = { tick: o.tick, at: clock() };
    const full = { t: 'full', tick: o.tick, table: o.table, q: o.taken, build: o.build };
    const state = slimState(game.state);
    const text = JSON.stringify(state);
    if (text.length <= PIECE) {
      o.room.send({ ...full, state }, { to });
      return;
    }
    // A long game grows past what the room takes in one message, and then nobody could join or come back into step
    // (D-331): it goes in pieces, one after the other.
    const of = Math.ceil(text.length / PIECE);
    for (let k = 0; k < of; k++) {
      o.room.send({ t: 'piece', k, of, text: text.slice(k * PIECE, (k + 1) * PIECE) }, { to });
    }
    o.room.send({ ...full, of }, { to });
  }
  // Whether the last whole game sent to someone has not come yet, as over a slow network. `had` is the step of the
  // last one they got. Sent again and again, it would take the whole connection (D-331).
  function onItsWay(id, had) {
    const last = o.told[id];
    return !!last && clock() - last.at < STILL_COMING && last.tick > (had ?? -1);
  }
  const busy = () => !!o.room.ws && o.room.ws.bufferedAmount > BUSY;
  function flush() {
    if (!o.pending.length) return;
    o.room.send({ t: 'steps', from: o.tick - o.pending.length + 1, list: o.pending });
    o.pending = [];
  }
  // Whether someone's place is given but they are not in the game before the next step.
  const joining = (pid) => o.ops.some((op) => (op.join !== undefined && op.id === pid) || op.take === pid);
  function claim(id, name) {
    const state = game.state;
    // Someone back by the same name gets their place again (R-1246); else the first free one (ON7, ON8).
    const same = state.players.find((p) => p.name === name && !Object.values(o.table).includes(p.id));
    // Someone who joined since the last step is not in the game yet, but has their place (B-334).
    const coming = o.ops.filter((op) => op.join !== undefined);
    if (same) {
      o.table[id] = same.id;
      // Also when they were never away: with this step they get the whole game.
      o.ops.push({ back: same.id });
    } else if (state.players.length + coming.length < 3) {
      const ids = [...state.players.map((p) => p.id), ...Object.values(o.table), ...coming.map((op) => op.id)];
      const pid = Math.max(-1, ...ids) + 1;
      o.table[id] = pid;
      o.ops.push({ join: name, id: pid });
    } else {
      // Full, but someone has been gone for as long as a place is kept: it goes to the one who is here (NP1). What
      // they were called is forgotten, so that they come in as anyone new if they do come back.
      const here = (pid) => {
        const them = Object.keys(o.table).filter((k) => o.table[k] === pid);
        return them.some((k) => o.room.player && (o.room.player(k) || {}).status === 'online');
      };
      const gone = state.players.find((p) => mayBeTaken(p) && !here(p.id) && !o.ops.some((op) => op.take === p.id));
      if (!gone) return false;
      for (const k of Object.keys(o.table)) if (o.table[k] === gone.id) delete o.table[k];
      o.queues.delete(gone.id);
      delete o.taken[gone.id];
      delete o.spare[gone.id];
      o.table[id] = gone.id;
      o.ops.push({ take: gone.id, name });
    }
    o.room.setData({ table: o.table });
    return true;
  }
  function hostStep(ownInput, dt) {
    const state = game.state;
    // As the others get it: over the network a value that is missing, or minus nothing, is not quite the same.
    const inputs = { [game.view.playerId]: JSON.parse(JSON.stringify(ownInput)) };
    let taken = null;
    for (const [pid, queue] of o.queues) {
      // Inputs that always wait are taken in one more at a time, until only as many wait as the network needs (D-331).
      o.spare[pid] = Math.min(o.spare[pid] ?? Infinity, queue.length);
      const look = o.tick % QUEUE_LOOK === 0;
      const extra = look && o.spare[pid] >= QUEUE_SPARE ? 1 : 0;
      if (look) o.spare[pid] = Infinity;
      if (!queue.length) continue;
      // Behind with a player's inputs, after this page had no frames for a while: take several at once, or the
      // player stays that far behind for the rest of the game (B-333).
      const n = Math.min(QUEUE_CATCH, queue.length, Math.max(1 + extra, queue.length - QUEUE_KEEP + 1));
      let { input, q } = queue.shift();
      for (let k = 1; k < n; k++) {
        const more = queue.shift();
        input = mergeInput(input, more.input);
        q = more.q;
      }
      inputs[pid] = input;
      if (q !== undefined) (taken ||= {})[pid] = o.taken[pid] = q;
    }
    // A pause only through a vote (R-1250): asking for it is taken out of the inputs and counted here.
    for (const [pid, input] of Object.entries(inputs)) {
      if (input && input.pause) {
        delete input.pause;
        askPause(+pid);
      }
    }
    if (o.vote && o.vote.passed) {
      inputs[game.view.playerId] = { ...inputs[game.view.playerId], pause: true };
      o.vote = null;
    }
    const ops = o.ops;
    o.ops = [];
    applyOps(state, ops);
    stepPlayers(state, inputs, dt);
    o.tick++;
    const entry = { i: inputs };
    if (ops.length) entry.s = ops;
    if (taken) entry.q = taken;
    if (o.tick % PRINT_EVERY === 0) entry.p = printOf(state);
    o.pending.push(entry);
    // A newcomer gets the game as it is after the step that put them in.
    for (const op of ops) {
      const pid = op.join !== undefined ? op.id : (op.back ?? op.take);
      if (pid === undefined) continue;
      const who = Object.keys(o.table).find((k) => o.table[k] === pid);
      if (who !== undefined && !o.tellAll) sendWhole([who]);
    }
    if (o.tellAll) {
      o.tellAll = false;
      sendWhole('all');
    }
    if (o.pending.length >= (clock() - o.heardAt > QUIET || busy() ? SEND_QUIET : SEND_EVERY)) flush();
  }
  function askPause(pid) {
    const others = game.state.players.filter((p) => !isAway(p) && p.id !== pid);
    if (!others.length) {
      o.vote = { by: pid, yes: new Set([pid]), until: 0, passed: true };
      return;
    }
    if (o.vote) {
      o.vote.yes.add(pid);
    } else {
      o.vote = { by: pid, yes: new Set([pid]), until: performance.now() / 1000 + VOTE_TIME, passed: false };
      const what = game.state.paused ? 'GO ON' : 'PAUSE';
      say(`${nameOf(pid)} WANTS TO ${what}  ·  P TO AGREE`, 'info', VOTE_TIME);
    }
    if (game.state.players.every((p) => isAway(p) || o.vote.yes.has(p.id))) o.vote.passed = true;
    o.room.send({ t: 'vote', by: o.vote.by, yes: [...o.vote.yes], passed: o.vote.passed, paused: game.state.paused });
  }

  // ----------------------------------------------------------------- the guest
  // The game here is not to be stepped any further: the whole game is needed. It may be on its way already, as after
  // a connection that was lost, so it is asked for only when it has not come in `wait` seconds.
  function needWhole(wait = 0) {
    o.ready = false;
    o.inbox = [];
    o.askAt = clock() + wait;
    o.askWait = ASK_AGAIN;
  }
  // The room finds out that a host is gone only while messages come in, so a guest with nothing to send says that it
  // is there (D-331). It is not kept for later when the connection is away.
  function stillHere() {
    const now = clock();
    if (o.role !== 'guest' || !o.room || o.room.ready === false || now - Math.max(o.heardAt, o.saidAt) < QUIET) return;
    o.saidAt = now;
    o.room.send({ t: 'here' }, { reliable: false });
  }
  // Asked for again until it is here: the question, or the answer, may be lost with the host (D-331).
  function askWhole() {
    stillHere();
    if (o.role !== 'guest' || o.ready || !o.room || o.room.ready === false || clock() < o.askAt) return;
    o.room.send({ t: 'again', had: o.had });
    o.askAt = clock() + o.askWait;
    o.askWait = Math.min(30, o.askWait * 2);
  }
  // The step after the last one, or not at all: see the top.
  function guestStep(entry, dt) {
    if (entry.n <= o.tick) return;
    if (entry.n > o.tick + 1) {
      needWhole(ASK_AGAIN);
      return;
    }
    const state = o.confirmed;
    applyOps(state, entry.s);
    stepPlayers(state, entry.i, dt);
    o.tick++;
    // How far the host has come with this player's inputs.
    const q = entry.q && entry.q[game.view.playerId];
    if (q !== undefined) stepped(q);
    if (entry.p !== undefined && entry.p !== printOf(state)) {
      say('OUT OF STEP WITH THE HOST  ·  GETTING THE GAME AGAIN', 'warn', 3);
      needWhole();
      askWhole();
    }
  }
  const numbers = new WeakMap(); // an input -> its number
  const sentTo = new WeakMap(); // an input -> the host it was sent to
  function number(input) {
    numbers.set(input, ++o.made);
    return input;
  }
  function stepped(q) {
    while (o.mine.length && numbers.get(o.mine[0]) <= q) o.mine.shift();
  }

  // ----------------------------------------------------------------- messages
  function onMessage({ from, data }) {
    if (!data || typeof data !== 'object') return;
    o.heardAt = clock();
    if (o.role === 'host') {
      const pid = o.table[from];
      if (data.t === 'in' && pid !== undefined) {
        if (!o.queues.has(pid)) o.queues.set(pid, []);
        const queue = o.queues.get(pid);
        data.list.forEach((input, k) => queue.push({ input, q: data.q && data.q[k] }));
      } else if (data.t === 'again') {
        // Someone who came while there was no host has no place yet (D-331). They get the game with their first step.
        const who = pid === undefined && o.room.player ? o.room.player(from) : null;
        if (who && !claim(from, who.name)) turnAway(from);
        else if (!who && !joining(pid) && !onItsWay(from, data.had)) sendWhole([from]);
      }
      return;
    }
    if (data.t === 'piece') {
      if (data.k === 0) o.pieces = [];
      if (o.pieces) o.pieces.push(data.text);
      // It is on its way: no need to ask.
      o.askAt = clock() + o.askWait;
      return;
    }
    if (data.t === 'full') {
      if (data.build && o.build && data.build !== o.build) {
        say('THE HOST HAS ANOTHER VERSION OF THE GAME  ·  RELOAD THE PAGE', 'bad', 10);
        leave();
        return;
      }
      if (data.of) {
        const whole = o.pieces && o.pieces.length === data.of ? o.pieces.join('') : null;
        o.pieces = null;
        // A piece was lost with the connection: asked for again.
        if (!whole) return needWhole();
        data.state = JSON.parse(whole);
      }
      o.table = data.table || o.table;
      const mine = o.table[o.room.me];
      if (mine === undefined || !data.state) {
        say('THE CREW IS FULL', 'bad', 6);
        leave();
        return;
      }
      const state = wholeState(data.state);
      // The game with this player in it comes with the next step.
      if (!playerById(state, mine)) return needWhole(1);
      hooks.play(state, mine);
      o.confirmed = game.state;
      // What was sent to a host that is gone never got into the game: it is asked for again (D-331).
      const gone = o.mine.filter((x) => x !== o.held && sentTo.has(x) && sentTo.get(x) !== from);
      const later = o.held;
      if (gone.length) {
        o.held = null;
        hold(later ? [...gone, later] : gone);
      }
      // What is still on its way to the host is guessed on; what it had taken is in the game.
      if (data.q && data.q[mine] !== undefined) stepped(data.q[mine]);
      o.tick = o.had = data.tick;
      // Everything that came before is in this game, or from an earlier host (B-357).
      o.inbox = [];
      o.ready = true;
      o.lines = o.lines.filter((l) => !/GETTING THE GAME/.test(l.text));
    } else if (data.t === 'steps') {
      // The whole game comes after every step that is in it, so without it there is nothing to keep.
      if (!o.ready) return;
      data.list.forEach((e, k) => o.inbox.push({ ...e, n: data.from + k }));
      // A page in the background gets no frames to step them in: it gets the whole game when it is seen again.
      if (o.inbox.length > HIDDEN_MOST) needWhole();
    } else if (data.t === 'vote') {
      if (!data.passed && data.yes.length === 1) {
        const what = data.paused ? 'GO ON' : 'PAUSE';
        say(`${nameOf(data.by)} WANTS TO ${what}  ·  P TO AGREE`, 'info', VOTE_TIME);
      }
    }
  }
  // No place for them: a game with nothing in it says so.
  function turnAway(id) {
    o.room.send({ t: 'full', tick: o.tick, state: null, table: o.table }, { to: [id] });
  }
  function onPeer(e) {
    // The room also tells a page about itself.
    if (e.self || (o.room && e.id === o.room.me)) return;
    if (o.role !== 'host') {
      if (e.event === 'drop') say(`${e.name} LOST THE CONNECTION`, 'warn');
      if (e.event === 'back') say(`${e.name} IS BACK`, 'good');
      if (e.event === 'join') say(`${e.name} JOINED THE CREW`, 'good');
      return;
    }
    const pid = o.table[e.id];
    if (e.event === 'join' || e.event === 'back') o.heardAt = clock();
    if (pid === undefined && (e.event === 'join' || e.event === 'back')) {
      if (!claim(e.id, e.name)) return turnAway(e.id);
      say(`${e.name} JOINED THE CREW`, 'good');
    } else if (e.event === 'join' || e.event === 'back') {
      // Also someone who was gone for good while there was no host to hear of it: not a second one (D-331).
      if (!joining(pid)) o.ops.push({ back: pid });
      say(`${e.name} IS BACK`, 'good');
    } else if (e.event === 'drop' || e.event === 'gone') {
      if (pid !== undefined) o.ops.push({ drop: pid });
      o.queues.delete(pid);
      if (e.event === 'drop') say(`${e.name} LOST THE CONNECTION  ·  THE POST IS FREE`, 'warn');
      // Gone for good: the room gives them the same id if they come back, as someone new who gets their place
      // again by their name (R-1246), not a second one (B-334).
      if (e.event === 'gone' && pid !== undefined) {
        delete o.table[e.id];
        o.room.setData({ table: o.table });
      }
    }
  }
  // The game went to someone else while this page was hidden (F-290, network-kit's handover): this browser follows
  // the new host from now on, and gets the whole game from them.
  function becomeGuest() {
    o.role = 'guest';
    o.outbox = [];
    o.mine = [];
    o.held = null;
    o.confirmed = null;
    o.vote = null;
    say('ANOTHER PLAYER HOSTS THE GAME NOW  ·  GETTING IT', 'info', 4);
    o.had = -1;
    // The new host sends it to everyone by itself, and asked for as well it would come twice.
    needWhole(ASK_AGAIN);
  }
  function becomeHost() {
    // The old host's last steps that came here are part of the game: step them first (B-357).
    while (o.confirmed && o.ready && o.inbox.length) guestStep(o.inbox.shift(), o.dt);
    o.role = 'host';
    // The host plays the real game, not a guess.
    if (o.confirmed) game.state = o.confirmed;
    o.confirmed = null;
    // What this player asked for and the old host never stepped is done now (D-331).
    if (o.mine.length) o.asks = o.mine.reduce((sum, x) => mergeInput(sum, x), o.asks);
    o.mine = [];
    o.held = null;
    o.ready = true;
    o.table = { ...((o.room.room && o.room.room.data && o.room.room.data.table) || o.table) };
    o.queues = new Map();
    o.taken = {};
    o.spare = {};
    o.told = {};
    o.ops = [];
    o.pending = [];
    // Whoever is not connected now, the old host among them, is away from the next step (R-1241).
    for (const [id, pid] of Object.entries(o.table)) {
      if (id === o.room.me) continue;
      const who = o.room.player(id);
      const p = playerById(game.state, pid);
      if (p && !isAway(p) && (!who || who.status !== 'online')) o.ops.push({ drop: pid });
      else if (p && isAway(p) && who && who.status === 'online') o.ops.push({ back: pid });
      // Gone for good, or never put in before the old host was lost.
      if (!who || !p) delete o.table[id];
    }
    // Someone who came while there was no host, or whose place the old host did not get to write down, has none in
    // the table: they were told that the crew was full (D-331).
    for (const p of o.room.players || []) {
      if (p.id === o.room.me || p.status !== 'online' || o.table[p.id] !== undefined || p.role === 'viewer') continue;
      if (!claim(p.id, p.name)) turnAway(p.id);
    }
    o.room.setData({ table: o.table });
    // The others may be a step or two further than this browser: they all get the game from here, with the step that
    // puts in who came and went.
    say('YOU HOST THE GAME NOW', 'good', 4);
    o.tellAll = true;
  }

  // Made host before having the game (B-338): someone opened the link to a room whose host is away, or the host
  // left while this page was still getting the game. The room keeps the game the host last sent (network-kit's
  // snapshot): go on from there. With none, there is no game to go on with.
  function takeOver(snapshot) {
    const saved = snapshot && snapshot.state;
    if (!saved) {
      say('THE GAME IN THIS ROOM IS GONE', 'bad', 8);
      leave();
      return;
    }
    const table = (o.room.room && o.room.room.data && o.room.room.data.table) || {};
    const state = wholeState(saved);
    const mine = table[o.room.me];
    const known = mine !== undefined && !!playerById(state, mine);
    hooks.play(state, known ? mine : state.players[0].id);
    o.table = table;
    o.tick = snapshot.tick || 0;
    o.confirmed = game.state;
    o.ready = true;
    becomeHost();
    // A place of its own, as any newcomer gets one (R-1246).
    if (!known) {
      delete o.table[o.room.me];
      if (claim(o.room.me, o.myName)) game.view.playerId = o.table[o.room.me];
    }
    // Put in at once and not in the next step, or this page looks for a player who is not there yet (D-331). The
    // others get the whole game after that step anyway.
    applyOps(game.state, o.ops.splice(0));
  }

  function wire(room) {
    o.room = room;
    room.on('message', onMessage);
    room.on('peer', onPeer);
    room.on('host', (/** @type {any} */ e) => {
      const kept = e && e.snapshot;
      // A game that was only waiting for its next steps is as good as the one the room kept, and newer (D-331).
      const own = o.role === 'guest' && !o.ready && o.confirmed && o.tick >= ((kept && kept.tick) || 0);
      if (own && room.isHost) becomeHost();
      else if (o.role === 'guest' && !o.ready) takeOver(kept);
      else if (o.role === 'guest' && o.ready && room.isHost) becomeHost();
      else if (o.role === 'host' && !room.isHost) becomeGuest();
    });
    room.on('role', ({ isHost }) => {
      if (isHost && o.role === 'guest' && o.ready) becomeHost();
      else if (!isHost && o.role === 'host') becomeGuest();
    });
    // Sends that pile up behind the room's pace (network-kit F-141): the others will see this player late.
    room.on('backlog', ({ waiting }) => {
      if (waiting > 20) say('THE CONNECTION IS SLOW  ·  THE OTHERS SEE YOU LATE', 'warn', 3);
    });
    room.on('status', (s) => {
      if (s === 'reconnecting') say('THE CONNECTION IS LOST  ·  TRYING AGAIN', 'warn', 3);
    });
    room.on('closed', (e) => {
      if (e.reason === 'too-many-messages' && comeBack()) return;
      o.closed = e.text || 'THE ROOM HAS CLOSED';
      say(o.closed.toUpperCase(), 'bad', 8);
      end();
    });
  }

  // The room throws out a page that sends too much at once, as after a connection that stood still for long. The seat
  // is kept for a while, and the page is the same, so it knocks again by itself (NP3). A guest gets the whole game; a
  // host goes on as the host if no one has taken over meanwhile. Not again and again: something is wrong then.
  function comeBack() {
    const now = clock();
    o.thrown = o.thrown.filter((t) => now - t < BACK_WITHIN);
    if (o.thrown.length >= BACK_TIMES || !o.code) return false;
    o.thrown.push(now);
    say('THE CONNECTION IS LOST  ·  TRYING AGAIN', 'warn', 3);
    o.back = o.again().catch((e) => {
      o.closed = String((e && e.message) || 'THE ROOM HAS CLOSED');
      say(o.closed.toUpperCase(), 'bad', 8);
      end();
    });
    return true;
  }
  o.again = async () => {
    await new Promise((r) => setTimeout(r, BACK_AFTER * 1000));
    // Left meanwhile.
    if (!o.room) return;
    const { NetworkRoom } = await loadKit();
    rejoin(new NetworkRoom({ code: o.code, name: o.myName, server: window.location.origin }));
    await o.room.connect();
    settleBack();
  };
  // The steps and inputs that the old connection was given may never have come through: a guest waits for the whole
  // game, and the others see the gap in the host's steps and ask for it.
  function rejoin(room) {
    if (o.role === 'guest') {
      needWhole();
      if (o.outbox.length) hold(o.outbox.splice(0));
    }
    wire(room);
  }
  function settleBack() {
    if (o.role === 'host' && !o.room.isHost) becomeGuest();
    else if (o.role === 'guest' && o.room.isHost && o.confirmed) becomeHost();
    else if (o.role === 'host') {
      o.pending = [];
      o.tellAll = true;
    }
  }
  o.rejoin = rejoin;
  o.settleBack = settleBack;

  // ----------------------------------------------------------------- what main.js calls
  async function host(name) {
    const { NetworkRoom, shareLink } = await loadKit();
    const room = await NetworkRoom.create(window.location.origin, { name });
    o.role = 'host';
    o.myName = name;
    wire(room);
    o.code = room.code;
    o.link = shareLink(window.location.href.split('#')[0], room.code);
    o.table = { [room.me]: game.view.playerId };
    room.setData({ table: o.table });
    room.start();
    // The room keeps a game from the start, so that whoever is made host before this page has sent one has it.
    room.sendSnapshot({ tick: o.tick, state: slimState(game.state) });
    return o.code;
  }
  async function join(code, name) {
    const { NetworkRoom, shareLink } = await loadKit();
    // As NetworkRoom.join, but listening before the room answers: it can make this page the host in its first
    // words, with the game it keeps (B-338).
    const { isValidCode, normalizeCode } = await import(
      new URL('../vendor/network-kit/shared/protocol.js', import.meta.url).href
    );
    // A code that can be no room's: the kit's own join says so, as before.
    if (!isValidCode(normalizeCode(code))) await NetworkRoom.join(window.location.origin, { code, name });
    const room = new NetworkRoom({ code, name, server: window.location.origin });
    o.role = 'guest';
    o.myName = name;
    o.askAt = clock() + ASK_AGAIN;
    wire(room);
    await room.connect();
    o.code = room.code;
    o.link = shareLink(window.location.href.split('#')[0], room.code);
    say('JOINING  ·  GETTING THE GAME FROM THE HOST', 'info', 4);
    return o.code;
  }
  function end() {
    if (hooks.ended) hooks.ended(o);
  }
  function leave() {
    if (o.room) {
      try {
        o.room.leave();
      } catch {
        // already gone
      }
    }
    o.room = null;
    end();
  }

  // A guest's inputs made into the one that waits until the host can be told.
  function hold(list) {
    for (const input of list) {
      o.mine = o.mine.filter((x) => x !== input && x !== o.held);
      o.held = o.held ? mergeInput(o.held, input) : input;
      o.mine.push(number(o.held));
    }
    kept = null;
  }

  // Each frame: `inputs` are this player's inputs for the steps of this frame, from main.js.
  function run(inputs, dt) {
    o.dt = dt;
    const now = performance.now() / 1000;
    o.lines = o.lines.filter((l) => l.until > now);
    if (!o.room) return;
    if (o.asks && inputs.length) {
      inputs[0] = mergeInput(o.asks, inputs[0]);
      o.asks = null;
    }
    if (o.role === 'host') {
      if (o.vote && !o.vote.passed && now > o.vote.until) {
        say('NOT EVERYONE AGREED', 'warn', 3);
        o.vote = null;
      }
      for (const input of inputs) {
        hostStep(input, dt);
        hooks.stepped();
      }
      o.sinceSnap += dt * inputs.length;
      if (o.sinceSnap > SNAPSHOT_EVERY && !busy()) {
        o.sinceSnap = 0;
        o.room.sendSnapshot({ tick: o.tick, state: slimState(game.state) });
      }
      return;
    }
    // A guest sends what it asks for, and steps what the host has decided, catching up if it is behind.
    // Always in threes, never more often: the room takes a limited pace from each player, and faster than that
    // the inputs would queue up and come later and later. A pause asked for goes along with them.
    // While the host is not heard, or this page has no game, it is all gathered into one input, which goes when the
    // host is there: a long row of old inputs would keep the player behind for a long while after (D-331).
    const quiet = !o.ready || o.room.ready === false || now - o.heardAt > QUIET;
    if (quiet) hold([...o.outbox.splice(0), ...inputs]);
    else {
      if (o.held) {
        o.outbox.push(o.held);
        o.held = null;
      }
      for (const input of inputs) {
        o.outbox.push(input);
        o.mine.push(number(input));
      }
    }
    while (o.outbox.length >= SEND_EVERY) {
      const list = o.outbox.splice(0, SEND_EVERY);
      // What the room would not take never reaches the host as it is (B-357): it is kept until the host is back.
      const q = list.map((x) => numbers.get(x));
      if (o.room.send({ t: 'in', list, q }) === false) hold(list);
      else if (o.room.room) for (const x of list) sentTo.set(x, o.room.room.hostId);
    }
    askWhole();
    if (!o.ready) return;
    if (o.inbox.length > BEHIND) {
      needWhole();
      return askWhole();
    }
    // The host's steps come a few at a time. Stepped at the pace of this screen, with a few kept in hand, the others
    // move evenly; when many have piled up, a few more are taken each frame until the pile is small again.
    const n = o.inbox.length;
    let take = inputs.length + (n > 30 ? 6 : n > 8 ? 1 : 0) - (n <= 2 && inputs.length ? 1 : 0);
    for (; take > 0 && o.inbox.length && o.ready; take--) guestStep(o.inbox.shift(), dt);
    if (!o.ready) return;
    guess(dt);
    // The camera follows the ship that is drawn, once for every step of this screen (as on one computer).
    for (let k = 0; k < inputs.length; k++) hooks.stepped();
  }

  // What this player sees (D-264): the game as the host's steps have made it, and then this player's own inputs that
  // the host has not taken yet, each for one step, so that steering, aiming and walking answer at once instead of a
  // round trip later. The others are guessed to do nothing in those steps. The guess is made anew each frame from the
  // real game, so a wrong guess is put right by itself. What the real steps make happen (sounds, sparks) is told
  // once, from the real game; the guess only shows.
  // At most this many of the newest inputs are stepped, to keep the guess cheap: two thirds of a second. Older ones
  // that do something once (a post taken, the computer switched, a jump) are always stepped, so that a slow connection
  // never makes the guess forget them for a moment and jump back and forth (found online 2026-11-22).
  const GUESS_MOST = 40;
  const GUESS_SLOW = 4; // milliseconds a frame: above this the guess steps three inputs at a time
  const once = (i) =>
    i.take ||
    i.auto ||
    i.board ||
    i.shop ||
    i.jobs ||
    i.mainframe ||
    i.story !== undefined ||
    (i.captain && (i.captain.jump !== undefined || i.captain.dock));
  // The guess is kept from frame to frame while the real game stands still, and only the inputs made since are
  // stepped on it; when the host's steps move the real game on, it is made anew. That is most frames over a slow
  // network, where the full guess cost a lot (found 2026-11-22 with 150 ms each way).
  let kept = null; // { state, tick, count }: the guess, the real game's step it was made from, inputs stepped on it
  function guess(dt) {
    const real = o.confirmed;
    const events = real.events.splice(0);
    const t0 = performance.now();
    const pid = game.view.playerId;
    // Where the guess costs much (a slow machine, a slow network), runs of the very same input (keys held, nothing
    // pressed) are stepped up to three at a time, as one longer step. A key pressed makes an input unlike those
    // around it, so it is always stepped by itself.
    const group = o.guessMs > GUESS_SLOW ? 3 : 1;
    const stepMine = (seen, list) => {
      seen.events = [];
      const text = group > 1 ? list.map((x) => JSON.stringify(x)) : null;
      for (let i = 0; i < list.length; ) {
        let n = 1;
        while (n < group && i + n < list.length && text[i + n] === text[i]) n++;
        const mine = { ...list[i] };
        delete mine.pause;
        stepPlayers(seen, { [pid]: mine }, dt * n);
        i += n;
      }
    };
    let seen = real;
    try {
      if (kept && kept.tick === o.tick && kept.base === real && kept.count <= o.mine.length) {
        seen = kept.state;
        stepMine(seen, o.mine.slice(kept.count));
        kept.count = o.mine.length;
      } else {
        seen = structuredClone(real);
        const ahead =
          o.mine.length > GUESS_MOST
            ? [...o.mine.slice(0, -GUESS_MOST).filter(once), ...o.mine.slice(-GUESS_MOST)]
            : o.mine;
        stepMine(seen, ahead);
        kept = { state: seen, tick: o.tick, base: real, count: o.mine.length };
      }
    } catch {
      seen = real;
      kept = null;
    }
    seen.events = events;
    game.state = seen;
    o.guessMs += (performance.now() - t0 - o.guessMs) * 0.05;
  }

  // Who is in the room, for the screen.
  function crew() {
    if (!o.room) return [];
    return game.state.players.map((p) => ({ name: p.name, post: p.post, away: isAway(p) }));
  }

  // PAUSE FOR EVERYONE in the menu, and the P key: a vote, put to the others (R-1250).
  function pause() {
    if (!o.room) return;
    if (o.role === 'host') askPause(game.view.playerId);
    else ask({ pause: true });
  }
  // Something asked for outside the keys of the post goes into the next input, and so into a step like all else.
  function ask(what) {
    o.asks = { ...o.asks, ...what };
  }

  o.pause = pause;
  o.ask = ask;
  // Each frame while this page has no game yet, and so nothing to run.
  o.wait = askWhole;
  // For the tests: a room that is already open, as the host or a guest.
  o.attach = (room, role) => {
    o.role = role;
    wire(room);
  };
  o.host = host;
  o.join = join;
  o.leave = leave;
  o.run = run;
  o.crew = crew;
  o.say = say;
  o.active = () => !!o.room;
  return o;
}
