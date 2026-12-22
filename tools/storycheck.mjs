// The story checker (D-329): makes thousands of main stories, of every premise, on every map size and from many
// seeds, and looks for what a player would trip over.
//
//   node tools/storycheck.mjs [--n N] [--walk W] [--from S]
//
//   --n      seeds per map size (default 500). Each seed gives the game's own story and one story of each premise.
//   --walk   seeds per map size that are also played through in the real game, every way through the choices
//            (default 60).
//   --from   the first seed (default 1).
//
// The run for docs/story-check.md was --n 1000 --walk 300: 12000 stories, about three minutes.
//
// What is checked, for every story and every way through its choices:
//   gaps          the story's own check (checkStory), names left as {name}, undefined or null in a text, empty
//                 texts, a base that is not in its system, a system not on the map, letters the font lacks, and
//                 slips in the text such as " ." or a word twice in a row.
//   repetition    which line of each list of lines comes out: how many of the lines are used, how evenly, and how
//                 often the same line comes twice in one story. Also any sentence that comes twice in a story.
//   names         two people, ships or things with the same name in one story, two people who share a first or a
//                 last name, a thing named like a ship of the story, and names that are also systems or bases.
//   completable   a system that cannot be reached without the end, a base of the wrong side, a region without a
//                 base to ask in for a step without a mark; and, for --walk, the story played in the real game
//                 (createState and the steps of tests/questline.test.js): every step is done by doing what it asks,
//                 the base is there and lets the crew in, and the wreck or ship the step needs is put out.
//   the card      every card and the log, wrapped with the game's own font, fit in their box.
import { readFileSync } from 'node:fs';
import { createState } from '../src/sim/state.js';
import { step } from '../src/sim/step.js';
import { arrive } from '../src/sim/sectors.js';
import { thingsOf } from '../src/sim/things.js';
import { PIRATE, FACTIONS } from '../src/sim/sides.js';
import { currentStep, chooseStory, spotOf, storyOf } from '../src/sim/questline.js';
import { regionLayout } from '../src/sim/world.js';
import { createStory, checkStory, pathsOf, sectorsFor, SORTS, NAME_POOLS } from '../src/sim/story.js';
import { PREMISES, VOICES, MOTIVES, LOSSES, TEMPLATES } from '../src/sim/storytext.js';
import { BitmapFont } from '../src/font.js';
import { wrap } from '../src/render/story.js';
import { VIEW_W, VIEW_H } from '../src/config.js';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? Number(process.argv[i + 1]) : fallback;
};
const N = arg('--n', 500);
const WALK = arg('--walk', 60);
const FROM = arg('--from', 1);
const SIZES = ['short', 'medium', 'long'];
const started = Date.now();

// ---------- what is found ----------
const found = {};
const note = (kind, what, example) => {
  const k = `${kind}: ${what}`;
  const f = (found[k] ||= { kind, what, count: 0, examples: [] });
  f.count++;
  if (f.examples.length < 3 && example) f.examples.push(example);
};

