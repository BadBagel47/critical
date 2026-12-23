// Online play (F-040) with a room that is only pretend: who joins, what the host sends, and the pause by vote.
// The real rooms, with two browsers, are tried by tests/online.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createState } from '../src/sim/state.js';
import { arrive } from '../src/sim/sectors.js';
import { hurtRock } from '../src/sim/rocks.js';
import { thingsOf } from '../src/sim/things.js';
import { stepPlayers } from '../src/sim/step.js';
import { createOnline, mergeInput, slimState, wholeState } from '../src/online.js';
import { oldShip } from './helpers.js';

const STEP = 1 / 60;
function fakeRoom(me) {
  const on = {};
  return {
    me,
    sent: [],
    data: null,
    on: (type, fn) => (on[type] = fn),
    emit: (type, e) => on[type](e),
    send(d, opts) {
      // As over the network: what is sent is a copy.
      this.sent.push({ d: JSON.parse(JSON.stringify(d)), to: opts && opts.to });
      return true;
    },
    setData(d) {
      this.data = d;
    },
    sendSnapshot() {},
    leave() {},
  };
}
function hosted() {
  const state = createState(1);
  oldShip(state);
  state.spawn.timer = state.raidTimer = state.traffic.timer = state.siegeTimer = 1e9;
  state.players[0].name = 'ADA';
  const game = { state, view: { playerId: 0 } };
  const o = createOnline(game, { stepped() {}, ended() {}, play() {} });
  const room = fakeRoom('a');
  o.attach(room, 'host');
  o.table = { a: 0 };
  return { game, o, room };
}
const steps = (o, n, input = () => ({})) => o.run(Array.from({ length: n }, input), STEP);

test('F-040 R-1241: a newcomer gets a post in the next step, and the whole game sent to them alone', () => {
  const { game, o, room } = hosted();
  room.emit('peer', { event: 'join', id: 'b', name: 'BO' });
  steps(o, 4);
  assert.deepEqual(
    game.state.players.map((p) => [p.name, p.post]),
    [
      ['ADA', 'captain'],
      ['BO', 'gunner'],
    ],
  );
  assert.deepEqual(room.data.table, { a: 0, b: 1 });
  const full = room.sent.find((m) => m.d.t === 'full');
  assert.deepEqual(full.to, ['b']);
  // The steps go to everyone, with the join in them: the step with the join before the whole game, and then three
  // steps to a message.
  const sent = room.sent.filter((m) => m.d.t === 'steps');
  assert.deepEqual(
    sent.map((m) => m.d.list.length),
    [1, 3],
  );
  assert.ok(room.sent.indexOf(sent[0]) < room.sent.indexOf(full));
  assert.ok(sent.some((m) => m.d.list.some((e) => e.s && e.s.some((op) => op.join === 'BO'))));
});

test('F-040: what a guest sends is stepped as that player, in the order it came', () => {
  const { game, o, room } = hosted();
  room.emit('peer', { event: 'join', id: 'b', name: 'BO' });
  steps(o, 1);
  const was = game.state.ship.shieldOn;
  room.emit('message', { from: 'b', data: { t: 'in', list: [{}, { gunner: { shield: true } }, {}] } });
  steps(o, 3);
  assert.equal(game.state.ship.shieldOn, !was);
});

test('R-1250: alone, a pause is at once', () => {
  const { game, o } = hosted();
  steps(o, 1, () => ({ pause: true }));
  steps(o, 1);
  assert.equal(game.state.paused, true);
});

