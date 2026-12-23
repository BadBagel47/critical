// The rooms for online play (F-040): Critical's options pass network-kit's own smoke test in plain Node, and they say
// what the decisions say.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import options from '../rooms-options.js';

test('the room options pass network-kit smoke test', () => {
  const run = spawnSync(process.execPath, ['vendor/network-kit/smoke.mjs', '--options', 'rooms-options.js'], {
    cwd: new URL('../', import.meta.url).pathname,
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

test('R-1248 R-1250: three posts, a new player takes one at once, the code is enough, the game pauses itself', () => {
  assert.deepEqual(options.places, ['captain', 'gunner', 'engineer']);
  assert.equal(options.mode, 'host');
  assert.equal(options.takeover, true);
  assert.equal(options.lateJoin, 'now');
  assert.equal(options.access, 'open');
  assert.equal(options.pauseBy, 'nobody');
});

// The old address on GitHub Pages sends on to the game on Cloudflare (D-269), with the rest of the address.
function movedFrom(href) {
  const u = new URL(href);
  let went = null;
  const where = {
    hostname: u.hostname,
    pathname: u.pathname,
    search: u.search,
    hash: u.hash,
    replace: (to) => (went = to),
  };
  new Function('window', readFileSync(new URL('../src/moved.js', import.meta.url), 'utf8'))({ location: where });
  return went;
}
test('R-1248 R-1249 F-289: the old address on GitHub sends on to the game at its own address, and nothing else moves', () => {
  assert.equal(movedFrom('https://badbagel47.github.io/critical/'), 'https://critical.trythis.one/');
  assert.equal(
    movedFrom('https://badbagel47.github.io/critical/#room=ABC123'),
    'https://critical.trythis.one/#room=ABC123',
  );
  assert.equal(
    movedFrom('https://badbagel47.github.io/critical/playtest.html?x=1'),
    'https://critical.trythis.one/playtest.html?x=1',
  );
  assert.equal(movedFrom('https://critical.trythis.one/'), null);
  assert.equal(movedFrom('https://critical.l8p1.workers.dev/'), null);
  assert.equal(movedFrom('https://critical-dev.l8p1.workers.dev/#room=ABC123'), null);
  assert.equal(movedFrom('http://localhost:8080/'), null);
  for (const page of ['index.html', 'playtest.html'])
    assert.match(
      readFileSync(new URL('../' + page, import.meta.url), 'utf8'),
      /<script src="src\/moved\.js"><\/script>/,
    );
});

test('R-1249 F-317: the published game answers only at critical.trythis.one, not on workers.dev', () => {
  const config = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  assert.match(config, /"workers_dev": false/);
  assert.match(config, /"preview_urls": false/);
  assert.doesNotMatch(config, /"routes"|"route"/, 'the address is routed from trythis-infra, not from here');
  const publish = readFileSync(new URL('../.github/workflows/publish.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(publish, /critical\.l8p1\.workers\.dev/);
  assert.doesNotMatch(publish, /wrangler[^\n]*--domain/);
});

test('R-1249 F-318: the test build answers only at critical-dev.trythis.one, not on workers.dev', () => {
  const config = readFileSync(new URL('../wrangler.dev.jsonc', import.meta.url), 'utf8');
  assert.match(config, /"workers_dev": false/);
  assert.match(config, /"preview_urls": false/);
  assert.doesNotMatch(config, /"routes"|"route"/);
  const merge = readFileSync(new URL('../.github/workflows/auto-merge.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(merge, /critical-dev\.l8p1\.workers\.dev/);
  assert.match(merge, /https:\/\/critical-dev\.trythis\.one/);
});

test('R-1315 R-1316: another player takes over after three seconds without the host, and a burst is let through', () => {
  assert.equal(options.takeoverMs, 3_000);
  assert.equal(options.maxMessagesPerSecond, 80);
});