// ---------- the lines of the script, as patterns ----------
// Each list of lines is a slot. A text that came out of the story is traced back to the slot and line it was made
// from by turning each line into a pattern where every {name} matches anything.
const slots = [];
const addSlot = (name, lines, kind = 'scene') => {
  const list = Array.isArray(lines) ? lines : [lines];
  slots.push({
    name,
    kind,
    lines: list,
    res: list.map(
      (t) =>
        new RegExp(
          '^' +
            t
              .replace(/[.*+?^$()|[\]\\]/g, '\\$&')
              .replace(/\{(\w+)\}/g, '(.+?)')
              .replace(/[{}]/g, '\\$&') +
            '$',
        ),
    ),
  });
};
const T = TEMPLATES;
// The clue to a step without a mark first, since it can look like a lead with more after it.
addSlot(
  'lead.hidden',
  (T.UNNAMED || ['Nobody will say which system.']).map((u) => `{clue} ${u}`),
);
for (const [p, d] of Object.entries(PREMISES)) {
  addSlot(`hook.${p}`, d.hooks);
  for (const [act, list] of Object.entries(d.color)) addSlot(`color.${p}.${act}`, list);
}
for (const [sort, list] of Object.entries(T.OPENERS)) addSlot(`opener.${sort}`, list);
for (const [tw, line] of Object.entries(T.TWIST_OPENERS)) addSlot(`twist.${tw}`, line);
for (const [sort, list] of Object.entries(T.CLUE_WRAPS)) addSlot(`clueWrap.${sort}`, list);
for (const [token, list] of Object.entries(T.LEADS)) addSlot(`lead.${token}`, list);
addSlot('cooled', T.COOLED);
addSlot('snubbed', T.SNUBBED, 'radio');
// The voices: one slot for each thing a role says, with the lines of every voice of that role.
for (const role of Object.keys(VOICES)) {
  const moments = new Set(Object.values(VOICES[role]).flatMap((v) => Object.keys(v)));
  for (const m of moments)
    addSlot(
      `voice.${role}.${m}`,
      Object.values(VOICES[role]).flatMap((v) => (v[m] === undefined ? [] : [v[m]].flat())),
      'radio',
    );
}
// Lines written in the code, not in a list: one line each, so that they show up when they come often.
addSlot('hook.waiting', '{contact}, {trade}, is waiting at {base}.');
addSlot('raid.reveal', 'Beside the star map lies the rest of the story. {rest}');
addSlot('raid.map', 'With the map, the way to {end} is open.');
const traceCache = new Map();
// The slot and line a text was made from, or null.
function trace(text) {
  if (traceCache.has(text)) return traceCache.get(text);
  let out = null;
  for (const s of slots) {
    const k = s.res.findIndex((re) => re.test(text));
    if (k >= 0) {
      out = { slot: s.name, line: k };
      break;
    }
  }
  if (traceCache.size < 200000) traceCache.set(text, out);
  return out;
}
const unquote = (t) => (t.length > 1 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t);
// The option's own words, and the lead in it.
const OPTION = /^Give it to (.+?): \+\d+ with them, -\d+ with (.+?)\. (.*)$/;

// The texts of a step that the crew reads, with where each comes from: scene, radio, goal, fallback, clue.
// `pick` is the option taken at a choice, on a way through; without it both options count.
function textsOf(st, pick = null) {
  const out = [];
  for (const t of st.scene || []) out.push({ where: 'scene', text: t });
  if (st.cooled) out.push({ where: 'scene', text: st.cooled.text });
  for (const o of (st.options || []).filter((_, j) => pick === null || j === pick)) {
    const m = o.text.match(OPTION);
    out.push({ where: 'option', text: o.text, lead: m ? m[3] : null });
    for (const r of o.radio) out.push({ where: 'radio', text: r.text, from: r.from });
  }
  for (const r of st.radio || []) out.push({ where: 'radio', text: r.text, from: r.from });
  out.push({ where: 'goal', text: st.goal });
  if (st.goalFound) out.push({ where: 'goal', text: st.goalFound });
  out.push({ where: 'fallback', text: st.fallback });
  if (st.clue) out.push({ where: 'clue', text: st.clue });
  return out;
}
// The slot and line of a text, looking inside an option for its lead.
const traceText = (t) => trace(t.lead || t.text) || trace(unquote(t.text));

// ---------- the font ----------
const root = new URL('../', import.meta.url).pathname;
const font = new BitmapFont(null, JSON.parse(readFileSync(root + 'assets/font.json', 'utf8')));
const glyphs = new Set(Object.keys(font.meta.glyphs));
// The box of the card and the log (src/render/story.js).
const BOX = { x: 48, y: 22, w: VIEW_W - 96, h: VIEW_H - 44 };
const PROMPT_Y = BOX.y + BOX.h - 14;
const LINE_H = font.meta.height * font.unit;