test('R-1250: with two, a pause needs both, and nothing happens when the other does not agree in ten seconds', () => {
  const { game, o, room } = hosted();
  room.emit('peer', { event: 'join', id: 'b', name: 'BO' });
  steps(o, 1);
  // ADA asks: not paused, and BO is asked.
  steps(o, 1, () => ({ pause: true }));
  steps(o, 2);
  assert.equal(game.state.paused, false);
  assert.ok(room.sent.some((m) => m.d.t === 'vote' && m.d.by === 0 && !m.d.passed));
  // BO agrees: paused.
  room.emit('message', { from: 'b', data: { t: 'in', list: [{ pause: true }] } });
  steps(o, 2);
  assert.equal(game.state.paused, true);
  // To go on takes both too. BO asks, and ADA does not answer in time.
  room.emit('message', { from: 'b', data: { t: 'in', list: [{ pause: true }] } });
  steps(o, 2);
  assert.equal(game.state.paused, true);
  o.vote.until = 0;
  steps(o, 1);
  assert.equal(o.vote, null);
  assert.ok(o.lines.some((l) => l.text === 'NOT EVERYONE AGREED'));
  assert.equal(game.state.paused, true);
});

test('R-1250: one who has lost the connection is not waited for', () => {
  const { game, o, room } = hosted();
  room.emit('peer', { event: 'join', id: 'b', name: 'BO' });
  steps(o, 1);
  room.emit('peer', { event: 'drop', id: 'b', name: 'BO' });
  steps(o, 1);
  steps(o, 1, () => ({ pause: true }));
  steps(o, 1);
  assert.equal(game.state.paused, true);
});

function joined() {
  const { game: hostGame, o: host, room: hostRoom } = hosted();
  hostRoom.emit('peer', { event: 'join', id: 'b', name: 'BO' });
  steps(host, 1);
  const full = hostRoom.sent.find((m) => m.d.t === 'full').d;
  const game = { state: null, view: { playerId: null } };
  const o = createOnline(game, {
    stepped() {},
    ended() {},
    play(state, pid) {
      game.state = state;
      game.view.playerId = pid;
    },
  });
  const room = fakeRoom('b');
  o.attach(room, 'guest');
  room.emit('message', { from: 'a', data: full });
  return { hostGame, host, hostRoom, game, o, room };
}

test('D-264: a guest sees its own input at once, and the real game takes it when the host has stepped it', () => {
  const { host, hostRoom, game, o, room } = joined();
  assert.equal(o.ready, true);
  const was = o.confirmed.ship.shieldOn;
  // BO switches the shield: drawn at once, though the host has not had it yet.
  o.run([{ gunner: { shield: true } }], STEP);
  assert.equal(game.state.ship.shieldOn, !was);
  assert.equal(o.confirmed.ship.shieldOn, was);
  assert.notEqual(game.state, o.confirmed);
  // It reaches the host, which steps it; the steps come back, and the real game has it too.
  o.run([{}, {}], STEP);
  const sent = room.sent.filter((m) => m.d.t === 'in');
  for (const m of sent) hostRoom.emit('message', { from: 'b', data: m.d });
  steps(host, 6);
  const back = hostRoom.sent.filter((m) => m.d.t === 'steps' && m.d.from > 1);
  for (const m of back) room.emit('message', { from: 'a', data: m.d });
  o.run([{}, {}, {}, {}, {}, {}], STEP);
  assert.equal(o.confirmed.ship.shieldOn, !was);
  assert.equal(game.state.ship.shieldOn, !was);
  // What is left to guess is only what this player did after.
  assert.ok(o.mine.every((i) => !i.gunner));
});

test('D-264: the guess never reaches the real game, and a save is of the real game', () => {
  const { game, o } = joined();
  const real = o.confirmed;
  o.run([{ gunner: { shield: true } }, {}], STEP);
  assert.notEqual(game.state, real);
  assert.equal(o.confirmed, real);
  assert.equal(real.events.length, 0);
});

test('D-264: a post taken stays in the guess however many inputs are on their way (found online 2026-11-22)', () => {
  const { game, o } = joined();
  const before = game.state.players.find((p) => p.id === game.view.playerId).post;
  const want = before === 'engineer' ? 'gunner' : 'engineer';
  // The post is asked for, and then a long while of inputs that the host has not stepped yet.
  o.run([{ take: want }], STEP);
  for (let k = 0; k < 20; k++) {
    o.run([{}, {}, {}], STEP);
    assert.equal(game.state.players.find((p) => p.id === game.view.playerId).post, want, `frame ${k}`);
  }
  assert.ok(o.mine.length > 40, 'more than the guess steps in full');
});

