// Everything that exists in space, described as data. A new kind of thing or ship starts here.
// How each kind looks is described the same way in src/render/looks.js.
import { cos, sin } from './maths.js';

// Things: what stands still or drifts. The order here is the order they are stored and handled in.
//   hit      circles, in the thing's own pixels, that shots run into. The frigate only runs into rocks
//   ports    where the frigate's nose can dock, in the thing's own pixels. A docked ship points at the middle
//            of the thing, or at `toward` for a port that has one
//            Both can be a function of the thing, for kinds that come in more than one shape
//   lock     the break-in game that opens it (see breakin.js)
//   inside   it has an interior that the crew can board
//   onMap    the map remembers it as last seen, together with these extra fields
//   label    what it is called when it has no name of its own
//   persist  it is still there when the crew jumps away and comes back
export const THINGS = {
  rock: {
    hit: (rock) => [{ x: 0, y: 0, r: rock.r }],
    persist: true,
  },
  // A wreck has the shape of the ship it was, see HULLS below.
  wreck: {
    hit: (wreck) => HULLS[wreck.hull].hit,
    ports: (wreck) => HULLS[wreck.hull].ports,
    lock: 'pipes',
    inside: true,
    onMap: () => ({}),
    label: 'WRECK',
    persist: true,
  },
  // The standard base (D-217): three round floors under domes, with a ring round them at the height of the middle.
  // See BASE below for its shape.
  station: {
    hit: [{ x: 0, y: 0, r: 212 }],
    ports: (st) => basePorts(st),
    lock: 'code',
    inside: true,
    onMap: (st) => ({ align: st.align, side: st.side, shipyard: st.shipyard, name: st.name }),
    label: 'STATION',
    persist: true,
  },
  // Sprite is 24 x 34.
  pod: {
    hit: [{ x: 0, y: 0, r: 12 }],
    ports: [
      { x: 0, y: -19 },
      { x: 0, y: 19 },
    ],
    lock: 'dial',
    onMap: () => ({}),
    label: 'CARGO POD',
    persist: true,
  },
  salvage: {},
  buoy: { persist: true },
};

// The shape of a standard base in space, in its own pixels, up being its heading (R-1152 to R-1164). A tile
// inside is SCALE pixels outside, so that the outside and the inside agree (R-1157).
//   ring      the ring that turns, at the height of the middle floor: from `ring[0]` to `ring[1]` out
//   ports     the four ports on the ring for ships, on the diagonals. Each leads by the bridge to the airlock
//   bridge    which way the bridge runs from the airlock to the ring: up and to the left
//   arms      the four cargo arms that freighters dock at, straight out from the basement under the ring
//   yard      the port in the building dock of a shipyard, to the right, with an airlock of its own
//   guns      the ten places for guns: four on the basement, four on the edge of the middle between the ports,
//             and two heavy ones on the top. The large gun stands on its own in the middle of the top
//   domes     how far each floor reaches, the basement, the middle and the top
const SCALE = 5.95;
const ring = (r, a) => ({ x: cos(a) * r, y: sin(a) * r });
const DIAGONALS = [-3, -1, 1, 3].map((k) => (k * Math.PI) / 4);
export const BASE = {
  scale: SCALE,
  ring: [36 * SCALE, 39 * SCALE],
  ports: DIAGONALS.map((a) => ({ ...ring(39.6 * SCALE, a), toward: { x: 0, y: 0 } })),
  bridge: DIAGONALS[0],
  arms: [
    { x: 0, y: -240 },
    { x: 240, y: 0 },
    { x: 0, y: 240 },
    { x: -240, y: 0 },
  ],
  yard: { x: 44 * SCALE, y: 0, toward: { x: 0, y: 0 }, airlock: 1 },
  guns: [
    [-25, -17.5],
    [24, 16.5],
    [24, -17.5],
    [-25, 16.5],
    [10.5, -26.5],
    [-11.5, 25.5],
    [25.5, 10.5],
    [-26.5, -11.5],
    [-10, -10.5, true],
    [9.5, 9.5, true],
  ].map(([x, y, heavy]) => ({ x: Number(x) * SCALE, y: Number(y) * SCALE, heavy: !!heavy })),
  cannon: { x: 0, y: 0, heavy: true, cannon: true },
  domes: [35.6 * SCALE, 29 * SCALE, 16 * SCALE],
};
// The ports of a base right now: those on the ring, turned with it, and the building dock of a shipyard.
export function basePorts(st) {
  const turn = st.ring || 0;
  const c = cos(turn),
    s = sin(turn);
  const out = BASE.ports.map((p) => ({ ...p, x: p.x * c - p.y * s, y: p.x * s + p.y * c }));
  if (st.shipyard) out.push(BASE.yard);
  return out;
}

