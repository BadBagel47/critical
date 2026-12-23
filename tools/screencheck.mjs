// Looks at every mode of the game in many situations and on many screens, and finds what is wrong with the texts by
// itself (D-330): text on text, text under a box or a button, text or buttons outside the screen, buttons on each
// other, text wider than its box or not shown to its end, and text that is hard to read. It also measures how long a
// frame takes on a phone made slow on purpose. The scenes, the situations and the search for faults are in
// screencheck-page.js, which runs in the page. The report of the first run is docs/screen-check.md.
//
// Start a static server in the repo root first (npm run serve), then:
//   node tools/screencheck.mjs                         every scene on every screen
//   node tools/screencheck.mjs --scene=map,stores      only the scenes whose names begin so
//   node tools/screencheck.mjs --screen=desktop-1280   only that screen
//   node tools/screencheck.mjs --shots                 a picture of every scene, and not only of the faults
//   node tools/screencheck.mjs --perf                  the frame times instead
// The address of the server can be given as http://…, and is http://localhost:8080/ otherwise. Pictures of the faults,
// with a frame round each, and all of it as faults.json go to SCREENCHECK_OUT, or a folder in the system's temporary
// folder. Playwright is needed, as for the other browser tests.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const { chromium } = createRequire(import.meta.url)('playwright');

const arg = (name) => {
  const a = process.argv.find((x) => x.startsWith(`--${name}=`));
  return a ? a.slice(name.length + 3).split(',') : null;
};
const has = (name) => process.argv.includes('--' + name);
const base = process.argv.find((a) => a.startsWith('http')) || 'http://localhost:8080/';
const out = process.env.SCREENCHECK_OUT || join(tmpdir(), 'critical-screencheck');
mkdirSync(out, { recursive: true });

const touch = { hasTouch: true, isMobile: true };
// The game draws the same 640 x 360 on each, so the texts lie the same but for the buttons of a touch screen; what
// differs is how large it all is. The sharpness of the screens is used only when the time of a frame is measured.
const SCREENS = {
  'desktop-1280': { viewport: { width: 1280, height: 720 } },
  'desktop-1920': { viewport: { width: 1920, height: 1080 } },
  'laptop-1024': { viewport: { width: 1024, height: 600 } },
  'phone-landscape': { viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, ...touch },
  'phone-small': { viewport: { width: 667, height: 375 }, deviceScaleFactor: 2, ...touch },
  'phone-portrait': { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, ...touch },
  tablet: { viewport: { width: 1024, height: 768 }, deviceScaleFactor: 2, ...touch },
};
const FIRST = 'desktop-1280';
// Capital letters are this high in the game's own pixels, and the smallest that is easy to read, in CSS pixels.
const CAPS = 6;

const browser = await chromium.launch();
const errors = new Map();