// What the screen keeps for a thing, a place or a figure is found again in a fresh copy of the game, as the guess
// is each frame; kept under the object, a guest made the floors of a base anew each frame (found online 2026-11-28).
test('D-264: pictures kept for a place, a thing or a boarder are found again in a copy of the game', async () => {
  const { keeper, tilesOf } = await import('../src/render/keep.js');
  const kept = keeper();
  const place = { planSeed: 77, tiles: ['#..#', '#..#'] };
  const ship = { id: 12, x: 0 };
  const boarder = { player: 1, x: 3 };
  for (const o of [place, ship, boarder]) kept.set(o, 'made for ' + JSON.stringify(o));
  for (const o of [place, ship, boarder]) assert.equal(kept.get(structuredClone(o)), 'made for ' + JSON.stringify(o));
  assert.equal(tilesOf(structuredClone(place)), tilesOf(place), 'the same tiles');
  assert.notEqual(tilesOf({ tiles: ['#.D#', '#..#'] }), tilesOf(place), 'a door opened');
  // Something with nothing to know it by is kept by the object, and let go with it.
  const loose = { x: 1 };
  kept.set(loose, 'loose');
  assert.equal(kept.get(loose), 'loose');
  assert.equal(kept.get({ x: 1 }), undefined);
});

test('B-333: inputs that piled up while the host had no frames are caught up, and none that was pressed is lost', () => {
  const { game, o, room } = hosted();
  room.emit('peer', { event: 'join', id: 'b', name: 'BO' });
  steps(o, 3);
  // The host's tab hidden for 9 s: BO's page went on sending, and asked for the Engineer's post in the middle.
  for (let k = 0; k < (9 * 60) / 3; k++) {
    const list = k === 40 ? [{ take: 'engineer' }, {}, {}] : [{}, {}, {}];
    room.emit('message', { from: 'b', data: { t: 'in', list } });
  }
  for (let f = 0; f < (5 * 60) / 3; f++) {
    room.emit('message', { from: 'b', data: { t: 'in', list: [{}, {}, {}] } });
    steps(o, 3);
  }
  assert.ok(o.queues.get(1).length <= 10, `BO is less than a fraction of a second behind (${o.queues.get(1).length})`);
  assert.equal(game.state.players.find((p) => p.name === 'BO').post, 'engineer', 'the post asked for was taken');
});

test('B-334: two who join between two steps get a place each, and someone gone for good gets theirs back', () => {
  const { game, o, room } = hosted();
  room.emit('peer', { event: 'join', id: 'b', name: 'BO' });
  room.emit('peer', { event: 'join', id: 'c', name: 'CY' });
  steps(o, 3);
  assert.deepEqual(room.data.table, { a: 0, b: 1, c: 2 });
  assert.deepEqual(
    game.state.players.map((p) => [p.id, p.name]),
    [
      [0, 'ADA'],
      [1, 'BO'],
      [2, 'CY'],
    ],
  );
  // BO is gone for good, and comes back later with the same id, as the room gives it.
  room.emit('peer', { event: 'gone', id: 'b', name: 'BO' });
  steps(o, 3);
  room.emit('peer', { event: 'join', id: 'b', name: 'BO' });
  steps(o, 3);
  assert.equal(game.state.players.length, 3, 'no second BO');
  assert.equal(room.data.table.b, 1);
});

test('B-338: a page made host before it has the game goes on from the game the room kept', async () => {
  const { packState } = await import('../src/saves.js');
  const kept = createState(3);
  kept.players[0].name = 'ADA';
  const snapshot = { tick: 500, state: packState({ ...kept, events: [] }) };
  let played = null;
  const game = { state: createState(1), view: { playerId: 0 } };
  const o = createOnline(game, {
    stepped() {},
    ended() {},
    play(state, pid) {
      played = state;
      game.state = state;
      game.view.playerId = pid;
    },
  });
  const room = { ...fakeRoom('b'), room: { data: { table: { a: 0 } } }, player: () => ({ status: 'offline' }) };
  o.attach(room, 'guest');
  o.myName = 'BO';
  room.emit('host', { snapshot });
  assert.equal(o.role, 'host');
  assert.ok(o.ready);
  assert.equal(played.seed, kept.seed, 'the game the room kept');
  steps(o, 3);
  assert.equal(o.table.b, 1, 'with a place of its own');
  assert.ok(game.state.players.some((p) => p.name === 'BO'));
});

