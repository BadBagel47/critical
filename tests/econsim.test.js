// The economy simulation (D-328, tools/econsim.mjs): a couple of very short games, to see that the tool runs, that
// what it counts makes sense, and that the same game comes out the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runGame, tables, STYLE_NAMES } from '../tools/econsim.mjs';

test('a short game gives sane numbers, the same each time', () => {
  const a = runGame({ seed: 7, size: 'short', style: 'fighter', minutes: 3 });
  const b = runGame({ seed: 7, size: 'short', style: 'fighter', minutes: 3 });
  assert.deepEqual(a, b);
  assert.ok(['time', 'lost', 'won', 'stuck'].includes(a.end));
  assert.ok(a.endTime > 0 && a.endTime <= 180);
  assert.equal(a.minutes.length, 3);
  assert.ok(a.earned >= 0);
  // What came in by source adds up to the whole, and no purse is below nothing.
  assert.equal(
    Object.values(a.income).reduce((x, y) => x + y, 0),
    a.earned,
  );
  for (const role of ['captain', 'gunner', 'engineer']) assert.ok(a.final.purses[role] >= 0);
  // Every purse gets all of the income: what is left is what came in less what that role spent.
  for (const role of ['captain', 'gunner', 'engineer'])
    assert.equal(a.final.purses[role], a.earned - a.spendByRole[role]);
});

test('the tables for docs/economy-sim.md are made from the results', () => {
  const games = [runGame({ seed: 3, size: 'short', style: STYLE_NAMES[0], minutes: 2 })];
  const md = tables(games);
  assert.match(md, /### Hur spelen slutade/);
  assert.match(md, /### Inkomst per minut och källa över tid/);
});
