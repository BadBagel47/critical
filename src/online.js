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
// step asks for the whole game again: the same game logic can count a little differently in two browsers.
//
// Pausing is for everyone or no one (R-1250, F-037): a player asks, the others agree with P within ten seconds, and
// only then does the host put the pause into a step. Alone, the pause is at once.
//
// Nothing here is part of the game logic: the logic only sees the inputs, as on one computer. network-kit is loaded
// only when online play is used, by its address, so that the type check leaves its copy alone.
import { packState, unpackState } from './saves.js';
import { stepPlayers } from './sim/step.js';
import { addPlayer, backPlayer, dropPlayer, isAway, playerById } from './sim/players.js';

const SEND_EVERY = 3; // steps to a message from the host: 20 messages a second at 60 steps
const PRINT_EVERY = 120; // steps between fingerprints
const SNAPSHOT_EVERY = 10; // seconds between the states the room keeps for a takeover
const VOTE_TIME = 10; // seconds to agree to a pause (R-1250)
const QUEUE_KEEP = 8; // inputs a player may have waiting at the host before it takes several in one step (B-333)
const QUEUE_CATCH = 10; // the most inputs of one player taken in one step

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

// A short fingerprint of the game, to find a browser that has come out of step.
function printOf(state) {
  const s = state.ship;
  const text = [state.time, state.rng, state.nextId, s.x, s.y, s.hull, state.vessels.length, state.things.length].join(
    '|',
  );
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

// Several inputs of one player made into one, for a host that has fallen behind with them (B-333): what is held
// is taken from the latest, and what is pressed once, which only a press puts in, is kept from any of them.
function mergeInput(a, b) {
  if (!a || typeof a !== 'object') return b;
  if (!b || typeof b !== 'object') return b === undefined ? a : b;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const was = a[k];
    if (Array.isArray(was) && Array.isArray(v)) out[k] = [...was, ...v];
    else if (was && v && typeof was === 'object' && typeof v === 'object') out[k] = mergeInput(was, v);
    else if (v !== undefined) out[k] = v;
  }
  return out;
}