test('B-352: a guest on another build of the game is told to reload, and does not play out of step', () => {
  const game = { state: createState(1), view: { playerId: 0 } };
  let ended = false;
  const o = createOnline(game, { stepped() {}, ended: () => (ended = true), play() {} });
  const room = fakeRoom('b');
  o.attach(room, 'guest');
  o.build = 'aaa';
  room.emit('message', { from: 'a', data: { t: 'full', tick: 1, state: null, table: { a: 0, b: 1 }, build: 'bbb' } });
  assert.ok(ended);
  assert.ok(o.lines.some((l) => /RELOAD THE PAGE/.test(l.text)));
});

// ---------- D-331: found by playing with several clients over a bad network (tools/onlinestress.mjs) ----------
const passOn = (hostRoom, room, from = 0) => {
  for (const m of hostRoom.sent.slice(from)) {
    if (m.to && m.to !== 'all' && !m.to.includes(room.me)) continue;
    room.emit('message', { from: hostRoom.me, data: structuredClone(m.d) });
  }
  return hostRoom.sent.length;
};
const text = (s) => JSON.stringify({ ...s, events: [] });
const same = (a, b) => assert.ok(text(a) === text(b), 'the whole game is the same');

test('D-331: a guest that has missed some steps does not go on without them, and gets the whole game', () => {
  const { hostGame, host, hostRoom, o, room } = joined();
  let at = hostRoom.sent.length;
  steps(host, 6);
  at = passOn(hostRoom, room, at);
  steps(o, 8);
  const tick = o.tick;
  // The connection is away for a moment: what the host sends meanwhile never comes.
  steps(host, 30, () => ({ captain: { throttle: 1, turn: 1 } }));
  at = hostRoom.sent.length;
  steps(host, 6);
  at = passOn(hostRoom, room, at);
  steps(o, 8);
  assert.equal(o.tick, tick, 'no step out of the row');
  assert.equal(o.ready, false);
  // The room tells the host that BO is back, and BO gets the game with the next step.
  hostRoom.emit('peer', { event: 'back', id: 'b', name: 'BO' });
  // The first of these is sent at once, with the game after it, and the others three to a message.
  steps(host, 4);
  passOn(hostRoom, room, at);
  steps(o, 20);
  assert.ok(o.ready);
  assert.equal(o.tick, host.tick);
  same(o.confirmed, hostGame.state);
});

test('D-331: a guest without the game asks for it again until it comes', () => {
  const { o, room } = joined();
  room.sent.length = 0;
  o.ready = false;
  o.askAt = 0;
  steps(o, 1);
  steps(o, 1);
  const asked = () => room.sent.filter((m) => m.d.t === 'again').length;
  assert.equal(asked(), 1, 'asked once, and then it waits a while');
  o.askAt = 0;
  o.wait();
  assert.equal(asked(), 2, 'also from a page that has no game to run yet');
});

test('D-331: a game too large for one message of the room comes in pieces', () => {
  const { hostGame, host, hostRoom, o, room } = joined();
  const at = hostRoom.sent.length;
  // As after many systems: their asteroids are kept, about 30 kB for each system.
  hostGame.state.known.push({ id: -1, kind: 'pod', x: 0, y: 0, note: 'Å"\\'.repeat(90_000) });
  hostRoom.emit('peer', { event: 'back', id: 'b', name: 'BO' });
  // The first of these is sent at once, with the game after it, and the others three to a message.
  steps(host, 4);
  for (const m of hostRoom.sent) assert.ok(Buffer.byteLength(JSON.stringify(m.d)) < 256 * 1024 * 0.95);
  assert.ok(hostRoom.sent.some((m) => m.d.t === 'piece'));
  passOn(hostRoom, room, at);
  assert.ok(o.ready);
  steps(o, 8);
  same(o.confirmed, hostGame.state);
});