async function open(name, query) {
  const context = await browser.newContext({ ...SCREENS[name], deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.set(String(e), (page['scene'] || '') + ' on ' + name));
  page['begin'] = async () => {
    await page.goto(base + query);
    await page.waitForFunction(() => window['__critical'], null, { timeout: 30000 });
    await page.evaluate(async (src) => {
      window['check'] = await import(src);
      await window['check'].frames(3);
    }, new URL('tools/screencheck-page.js', base).pathname);
  };
  await page['begin']();
  return page;
}
const list = await (async () => {
  const page = await open(FIRST, '?still&test');
  const all = await page.evaluate(() =>
    Object.entries(window['check'].SCENES).map(([name, s]) => ({
      name,
      once: !!s.once,
      in: s.in,
      skipWeak: !!s.skipWeak,
    })),
  );
  await page.context().close();
  const only = arg('scene');
  return only ? all.filter((s) => only.some((o) => s.name.startsWith(o))) : all;
})();

// ---------- the faults ----------
// Faults that are the same but for a number are one, however many scenes it is seen in.
const groups = new Map();
const words = (t) => t.replace(/\d+/g, '#');
const keyOf = (f) =>
  f.kind === 'weak contrast'
    ? `${f.kind}|${f.other.split(' ')[0]}`
    : `${f.kind}|${words(f.text)}|${words(f.other).replace(/#[^A-Z]*/g, '')}`;
let looks = 0;
let shot = 0;
async function note(page, screen, scene, situation, faults) {
  const fresh = [];
  for (const f of faults) {
    const key = keyOf(f);
    if (!groups.has(key)) {
      groups.set(key, { ...f, scenes: new Set(), screens: new Set(), situations: new Set(), count: 0, picture: null });
      fresh.push(groups.get(key));
    }
    const g = groups.get(key);
    g.count++;
    g.scenes.add(scene);
    g.screens.add(screen);
    g.situations.add(situation);
  }
  const worth = fresh.filter((g) => g.box.w && g.kind !== 'text under a line of explanation');
  if (!worth.length || !page) return;
  const file = `${String(++shot).padStart(3, '0')}-${scene}-${situation}-${screen}.png`;
  await page.evaluate(
    (boxes) => {
      const canvas = document.getElementById('game');
      const r = canvas.getBoundingClientRect();
      const k = r.width / 640;
      const all = document.createElement('div');
      all.id = 'marks';
      // A picture turned for a phone that stands up (src/turn.js) has its frames left out.
      if (canvas.classList.contains('turned')) boxes = [];
      for (const b of boxes) {
        const d = document.createElement('div');
        d.style.cssText = `position:fixed;pointer-events:none;border:2px solid ${b.weak ? '#a0f' : '#f0f'};left:${r.left + b.x * k - 4}px;top:${r.top + b.y * k - 4}px;width:${b.w * k + 4}px;height:${b.h * k + 4}px`;
        all.append(d);
      }
      document.documentElement.append(all);
    },
    worth.map((g) => ({ ...g.box, weak: g.kind === 'weak contrast' })),
  );
  await page.screenshot({ path: join(out, file) });
  await page.evaluate(() => document.getElementById('marks').remove());
  for (const g of worth) g.picture = file;
}

const readable = {};
async function checkScreen(name) {
  const page = await open(name, '?still&test');
  readable[name] = await page.evaluate(() => document.getElementById('game').offsetWidth / 640);
  for (const scene of list) {
    if (scene.once && name !== FIRST) continue;
    page['scene'] = scene.name;
    // Opened anew for each scene, so that nothing is left over from the one before.
    await page['begin']();
    for (const situation of scene.in) {
      try {
        const steps = await page.evaluate(([n, s]) => window['check'].setScene(n, s), [scene.name, situation]);
        for (let i = -1; i < steps; i++) {
          if (i >= 0) await page.evaluate((k) => window['check'].goStep(k), i);
          // Looked at twice, since some of it blinks. What is stepped through is looked at once.
          for (const wait of i < 0 ? [12, 24] : [3]) {
            const r = await page.evaluate(([n, w]) => window['check'].lookNow(n, w), [scene.name, wait]);
            looks++;
            await note(page, name, scene.name, situation, r.faults);
          }
          if (has('shots'))
            await page.screenshot({ path: join(out, `scene-${scene.name}-${situation}-${i + 1}-${name}.png`) });
        }
      } catch (e) {
        errors.set(`${scene.name} ${situation} ${name}: ${String(e).split('\n')[0]}`, 'the check');
        await page['begin']();
      }
    }
  }
  if (!arg('scene')) {
    await note(null, name, 'dialogs', 'plain', await page.evaluate(() => window['check'].lookAtDialogs()));
    // The button for fullscreen is left out with ?still.
    const real = await open(name, '?test');
    for (const scene of ['captain', 'visit-floor', 'base-entry', 'map-captain', 'stores', 'engineer-panel']) {
      await real.evaluate(([n]) => window['check'].setScene(n, 'plain'), [scene]);
      await note(null, name, scene, 'plain', await real.evaluate(() => window['check'].underFullscreen()));
      looks++;
    }
    await real.context().close();
  }
  await page.context().close();
  console.log(`  looked  ${name}`);
}
async function checkSecond() {
  const page = await open(FIRST, '?still&test');
  for (const what of ['stars', 'fight', 'boarding', 'space', 'map', 'engineer', 'radar'])
    for (const situation of ['plain', 'all']) {
      const r = await page.evaluate(([w, s]) => window['check'].lookAtSecond(w, s), [what, situation]);
      looks++;
      await note(null, 'second screen', 'second-' + what, situation, r.faults);
    }
  await page.context().close();
  console.log('  looked  the second screen');
}

// ---------- how long a frame takes ----------
const SLOWER = 4;
const HEAVY = [
  ['title', 'plain'],
  ['captain', 'plain'],
  ['star', 'plain'],
  ['captain-fight', 'plain'],
  ['gunner-fight', 'all'],
  ['engineer-panel', 'plain'],
  ['siege', 'all'],
  ['captain-docked', 'plain'],
  ['map-captain', 'plain'],
  ['star-map', 'plain'],
  ['shop', 'plain'],
  ['visit-floor', 'plain'],
  ['wreck-entry', 'plain'],
  ['base-entry', 'plain'],
  ['base-alarm', 'all'],
  ['mainframe-own', 'plain'],
  ['radar-base', 'plain'],
  ['log-test', 'messages'],
];
async function measure(light) {
  const name = 'phone-landscape';
  const context = await browser.newContext(SCREENS[name]);
  const page = await context.newPage();
  await page.addInitScript((choice) => {
    localStorage.setItem('critical-light', choice);
    const real = window.requestAnimationFrame.bind(window);
    window['took'] = [];
    window['came'] = [];
    window.requestAnimationFrame = (fn) =>
      real((t) => {
        const from = performance.now();
        fn(t);
        const ms = performance.now() - from;
        if (ms > 0.3) window['took'].push(ms);
        window['came'].push(t);
      });
  }, light);
  const rows = [];
  const cdp = await context.newCDPSession(page);
  for (const [scene, situation] of HEAVY) {
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await page.goto(base + '?test');
    await page.waitForFunction(() => window['__critical'], null, { timeout: 30000 });
    await page.evaluate(async (src) => {
      window['check'] = await import(src);
      await window['check'].frames(3);
    }, new URL('tools/screencheck-page.js', base).pathname);
    await page.evaluate(([n, s]) => window['check'].setScene(n, s), [scene, situation]);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOWER });
    // The first seconds are for the pictures that are made once and kept, and for the game to pick its size.
    await page.waitForTimeout(6000);
    await page.evaluate(() => {
      window['took'].length = 0;
      window['came'].length = 0;
    });
    await page.waitForTimeout(4000);
    const r = await page.evaluate(() => {
      const at = (l, q) => [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * q))];
      const came = [...new Set(window['came'])];
      const gaps = came.slice(1).map((t, i) => t - came[i]);
      const cv = /** @type {HTMLCanvasElement} */ (document.getElementById('game'));
      return {
        work: at(window['took'], 0.5),
        worst: at(window['took'], 0.95),
        gap: at(gaps, 0.5),
        size: cv.width / 640,
      };
    });
    rows.push({ scene, situation, ...r });
    console.log(
      `  ${light.padEnd(8)} ${(scene + ' ' + situation).padEnd(26)} work ${r.work.toFixed(1).padStart(6)} ms   slowest twentieth ${r.worst.toFixed(1).padStart(6)} ms   between frames ${r.gap.toFixed(1).padStart(6)} ms   size ${r.size}`,
    );
  }
  await context.close();
  return rows;
}