// What joining, dropping out and coming back do, in the step they are put in.
function applyOps(state, ops) {
  for (const op of ops || []) {
    if (op.join) {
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
    queues: new Map(), // the host's: player id -> inputs that player has sent, in order
    outbox: [], // a guest's: inputs not sent yet
    inbox: [], // a guest's: steps from the host not yet stepped
    ready: false, // a guest has the whole game
    table: {}, // participant id -> player id
    ops: [], // the host's: what goes into the next step
    lines: [], // what the screen shows for a while: { text, until, color }
    vote: null, // { by, yes: Set of player ids, until }
    confirmed: null, // a guest's: the game as the host's steps have made it; game.state is the guess drawn (D-264)
    mine: [], // a guest's: its own inputs sent, or about to be, that the host's steps have not taken yet
    guessMs: 0, // a guest's: how long the guess took, on average
    sinceSnap: 0,
    closed: null,
    build: buildHere(),
    dt: 1 / 60, // the length of a step, as main.js runs them
  };
  const say = (text, color = 'warn', secs = 5) => o.lines.push({ text, color, until: performance.now() / 1000 + secs });
  const nameOf = (pid) => {
    const p = playerById(game.state, pid);
    return p ? p.name : 'SOMEONE';
  };

  // ----------------------------------------------------------------- the host
  function sendWhole(to) {
    flush();
    const full = { t: 'full', tick: o.tick, state: packState({ ...game.state, events: [] }), table: o.table };
    o.room.send({ ...full, build: o.build }, { to });
  }
  function flush() {
    if (!o.pending.length) return;
    o.room.send({ t: 'steps', from: o.tick - o.pending.length + 1, list: o.pending });
    o.pending = [];
  }
  function claim(id, name) {
    const state = game.state;
    // Someone back by the same name gets their place again (R-1246); else the first free one (ON7, ON8).
    const same = state.players.find((p) => p.name === name && !Object.values(o.table).includes(p.id));
    // Someone who joined since the last step is not in the game yet, but has their place (B-334).
    const joining = o.ops.filter((op) => op.join !== undefined);
    if (same) {
      o.table[id] = same.id;
      if (isAway(same)) o.ops.push({ back: same.id });
    } else if (state.players.length + joining.length < 3) {
      const ids = [...state.players.map((p) => p.id), ...Object.values(o.table), ...joining.map((op) => op.id)];
      const pid = Math.max(-1, ...ids) + 1;
      o.table[id] = pid;
      o.ops.push({ join: name, id: pid });
    } else return false;
    o.room.setData({ table: o.table });
    return true;
  }
  function hostStep(ownInput, dt) {
    const state = game.state;
    const inputs = { [game.view.playerId]: ownInput };
    let caught = null;
    for (const [pid, queue] of o.queues) {
      if (!queue.length) continue;
      // Behind with a player's inputs, after this page had no frames for a while: take several at once, or the
      // player stays that far behind for the rest of the game (B-333).
      const n = Math.min(QUEUE_CATCH, Math.max(1, queue.length - QUEUE_KEEP + 1));
      let input = queue.shift();
      for (let k = 1; k < n; k++) input = mergeInput(input, queue.shift());
      inputs[pid] = input;
      if (n > 1) (caught ||= {})[pid] = n;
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
    if (caught) entry.m = caught;
    if (o.tick % PRINT_EVERY === 0) entry.p = printOf(state);
    o.pending.push(entry);
    // A newcomer gets the game as it is after the step that put them in.
    for (const op of ops) {
      if (op.join === undefined && op.back === undefined) continue;
      const pid = op.id !== undefined ? op.id : op.back;
      const who = Object.keys(o.table).find((k) => o.table[k] === pid);
      if (who !== undefined) sendWhole([who]);
    }
    if (o.pending.length >= SEND_EVERY) flush();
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
  function guestStep(entry, dt) {
    const state = o.confirmed;
    applyOps(state, entry.s);
    stepPlayers(state, entry.i, dt);
    o.tick++;
    // The host takes one input from each player in each step, in the order sent.
    if (entry.i && entry.i[game.view.playerId] !== undefined) {
      const n = (entry.m && entry.m[game.view.playerId]) || 1;
      o.mine.splice(0, n);
    }
    if (entry.p !== undefined && entry.p !== printOf(state)) {
      o.ready = false;
      o.inbox = [];
      say('OUT OF STEP WITH THE HOST  ·  GETTING THE GAME AGAIN', 'warn', 3);
      o.room.send({ t: 'again' });
    }
  }

  // ----------------------------------------------------------------- messages
  function onMessage({ from, data }) {
    if (!data || typeof data !== 'object') return;
    if (o.role === 'host') {
      const pid = o.table[from];
      if (data.t === 'in' && pid !== undefined) {
        if (!o.queues.has(pid)) o.queues.set(pid, []);
        o.queues.get(pid).push(...data.list);
      } else if (data.t === 'again') sendWhole([from]);
      return;
    }
    if (data.t === 'full') {
      if (data.build && o.build && data.build !== o.build) {
        say('THE HOST HAS ANOTHER VERSION OF THE GAME  ·  RELOAD THE PAGE', 'bad', 10);
        leave();
        return;
      }
      o.table = data.table || o.table;
      const mine = o.table[o.room.me];
      if (mine === undefined || !data.state) {
        say('THE CREW IS FULL', 'bad', 6);
        leave();
        return;
      }
      const state = unpackState(data.state);
      hooks.play(state, mine);
      o.confirmed = game.state;
      o.mine = [];
      o.tick = data.tick;
      // Steps from an earlier host are not stepped on top of this one's game (B-357).
      o.inbox = o.inbox.filter((e) => e.n > o.tick && e.by === from);
      o.ready = true;
      o.lines = o.lines.filter((l) => !/GETTING THE GAME/.test(l.text));
    } else if (data.t === 'steps') {
      data.list.forEach((e, k) => o.inbox.push({ ...e, n: data.from + k, by: from }));
    } else if (data.t === 'vote') {
      if (!data.passed && data.yes.length === 1) {
        const what = data.paused ? 'GO ON' : 'PAUSE';
        say(`${nameOf(data.by)} WANTS TO ${what}  ·  P TO AGREE`, 'info', VOTE_TIME);
      }
    }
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
    if (e.event === 'join' || (e.event === 'back' && pid === undefined)) {
      if (!claim(e.id, e.name)) {
        o.room.send({ t: 'full', tick: o.tick, state: null, table: o.table }, { to: [e.id] });
        return;
      }
      say(`${e.name} JOINED THE CREW`, 'good');
    } else if (e.event === 'back') {
      o.ops.push({ back: pid });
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
    o.ready = false;
    o.inbox = [];
    o.outbox = [];
    o.mine = [];
    o.confirmed = null;
    o.vote = null;
    say('ANOTHER PLAYER HOSTS THE GAME NOW  ·  GETTING IT', 'info', 4);
    if (o.room) o.room.send({ t: 'again' });
  }
  function becomeHost() {
    // The old host's last steps that came here are part of the game: step them first (B-357).
    if (o.confirmed && o.ready) while (o.inbox.length) guestStep(o.inbox.shift(), o.dt);
    o.role = 'host';
    // The host plays the real game, not a guess.
    if (o.confirmed) game.state = o.confirmed;
    o.confirmed = null;
    o.mine = [];
    o.table = (o.room.room && o.room.room.data && o.room.room.data.table) || o.table;
    o.queues = new Map();
    o.ops = [];
    o.pending = [];
    // Whoever is not connected now, the old host among them, is away from the next step (R-1241).
    for (const [id, pid] of Object.entries(o.table)) {
      if (id === o.room.me) continue;
      const who = o.room.player(id);
      const p = playerById(game.state, pid);
      if (p && !isAway(p) && (!who || who.status !== 'online')) o.ops.push({ drop: pid });
    }
    // The others may be a step or two further than this browser: they all get the game from here.
    say('YOU HOST THE GAME NOW', 'good', 4);
    sendWhole('all');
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
    const state = unpackState(saved);
    hooks.play(state, table[o.room.me] !== undefined ? table[o.room.me] : 0);
    o.table = table;
    o.tick = snapshot.tick || 0;
    o.confirmed = game.state;
    o.ready = true;
    becomeHost();
    // A place of its own, as any newcomer gets one (R-1246).
    if (o.table[o.room.me] === undefined && claim(o.room.me, o.myName)) game.view.playerId = o.table[o.room.me];
  }

  function wire(room) {
    o.room = room;
    room.on('message', onMessage);
    room.on('peer', onPeer);
    room.on('host', (/** @type {any} */ e) => {
      if (o.role === 'guest' && !o.ready) takeOver(e && e.snapshot);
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
      o.closed = e.text || 'THE ROOM HAS CLOSED';
      say(o.closed.toUpperCase(), 'bad', 8);
      end();
    });
  }

  // ----------------------------------------------------------------- what main.js calls
  async function host(name) {
    const { NetworkRoom, shareLink } = await loadKit();
    const room = await NetworkRoom.create(window.location.origin, { name });
    o.role = 'host';
    wire(room);
    o.code = room.code;
    o.link = shareLink(window.location.href.split('#')[0], room.code);
    o.table = { [room.me]: game.view.playerId };
    room.setData({ table: o.table });
    room.start();
    // The room keeps a game from the start, so that whoever is made host before this page has sent one has it.
    room.sendSnapshot({ tick: o.tick, state: packState({ ...game.state, events: [] }) });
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

  // Each frame: `inputs` are this player's inputs for the steps of this frame, from main.js.
  function run(inputs, dt) {
    o.dt = dt;
    const now = performance.now() / 1000;
    o.lines = o.lines.filter((l) => l.until > now);
    if (!o.room) return;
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
      if (o.sinceSnap > SNAPSHOT_EVERY) {
        o.sinceSnap = 0;
        o.room.sendSnapshot({ tick: o.tick, state: packState({ ...game.state, events: [] }) });
      }
      return;
    }
    // A guest sends what it asks for, and steps what the host has decided, catching up if it is behind.
    // Always in threes, never more often: the room takes a limited pace from each player, and faster than that
    // the inputs would queue up and come later and later. A pause asked for goes along with them.
    for (const input of inputs) {
      o.outbox.push(input);
      if (o.ready) o.mine.push(input);
    }
    while (o.outbox.length >= SEND_EVERY) {
      const list = o.outbox.splice(0, SEND_EVERY);
      // What the room would not take never reaches the host: it is not guessed as if it would (B-357).
      if (o.ready && o.room.send({ t: 'in', list }) === false) o.mine = o.mine.filter((x) => !list.includes(x));
    }
    if (!o.ready) return;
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
  const once = (i) => i.take || i.auto || i.board || (i.captain && (i.captain.jump !== undefined || i.captain.dock));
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
    else {
      o.room.send({ t: 'in', list: [{ pause: true }] });
      if (o.ready) o.mine.push({});
    }
  }

  o.pause = pause;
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