test('D-331: a new host gives a place to someone who came while there was no host', () => {
  const { o, room, game } = joined();
  const at = [
    { id: 'a', name: 'ADA', status: 'away' },
    { id: 'b', name: 'BO', status: 'online' },
    { id: 'c', name: 'CY', status: 'online' },
  ];
  Object.assign(room, {
    isHost: true,
    room: { hostId: 'b', data: { table: { a: 0, b: 1 } } },
    players: at,
    player: (id) => at.find((p) => p.id === id) || null,
  });
  room.emit('role', { isHost: true });
  assert.equal(o.role, 'host');
  steps(o, 3);
  assert.deepEqual(room.data.table, { a: 0, b: 1, c: 2 });
  assert.deepEqual(
    game.state.players.map((p) => [p.name, p.away !== null]),
    [
      ['ADA', true],
      ['BO', false],
      ['CY', false],
    ],
  );
  const full = room.sent.filter((m) => m.d.t === 'full').at(-1);
  assert.equal(full.d.state.players.length, 3, 'the game they get has them in it');
});

test('D-331: someone gone for good while there was no host is not put in twice', () => {
  const { game, o, room } = hosted();
  room.emit('peer', { event: 'join', id: 'b', name: 'BO' });
  steps(o, 3);
  // No word of `gone` came here, and the room lets BO in as someone new, with the same id.
  room.emit('peer', { event: 'join', id: 'b', name: 'BO' });
  steps(o, 3);
  assert.deepEqual(
    game.state.players.map((p) => p.name),
    ['ADA', 'BO'],
  );
});

test('D-331: a vote that comes before the game does no harm', () => {
  const game = { state: null, view: { playerId: 0 } };
  const o = createOnline(game, { stepped() {}, ended() {}, play() {} });
  const room = fakeRoom('b');
  o.attach(room, 'guest');
  room.emit('message', { from: 'a', data: { t: 'vote', by: 0, yes: [0], passed: false, paused: false } });
  assert.match(o.lines[0].text, /WANTS TO PAUSE/);
});

test('D-331: a key pressed is not lost when several inputs are made into one', () => {
  const pressed = {
    captain: { throttle: 1, dock: true, markAt: null, stop: false },
    away: { grenade: { x: 1, y: 2 }, usePressed: true, mx: 1 },
    shop: [{ action: 'refuel' }],
  };
  const after = {
    captain: { throttle: 0, dock: false, markAt: null, stop: false },
    away: { grenade: null, usePressed: false, mx: 0 },
    shop: [{ action: 'repair' }],
  };
  const both = mergeInput(pressed, after);
  assert.equal(both.captain.dock, true);
  assert.equal(both.captain.throttle, 0, 'what is held is as it was last');
  assert.equal(both.captain.stop, false);
  assert.deepEqual(both.away, { grenade: { x: 1, y: 2 }, usePressed: true, mx: 0 });
  assert.equal(both.shop.length, 2);
});

test('D-331: a guest knows which of its inputs the host has taken, also when the host took several in one step', () => {
  const { host, hostRoom, o, room } = joined();
  const at = hostRoom.sent.length;
  steps(o, 60);
  const sent = room.sent.filter((m) => m.d.t === 'in');
  for (const m of sent) hostRoom.emit('message', { from: 'b', data: m.d });
  // Sixty inputs at once: the host catches up with them.
  steps(host, 30);
  passOn(hostRoom, room, at);
  for (let k = 0; k < 8; k++) steps(o, 6);
  const left = sent.flatMap((m) => m.d.q).filter((q) => q > host.taken[1]).length;
  assert.equal(left, host.queues.get(1).length);
  // What is left to guess: what waits at the host, and what was made since.
  assert.equal(o.mine.length, left + 48);
});

