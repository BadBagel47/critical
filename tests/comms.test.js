// The comms panel and the fixed places on the screen (D-321, R-1297, UI2–UI5).
import test from 'node:test';
import assert from 'node:assert/strict';
import { commsIsOpen, toggleComms, createComms, COMMS_QUIET } from '../src/render/comms.js';
import { edgeSpot, setKeepOut, covered, claim, PLAY } from '../src/render/zones.js';

const view = (...at) => ({ messages: at.map((t) => ({ text: 'NEWS', at: t })), comms: createComms() });

test('R-1297: the comms panel opens with news, folds when it has been quiet a while, and U works it by hand', () => {
  const v = view();
  assert.equal(commsIsOpen(v, 0), false, 'nothing to tell');
  v.messages.push({ text: 'NEWS', at: 10 });
  assert.equal(commsIsOpen(v, 10.5), true, 'news opens it');
  assert.equal(commsIsOpen(v, 10 + COMMS_QUIET + 0.1), false, 'and quiet folds it');
  toggleComms(v, 30);
  assert.equal(commsIsOpen(v, 99), true, 'opened by hand it stays open');
  toggleComms(v, 100);
  assert.equal(commsIsOpen(v, 100.5), false, 'folded by hand');
  v.messages.push({ text: 'MORE', at: 101 });
  assert.equal(commsIsOpen(v, 101.2), true, 'until something new comes');
});

test('R-1297: the arrows at the edge stay on the play area and beside a panel, and words never lie on words', () => {
  setKeepOut([{ x: 8, y: 56, w: 172, h: 136 }]);
  // Far off to the left, level with the comms panel: put beside it, not on it.
  const left = edgeSpot(-500, 120);
  assert.ok(left.x > 8 + 172, 'beside the panel');
  // Far below: on the bottom edge of the play area, above the panels.
  const down = edgeSpot(320, 2000);
  assert.ok(down.y <= PLAY.y + PLAY.h && down.y > PLAY.y + PLAY.h - 20);
  assert.equal(covered(20, 100, 20, 8), true, 'under the comms panel');
  assert.equal(covered(300, 150, 20, 8), false, 'in the open');
  assert.equal(covered(300, 340, 20, 8), true, 'down among the panels');
  assert.equal(claim(300, 200, 40, 10), true);
  assert.equal(claim(320, 204, 40, 10), false, 'words on words');
  setKeepOut([]);
  assert.equal(claim(320, 204, 40, 10), true, 'a new frame starts afresh');
});

test('R-1298: rows of keys and texts the owner took away are not drawn; the keys are in the help on H', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8');
  const gone = {
    'render/hud.js': ["'M  MAP    J  STARS'", 'W S THROTTLE  ·  A D TURN', 'IN SIGHT', 'KILLS  ${state.kills}   '],
    'render/instruments.js': ["'C  SET A COURSE'"],
    'render/engineer.js': ['LEFT RIGHT PICK  ·  UP DOWN POWER'],
    'render/boarding.js': ['QUIET AND QUICK WITH LOCKS AND MACHINES'],
    'render/inside-hud.js': ["'W A S D MOVE  ·  CLICK FIRE  ·  G GRENADE'"],
    'events.js': ["['BOARDING', WARM]"],
  };
  for (const [file, texts] of Object.entries(gone))
    for (const t of texts) assert.ok(!read(file).includes(t), `${file}: ${t}`);
  const help = read('render/hud.js');
  for (const key of [
    'M  MAP',
    'J  STAR MAP',
    'C  COURSE',
    'W S  THROTTLE',
    'LEFT RIGHT  PICK A SYSTEM',
    'G  GRENADE',
    'U  COMMS',
  ])
    assert.ok(help.includes(key), 'in the help: ' + key);
});

test("R-1307: the Warden scan box lies under the comms panel, and the Gunner's targets under the sensor lines", async () => {
  const { scanRect } = await import('../src/render/scan.js');
  const { COMMS } = await import('../src/render/comms.js');
  const { statusKeepOut } = await import('../src/render/hud.js');
  const { createState } = await import('../src/sim/state.js');
  const { makeVessel } = await import('../src/sim/vessels.js');
  const meet = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const s = createState(1);
  s.scan = { by: 1, left: 8, hidden: false };
  assert.ok(!meet(scanRect(s), COMMS), 'the scan box is clear of the comms panel at its biggest');
  // A bounty on the crew puts lines in the sensor strip; a pirate close by puts a row in the targets.
  s.bounty = { amount: 300, hunters: 0 };
  s.vessels.push(makeVessel(s, 'gunboat', s.ship.x + 100, s.ship.y, 'pirate'));
  const font = { width: (t) => String(t).length * 6 };
  const rects = statusKeepOut(s, font, 'gunner');
  assert.equal(rects.length, 3, 'the minimap, the sensor lines and the targets are all kept clear');
  const [, sensors, targets] = rects;
  assert.ok(!meet(sensors, targets), 'the targets are under the sensor lines');
});