// The hulls that wrecks come in, nose up. `ship` is the class of ship that leaves that wreck when it is
// destroyed, and `risk` how dangerous such a wreck can be to board: a small hull holds less, and fewer guards.
export const HULLS = {
  // An old hull that nobody can put a name to. Sprite is 80 x 140.
  hull: {
    hit: [
      { x: 0, y: -40, r: 22 },
      { x: 0, y: 0, r: 28 },
      { x: 0, y: 40, r: 26 },
    ],
    ports: [{ x: -33, y: 10, toward: { x: 0, y: 10 } }],
    risk: [1, 3],
  },
  // Sprite is 64 x 78.
  gunboat: {
    ship: 'gunboat',
    hit: [{ x: 0, y: 0, r: 22 }],
    ports: [{ x: -23, y: -4, toward: { x: 0, y: -4 } }],
    risk: [1, 2],
  },
  // Sprite is 80 x 160. The stern has broken off and drifted a little.
  freighter: {
    ship: 'freighter',
    hit: [
      { x: 0, y: -52, r: 20 },
      { x: 0, y: -18, r: 24 },
      { x: 2, y: 22, r: 24 },
      { x: 4, y: 56, r: 24 },
    ],
    ports: [{ x: -26, y: -3, toward: { x: 0, y: -3 } }],
    risk: [2, 3],
  },
};

// Ship classes, other than the crew's own frigate.
//   brain     how it flies and fights (see vessels.js)
//   length    from nose to stern in pixels, for the classes that dock at stations
//   tierHp    it gets tougher in later sectors
//   salvage   what it leaves behind: a fixed count, or one piece with some chance, worth `value` credits
//   aloof     it does not swerve to keep its distance to other ships
export const SHIPS = {
  fighter: {
    name: 'FIGHTER',
    brain: 'fighter',
    hp: 24,
    tierHp: true,
    radius: 13,
    speed: 135,
    attackSpeed: 160,
    turn: 2.4,
    dmg: 5,
    burst: 3,
    burstGap: 0.13,
    cooldown: 1.9,
    bounty: 18, // EN5, after D-328: was 5
    boom: { size: 26, dur: 0.7 },
    salvage: { chance: 0.35, value: [10, 25] },
  },
  gunboat: {
    name: 'GUNBOAT',
    brain: 'gunboat',
    hp: 90,
    tierHp: true,
    radius: 20,
    speed: 85,
    turn: 1.2,
    dmg: 9,
    cooldown: 1.0,
    range: 380,
    bounty: 55, // EN5, after D-328: was 25
    boom: { size: 40, dur: 0.7 },
    salvage: { count: 2, value: [20, 40] },
    // A destroyed gunboat is left drifting as a wreck that can be boarded.
    leavesWreck: true,
  },
  // A slow cargo ship that carries containers on a spine. Unarmed. Sprite is 64 x 140.
  freighter: {
    name: 'FREIGHTER',
    brain: 'trader',
    hp: 140,
    radius: 26,
    length: 140,
    speed: 55,
    turn: 0.7,
    dmg: 0,
    cooldown: 0,
    bounty: 0,
    boom: { size: 50, dur: 0.9 },
    salvage: { count: 3, value: [15, 35] },
    aloof: true,
    leavesWreck: true,
  },
  // Sprite is 96 x 168.
  cruiser: {
    name: 'CRUISER',
    brain: 'cruiser',
    hp: 1400,
    radius: 44,
    speed: 38,
    turn: 0.5,
    dmg: 8,
    cooldown: 1.2,
    range: 520,
    // Seconds between each pair of fighters it launches.
    launchEvery: 22,
    guns: [
      { x: -28, y: 6 },
      { x: 28, y: 6 },
      { x: 0, y: -58 },
    ],
    bounty: 500,
    boom: { size: 110, dur: 1.6 },
    salvage: { count: 6, value: [20, 80] },
    aloof: true,
    // Destroying it wins the game.
    boss: true,
  },
};