if (has('perf')) {
  const rows = { classic: await measure('classic'), new: await measure('new') };
  writeFileSync(join(out, 'frames.json'), JSON.stringify(rows, null, 1));
} else {
  const names = arg('screen') || Object.keys(SCREENS);
  const todo = [...names.map((n) => () => checkScreen(n)), ...(arg('scene') || arg('screen') ? [] : [checkSecond])];
  // Three at a time, so that a machine with a few processors is used but not flooded.
  await Promise.all(
    [0, 1, 2].map(async () => {
      while (todo.length) await todo.shift()();
    }),
  );
  const all = [...groups.values()].map((g) => ({
    ...g,
    scenes: [...g.scenes],
    screens: [...g.screens],
    situations: [...g.situations],
  }));
  all.sort((a, b) => a.kind.localeCompare(b.kind) || b.count - a.count);
  const readableRows = Object.entries(readable).map(([screen, k]) => ({ screen, pixel: k, caps: CAPS * k }));
  writeFileSync(
    join(out, 'faults.json'),
    JSON.stringify({ looks, scenes: list.length, readable: readableRows, errors: [...errors], faults: all }, null, 1),
  );
  let kind = '';
  for (const g of all) {
    if (g.kind !== kind)
      console.log(`\n${(kind = g.kind).toUpperCase()}  ${all.filter((x) => x.kind === kind).length}`);
    const some = (l) => l.slice(0, 4).join(', ') + (l.length > 4 ? ` +${l.length - 4}` : '');
    console.log(
      `  "${g.text}"${g.other ? `  <>  ${g.other}` : ''}\n      ${some(g.scenes)}  |  ${some(g.situations)}  |  ${some(g.screens)}  |  ${g.picture || ''}`,
    );
  }
  console.log('\nHOW HIGH A CAPITAL LETTER IS');
  for (const r of readableRows) console.log(`  ${r.screen.padEnd(16)} ${r.caps.toFixed(1)} px`);
  console.log(
    `\n${list.length} scenes, ${looks} looks, ${all.length} different faults. Pictures and faults.json are in ${out}.`,
  );
}
await browser.close();
if (errors.size) {
  console.log('\nERRORS');
  for (const [e, where] of errors) console.log(`  ${e}  (${where})`);
  process.exit(1);
}
