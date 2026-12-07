// Lockkeeper's Stair v0.4.0 — headless browser render check.
// Serves the game dir over local HTTP, loads it in a headless browser,
// and asserts the M1 build by hook and by eye:
//   - the menu renders over a LIVE demo (a demo keeper works canal 1
//     along the solver route behind the panels), with the version
//     visible, one clear primary Play action, and 12 canal cards
//   - Play starts canal 1 with the HUD; real control-bar taps, real
//     canvas taps on gates/paddles/barges and real keys all act
//   - named denied cues: opening a gate against unequal levels names
//     the reason (Tide lesson), never silence; locked reservoir /
//     current slots name their locks
//   - the autopilot (solver, real actions) clears canal 1 at exactly
//     par in the real browser; the complete screen shows score +
//     parts + rank S; the best score is saved; canal 2 unlocks
//   - restart (R) resets the canal; pause focuses Resume; Enter resumes
//   - budget fail: waiting out the turns ends the run with a summary
//   - ?canal=2 jumps straight in; ?unlock=1 unlocks all cards
//   - accessibility toggles (shake/flash/music/text/contrast) apply
//     and persist; portrait layout fits with the HUD visible
//   - zero console errors and zero page errors
//
// Run: node tests/render-check.js (Firefox by default — headless
// Chromium throttles rAF in this VM; PW_BROWSER=chromium for the shell).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const GAME_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS_DIR = path.join(os.tmpdir(), 'lockkeeper-stair-render-check');

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};
function findHeadlessShell() {
  const base = path.join(os.homedir(), '.cache', 'ms-playwright');
  try {
    for (const entry of fs.readdirSync(base)) {
      const candidate = path.join(base, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
      if (fs.existsSync(candidate)) return candidate;
    }
  } catch { /* cache dir missing */ }
  return null;
}
function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [
    '../node_modules/playwright-core',
    '../../neon-surge/node_modules/playwright-core',
    '../../emberline/node_modules/playwright-core',
    '../../neon-hexfall/node_modules/playwright-core',
  ];
  for (const c of candidates) {
    try { return require(fileURLToPath(new URL(c, import.meta.url))); } catch { /* try next */ }
  }
  throw new Error('playwright-core not found (looked in lockkeeper-stair, neon-surge, emberline and neon-hexfall node_modules)');
}

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  PASS ' + name); }
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}
async function shot(page, name) {
  try {
    await page.screenshot({ timeout: 45000, path: path.join(SHOTS_DIR, name) });
    return;
  } catch (err) {
    console.log(`  (screenshot ${name} timed out — falling back to canvas capture)`);
  }
  const dataUrl = await page.evaluate(() => document.getElementById('game').toDataURL('image/png'));
  fs.writeFileSync(path.join(SHOTS_DIR, name), Buffer.from(dataUrl.split(',')[1], 'base64'));
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.join(GAME_DIR, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(GAME_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end('not found'); return;
  }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const { chromium, firefox } = loadPlaywright();
const PW_BROWSER = process.env.PW_BROWSER || 'firefox';
const errors = [];
let browser;
try {
  if (PW_BROWSER === 'firefox') {
    browser = await firefox.launch({ args: ['--no-sandbox'] });
  } else {
    const executablePath = findHeadlessShell();
    browser = await chromium.launch({
      ...(executablePath ? { executablePath } : {}),
      args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
    });
  }
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 2,
    timezoneId: 'Asia/Bangkok',
  });
  const page = await context.newPage();
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    if (msg.text().includes('InvalidStateError: Navigated away from page')) return;
    errors.push(`console: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${String(err)}`));

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__stair, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  const menuText = await page.evaluate(() => document.body.innerText);
  check('menu shows the game title', /LOCKKEEPER'S\s*STAIR/i.test(menuText));
  check('menu has one clear primary Play action', await page.evaluate(() => {
    const primaries = [...document.querySelectorAll('#menu button.primary')];
    return primaries.length === 1 && primaries[0].id === 'btn-play';
  }));
  check('menu shows the game version (live version verifiable by eye)', /Lockkeeper's Stair v0\.4\.0/.test(menuText), menuText.slice(0, 200));
  check('no engine text on the player-facing menu', !/three\.js|canvas 2d|webgl/i.test(menuText));
  check('menu lists 12 canals (M2)', await page.evaluate(() => window.__stair.canals().length === 12));
  check('hook reports version 0.4.0', await page.evaluate(() => window.__stair.version === '0.4.0'));
  check('dusk backdrop is built behind the menu', await page.evaluate(() =>
    window.__stair.feel().backdrop === true));
  check('hook certifies pars 6/9/23/24/26/28/29/30/33/35/38/40', await page.evaluate(() => {
    const cs = window.__stair.canals();
    const want = [6, 9, 23, 24, 26, 28, 29, 30, 33, 35, 38, 40];
    return cs.length === 12 && cs.every((c, i) => c.parTurns === want[i]);
  }));
  const demo1 = await page.evaluate(() => ({ info: window.__stair.info() }));
  check('live demo runs behind the menu (barge + water present)', demo1.info.total >= 1 && demo1.info.depths.length >= 3, JSON.stringify(demo1));
  check('mist motes drift behind the menu', await page.evaluate(() => window.__stair.feel().motes > 0));
  // The demo cycle is ~5s, so two fixed samples can land on the same
  // state by coincidence — poll for any change instead.
  const demoMoved = await page.evaluate(async () => {
    const snap = () => {
      const i = window.__stair.info();
      return i.turns + '|' + i.barges[0].chamber + '|' + i.depths.join(',');
    };
    const first = snap();
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 400));
      if (snap() !== first) return true;
    }
    return false;
  });
  check('live demo works behind the menu (turns advance / barge moves / water shifts)', demoMoved);
  await shot(page, 'menu-1280x720.png');

  await page.click('#btn-canals');
  await page.waitForFunction(() => !document.getElementById('canals').classList.contains('hidden'), null, { timeout: 5000 });
  await page.waitForTimeout(1200);
  check('canal select shows 12 canal cards', await page.evaluate(() => document.querySelectorAll('#canal-grid .level-card').length === 12));
  check('canal 1 unlocked, canals 2-12 locked on a fresh save', await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#canal-grid .level-card')];
    return cards.length === 12 && !cards[0].disabled && cards.slice(1).every((c) => c.disabled);
  }));
  await shot(page, 'canals-1280x720.png');
  await page.click('#btn-canals-back');
  await page.waitForFunction(() => window.__stair.state.phase === 'menu', null, { timeout: 5000 });

  await page.click('#btn-play');
  await page.waitForFunction(() => window.__stair.state.phase === 'playing', null, { timeout: 5000 });
  check('Play starts canal 1', await page.evaluate(() => window.__stair.state.canalId === 1));
  check('HUD is visible while playing', await page.evaluate(() => !document.getElementById('hud').classList.contains('hidden')));
  check('brass control bar is visible while playing', await page.evaluate(() => !document.getElementById('controls').classList.contains('hidden')));
  check('HUD clock shows run time (Time M:SS)', await page.evaluate(() =>
    /^Time \d+:\d{2}$/.test(document.getElementById('hud-time').textContent)));
  check('HUD shows current state only (no best/max in HUD)', await page.evaluate(() => {
    const hud = document.getElementById('hud').textContent;
    return !/best|max/i.test(hud) && /Barges \d+\/\d+/.test(hud) && /Turns left \d+/.test(hud) && /Score \d+/.test(hud);
  }), await page.evaluate(() => document.getElementById('hud').textContent.slice(0, 200)));
  check('dynamic hint names barges to deliver (current state, no oracle)', await page.evaluate(() =>
    /barge to deliver|barges to deliver|summit/.test(document.getElementById('hud-hint').textContent)),
    await page.evaluate(() => document.getElementById('hud-hint').textContent));
  check('HUD shows one hull pip per barge (undelivered)', await page.evaluate(() => {
    const pips = document.querySelectorAll('#hud-barge-pips .barge-pip');
    return pips.length === 1 && !pips[0].classList.contains('delivered');
  }));
  const audio = await page.evaluate(() => window.__stair.audio());
  check('music loop runs after Play (audio live, scheduler on)', audio.hasAudio && audio.musicOn && audio.musicPlaying, JSON.stringify(audio));
  check('canal 1 starts unwon with the barge in the lower pound', await page.evaluate(() => {
    const i = window.__stair.info();
    return i.phase === 'playing' && i.delivered === 0 && i.total === 1 && i.turns === 0 && i.barges[0].chamber === 0;
  }));

  // Real control-bar tap: open the lower gate.
  await page.click('#btn-gate-0');
  await page.waitForFunction(() => window.__stair.info().turns === 1, null, { timeout: 5000 });
  const afterGate = await page.evaluate(() => ({ info: window.__stair.info(), feel: window.__stair.feel() }));
  check('real gate-button tap opens the lower gate (turn counted)',
    afterGate.info.gates[0] === true, JSON.stringify(afterGate.info));
  check('gate bundle fires (gate counter + spray particles)',
    afterGate.feel.fxCounts.gate >= 1 && afterGate.feel.particlesAlive >= 3, JSON.stringify(afterGate.feel));
  check('HUD turns counter follows the action', await page.evaluate(() =>
    /Turns left 15/.test(document.getElementById('hud-turns').textContent)));

  // Real Move button tap: barge into the lock.
  await page.click('#btn-move-up');
  await page.waitForFunction(() => window.__stair.info().turns === 2, null, { timeout: 5000 });
  check('real Move tap brings the barge into the lock', await page.evaluate(() => window.__stair.info().barges[0].chamber === 1));

  // Real canvas tap on the summit paddle gear.
  const paddlePoint = await page.evaluate(() => window.__stair.elementScreen('paddle', 1));
  await page.mouse.click(paddlePoint.x, paddlePoint.y);
  await page.waitForFunction(() => window.__stair.info().turns === 3, null, { timeout: 5000 });
  check('real canvas paddle tap raises the paddle and the water rises', await page.evaluate(() => {
    const i = window.__stair.info();
    return i.paddles[1] === true && i.depths[1] === 2;
  }), JSON.stringify(await page.evaluate(() => window.__stair.info())));

  // Denied action names its reason (summit gate against unequal levels), free.
  const denied = await page.evaluate(() => {
    window.__stair.startCanal(1);
    window.__stair.act('gate1'); // summit gate: levels 2 vs 4 — denied
    const toast = document.getElementById('hud-toast');
    return { turns: window.__stair.info().turns, toast: toast.textContent, hidden: toast.classList.contains('hidden'), deniedFx: window.__stair.feel().fxCounts.denied, trauma: window.__stair.feel().trauma };
  });
  check('opening a gate against unequal levels is denied with a named reason (never silence)',
    denied.turns === 0 && denied.deniedFx >= 1 && !denied.hidden && /Levels don't match/i.test(denied.toast), JSON.stringify(denied));
  check('denied bundle includes shake (full tier)', denied.trauma > 0.02, JSON.stringify(denied));

  // M3 feel tier: every event fires its full bundle in-frame.
  const m3 = await page.evaluate(async () => {
    const S = window.__stair;
    S.startCanal(1);
    const out = {};
    // Wait bundle: lap + ripples + counter (never dead air).
    S.act('wait');
    out.wait = { fx: S.feel().fxCounts.wait, ripples: S.feel().ripples, turns: S.info().turns };
    // Gate bundle: counter + particles + ripple.
    S.act('gate0');
    out.gate = { fx: S.feel().fxCounts.gate, particles: S.feel().particlesAlive };
    // Move bundle: counter + wake ripples + bob.
    S.act('move0+');
    out.move = { fx: S.feel().fxCounts.move, chamber: S.info().barges[0].chamber };
    // Moor bundle: counter + pop.
    S.act('moor0');
    out.moor = { fx: S.feel().fxCounts.moor, pops: S.feel().pops, moored: S.info().barges[0].moored };
    S.act('moor0'); // cast off again
    // Paddle + flow bundle: streaks + depth pops + counter.
    S.act('paddle1');
    out.flow = { fx: S.feel().fxCounts.flow, streaks: S.feel().flowStreaks, depth: S.info().depths[1], pops: S.feel().pops };
    // Denied variants each name their reason + count by reason.
    S.startCanal(1);
    S.act('gate1'); // levels
    S.act('move0+'); // gateclosed
    out.denied = { byReason: S.feel().deniedByReason, wobbles: S.feel().gateWobbles };
    // Water readout mirrors chamber depths in the HUD.
    out.waterHud = document.getElementById('hud-water').textContent;
    out.waterInfo = S.info().waterReadout;
    // Music tempo lifts with deliveries (interval shrinks).
    out.audio0 = S.audio();
    return out;
  });
  check('M3: wait bundle fires (counter + ripples, turn counted)', m3.wait.fx >= 1 && m3.wait.ripples >= 1 && m3.wait.turns === 1, JSON.stringify(m3.wait));
  check('M3: gate bundle fires (counter + particles)', m3.gate.fx >= 1 && m3.gate.particles >= 3, JSON.stringify(m3.gate));
  check('M3: move bundle fires (barge crossed)', m3.move.fx >= 1 && m3.move.chamber === 1, JSON.stringify(m3.move));
  check('M3: moor bundle fires (counter + pop + moored state)', m3.moor.fx >= 1 && m3.moor.moored === true, JSON.stringify(m3.moor));
  check('M3: flow bundle fires (streaks + depth rose)', m3.flow.fx >= 1 && m3.flow.streaks >= 1 && m3.flow.depth === 2, JSON.stringify(m3.flow));
  check('M3: denied reasons counted distinctly (levels + gateclosed)', m3.denied.byReason.levels >= 1 && m3.denied.byReason.gateclosed >= 1, JSON.stringify(m3.denied));
  check('M3: HUD water readout mirrors chamber depths', /Low ●●○/.test(m3.waterHud) && /L1 ●○○/.test(m3.waterHud) && /Sum ●●○/.test(m3.waterHud), m3.waterHud);
  check('M3: music tempo hook live (intervalMs present)', typeof m3.audio0.intervalMs === 'number' && m3.audio0.intervalMs >= 200, JSON.stringify(m3.audio0));
  await shot(page, 'm3-flow-1280x720.png');

  // M3 fail bundles: grounded + flood name themselves in-scene.
  const m3fail = await page.evaluate(async () => {
    const S = window.__stair;
    const out = {};
    // Grounded: barge in Lock 2 (depth 1), drain it dry under her
    // via the middle paddle (white-box placement; smoke.js covers
    // the pure rule, this asserts the fail bundle in the browser).
    S.startCanal(2);
    S.state.run.barges[0].chamber = 2;
    S.state.run.depths[2] = 1;
    S.act('paddle1'); // Lock 2 -> Lock 1: depth 0 under the barge
    out.grounded = { phase: S.info().phase, fail: S.info().failReason, fx: S.feel().fxCounts.fail, pops: S.feel().pops, trauma: S.feel().trauma };
    return out;
  });
  check('M3: grounded fail bundle fires (named fail + pop + shake)', m3fail.grounded.phase === 'lost' && m3fail.grounded.fail === 'grounded' && m3fail.grounded.fx >= 1, JSON.stringify(m3fail.grounded));
  await page.waitForFunction(() => window.__stair.state.phase === 'gameover', null, { timeout: 10000 });
  check('M3: grounded game-over names the cause', await page.evaluate(() =>
    /Grounded/.test(document.getElementById('gameover-title').textContent)));
  await page.waitForTimeout(700); // let the panel fade/pop settle for clean evidence
  await shot(page, 'm3-grounded-1280x720.png');
  await page.click('#btn-retry');
  await page.waitForFunction(() => window.__stair.state.phase === 'playing' && window.__stair.info().turns === 0, null, { timeout: 5000 });

  // Locked depth-system slots name their locks.
  await page.click('#chip-reservoir');
  await page.waitForTimeout(200);
  check('locked reservoir slot names its lock', await page.evaluate(() =>
    /locked/i.test(document.getElementById('hud-toast').textContent) && !document.getElementById('hud-toast').classList.contains('hidden')),
    await page.evaluate(() => document.getElementById('hud-toast').textContent));
  await page.click('#chip-current');
  await page.waitForTimeout(200);
  check('locked current slot names its lock', await page.evaluate(() =>
    /locked/i.test(document.getElementById('hud-toast').textContent)),
    await page.evaluate(() => document.getElementById('hud-toast').textContent));

  // Restart resets the canal (R key).
  await page.evaluate(() => { window.__stair.startCanal(1); window.__stair.act('gate0'); window.__stair.act('move0+'); });
  await page.keyboard.press('r');
  await page.waitForFunction(() => window.__stair.info().turns === 0 && window.__stair.info().barges[0].chamber === 0, null, { timeout: 5000 });
  check('R restarts the canal (turns 0, barge home)', true);
  check('restart bundle fired (counter + named reset toast)', await page.evaluate(() =>
    window.__stair.feel().fxCounts.restart >= 1 &&
    /Canal reset/.test(document.getElementById('hud-toast').textContent)),
    await page.evaluate(() => document.getElementById('hud-toast').textContent));

  // Solver route clears canal 1 at exactly par (autopilot, real actions).
  await page.evaluate(() => { window.__stair.startCanal(1); window.__stair.autopilot(true); });
  await shot(page, 'gameplay-1280x720.png');
  await page.waitForFunction(() => window.__stair.state.phase === 'complete', null, { timeout: 90000 });
  const final = await page.evaluate(() => ({ state: window.__stair.state, info: window.__stair.info() }));
  check('autopilot (solver) clears canal 1 in the real browser', final.state.won === true && final.state.canalId === 1, JSON.stringify(final.state));
  check('solver route clears at exactly par (6 turns)', final.info.turns === 6, JSON.stringify(final.info));
  check('score at par is 2000 (1000 + 500 + 50×10)', final.info.score === 2000, `score=${final.info.score}`);
  check('complete screen shows the score', await page.evaluate(() => /Score 2000/.test(document.getElementById('complete-score').textContent)));
  check('solve + delivered bundles fired', await page.evaluate(() => {
    const f = window.__stair.feel().fxCounts;
    return f.solve >= 1 && f.delivered >= 1 && f.flow >= 1;
  }));
  check('delivered barge glows at the summit (glow state)', await page.evaluate(() =>
    window.__stair.feel().deliveredGlows === 1),
    JSON.stringify(await page.evaluate(() => window.__stair.feel())));
  check('music lifts with barges delivered (1 barge: lift 2, 2 voices)', await page.evaluate(() => {
    const a = window.__stair.audio();
    return a.lift === 2 && a.voices === 2;
  }), JSON.stringify(await page.evaluate(() => window.__stair.audio())));
  check('complete screen names the score parts', await page.evaluate(() =>
    /Clear 1000 \+ Barges 500 \+ Turns left 500 = 2000/.test(document.getElementById('complete-parts').textContent)),
    await page.evaluate(() => document.getElementById('complete-parts').textContent));
  check('complete screen shows rank S at par', await page.evaluate(() => /RANK S/.test(document.getElementById('complete-rank').textContent)));
  check('complete screen names par turns (rank transparency)', await page.evaluate(() =>
    /cleared in 6 turns \(par 6\)/.test(document.getElementById('complete-detail').textContent)),
    await page.evaluate(() => document.getElementById('complete-detail').textContent));
  check('best score saved and canal 2 unlocked', await page.evaluate(() =>
    !!window.__stair.save.best[1] && window.__stair.save.best[1].score === 2000 && window.__stair.save.unlocked >= 2));
  await page.evaluate(() => window.__stair.autopilot(false));

  // Pause focuses Resume; Enter resumes.
  await page.click('#btn-next');
  await page.waitForFunction(() => window.__stair.state.phase === 'playing' && window.__stair.state.canalId === 2, null, { timeout: 5000 });
  check('Next Canal starts canal 2', true);
  await page.evaluate(() => window.__stair.pause());
  await page.waitForFunction(() => window.__stair.state.phase === 'pause', null, { timeout: 5000 });
  check('pause focuses Resume', await page.evaluate(() => document.activeElement && document.activeElement.id === 'btn-resume'));
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__stair.state.phase === 'playing', null, { timeout: 5000 });
  check('Enter resumes from pause', true);

  // Budget fail: wait out the turns without delivering.
  await page.evaluate(() => window.__stair.startCanal(1));
  await page.waitForFunction(() => window.__stair.state.phase === 'playing' && window.__stair.state.canalId === 1, null, { timeout: 5000 });
  await page.evaluate(() => { for (let i = 0; i < 16; i++) window.__stair.act('wait'); });
  await page.waitForFunction(() => window.__stair.state.phase === 'gameover', null, { timeout: 10000 });
  check('budget-fail bundle fired (fail counter + game-over screen)', await page.evaluate(() =>
    window.__stair.feel().fxCounts.fail >= 1 &&
    !document.getElementById('gameover').classList.contains('hidden') &&
    /Out of Turns/.test(document.getElementById('gameover-title').textContent)));
  await shot(page, 'fail-1280x720.png');
  await page.click('#btn-retry');
  await page.waitForFunction(() => window.__stair.state.phase === 'playing' && window.__stair.info().turns === 0, null, { timeout: 5000 });
  check('Try Again restarts canal 1 fresh', true);
  await page.evaluate(() => window.__stair.quitToMenu());
  await page.waitForFunction(() => window.__stair.state.phase === 'menu', null, { timeout: 5000 });

  // Canal card carries the saved best + RANK badge.
  await page.click('#btn-canals');
  await page.waitForFunction(() => !document.getElementById('canals').classList.contains('hidden'), null, { timeout: 5000 });
  check('canal card shows saved best + RANK badge', await page.evaluate(() => {
    const card = document.querySelectorAll('#canal-grid .level-card')[0];
    return /Best 2000/.test(card.textContent) && /RANK S/.test(card.textContent);
  }), await page.evaluate(() => document.querySelectorAll('#canal-grid .level-card')[0].textContent));
  await page.click('#btn-canals-back');
  await page.waitForFunction(() => window.__stair.state.phase === 'menu', null, { timeout: 5000 });

  // Deep links.
  await page.goto(`http://127.0.0.1:${port}/?canal=2`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__stair && window.__stair.state.phase === 'playing' && window.__stair.state.canalId === 2, null, { timeout: 60000 });
  check('?canal=2 jumps straight into canal 2', true);
  check('canal 2 has 2 locks and 1 barge', await page.evaluate(() => {
    const i = window.__stair.info();
    return i.total === 1 && i.depths.length === 4;
  }));
  await shot(page, 'canal2-1280x720.png');

  await page.goto(`http://127.0.0.1:${port}/?canal=3`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__stair && window.__stair.state.phase === 'playing' && window.__stair.state.canalId === 3, null, { timeout: 60000 });
  check('?canal=3 jumps straight into canal 3 (2 barges + side pound)', await page.evaluate(() => {
    const i = window.__stair.info();
    return i.total === 2 && i.sideDepth === 3 && !!document.getElementById('btn-side-paddle');
  }));
  await shot(page, 'canal3-1280x720.png');

  await page.goto(`http://127.0.0.1:${port}/?canal=7`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__stair && window.__stair.state.phase === 'playing' && window.__stair.state.canalId === 7, null, { timeout: 60000 });
  check('?canal=7 jumps into the mid-mooring canal (3 barges, Willow dest Lock 2)', await page.evaluate(() => {
    const i = window.__stair.info();
    const willow = i.barges.find((b) => b.name === 'Willow');
    return i.total === 3 && willow && willow.dest === 2;
  }));
  check('barge label names the mid mooring when Willow is selected', await page.evaluate(() => {
    window.__stair.selectBarge(2);
    return /Willow → Lock 2/.test(document.getElementById('barge-label').textContent);
  }), await page.evaluate(() => document.getElementById('barge-label').textContent));
  check('mid-mooring plaque marks Lock 2 in the scene (destMarkers hook)', await page.evaluate(() => {
    const m = window.__stair.info().destMarkers;
    return m.length === 1 && m[0].barge === 'Willow' && m[0].chamber === 2;
  }));
  await shot(page, 'canal7-1280x720.png');

  await page.goto(`http://127.0.0.1:${port}/?canal=12`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__stair && window.__stair.state.phase === 'playing' && window.__stair.state.canalId === 12, null, { timeout: 60000 });
  check('?canal=12 jumps into the finale (3 barges, dry stair)', await page.evaluate(() => {
    const i = window.__stair.info();
    return i.total === 3 && i.depths[1] === 0 && i.depths[2] === 0 && i.depths[3] === 0 && i.turnsLeft === 50;
  }));
  await shot(page, 'canal12-1280x720.png');

  // M4: the depth-system chips go live where the systems are live.
  await page.goto(`http://127.0.0.1:${port}/?canal=4`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__stair && window.__stair.state.phase === 'playing' && window.__stair.state.canalId === 4, null, { timeout: 60000 });
  check('M4: canal 4 reservoir chip is a live gauge (20/20 + fill bar)', await page.evaluate(() => {
    const chip = document.getElementById('chip-reservoir');
    const i = window.__stair.info();
    return /Reservoir 20\/20/.test(chip.textContent) && chip.classList.contains('live')
      && !!chip.querySelector('.gauge-fill') && i.reservoirCap === 20 && i.reservoir === 20;
  }), await page.evaluate(() => document.getElementById('chip-reservoir').textContent));
  check('M4: canal 4 current chip stays a locked "?" slot', await page.evaluate(() => {
    const chip = document.getElementById('chip-current');
    return /Current \?/.test(chip.textContent) && !chip.classList.contains('live');
  }));
  await shot(page, 'canal4-reservoir-1280x720.png');

  await page.goto(`http://127.0.0.1:${port}/?canal=10`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__stair && window.__stair.state.phase === 'playing' && window.__stair.state.canalId === 10, null, { timeout: 60000 });
  check('M4: canal 10 reservoir + current chips are both live gauges', await page.evaluate(() => {
    const res = document.getElementById('chip-reservoir');
    const cur = document.getElementById('chip-current');
    const i = window.__stair.info();
    return /Reservoir 25\/25/.test(res.textContent) && res.classList.contains('live')
      && /Current · 3/.test(cur.textContent) && cur.classList.contains('live')
      && cur.querySelectorAll('.gauge-pip').length === 3
      && i.reservoirCap === 25 && i.currentEvery === 3 && i.currentIn === 3;
  }), await page.evaluate(() => document.getElementById('chip-current').textContent));
  // One real current turn: the countdown ticks and no barge moves
  // while the gates stand shut.
  await page.evaluate(() => window.__stair.act('wait'));
  check('M4: current countdown ticks after a turn (3 → 2)', await page.evaluate(() => {
    const i = window.__stair.info();
    return i.currentIn === 2 && /Current · 2/.test(document.getElementById('chip-current').textContent);
  }));
  await shot(page, 'canal10-current-1280x720.png');

  await page.goto(`http://127.0.0.1:${port}/?unlock=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__stair && window.__stair.state.phase === 'menu', null, { timeout: 60000 });
  await page.click('#btn-canals');
  await page.waitForFunction(() => !document.getElementById('canals').classList.contains('hidden'), null, { timeout: 5000 });
  check('?unlock=1 unlocks all canal cards', await page.evaluate(() => {
    const cards = [...document.querySelectorAll('#canal-grid .level-card')];
    return cards.length === 12 && cards.every((c) => !c.disabled);
  }));
  await page.click('#btn-canals-back');
  await page.waitForFunction(() => window.__stair.state.phase === 'menu', null, { timeout: 5000 });

  // Feel returns to rest; toggles work.
  await page.waitForTimeout(2500);
  const rest = await page.evaluate(() => window.__stair.feel());
  check('feel state returns to rest (trauma/flash/zoom settled)',
    rest.trauma < 0.05 && rest.flashT === 0 && rest.zoomT === 0, JSON.stringify(rest));
  await page.evaluate(() => { window.__stair.setShake(0); window.__stair.setFlash(false); window.__stair.setMusic(false); });
  const toggled = await page.evaluate(() => ({ feel: window.__stair.feel(), audio: window.__stair.audio() }));
  check('shake/flash/music toggles take effect',
    toggled.feel.shakeSetting === 0 && toggled.feel.flashEnabled === false && toggled.audio.musicOn === false, JSON.stringify(toggled));
  await page.evaluate(() => { window.__stair.setShake(1); window.__stair.setFlash(true); window.__stair.setMusic(true); });

  const a11y = await page.evaluate(() => {
    window.__stair.setTextSize('large');
    window.__stair.setContrast(true);
    const large = document.body.classList.contains('text-large');
    const contrast = document.body.classList.contains('high-contrast');
    const saved = JSON.parse(localStorage.getItem('lockkeeper-stair-save-v1'));
    window.__stair.setTextSize('normal');
    window.__stair.setContrast(false);
    const cleared = !document.body.classList.contains('text-large') && !document.body.classList.contains('high-contrast');
    return { large, contrast, savedLarge: saved.settings.textSize === 'large', savedContrast: saved.settings.contrast === true, cleared };
  });
  check('accessibility toggles (large text + high contrast) apply + persist + clear',
    a11y.large && a11y.contrast && a11y.savedLarge && a11y.savedContrast && a11y.cleared, JSON.stringify(a11y));
  check('settings performance readout shows fps', await page.evaluate(() =>
    /fps/.test(document.getElementById('perf-readout').textContent)),
    await page.evaluate(() => document.getElementById('perf-readout').textContent));

  // Portrait layout fits with the HUD visible.
  await page.setViewportSize({ width: 540, height: 1170 });
  await page.goto(`http://127.0.0.1:${port}/?canal=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => window.__stair && window.__stair.state.phase === 'playing', null, { timeout: 60000 });
  await page.waitForTimeout(1200);
  const portrait = await page.evaluate(() => {
    const i = window.__stair.info();
    const hud = document.getElementById('hud');
    return { layout: i.layout, hudVisible: !hud.classList.contains('hidden') };
  });
  check('portrait layout fits (stair inside viewport, HUD visible)',
    portrait.hudVisible && portrait.layout.chambers[0].x0 >= 0
    && portrait.layout.chambers[portrait.layout.chambers.length - 1].x1 <= portrait.layout.W + 2,
    JSON.stringify(portrait));
  check('portrait stair sits below the stacked HUD (beds below 19% H)',
    portrait.layout.portrait && portrait.layout.chambers[0].bedY >= portrait.layout.H * 0.19,
    JSON.stringify(portrait.layout));
  await shot(page, 'portrait-gameplay.png');

  check('zero console/page errors', errors.length === 0, errors.join(' | '));
  console.log(`render-check: ${passed}/${passed + failed} passed — shots in ${SHOTS_DIR} — INSPECT BY EYE`);
  if (failed > 0) process.exitCode = 1;
} catch (err) {
  console.error('render-check: FAIL —', err.message);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  server.close();
}