// How far down the card of a step reaches: its scene, and then either the two options or the radio. Returns the
// bottom of the last line of text. The same steps as drawStoryCard.
function cardBottom(st, choosing, pick) {
  const width = BOX.w - 28;
  let y = BOX.y + 12 + 16;
  let bottom = y;
  const para = (text) => {
    const n = wrap(font, text, width).length;
    bottom = y + (n - 1) * 11 + LINE_H;
    y += n * 11 + 4;
  };
  for (const p of st.scene) para(p);
  if (choosing)
    for (const o of st.options) {
      const n = wrap(font, `1  GIVE IT TO ${FACTIONS[o.side].name}`, width - 12).length;
      bottom = y + n * 11 + 8;
      y += n * 11 + 8 + 6;
    }
  else {
    const radio = [...st.radio, ...(st.options && pick !== null ? st.options[pick].radio : [])];
    for (const r of radio) para(`RADIO  ${r.from}:  ${r.text}`);
  }
  return bottom;
}
// How far down the log reaches with the story's part, at a step, before the side missions (drawStoryLog).
function logBottom(path, k, story) {
  const width = Math.round(BOX.w * 0.58) - 28;
  let y = BOX.y + 40 + 14;
  const line = (t) => (y += 11 * wrap(font, t, width).length);
  const st = path[k];
  if (st) {
    line(st.goal);
    if (st.goalFound) line(st.goalFound);
    if (st.hidden) line(st.fallback);
  } else line('THE WAY TO THE END IS OPEN.');
  y += 6;
  const done = path.slice(0, k);
  const clues = story.clues.filter((c) => done.some((d) => d.index === c.index));
  if (clues.length) {
    y += 13;
    for (const c of clues) line('·  ' + c.text);
    y += 6;
  }
  // The steps done are shown as many as fit above the side missions (B-363), so only what comes before them can
  // push the side missions out.
  // The side missions' heading and one line under it.
  return y + 13;
}

// ---------- the counts ----------
const use = {}; // slot -> line -> times used, over every step of every story
const repeats = {}; // slot -> ways through a story where a line of the slot came twice or more
const sentenceTwice = { stories: 0, ways: 0, top: {} };
let stories = 0;
let ways = 0;
let steps = 0;
const card = {
  worst: -Infinity,
  worstAt: '',
  over: 0,
  cards: 0,
  logWorst: -Infinity,
  logWorstAt: '',
  logOver: 0,
  logs: 0,
};
const names = { sharedPart: 0, peoplePerStory: [], storiesWithShared: 0 };
const pools = { items: {} };

// The words of a sentence-ending text, for finding the same sentence twice.
const sentences = (t) => t.split(/(?<=[.!?]"?)\s+(?=["A-Z])/).filter((x) => x.length > 12);