test('D-331 B-336: what is called in in a test game goes into a step, the same for the host and the guest', () => {
  const { hostGame, host, hostRoom, o, room } = joined();
  hostGame.state.test = o.confirmed.test = true;
  const at = hostRoom.sent.length;
  o.ask({ summon: 'fighters' });
  steps(o, 3);
  for (const m of room.sent) hostRoom.emit('message', { from: 'b', data: m.d });
  steps(host, 6);
  passOn(hostRoom, room, at);
  steps(o, 8);
  assert.equal(hostGame.state.vessels.length, 3);
  same(o.confirmed, hostGame.state);
});

test('D-331: the game as it is sent is made whole again to the last digit, and stays small after many systems', () => {
  const s = createState(3);
  for (let k = 1; k < s.sectors.length; k++) {
    arrive(s, k);
    const rock = thingsOf(s, 'rock')[2];
    if (rock) hurtRock(s, rock, 1e6);
    stepPlayers(s, {}, STEP);
  }
  const sent = JSON.stringify(slimState(s));
  same(wholeState(JSON.parse(sent)), s);
  assert.ok(sent.length < 400_000, `${sent.length} characters after ${s.sectors.length} systems`);
});

test('D-331: orders given through a long silence do not pile up past what the room takes', () => {
  const { o, room } = joined();
  o.heardAt = -100;
  for (let k = 0; k < 500; k++) steps(o, 3, () => ({ shop: [{ action: 'buy', item: 'pack' }] }));
  assert.equal(room.sent.filter((m) => m.d.t === 'in').length, 0, 'nothing is sent into the silence');
  assert.equal(o.held.shop.length, 20);
  assert.equal(o.mine.length, 1);
});

test('R-1242 R-1314: someone new gets the place, and the purse, of a player who has been gone for a minute', () => {
  const { game, o, room } = hosted();
  room.player = (id) => ({ status: id === 'b' ? 'dropped' : 'online' });
  room.emit('peer', { event: 'join', id: 'b', name: 'BO' });
  room.emit('peer', { event: 'join', id: 'c', name: 'CY' });
  steps(o, 1);
  const bo = game.state.players.find((p) => p.name === 'BO');
  const purse = (game.state.purses[bo.own] = 777);
  room.emit('peer', { event: 'drop', id: 'b', name: 'BO' });
  steps(o, 1);
  // Too soon: the place is kept.
  room.emit('peer', { event: 'join', id: 'd', name: 'DI' });
  steps(o, 1);
  assert.equal(o.table.d, undefined);
  assert.ok(room.sent.some((m) => m.d.t === 'full' && m.d.state === null && m.to.includes('d')));
  for (let i = 0; i < 61; i++) steps(o, 60);
  room.emit('peer', { event: 'join', id: 'd', name: 'DI' });
  steps(o, 2);
  assert.equal(o.table.d, bo.id);
  assert.equal(o.table.b, undefined);
  assert.deepEqual([game.state.players.length, bo.name, bo.away, bo.post], [3, 'DI', null, 'gunner']);
  assert.equal(game.state.purses[bo.own], purse);
  assert.ok(room.sent.some((m) => m.d.t === 'full' && m.d.state && m.to.includes('d')));
});

test('R-1316: a page thrown out for sending too much at once comes back by itself, but not again and again', async () => {
  const { o, room } = hosted();
  o.code = 'ABCDEF';
  let again = 0;
  o.again = async () => {
    again++;
    const next = fakeRoom('a');
    next.isHost = true;
    o.rejoin(next);
    o.settleBack();
  };
  room.emit('closed', { reason: 'too-many-messages', text: 'x' });
  await o.back;
  assert.notEqual(o.room, room);
  assert.equal(o.role, 'host');
  steps(o, 3);
  assert.ok(
    o.room.sent.some((m) => m.d.t === 'full' && m.d.state),
    'the others get the whole game',
  );
  for (let i = 0; i < 3; i++) {
    o.room.emit('closed', { reason: 'too-many-messages', text: 'x' });
    await o.back;
  }
  assert.equal(again, 3);
  assert.ok(o.closed);
});
