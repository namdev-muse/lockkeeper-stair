// Lockkeeper's Stair v0.2.0 — size sweep screenshots.
// Serves the game dir over local HTTP and captures the menu + gameplay
// at 1280x720, 2560x1080 and 1080x2340 (portrait), plus canal 2,
// canal 3 (side pound), canal 7 (mid mooring), canal 12 (finale)
// and a fail state at 1280x720 (active-play
// evidence). Inspect every shot by eye: no clipped or overlapping
// elements, no cut-off text, HUD fits. The 1280x720 menu + gameplay
// shots are also copied to docs/screenshots/ for the README.
//
// Run: node tests/screenshots.js (Firefox by default — headless
// Chromium throttles rAF in this VM; PW_BROWSER=chromium for the shell).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const GAME_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS_DIR = path.join(os.tmpdir(), 'lockkeeper-stair-size-sweep');
const DOCS_DIR = path.join(GAME_DIR, 'docs', 'screenshots');
const SIZES = [
  { name: '1280x720', width: 1280, height: 720, deviceScaleFactor: 1 },
  { name: '2560x1080', width: 2560, height: 1080, deviceScaleFactor: 0.5 },
  { name: '1080x2340', width: 1080, height: 2340, deviceScaleFactor: 0.5 },
];

const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.json': 'application/json',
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
  fs.mkdirSync(DOCS_DIR, { recursive: true });
  for (const size of SIZES) {
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      deviceScaleFactor: size.deviceScaleFactor,
      timezoneId: 'Asia/Bangkok',
    });
    await context.addInitScript(() => {
      localStorage.setItem('lockkeeper-stair-save-v1', JSON.stringify({
        version: 1,
        best: {
          1: { score: 2000, turns: 6, rank: 'S' },
          2: { score: 2000, turns: 9, rank: 'S' },
        },
        unlocked: 12,
        settings: { volume: 0.8, shake: 1, music: true, sfx: true, flash: true, muted: false, textSize: 'normal', contrast: false },
      }));
    });
    const page = await context.newPage();
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`${size.name} console: ${msg.text()}`); });
    page.on('pageerror', (err) => errors.push(`${size.name} pageerror: ${String(err)}`));
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__stair, null, { timeout: 30000 });
    await page.waitForTimeout(5000); // menu pop-in + demo running
    await page.screenshot({ timeout: 300000, path: path.join(SHOTS_DIR, `menu-${size.name}.png`) });
    // Mid-play gameplay shot: deep-link canal 1, work the lock partway
    // (gate open, barge in, paddle raised, water rising).
    await page.goto(`http://127.0.0.1:${port}/?canal=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => window.__stair.state.phase === 'playing', null, { timeout: 5000 });
    await page.evaluate(() => { window.__stair.act('gate0'); window.__stair.act('move0+'); window.__stair.act('paddle1'); });
    await page.waitForTimeout(1200); // water tween settles
    await page.screenshot({ timeout: 300000, path: path.join(SHOTS_DIR, `gameplay-${size.name}.png`) });
    if (size.name === '1280x720') {
      // Canal 2 + canal 3 + fail state (active-play evidence).
      await page.goto(`http://127.0.0.1:${port}/?canal=2`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForFunction(() => window.__stair.state.phase === 'playing' && window.__stair.state.canalId === 2, null, { timeout: 5000 });
      await page.evaluate(() => { window.__stair.act('gate0'); window.__stair.act('gate1'); window.__stair.act('paddle2'); });
      await page.waitForTimeout(1200);
      await page.screenshot({ timeout: 300000, path: path.join(SHOTS_DIR, 'canal2-1280x720.png') });
      await page.goto(`http://127.0.0.1:${port}/?canal=3`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForFunction(() => window.__stair.state.phase === 'playing' && window.__stair.state.canalId === 3, null, { timeout: 5000 });
      await page.evaluate(() => { window.__stair.act('gate0'); window.__stair.act('sidePaddle'); window.__stair.act('paddle3'); });
      await page.waitForTimeout(1200);
      await page.screenshot({ timeout: 300000, path: path.join(SHOTS_DIR, 'canal3-1280x720.png') });
      await page.goto(`http://127.0.0.1:${port}/?canal=7`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForFunction(() => window.__stair.state.phase === 'playing' && window.__stair.state.canalId === 7, null, { timeout: 5000 });
      await page.evaluate(() => { window.__stair.act('gate0'); window.__stair.act('move0+'); window.__stair.act('paddle1'); });
      await page.waitForTimeout(1200);
      await page.screenshot({ timeout: 300000, path: path.join(SHOTS_DIR, 'canal7-1280x720.png') });
      await page.goto(`http://127.0.0.1:${port}/?canal=12`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForFunction(() => window.__stair.state.phase === 'playing' && window.__stair.state.canalId === 12, null, { timeout: 5000 });
      await page.evaluate(() => { window.__stair.act('paddle3'); window.__stair.act('wait'); window.__stair.act('paddle2'); });
      await page.waitForTimeout(1200);
      await page.screenshot({ timeout: 300000, path: path.join(SHOTS_DIR, 'canal12-1280x720.png') });
      // Motion sequence for the signature water rise (paddle raised →
      // water climbing → settled), 3 frames across one equalisation.
      await page.goto(`http://127.0.0.1:${port}/?canal=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForFunction(() => window.__stair.state.phase === 'playing', null, { timeout: 5000 });
      await page.evaluate(() => { window.__stair.act('gate0'); window.__stair.act('move0+'); window.__stair.act('gate0'); window.__stair.act('paddle1'); });
      await page.screenshot({ timeout: 300000, path: path.join(SHOTS_DIR, 'motion-rise-1-1280x720.png') });
      await page.waitForTimeout(400);
      await page.screenshot({ timeout: 300000, path: path.join(SHOTS_DIR, 'motion-rise-2-1280x720.png') });
      await page.waitForTimeout(900);
      await page.screenshot({ timeout: 300000, path: path.join(SHOTS_DIR, 'motion-rise-3-1280x720.png') });
      // Fail state: wait out the budget, capture the game-over screen.
      await page.goto(`http://127.0.0.1:${port}/?canal=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForFunction(() => window.__stair.state.phase === 'playing', null, { timeout: 5000 });
      await page.evaluate(() => { for (let i = 0; i < 16; i++) window.__stair.act('wait'); });
      await page.waitForFunction(() => window.__stair.state.phase === 'gameover', null, { timeout: 10000 });
      await page.waitForTimeout(600);
      await page.screenshot({ timeout: 300000, path: path.join(SHOTS_DIR, 'fail-1280x720.png') });
    }
    await page.evaluate(() => window.__stair.quitToMenu());
    await page.waitForFunction(() => window.__stair.state.phase === 'menu', null, { timeout: 5000 });
    await page.click('#btn-canals');
    await page.waitForFunction(() => !document.getElementById('canals').classList.contains('hidden'), null, { timeout: 5000 });
    await page.waitForTimeout(2500);
    await page.screenshot({ timeout: 300000, path: path.join(SHOTS_DIR, `canals-${size.name}.png`) });
    console.log(`size-sweep: ${size.name} captured (menu, gameplay, canals)`);
    await context.close();
  }
  for (const name of ['menu-1280x720.png', 'gameplay-1280x720.png']) {
    fs.copyFileSync(path.join(SHOTS_DIR, name), path.join(DOCS_DIR, name));
  }
  console.log(`size-sweep: docs copies written to ${DOCS_DIR}`);
  if (errors.length > 0) {
    console.error('size-sweep: console/page errors:');
    for (const e of errors) console.error('  ' + e);
    throw new Error(`${errors.length} console/page error(s)`);
  }
  console.log(`size-sweep: PASS — shots in ${SHOTS_DIR} — INSPECT BY EYE at all 3 sizes (no clipped/overlapping elements)`);
} catch (err) {
  console.error('size-sweep: FAIL —', err.message);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  server.close();
}