function checkTexts(story, label) {
  const all = [...story.steps.flatMap((st) => st.branches || [st])];
  for (const st of all)
    for (const t of textsOf(st)) {
      const x = t.text;
      if (typeof x !== 'string' || !x.trim()) {
        note('gap', `empty ${t.where} text`, `${label} step ${st.index + 1} (${st.sort})`);
        continue;
      }
      if (/\{\w+\}/.test(x)) note('gap', `a {name} left in a ${t.where} text`, `${label}: ${x}`);
      if (/\bundefined\b|\bnull\b|\bNaN\b|\[object/.test(x)) note('gap', `undefined/null in a ${t.where} text`, x);
      if (/\s[.,;:!?]/.test(x.replace(/ · /g, ''))) note('text', `space before a stop in a ${t.where} text`, x);
      if (/ {2}/.test(x)) note('text', `two spaces in a ${t.where} text`, x);
      if (/,,|\.\.(?!\.)|,\.|\.,/.test(x)) note('text', `doubled stop in a ${t.where} text`, x);
      const twice = x.match(/\b(\w+) \1\b/i);
      if (twice && !/^(THE|A)$/i.test(twice[1]) && !/'/.test(twice[0]))
        note('text', `a word twice in a row ("${twice[0]}")`, x);
      if (/\bTHE (WARDENS|DRIFTERS) (has|does|is|was|keeps|offers)\b/.test(x))
        note('text', 'a faction named in the plural with a verb in the singular', x);
      if (/\b(the|a) (THE|A|AN) [A-Z]/.test(x)) note('text', `an article before a name with its own ("the THE")`, x);
      if (!/[.!?"]$/.test(x)) note('text', `a ${t.where} text without a stop at the end`, x);
      for (const ch of x.toUpperCase())
        if (!glyphs.has(ch) && ch !== ' ') note('gap', `a letter the font lacks: ${ch}`, x);
      if (t.where === 'scene' || t.where === 'radio' || t.where === 'option') {
        const tr = traceText(t);
        if (!tr) note('trace', `a ${t.where} text the checker could not trace to a line`, x);
        else {
          const u = (use[tr.slot] ||= {});
          u[tr.line] = (u[tr.line] || 0) + 1;
        }
      }
    }
  for (const t of [story.reveal, ...story.clues.map((c) => c.text)]) {
    if (!t || /\{\w+\}|undefined|null/.test(t)) note('gap', 'a broken clue or reveal', `${label}: ${t}`);
  }
}

// Within one way through: the same line of a slot twice, and the same sentence twice.
function checkRepeats(path, story, label) {
  const seen = {};
  const said = {};
  for (const [k, st] of path.entries())
    for (const t of textsOf(st, st.options ? story.steps[k + 1].branches.indexOf(path[k + 1]) : null)) {
      if (t.where === 'goal' || t.where === 'fallback' || t.where === 'clue') continue;
      const tr = traceText(t);
      if (tr) {
        const k = `${tr.slot}#${tr.line}`;
        seen[k] = (seen[k] || 0) + 1;
      }
      for (const s of sentences(t.lead || t.text)) said[s] = (said[s] || 0) + 1;
    }
  const slotHit = new Set();
  for (const [k, n] of Object.entries(seen)) if (n > 1) slotHit.add(k.split('#')[0]);
  for (const s of slotHit) repeats[s] = (repeats[s] || 0) + 1;
  const dup = Object.entries(said).filter(([, n]) => n > 1);
  if (dup.length) {
    sentenceTwice.ways++;
    for (const [s] of dup) {
      // Names vary; the rest is what repeats.
      const shape = s.replace(/\b[A-Z][A-Z' -]*[A-Z]\b/g, 'X');
      sentenceTwice.top[shape] = (sentenceTwice.top[shape] || 0) + 1;
    }
    if (!sentenceTwice.example) sentenceTwice.example = `${label}: ${dup[0][0]}`;
  }
  return dup.length > 0;
}

// A line at the second choice that says the crew did the same at the first ("Twice now", "Again?") must be true on
// this way through: the contact's side got the item both times, or was left out both times, and the side that
// says "That is twice now" was left out both times.
function checkTwice(path, story, label) {
  const picks = [];
  path.forEach((st, k) => {
    if (st.sort !== 'choose') return;
    const j = story.steps[k + 1].branches.indexOf(path[k + 1]);
    picks.push({ st, j, given: st.sides[j], left: st.sides[1 - j] });
  });
  if (picks.length < 2) return;
  const [a, b] = picks;
  for (const r of b.st.options[b.j].radio) {
    if (!/\b(twice|again)\b/i.test(r.text)) continue;
    const contact = story.cast.contact.side;
    const holds =
      r.from === story.cast.contact.name ? (a.given === contact) === (b.given === contact) : a.left === b.left;
    if (!holds)
      note('text', 'a line at the second choice says "twice" or "again", and it is not so', `${label}: ${r.text}`);
  }
}

// The names of a story: two of the same, shared parts, things named like ships, and names on the map.
function checkNames(story, sectors, label) {
  const all = story.steps.flatMap((st) => st.branches || [st]);
  const people = new Map(); // name -> roles
  const add = (name, role) => {
    if (!name) return;
    if (!people.has(name)) people.set(name, new Set());
    people.get(name).add(role);
  };
  const c = story.cast;
  add(c.contact.name, 'contact');
  add(c.rival.name, 'rival');
  add(c.villain.name, 'villain');
  if (story.truth.culprit !== 'rival') add(story.truth.name, 'culprit');
  for (const st of all) {
    if (st.who && !st.isContact) add(st.who, `who@${st.index}`);
    if (st.owner) add(st.owner, `owner@${st.index}`);
    if (st.sort === 'fight' && st.target && st.target.includes("'")) add(st.target, `target@${st.index}`);
  }
  // A person that two steps of the same index have is one person in two branches, so only the name counts.
  const plain = (n) => n.replace(/ '[^']*'/, '');
  const list = [...people.keys()];
  names.peoplePerStory.push(list.length);
  const plains = list.map(plain);
  if (new Set(plains).size < plains.length)
    note('names', 'a pirate and a person with the same first and last name', label);
  const given = {};
  const family = {};
  for (const p of plains) {
    const [g, ...f] = p.split(' ');
    given[g] = (given[g] || 0) + 1;
    family[f.join(' ')] = (family[f.join(' ')] || 0) + 1;
  }
  const shared = Object.values(given).filter((n) => n > 1).length + Object.values(family).filter((n) => n > 1).length;
  if (shared) {
    names.storiesWithShared++;
    names.sharedPart += shared;
    if (!names.example) names.example = `${label}: ${plains.join(', ')}`;
  }
  // Ships: the rival's, those to board, the wrecks, and the fight targets that are ships.
  const ships = new Map();
  const ship = (n, at) => n && (ships.get(n) || ships.set(n, new Set()).get(n)).add(at);
  ship(c.rival.ship, 'rival');
  for (const st of all) {
    if (st.sort === 'board') ship(st.target, st.index);
    if (st.sort === 'search') ship(st.wreck, st.index);
  }
  for (const [n, at] of ships)
    if (at.size > 1 && !(at.size === 2 && at.has('rival')))
      note('names', 'two ships with the same name', `${label}: ${n}`);
  if (ships.has(`THE ${story.thing}`))
    note('names', `the ${story.premise}'s own name is also a ship or wreck of the story`, `${label}: ${story.thing}`);
  // Items and signals: a new one each time, never the same name for two different things.
  const items = new Map();
  for (const st of all)
    if (st.item && (st.sort === 'acquire' || (st.gives === 'item' && st.item !== st.carries))) {
      if (!items.has(st.item)) items.set(st.item, new Set());
      items.get(st.item).add(st.index);
    }
  for (const [n, at] of items)
    if (at.size > 1) note('names', 'the same item name for two different things in a story', `${label}: ${n}`);
  const pi = (pools.items[story.premise] ||= { stories: 0, max: 0, sum: 0 });
  pi.stories++;
  pi.sum += items.size;
  pi.max = Math.max(
    pi.max,
    [...items.values()].reduce((a, s) => a + s.size, 0),
  );
  const signals = new Map();
  for (const st of all)
    if (st.signal) {
      if (!signals.has(st.signal)) signals.set(st.signal, new Set());
      signals.get(st.signal).add(st.index);
    }
  for (const [n, at] of signals) if (at.size > 1) note('names', 'the same signal twice in a story', `${label}: ${n}`);
  // Names on the map: a system or a base with the same name, or with the ship's or gang's word in it.
  const mapNames = new Set(sectors.flatMap((x) => [x.name, ...x.plan.map((p) => p[3])]));
  const mapWords = new Set([...mapNames].flatMap((n) => n.split(' ')));
  const story_names = [...list.map(plain), ...ships.keys(), story.thing, ...items.keys()];
  for (const st of all) if (st.sort === 'fight' && st.target && !st.target.includes("'")) story_names.push(st.target);
  // A base the story sends the crew to that has the name of a system (world.js names both from the same words).
  const systemNames = new Set(sectors.map((x) => x.name));
  if (all.some((st) => st.base && systemNames.has(st.base)))
    note('names (map)', 'a base of the story has the same name as a system on the map', label);
  for (const n of story_names) {
    const core = n.replace(/^THE /, '');
    if (mapNames.has(n) || mapNames.has(core))
      note('names', 'a name of the story that is also a system or a base', `${label}: ${n}`);
    else if (/^THE /.test(n) && core.split(' ').some((w) => w.length > 3 && mapWords.has(w)))
      note('names-soft', 'a ship or gang with a word that is also in a system or base name', `${label}: ${n}`);
  }
}

// ---------- can it be done, on the map ----------
function hopsAvoiding(sectors, from, avoid) {
  const hops = sectors.map(() => Infinity);
  hops[from] = 0;
  const todo = [from];
  while (todo.length) {
    const i = todo.shift();
    if (i === avoid && i !== from) continue;
    for (const j of sectors[i].links)
      if (hops[j] === Infinity) {
        hops[j] = hops[i] + 1;
        todo.push(j);
      }
  }
  return hops;
}
function checkPlaces(story, sectors, size, label) {
  const end = sectors.findIndex((x) => x.boss);
  const reach = hopsAvoiding(sectors, 0, end);
  const lay = regionLayout(sectors, size);
  for (const path of pathsOf(story))
    path.forEach((st) => {
      const sys = sectors[st.system];
      if (!sys) return note('completable', 'a step in a system that is not on the map', label);
      if (reach[st.system] === Infinity) note('completable', 'a step that can only be reached through the end', label);
      const place = SORTS[st.sort].place;
      if (st.base) {
        const entry = sys.plan.find((p) => p[3] === st.base);
        if (!entry) note('completable', 'a base that is not in its system', `${label}: ${st.base}`);
        else if (place === 'pirate' && entry[0] !== PIRATE)
          note('completable', "a raid on a base that is not the pirates'", label);
        else if (place !== 'pirate' && entry[0] === PIRATE)
          note('completable', 'a visit to a pirate base', `${label}: ${st.base}`);
      }
      if (st.hidden) {
        const hops = hopsAvoiding(sectors, st.hidden.from, end)[st.system];
        if (hops !== st.hidden.hops) note('completable', 'a clue counts the jumps through the end', label);
        const askable = sectors.some(
          (x) => !x.boss && lay.nameOf(x.id) === st.hidden.region && x.plan.some(([side]) => side !== PIRATE),
        );
        if (!askable) note('completable', 'a step without a mark in a region without a base to ask in', label);
      }
    });
  if (!sectors.some((x) => x.plan.some((p) => p[3] === story.truth.base)))
    note('gap', "the base the culprit's money went through is not on the map", label);
}

// ---------- the story played in the game ----------
const DT = 1 / 20;
const quiet = (s) => {
  s.spawn.timer = s.raidTimer = s.traffic.timer = s.siegeTimer = 1e9;
  return s;
};
const tick = (s) => step(s, {}, DT);
// Do what a step asks for, as tests/questline.test.js does; returns what went wrong, or null.
function doStep(s, pick) {
  const st = currentStep(s);
  if (s.sector !== st.system) {
    arrive(s, st.system);
    quiet(s);
  }
  s.ship.docked = null;
  let wrong = null;
  if (['talk', 'acquire', 'deliver', 'choose'].includes(st.sort)) {
    const base = thingsOf(s, 'station').find((x) => x.name === st.base);
    if (!base) return `the base of a ${st.sort} step is not there`;
    if (base.closed || base.align === 'hostile') wrong = `the base of a ${st.sort} step does not let the crew in`;
    s.ship.docked = base.id;
    tick(s);
    if (st.sort === 'choose') {
      if (!s.story.choosing) return 'docked at a choice, it does not wait for one';
      chooseStory(s, pick);
    }
  } else if (st.sort === 'search') {
    tick(s);
    const w = thingsOf(s, 'wreck').find((x) => x.story === st.index);
    if (!w) return 'no wreck put out to search';
    s.ship.docked = w.id;
    tick(s);
  } else if (st.sort === 'scan') {
    Object.assign(s.ship, spotOf(s, st));
    tick(s);
  } else if (st.sort === 'fight' || st.sort === 'board') {
    tick(s);
    const v = s.vessels.find((x) => x.story === st.index);
    if (!v) return 'no ship put out to shoot down';
    if (Math.hypot(v.x, v.y) > s.sectors[st.system].radius) wrong = 'the ship is put out beyond the system';
    s.vessels = s.vessels.filter((x) => x !== v);
    s.events.push({ type: 'kill', id: v.id });
    tick(s);
  } else if (st.sort === 'raid') {
    s.charts.push(s.sectors.find((x) => x.boss).id);
    tick(s);
  }
  s.events = [];
  return wrong;
}
let walked = 0;
function walk(seed, size) {
  const probe = createState(seed, { size });
  const story = storyOf(probe);
  if (!story) return note('completable', 'the game makes no story', `${size} ${seed}`);
  // The game's story is the one the checker reads.
  const own = createStory(sectorsFor(seed, size), seed, size);
  if (JSON.stringify(own.steps) !== JSON.stringify(story.steps))
    note('completable', 'the game and the checker make different stories', `${size} ${seed}`);
  const choices = story.steps.filter((st) => st.sort === 'choose').length;
  for (let bits = 0; bits < 2 ** choices; bits++) {
    const s = quiet(createState(seed, { size }));
    let made = 0;
    let guard = 0;
    while (!s.story.finished && guard++ < 40) {
      const at = s.story.at;
      const pick = (bits >> made) & 1;
      if (currentStep(s).sort === 'choose') made++;
      const wrong = doStep(s, pick);
      if (wrong) note('completable', `in the game: ${wrong}`, `${size} seed ${seed} step ${at + 1}`);
      if (s.story.at !== at + 1) {
        note(
          'completable',
          'in the game: a step is not done by doing what it asks',
          `${size} seed ${seed} step ${at + 1}`,
        );
        break;
      }
    }
    if (!s.story.finished) note('completable', 'in the game: the story does not end', `${size} seed ${seed}`);
    walked++;
  }
}

// ---------- run ----------
for (const size of SIZES)
  for (let seed = FROM; seed < FROM + N; seed++) {
    const sectors = sectorsFor(seed, size);
    for (const premise of [null, ...Object.keys(PREMISES)]) {
      const label = `${size} seed ${seed}${premise ? ' ' + premise : ''}`;
      let story;
      try {
        story = createStory(sectors, seed, size, premise ? { premise } : {});
      } catch (e) {
        note('gap', 'no story could be made', `${label}: ${e.message}`);
        continue;
      }
      stories++;
      for (const p of checkStory(story, sectors)) note('story check', p, label);
      checkTexts(story, label);
      checkNames(story, sectors, label);
      checkPlaces(story, sectors, size, label);
      let twice = false;
      for (const path of pathsOf(story)) {
        ways++;
        steps += path.length;
        if (checkRepeats(path, story, label)) twice = true;
        checkTwice(path, story, label);
        path.forEach((st, k) => {
          const picks = st.options ? [0, 1] : [null];
          for (const pick of picks) {
            const b = cardBottom(st, false, pick);
            card.cards++;
            if (b > card.worst) [card.worst, card.worstAt] = [b, `${label} step ${k + 1}`];
            if (b > PROMPT_Y - 3) card.over++;
          }
          if (st.options) {
            const b = cardBottom(st, true, null);
            card.cards++;
            if (b > PROMPT_Y - 3) card.over++;
            card.worst = Math.max(card.worst, b);
          }
        });
        for (let k = 0; k <= path.length; k++) {
          const b = logBottom(path, k, story);
          card.logs++;
          if (b > card.logWorst) [card.logWorst, card.logWorstAt] = [b, `${label} after step ${k}`];
          if (b > PROMPT_Y) card.logOver++;
        }
      }
      if (twice) sentenceTwice.stories++;
    }
    if (seed < FROM + WALK) walk(seed, size);
  }

// ---------- the report ----------
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)} %` : '–');
const out = [];
out.push(`STORY CHECK  ${stories} stories (${ways} ways through, ${steps} steps), seeds ${FROM}–${FROM + N - 1}`);
out.push(`              ${walked} ways through played in the game, ${WALK} seeds per size`);
out.push('');
out.push('FOUND');
const byKind = Object.values(found).sort((a, b) => a.kind.localeCompare(b.kind) || b.count - a.count);
if (!byKind.length) out.push('  nothing');
for (const f of byKind) {
  out.push(`  [${f.kind}] ${f.what}: ${f.count}`);
  for (const e of f.examples) out.push(`      ${e.length > 200 ? e.slice(0, 200) + '…' : e}`);
}
out.push('');
out.push('VARIETY  slot: lines used of lines written · times used · most used line · ways with a line twice');
for (const s of slots) {
  const u = use[s.name] || {};
  const total = Object.values(u).reduce((a, b) => a + b, 0);
  if (!total) continue;
  const top = Math.max(...Object.values(u));
  out.push(
    `  ${s.name.padEnd(26)} ${String(Object.keys(u).length).padStart(2)} of ${String(s.lines.length).padEnd(3)}` +
      ` ${String(total).padStart(7)}  top ${pct(top, total).padStart(7)}  twice ${pct(repeats[s.name] || 0, ways).padStart(7)}`,
  );
}
for (const s of slots) if (!use[s.name] && !s.name.startsWith('voice.')) out.push(`  ${s.name}: never used`);
out.push('');
out.push(
  `SAME SENTENCE TWICE  in ${pct(sentenceTwice.ways, ways)} of the ways through (${sentenceTwice.stories} stories)`,
);
for (const [shape, n] of Object.entries(sentenceTwice.top)
  .sort((a, b) => b[1] - a[1])
  .slice(0, 8))
  out.push(`  ${String(n).padStart(6)}  ${shape}`);
if (sentenceTwice.example) out.push(`  e.g. ${sentenceTwice.example}`);
out.push('');
const avgPeople = names.peoplePerStory.reduce((a, b) => a + b, 0) / names.peoplePerStory.length;
out.push(
  `NAMES  ${avgPeople.toFixed(1)} named people per story; ${pct(names.storiesWithShared, stories)} of stories have two people who share a first or last name (${names.sharedPart} shared parts)`,
);
if (names.example) out.push(`  e.g. ${names.example}`);
const P = NAME_POOLS;
out.push(
  `  pools: ${P.GIVEN.length} first names, ${P.FAMILY.length} last names, ${P.TRADES.length} trades, ${P.EPITHETS.length} bynames, ` +
    `${P.SHIP_NAMES.length} ship names, ${P.GANG_WORDS.length}×${P.GANG_KINDS.length} gangs, ${P.SIGNALS.length} signals, ${LOSSES.length} losses, ${Object.keys(MOTIVES).length} motives`,
);
for (const [p, x] of Object.entries(pools.items))
  out.push(
    `  items of the ${p}: ${PREMISES[p].items.length} written, ${(x.sum / x.stories).toFixed(1)} used per story, at most ${x.max}`,
  );
out.push('');
out.push(
  `CARD  ${card.cards} cards; the lowest line ends at ${card.worst.toFixed(1)} of ${PROMPT_Y - 3} (${card.worstAt}); ${card.over} too long`,
);
out.push(
  `LOG   ${card.logs} logs, one at every step; the first side mission's line would be at ${card.logWorst.toFixed(1)}, ` +
    `and is drawn up to ${PROMPT_Y} (${card.logWorstAt}); ${card.logOver} (${pct(card.logOver, card.logs)}) too long`,
);
out.push('');
out.push(`${((Date.now() - started) / 1000).toFixed(0)} s`);
console.log(out.join('\n'));
// A gap, or a story that cannot be played through, fails the run.
if (byKind.some((f) => ['gap', 'completable', 'story check'].includes(f.kind))) process.exitCode = 1;
