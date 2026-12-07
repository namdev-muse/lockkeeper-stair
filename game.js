// Lockkeeper's Stair v0.4.0 — game shell (Canvas 2D rendering, screens, feel).
//
// M1 core: stone canal locks at dusk — a side-view staircase of
// chambers climbing from the lower pound to the summit basin, wet
// stone walls with procedural block courses, deep canal-blue water
// with an animated surface, timber mitre gates with balance beams,
// brass paddle gear, painted narrowboats (roses-and-castles folk
// art), a side pound, the lock-keeper's cottage with a lit window,
// lamp pools, drifting mist. Menu runs over a live animated scene:
// a demo keeper works canal 1 along the solver route behind the
// panels. Feedback bundles per event (gate creak / paddle ratchet /
// water rush / hull knock / denied thud / delivery bell / clear
// peal / fail / restart) with particles, trauma shake and pops.
// Generative canal music lifts with barges delivered. Locked
// reservoir/current slots name their locks (M4 systems).
//
// Pure sim lives in physics.js; this file owns presentation + input.
// Inputs are discrete taps only (canvas taps on gates/paddle gear/
// barges/water, brass control bar, keys) — never holds — so
// tap-only playtest tooling can genuinely play it.
import {
  VERSION, CANALS, canalById, startRun, act, solve, solveFrom,
  rankFor, bargesDelivered, bargeDelivered, bargeFloats, levelOf,
  MAX_DEPTH, POUND_DEPTH,
} from './physics.js';

const SAVE_KEY = 'lockkeeper-stair-save-v1';
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

function defaultSave() {
  return {
    version: 1,
    best: {},
    unlocked: 1,
    settings: { volume: 0.8, shake: 1, music: true, sfx: true, flash: true, muted: false, textSize: 'normal', contrast: false },
  };
}
function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return defaultSave();
    const s = JSON.parse(raw);
    const d = defaultSave();
    return { ...d, ...s, settings: { ...d.settings, ...(s.settings || {}) } };
  } catch { return defaultSave(); }
}
const save = loadSave();
function persist() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch { /* private mode */ }
}

// ------------------------------------------------------------------ audio
let audioCtx = null;
let masterGain = null;
let noiseBuffer = null;
let musicTimer = null;
let musicStep = 0;
const audioState = { hasAudio: false, musicOn: false, musicPlaying: false };

function ensureAudio() {
  if (audioCtx) { if (audioCtx.state === 'suspended') audioCtx.resume(); return; }
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = save.settings.muted ? 0 : save.settings.volume;
    masterGain.connect(audioCtx.destination);
    noiseBuffer = audioCtx.createBuffer(1, audioCtx.sampleRate * 0.5, audioCtx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    audioState.hasAudio = true;
  } catch { audioCtx = null; }
}
function tone(freq, dur, type = 'sine', vol = 0.2, when = 0, slideTo = null) {
  if (!audioCtx || !save.settings.sfx || save.settings.muted) return;
  const t = audioCtx.currentTime + when;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(g); g.connect(masterGain);
  osc.start(t); osc.stop(t + dur + 0.05);
}
function noise(dur, freq, vol, type = 'bandpass', when = 0, slideTo = null) {
  if (!audioCtx || !noiseBuffer || !save.settings.sfx || save.settings.muted) return;
  const t = audioCtx.currentTime + when;
  const src = audioCtx.createBufferSource();
  src.buffer = noiseBuffer;
  src.loop = true;
  const f = audioCtx.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(freq, t);
  if (slideTo) f.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  const g = audioCtx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f); f.connect(g); g.connect(masterGain);
  src.start(t); src.stop(t + dur + 0.05);
}
const sfx = {
  tick() { tone(760, 0.04, 'square', 0.05); },
  gate(opened) {
    // Timber creak + latch clunk; opening creaks up, shutting settles down.
    if (opened) { tone(96, 0.34, 'sawtooth', 0.10, 0, 128); noise(0.3, 380, 0.10, 'bandpass', 0, 520); tone(392, 0.1, 'triangle', 0.08, 0.3); }
    else { tone(128, 0.3, 'sawtooth', 0.10, 0, 70); noise(0.28, 460, 0.10, 'bandpass', 0, 240); tone(294, 0.12, 'triangle', 0.08, 0.28); }
  },
  paddle() { for (let i = 0; i < 4; i++) tone(1500 + i * 120, 0.03, 'square', 0.07, i * 0.05); noise(0.12, 1800, 0.05, 'bandpass', 0.02); }, // ratchet clicks
  flow() { noise(0.5, 700, 0.12, 'bandpass', 0, 1100); }, // water rushing through the sluice
  lap() { noise(0.4, 480, 0.07, 'lowpass', 0, 320); tone(240, 0.2, 'sine', 0.05, 0.05, 190); }, // M3: wait — water lapping the stone
  move() { tone(180, 0.14, 'sine', 0.2); noise(0.25, 500, 0.10, 'lowpass'); }, // hull knock + lap
  wake() { noise(0.35, 620, 0.08, 'bandpass', 0, 900); }, // M3: hull wake trailing the move
  moor() { tone(520, 0.08, 'triangle', 0.12); tone(390, 0.12, 'triangle', 0.1, 0.07); noise(0.1, 900, 0.05, 'bandpass', 0.02); }, // rope over the bollard
  denied() { tone(95, 0.16, 'sine', 0.24); noise(0.08, 300, 0.10, 'lowpass'); }, // dull gate thud
  deniedLevels() { tone(150, 0.2, 'sine', 0.22, 0, 110); noise(0.18, 700, 0.10, 'bandpass', 0, 400); }, // M3: slosh against unequal levels
  deniedGate() { tone(80, 0.18, 'sine', 0.26); tone(60, 0.22, 'sine', 0.16, 0.05); noise(0.1, 260, 0.12, 'lowpass'); }, // M3: timber gate thud
  deniedDrift() { tone(190, 0.16, 'triangle', 0.16, 0, 140); noise(0.14, 550, 0.08, 'bandpass'); }, // M3: water sliding apart
  deniedOccupied() { tone(130, 0.14, 'sine', 0.2); noise(0.12, 350, 0.12, 'lowpass'); tone(98, 0.18, 'sine', 0.14, 0.06); }, // M3: hull bump
  restart() { noise(0.28, 600, 0.12, 'bandpass', 0, 1800); tone(330, 0.22, 'triangle', 0.14, 0.08); tone(494, 0.3, 'triangle', 0.12, 0.18); }, // fresh water + bell
  delivered() { tone(659, 0.25, 'sine', 0.18); tone(988, 0.35, 'sine', 0.14, 0.09); tone(1319, 0.3, 'sine', 0.08, 0.18); }, // summit bell + sparkle
  grounded() { noise(0.35, 900, 0.16, 'bandpass', 0, 200); tone(120, 0.3, 'sawtooth', 0.12, 0.05, 60); noise(0.2, 1400, 0.08, 'highpass', 0.02); }, // hull scrape on stone + grit
  flood() { noise(0.6, 500, 0.2, 'bandpass', 0, 1600); tone(140, 0.4, 'sawtooth', 0.12, 0, 90); }, // water over the gates
  spill() { noise(0.45, 1100, 0.14, 'bandpass', 0, 600); }, // M3: foam spilling over the gate tops
  win() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.3, 'triangle', 0.2, i * 0.11)); }, // bell peal
  lose() { tone(196, 0.3, 'sawtooth', 0.14); tone(131, 0.45, 'sawtooth', 0.12, 0.14); },
  lowTurns() { tone(660, 0.09, 'square', 0.10); tone(660, 0.09, 'square', 0.10, 0.12); },
};
const CHORDS = [[164.8, 220, 261.6], [146.8, 196, 246.9], [130.8, 174.6, 220], [196, 261.6, 329.6]];
function musicLift() {
  const run = state.run || state.demoRun;
  const d = run ? bargesDelivered(run) : 0;
  return d === 0 ? 1 : d === 1 ? 2 : 4;
}
function musicVoices() {
  const run = state.run || state.demoRun;
  const d = run ? bargesDelivered(run) : 0;
  return d === 0 ? 1 : d === 1 ? 2 : 3;
}
function musicNote(freq, vol, dur = 0.6) {
  const t = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = 'triangle';
  osc.frequency.value = freq;
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(g); g.connect(masterGain);
  osc.start(t); osc.stop(t + dur + 0.05);
}
// M3: the canal music lifts with deliveries — pitch lift and
// voices grow, and the tempo quickens (300 → 255 → 215 ms) so the
// working feels brisker as barges come home. Scheduled with a
// timeout chain so the tempo can follow the run live.
function musicIntervalMs() {
  const run = state.run || state.demoRun;
  const d = run ? bargesDelivered(run) : 0;
  return d === 0 ? 300 : d === 1 ? 255 : 215;
}
function musicTick() {
  musicTimer = null;
  if (!audioCtx || !save.settings.music || save.settings.muted) { audioState.musicPlaying = false; return; }
  const chord = CHORDS[Math.floor(musicStep / 4) % CHORDS.length];
  const lift = musicLift();
  const voices = musicVoices();
  const note = chord[musicStep % chord.length] * lift;
  musicNote(note, 0.045);
  if (voices >= 2) musicNote(note * 1.25, 0.026, 0.45);
  if (voices >= 3 && musicStep % 4 === 0) musicNote(chord[0] * 0.5, 0.055, 0.8);
  if (voices >= 3 && musicStep % 8 === 6) musicNote(note * 2, 0.018, 0.3); // summit sparkle
  musicStep++;
  musicTimer = setTimeout(musicTick, musicIntervalMs());
  audioState.musicPlaying = true;
}
function setMusic(on) {
  save.settings.music = on;
  audioState.musicOn = on;
  if (on && audioCtx && !musicTimer) {
    musicTimer = setTimeout(musicTick, 60);
    audioState.musicPlaying = true;
  } else if (!on && musicTimer) {
    clearTimeout(musicTimer);
    musicTimer = null;
    audioState.musicPlaying = false;
  }
  persist();
}

// ------------------------------------------------------------------ state
const state = {
  phase: 'menu', // menu | canals | howto | settings | playing | pause | complete | gameover
  canalId: 1,
  run: null,
  vis: null, // visual (tweened) state for state.run
  selected: 0, // selected barge index
  demoRun: null,
  demoVis: null,
  demoTimer: 0,
  demoPath: [],
  autopilot: false,
  autopilotTimer: 0,
  autopilotPath: [],
  done: false,
  won: false,
  sessionUnlock: false,
  warnedLow5: false,
  warnedLow2: false,
};
const feel = {
  trauma: 0, timeScale: 1, slowMoT: 0, hitStopT: 0,
  flashT: 0, flashMax: 0, flashColor: '255,240,220', zoomT: 0,
  particles: [], pops: [], shockwaves: [],
  motes: [], // ambient mist motes (screen space, always drifting)
  // M3 feel tier: every event fires its full bundle (sound +
  // particles + shake/flash + pop where the tier calls for it)
  // inside the input frame. Flow streaks show where water IS
  // moving after an action (post-action state, never an oracle);
  // gate wobble answers a denied gate tap in the scene itself;
  // ripples answer a wait so settling reads in under a second.
  flowStreaks: [], // { boundary, dir, t, life } — downhill water motion
  ripples: [], // { x, y, t, life } — expanding surface rings (wait/flow)
  gateWobble: {}, // boundary i -> seconds of denied-gate wobble left
  bobImpulse: {}, // barge idx -> extra bob amplitude (move/flow landing)
  fxCounts: { gate: 0, paddle: 0, flow: 0, move: 0, moor: 0, wait: 0, denied: 0, delivered: 0, solve: 0, fail: 0, restart: 0 },
  deniedByReason: {}, // M3: each denial reason carries its own bundle
};
let fpsFrames = 0;
let fpsTime = 0;
let fpsShown = 0;

const $ = (id) => document.getElementById(id);
const screens = ['menu', 'canals', 'howto', 'settings', 'pause', 'complete', 'gameover'];
function showScreen(name) {
  for (const s of screens) $(s).classList.toggle('hidden', s !== name);
  const inGame = name === null || state.phase === 'playing' || state.phase === 'pause';
  $('hud').classList.toggle('hidden', !inGame);
  $('controls').classList.toggle('hidden', !inGame);
  if (name === 'menu') refreshMenu();
  if (name === 'canals') refreshCanals();
  const focusMap = { menu: 'btn-play', canals: null, howto: 'btn-howto-back', settings: 'btn-settings-back', pause: 'btn-resume', complete: 'btn-next', gameover: 'btn-retry' };
  const f = focusMap[name];
  if (f) { const el = $(f); if (el) el.focus(); }
  if (name === 'canals') {
    const first = document.querySelector('#canal-grid .level-card:not(:disabled)');
    if (first) first.focus();
    const panel = document.querySelector('#canals .panel');
    if (panel) panel.scrollTop = 0;
  }
}

function toast(msg, ms = 2400) {
  const el = $('hud-toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), ms);
}
function clearTransient() {
  $('hud-toast').classList.add('hidden');
  clearTimeout(toast._t);
  feel.pops.length = 0;
  feel.flowStreaks.length = 0;
  feel.ripples.length = 0;
  feel.gateWobble = {};
  feel.bobImpulse = {};
}
function hudPulse(id) {
  const el = $(id);
  if (!el) return;
  el.classList.remove('hud-pulse');
  void el.offsetWidth;
  el.classList.add('hud-pulse');
}

function refreshMenu() {
  const cleared = Object.keys(save.best).length;
  $('menu-best').textContent = cleared > 0
    ? `${cleared} canal${cleared === 1 ? '' : 's'} cleared`
    : 'No canals cleared yet — Play starts Canal 1.';
  $('menu-version').textContent = `Lockkeeper's Stair v${VERSION} — ${CANALS.length} canals`;
}
function refreshCanals() {
  const grid = $('canal-grid');
  grid.innerHTML = '';
  for (const c of CANALS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'level-card';
    const locked = c.id > save.unlocked && !state.sessionUnlock;
    b.disabled = locked;
    const best = save.best[c.id];
    b.innerHTML = `<span class="card-name">${c.id}. ${c.name}</span>` +
      `<span class="card-best">Par ${c.parTurns} · ${c.locks} lock${c.locks === 1 ? '' : 's'} · ${c.barges.length} barge${c.barges.length === 1 ? '' : 's'}${c.sidePound ? ' · side pound' : ''}${c.barges.some((b) => b.dest !== c.summit) ? ' · mid mooring' : ''}</span>` +
      (locked ? '<span class="card-best">Locked</span>' :
        best ? `<span class="card-best">Best ${best.score}</span><span class="card-rank rank-${best.rank}">RANK ${best.rank}</span>` :
        '<span class="card-best">Not cleared</span>');
    b.addEventListener('click', () => { sfx.tick(); startCanal(c.id); });
    b.addEventListener('mouseenter', () => sfx.tick());
    grid.appendChild(b);
  }
}

// ------------------------------------------------------------------ visual state
// The sim applies instantly; visual state tweens toward it so water
// levels, gates and barges read as motion instead of teleports.
function makeVis(run) {
  return {
    depths: [...run.depths],
    sideDepth: run.sideDepth,
    gates: run.gates.map((g) => (g ? 1 : 0)), // 0 shut, 1 open (angle)
    paddles: run.paddles.map((p) => (p ? 1 : 0)),
    sidePaddle: run.sidePaddle ? 1 : 0,
    barges: run.barges.map((b) => ({ chamber: b.chamber, bobT: Math.random() * 6 })),
  };
}
function syncVis(vis, run, dt) {
  const k = Math.min(1, dt * 3.2); // water settles slowly
  const kg = Math.min(1, dt * 5);
  run.depths.forEach((d, i) => { vis.depths[i] += (d - vis.depths[i]) * k; });
  vis.sideDepth += (run.sideDepth - vis.sideDepth) * k;
  run.gates.forEach((g, i) => { vis.gates[i] += ((g ? 1 : 0) - vis.gates[i]) * kg; });
  run.paddles.forEach((p, i) => { vis.paddles[i] += ((p ? 1 : 0) - vis.paddles[i]) * kg; });
  vis.sidePaddle += ((run.sidePaddle ? 1 : 0) - vis.sidePaddle) * kg;
  run.barges.forEach((b, i) => {
    if (!vis.barges[i]) vis.barges[i] = { chamber: b.chamber, bobT: 0 };
    vis.barges[i].chamber += (b.chamber - vis.barges[i].chamber) * Math.min(1, dt * 4);
    vis.barges[i].bobT += dt;
  });
}

// ------------------------------------------------------------------ run control
const solutionCache = new Map();
function cachedSolution(canal) {
  if (!solutionCache.has(canal.id)) solutionCache.set(canal.id, solve(canal));
  return solutionCache.get(canal.id);
}

function beginRun(run) {
  state.run = run;
  state.canalId = run.canal.id;
  state.phase = 'playing';
  state.done = false;
  state.won = false;
  state.selected = 0;
  state.autopilotPath = [];
  state.autopilotTimer = 0;
  state.warnedLow5 = false;
  state.warnedLow2 = false;
  state.vis = makeVis(run);
  clearTransient();
  buildControls(run.canal);
  showScreen(null);
  $('hud').classList.remove('hidden');
  $('controls').classList.remove('hidden');
  updateHud();
  toast(run.canal.hint, 4200);
  if (save.settings.music) setMusic(true);
}

function startCanal(id) {
  ensureAudio();
  const run = startRun(id);
  if (!run) return;
  beginRun(run);
}

function restartCurrent() {
  startCanal(state.canalId);
  feel.fxCounts.restart++;
  sfx.restart();
  feel.flashColor = '255,240,220';
  feel.flashT = save.settings.flash ? 0.22 : 0;
  feel.flashMax = 0.22;
  if (state.run) {
    const layout = computeLayout(state.run.canal);
    burst(layout.chambers[0].cx, layout.chambers[0].waterY, '#b9c4c4', 12);
    // M3: a ripple sweep across every chamber as the fresh water lands.
    for (const ch of layout.chambers) feel.ripples.push({ x: ch.cx, y: ch.waterY, t: 0, life: 0.7 });
    feel.trauma = Math.min(1, feel.trauma + 0.08);
    toast(`Canal reset — full turns. ${state.run.canal.hint}`, 4200);
  }
}

const FAIL_TEXT = {
  grounded: 'Grounded',
  flood: 'Overtopped',
  turns: 'Out of Turns',
};
function fireFailBundle(run) {
  feel.fxCounts.fail++;
  const layout = computeLayout(run.canal);
  const { unitH } = layout;
  // M3 large tier: each fail names itself in sound, scene and pop —
  // grounded scrapes with stone grit and a hull tilt; flood spills
  // foam over the gate tops; out-of-turns dims with a low bell.
  if (run.failReason === 'grounded') {
    sfx.grounded();
    feel.flashColor = '200,150,110';
    const g = run.barges.find((b) => !bargeFloats(run.canal, run, b));
    if (g) {
      const ch = layout.chambers[g.chamber];
      burst(ch.cx, ch.bedY, '#b9c4c4', 16); // stone grit
      burst(ch.cx, ch.bedY, '#7fb2d9', 10);
      feel.shockwaves.push({ x: ch.cx, y: ch.bedY, t: 0, life: 0.5, screen: true });
      feel.pops.push({ x: ch.cx, y: ch.bedY - unitH * 1.2, text: 'GROUNDED', t: 0, screen: true });
    }
  } else if (run.failReason === 'flood') {
    sfx.flood();
    sfx.spill();
    feel.flashColor = '120,160,200';
    for (const b of layout.boundaries) {
      burst(b.x, b.gateY - unitH * 0.8, '#cfe8f7', 12); // foam over the gate tops
      feel.ripples.push({ x: b.x, y: b.gateY, t: 0, life: 0.7 });
    }
    const full = layout.chambers.find((c) => c.i > 0 && c.i < run.canal.summit && run.depths[c.i] >= MAX_DEPTH) || layout.chambers[run.canal.summit];
    feel.pops.push({ x: full.cx, y: layout.levelY(full.bed + MAX_DEPTH) - unitH * 0.5, text: 'OVERTOPPED', t: 0, screen: true });
  } else {
    sfx.lose();
    feel.flashColor = '120,160,200';
  }
  feel.trauma = Math.min(1, feel.trauma + 0.65);
  feel.hitStopT = Math.max(feel.hitStopT, 0.08);
  feel.flashT = save.settings.flash ? 0.35 : 0;
  feel.flashMax = 0.35;
  for (const b of run.barges) {
    const ch = layout.chambers[b.chamber];
    burst(ch.cx, ch.waterY, '#7fb2d9', 14);
  }
  if (run.score > 0) feel.pops.push({ x: layout.chambers[run.canal.summit].cx, y: layout.chambers[run.canal.summit].waterY - 30, text: '+' + run.score, t: 0, screen: true });
}
function endRun() {
  const run = state.run;
  if (!run) return;
  state.done = true;
  state.won = run.phase === 'won';
  if (run.phase === 'won') {
    const rank = rankFor(run);
    const prev = save.best[run.canal.id];
    if (!prev || run.score > prev.score) {
      save.best[run.canal.id] = { score: run.score, turns: run.turns, rank };
    }
    if (run.canal.id >= save.unlocked) save.unlocked = Math.min(CANALS.length, run.canal.id + 1);
    persist();
    feel.fxCounts.solve++;
    sfx.win();
    feel.hitStopT = 0.12;
    feel.slowMoT = 0.5;
    feel.flashColor = '255,230,180';
    feel.flashT = save.settings.flash ? 0.4 : 0;
    feel.flashMax = 0.4;
    feel.zoomT = 0.4;
    const layout = computeLayout(run.canal);
    for (const b of run.barges) {
      const ch = layout.chambers[b.chamber];
      feel.shockwaves.push({ x: ch.cx, y: ch.waterY, t: 0, life: 0.6, screen: true });
      burst(ch.cx, ch.waterY, '#e8c96a', 18);
    }
    feel.pops.push({ x: layout.chambers[run.canal.summit].cx, y: layout.chambers[run.canal.summit].waterY - 40, text: '+' + run.score, t: 0, screen: true });
    setTimeout(() => {
      if (state.phase !== 'playing' || state.run !== run) return;
      state.phase = 'complete';
      const isLast = run.canal.id >= CANALS.length;
      $('complete-title').textContent = isLast ? 'All Canals Clear' : 'Canal Clear';
      $('complete-rank').textContent = 'RANK ' + rank;
      $('complete-rank').className = 'rank-' + rank;
      $('complete-score').textContent = 'Score ' + run.score;
      $('complete-detail').textContent =
        `${run.canal.name} cleared in ${run.turns} turns (par ${run.canal.parTurns}) in ${formatTime(run.time)}`;
      const parts = run.scoreParts;
      $('complete-parts').textContent = parts
        ? `Clear ${parts.clear} + Barges ${parts.barges} + Turns left ${parts.efficiency} = ${run.score}`
        : '';
      $('btn-next').classList.toggle('hidden', isLast);
      $('btn-next').disabled = isLast;
      showScreen('complete');
      if (isLast) $('btn-complete-menu').focus();
    }, 1500);
  } else {
    fireFailBundle(run);
    setTimeout(() => {
      if (state.phase !== 'playing' || state.run !== run) return;
      state.phase = 'gameover';
      $('gameover-title').textContent = FAIL_TEXT[run.failReason] || 'Out of Turns';
      const why = run.failReason === 'grounded'
        ? 'A chamber was emptied under a barge and she grounded on the stone.'
        : run.failReason === 'flood'
          ? 'Water was forced into a full chamber and overtopped the gates.'
          : 'No turns left.';
      $('gameover-detail').textContent =
        `${run.canal.name}: ${why} ${bargesDelivered(run)}/${run.barges.length} barges delivered in ${run.turns} turns. Score ${run.score}.`;
      showScreen('gameover');
    }, 1200);
  }
}

function quitToMenu() {
  state.phase = 'menu';
  state.run = null;
  state.autopilot = false;
  clearTransient();
  showScreen('menu');
}

function formatTime(t) {
  const s = Math.floor(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function chamberName(canal, i) {
  if (i === 0) return 'Lower Pound';
  if (i === canal.summit) return 'Summit Basin';
  return `Lock ${i}`;
}

function updateHud(pulse = false) {
  const run = state.run;
  if (!run) return;
  $('hud-canal').textContent = `Canal ${run.canal.id}: ${run.canal.name}`;
  const bargesEl = $('hud-barges');
  const bargesText = `Barges ${bargesDelivered(run)}/${run.barges.length}`;
  if (bargesEl.textContent !== bargesText) {
    bargesEl.textContent = bargesText;
    if (pulse) hudPulse('hud-barges');
  }
  const pipsEl = $('hud-barge-pips');
  if (pipsEl) {
    const sig = run.barges.map((b) => (bargeDelivered(run.canal, b) ? '1' : '0')).join('');
    if (pipsEl.dataset.sig !== sig) {
      pipsEl.dataset.sig = sig;
      pipsEl.innerHTML = run.barges.map((b) =>
        `<span class="barge-pip${bargeDelivered(run.canal, b) ? ' delivered' : ''}"></span>`).join('');
    }
  }
  const left = run.canal.budget - run.turns;
  const turnsEl = $('hud-turns');
  const turnsText = `Turns left ${left}`;
  if (turnsEl.textContent !== turnsText) {
    turnsEl.textContent = turnsText;
    if (pulse) hudPulse('hud-turns');
  }
  const fill = $('hud-turns-fill');
  fill.style.width = `${Math.max(0, (left / run.canal.budget) * 100)}%`;
  fill.classList.toggle('low', left <= 2);
  fill.classList.toggle('warn', left <= 5 && left > 2);
  turnsEl.classList.toggle('turns-warn', left <= 5 && left > 2);
  turnsEl.classList.toggle('turns-low', left <= 2 && run.phase === 'playing');
  if (run.phase === 'playing' && left === 5 && !state.warnedLow5) {
    state.warnedLow5 = true;
    sfx.lowTurns();
    toast('5 turns left — plan the working.', 2400);
  }
  if (run.phase === 'playing' && left === 2 && !state.warnedLow2) {
    state.warnedLow2 = true;
    sfx.lowTurns();
    toast('2 turns left — make them count.', 2400);
  }
  $('hud-time').textContent = `Time ${formatTime(run.time)}`;
  const scoreEl = $('hud-score');
  const scoreText = `Score ${run.score}`;
  if (scoreEl.textContent !== scoreText) {
    scoreEl.textContent = scoreText;
    if (pulse) hudPulse('hud-score');
  }
  // Dynamic hint: current-state guidance only (never names the next
  // action — position/state, no oracle).
  const hintEl = $('hud-hint');
  const leftBarges = run.barges.length - bargesDelivered(run);
  const anyMidDest = run.barges.some((b) => b.dest !== run.canal.summit);
  let hintText = anyMidDest ? 'Take every barge to her mooring' : 'Take every barge to the summit';
  let warn = false;
  if (run.phase === 'playing') {
    const sel = run.barges[state.selected];
    if (sel && !bargeFloats(run.canal, run, sel)) { hintText = `${sel.name} is aground — R restarts`; warn = true; }
    else if (left <= 2) hintText = 'Last turns — make them count';
    else if (left <= 5) hintText = 'Low turns — plan the working';
    else if (leftBarges === 1) hintText = '1 barge to deliver';
    else if (leftBarges > 1) hintText = `${leftBarges} barges to deliver`;
  }
  if (hintEl.textContent !== hintText) hintEl.textContent = hintText;
  hintEl.classList.toggle('hint-warn', warn);
  // M3 water readout: chamber depths as brass-stud pips, left (lower
  // pound) to right (summit) — the water IS the progress, so the
  // HUD mirrors the chambers themselves (state only, no oracle).
  const waterEl = $('hud-water');
  if (waterEl) {
    const sel = run.barges[state.selected];
    const parts = [];
    for (let i = 0; i < run.depths.length; i++) {
      const d = run.depths[i];
      const pips = '●'.repeat(Math.max(0, Math.min(MAX_DEPTH, d))) + '○'.repeat(Math.max(0, MAX_DEPTH - d));
      const here = sel && sel.chamber === i ? '▸' : '';
      parts.push(`${here}${i === 0 ? 'Low' : i === run.canal.summit ? 'Sum' : 'L' + i} ${pips}`);
    }
    if (run.canal.sidePound) {
      const sd = run.sideDepth;
      parts.push(`Side ${'●'.repeat(Math.max(0, Math.min(MAX_DEPTH, sd))) + '○'.repeat(Math.max(0, MAX_DEPTH - sd))}`);
    }
    const waterText = parts.join(' · ');
    if (waterEl.textContent !== waterText) {
      waterEl.textContent = waterText;
      if (pulse) hudPulse('hud-water');
    }
  }
  updateChips(run);
  updateControls(run);
}

// Depth-system chips: live state only. In canals 1–3 both systems
// are locked — the chips stay "?" slots that name why. M3: when a system
// is live the chip carries a gauge — a brass fill bar for the
// reservoir, countdown pips for the current — so the gauge state
// reads at a glance (world-visible state, never a next-step hint).
function updateChips(run) {
  const resChip = $('chip-reservoir');
  const curChip = $('chip-current');
  if (!run) return;
  if (!run.canal.reservoir) {
    resChip.textContent = 'Reservoir ?';
    resChip.classList.remove('live');
    resChip.title = 'The summit reservoir is locked in this canal';
  } else {
    const cap = run.canal.reservoir.capacity;
    const pct = Math.max(0, Math.min(100, (run.reservoir / cap) * 100));
    const sig = `r${run.reservoir}/${cap}`;
    if (resChip.dataset.sig !== sig) {
      resChip.dataset.sig = sig;
      resChip.innerHTML = `Reservoir ${run.reservoir}/${cap}<span class="gauge-bar"><span class="gauge-fill" style="width:${pct}%"></span></span>`;
    }
    resChip.classList.add('live');
    resChip.classList.toggle('gauge-low', run.reservoir <= Math.ceil(cap / 4));
    resChip.title = 'Summit water in hand — every unit drawn costs one';
  }
  if (!run.canal.current) {
    curChip.textContent = 'Current ?';
    curChip.classList.remove('live');
    curChip.title = 'The downstream current is locked in this canal';
  } else {
    const every = run.canal.current.every;
    const inTurns = every - (run.turns % every);
    const sig = `c${inTurns}/${every}`;
    if (curChip.dataset.sig !== sig) {
      curChip.dataset.sig = sig;
      const pips = Array.from({ length: every }, (_, k) => `<span class="gauge-pip${k < inTurns ? ' on' : ''}"></span>`).join('');
      curChip.innerHTML = `Current · ${inTurns}<span class="gauge-pips">${pips}</span>`;
    }
    curChip.classList.add('live');
    curChip.classList.toggle('gauge-soon', inTurns === 1);
    curChip.title = `The current pushes unmoored barges downstream every ${every} turns — next in ${inTurns}`;
  }
}

// ------------------------------------------------------------------ controls bar
function buildControls(canal) {
  const wrap = $('controls-boundaries');
  wrap.innerHTML = '';
  for (let i = 0; i <= canal.locks; i++) {
    const group = document.createElement('div');
    group.className = 'boundary-group';
    const name = document.createElement('span');
    name.className = 'boundary-name';
    name.textContent = i === 0 ? 'Lower' : i === canal.locks ? 'Summit' : `Lock ${i}`;
    const gateBtn = document.createElement('button');
    gateBtn.type = 'button';
    gateBtn.id = `btn-gate-${i}`;
    gateBtn.textContent = 'Gate';
    gateBtn.addEventListener('click', () => { ensureAudio(); tryAct({ type: 'gate', i }); });
    const paddleBtn = document.createElement('button');
    paddleBtn.type = 'button';
    paddleBtn.id = `btn-paddle-${i}`;
    paddleBtn.textContent = 'Paddle';
    paddleBtn.addEventListener('click', () => { ensureAudio(); tryAct({ type: 'paddle', i }); });
    group.append(name, gateBtn, paddleBtn);
    wrap.appendChild(group);
  }
  if (canal.sidePound) {
    const group = document.createElement('div');
    group.className = 'boundary-group';
    const name = document.createElement('span');
    name.className = 'boundary-name';
    name.textContent = 'Side';
    const sideBtn = document.createElement('button');
    sideBtn.type = 'button';
    sideBtn.id = 'btn-side-paddle';
    sideBtn.textContent = 'Side Paddle';
    sideBtn.addEventListener('click', () => { ensureAudio(); tryAct({ type: 'sidePaddle' }); });
    group.append(name, sideBtn);
    wrap.appendChild(group);
  }
}

function updateControls(run) {
  if (!run) return;
  for (let i = 0; i <= run.canal.locks; i++) {
    const g = $(`btn-gate-${i}`);
    const p = $(`btn-paddle-${i}`);
    if (g) g.classList.toggle('state-open', run.gates[i]);
    if (p) p.classList.toggle('state-open', run.paddles[i]);
  }
  const side = $('btn-side-paddle');
  if (side) side.classList.toggle('state-open', run.sidePaddle);
  const sel = run.barges[state.selected];
  if (sel) {
    const destNote = sel.dest !== run.canal.summit ? ` → ${chamberName(run.canal, sel.dest)}` : '';
    $('barge-label').textContent = sel.name + destNote + (sel.moored ? ' (moored)' : '');
    $('btn-moor').textContent = sel.moored ? 'Cast Off' : 'Moor';
  }
}

function selectBarge(idx) {
  const run = state.run;
  if (!run) return;
  state.selected = ((idx % run.barges.length) + run.barges.length) % run.barges.length;
  updateControls(run);
}

// ------------------------------------------------------------------ input
const DENIED_TEXT = {
  levels: "Levels don't match — work the paddles until the water is level.",
  gateclosed: 'The gate is shut — open it before the barge can cross.',
  drifted: 'The levels have drifted apart — settle the water first.',
  occupied: 'That chamber already holds a barge.',
  nobarge: 'No barge there to move.',
  badaction: 'Work a gate, a paddle, or a barge.',
  none: 'Canal over.',
};

function actionLabel(a) {
  if (a.type === 'gate') return `gate${a.i}`;
  if (a.type === 'paddle') return `paddle${a.i}`;
  if (a.type === 'sidePaddle') return 'sidePaddle';
  if (a.type === 'move') return `move${a.barge}${a.dir > 0 ? '+' : '-'}`;
  if (a.type === 'moor') return `moor${a.barge}`;
  return 'wait';
}
function parseAction(s) {
  if (s === 'wait') return { type: 'wait' };
  if (s === 'sidePaddle') return { type: 'sidePaddle' };
  let m = s.match(/^gate(\d+)$/); if (m) return { type: 'gate', i: +m[1] };
  m = s.match(/^paddle(\d+)$/); if (m) return { type: 'paddle', i: +m[1] };
  m = s.match(/^move(\d+)([+-])$/); if (m) return { type: 'move', barge: +m[1], dir: m[2] === '+' ? 1 : -1 };
  m = s.match(/^moor(\d+)$/); if (m) return { type: 'moor', barge: +m[1] };
  return null;
}

// M3 feel tiers (skill game-feel): small 0.10–0.20 trauma, medium
// 0.30–0.50 + hit-stop, large 0.70–1.00 + stop. Every event fires
// 5–8 layered responses inside the input frame: its own sound,
// particles, shake, flash, pop, world motion (streaks/ripples/
// wobble/bob) and the named toast — legible in under a second.
function tryAct(action) {
  const run = state.run;
  if (!run || state.phase !== 'playing') return false;
  const beforeDelivered = bargesDelivered(run);
  const beforeDepths = [...run.depths];
  const beforeSide = run.sideDepth;
  const ok = act(run, action);
  const layout = computeLayout(run.canal);
  const { unitH } = layout;
  if (!ok) {
    // Denied bundle, per reason: distinct sound + spray + shake +
    // scene answer (gate wobble / slosh) + the named reason toast,
    // all in the input frame — never silence.
    feel.fxCounts.denied++;
    const reason = run.deniedReason || 'badaction';
    feel.deniedByReason[reason] = (feel.deniedByReason[reason] || 0) + 1;
    feel.trauma = Math.min(1, feel.trauma + 0.18);
    let x = layout.chambers[0].cx, y = layout.chambers[0].waterY;
    if (action.type === 'gate' || action.type === 'paddle') {
      const b = layout.boundaries[action.i];
      x = b.x; y = b.gateY;
    } else if (action.type === 'move' && run.barges[action.barge]) {
      const ch = layout.chambers[run.barges[action.barge].chamber];
      x = ch.cx; y = ch.waterY;
    }
    if (reason === 'levels') {
      sfx.deniedLevels();
      burst(x, y, '#7fb2d9', 10);
      feel.ripples.push({ x, y, t: 0, life: 0.5 });
      feel.flashColor = '140,190,230';
      feel.flashT = save.settings.flash ? 0.14 : 0;
      feel.flashMax = 0.14;
    } else if (reason === 'gateclosed') {
      sfx.deniedGate();
      if (action.type === 'move' && run.barges[action.barge]) {
        const gate = Math.min(run.barges[action.barge].chamber, run.barges[action.barge].chamber + action.dir);
        feel.gateWobble[gate] = 0.45;
        const b = layout.boundaries[gate];
        x = b.x; y = b.gateY;
      } else if (action.type === 'gate') {
        feel.gateWobble[action.i] = 0.45;
      }
      burst(x, y, '#9fb6c4', 8);
      feel.flashColor = '200,170,120';
      feel.flashT = save.settings.flash ? 0.12 : 0;
      feel.flashMax = 0.12;
    } else if (reason === 'drifted') {
      sfx.deniedDrift();
      burst(x, y, '#7fb2d9', 9);
      feel.ripples.push({ x, y, t: 0, life: 0.5 });
    } else if (reason === 'occupied') {
      sfx.deniedOccupied();
      burst(x, y, '#e8c96a', 8);
      feel.trauma = Math.min(1, feel.trauma + 0.08);
    } else {
      sfx.denied();
      burst(x, y, '#b9c4c4', 7);
    }
    toast(DENIED_TEXT[reason] || 'Action denied.');
    return false;
  }
  const ev = run.lastEvent || {};
  // Action bundle.
  if (ev.kind === 'gate') {
    feel.fxCounts.gate++;
    sfx.gate(ev.opened);
    feel.trauma = Math.min(1, feel.trauma + 0.12);
    const b = layout.boundaries[ev.i];
    burst(b.x, b.gateY, '#9fb6c4', 9);
    burst(b.x, b.gateY - unitH * 0.9, '#6b7885', 5); // hinge dust
    feel.ripples.push({ x: b.x, y: b.gateY + unitH * 0.4, t: 0, life: 0.55 });
    feel.flashColor = '255,240,220';
    feel.flashT = Math.max(feel.flashT, save.settings.flash ? 0.08 : 0);
    feel.flashMax = Math.max(feel.flashMax, 0.08);
    toast(ev.opened ? `Gate ${ev.i + 1} open.` : `Gate ${ev.i + 1} shut.`, 1400);
  } else if (ev.kind === 'paddle' || ev.kind === 'sidePaddle') {
    feel.fxCounts.paddle++;
    sfx.paddle();
    feel.trauma = Math.min(1, feel.trauma + 0.06);
    const b = ev.kind === 'paddle' ? layout.boundaries[ev.i] : layout.side;
    if (b) {
      burst(b.x, b.paddleY, '#e8c96a', 7); // brass sparks off the gear
      feel.pops.push({ x: b.x, y: b.paddleY - unitH * 1.1, text: ev.opened ? 'RAISED' : 'LOWERED', t: 0, screen: true });
    }
    toast(ev.opened ? 'Paddle raised — water will move.' : 'Paddle lowered.', 1400);
  } else if (ev.kind === 'move') {
    feel.fxCounts.move++;
    sfx.move();
    sfx.wake();
    feel.trauma = Math.min(1, feel.trauma + 0.14);
    const barge = run.barges[ev.barge];
    const ch = layout.chambers[barge.chamber];
    const fromCh = layout.chambers[ev.from];
    burst(ch.cx, ch.waterY, '#7fb2d9', 11);
    burst(fromCh.cx, fromCh.waterY, '#7fb2d9', 6); // wake left behind
    feel.ripples.push({ x: ch.cx, y: ch.waterY, t: 0, life: 0.6 });
    feel.bobImpulse[ev.barge] = 1;
    feel.hitStopT = Math.max(feel.hitStopT, 0.02);
    toast(`${barge.name} into the ${chamberName(run.canal, barge.chamber)}.`, 1600);
  } else if (ev.kind === 'moor') {
    feel.fxCounts.moor++;
    sfx.moor();
    feel.trauma = Math.min(1, feel.trauma + 0.05);
    const barge = run.barges[ev.barge];
    const ch = layout.chambers[barge.chamber];
    burst(ch.cx + layout.chamberW * 0.3, ch.waterY - unitH * 0.8, '#f2e8d5', 7); // rope toss
    feel.pops.push({ x: ch.cx, y: ch.waterY - unitH * 1.0, text: ev.moored ? 'MOORED' : 'CAST OFF', t: 0, screen: true });
    toast(ev.moored ? `${barge.name} moored fast.` : `${barge.name} cast off.`, 1400);
  } else if (ev.kind === 'wait') {
    // M3: a wait is never dead air — lapping water, surface ripples
    // at every open boundary, and the settle reads immediately.
    feel.fxCounts.wait++;
    sfx.lap();
    feel.trauma = Math.min(1, feel.trauma + 0.04);
    let rippled = false;
    for (const b of layout.boundaries) {
      if (run.paddles[b.i] || run.gates[b.i]) {
        feel.ripples.push({ x: b.x, y: b.gateY + unitH * 0.4, t: 0, life: 0.7 });
        burst(b.x, b.gateY + unitH * 0.4, '#7fb2d9', 4);
        rippled = true;
      }
    }
    if (run.canal.sidePound && run.sidePaddle && layout.side) {
      feel.ripples.push({ x: layout.side.cx, y: layout.side.waterY, t: 0, life: 0.7 });
      rippled = true;
    }
    if (!rippled) {
      for (const ch of layout.chambers) feel.ripples.push({ x: ch.cx, y: ch.waterY, t: 0, life: 0.6 });
    }
    toast('Letting the water settle…', 1200);
  }
  // Equalisation bundle: rushing water at every boundary that flowed,
  // a downhill streak showing the motion, and a depth pop on every
  // chamber whose water changed (+1/−1 — what just happened, never
  // where to act next).
  if (ev.flows && ev.flows.length > 0) {
    feel.fxCounts.flow++;
    sfx.flow();
    feel.trauma = Math.min(1, feel.trauma + 0.1);
    for (const f of ev.flows) {
      if (f.from === 'side' || f.to === 'side') {
        if (layout.side) {
          burst(layout.side.x, layout.side.waterY, '#7fb2d9', 9);
          feel.flowStreaks.push({ boundary: -1, dir: f.from === 'side' ? -1 : 1, t: 0, life: 0.65 });
          feel.ripples.push({ x: layout.side.cx, y: layout.side.waterY, t: 0, life: 0.55 });
        }
      } else {
        const bi = Math.min(f.from, f.to);
        const b = layout.boundaries[bi];
        burst(b.x, b.gateY, '#7fb2d9', 9);
        feel.flowStreaks.push({ boundary: bi, dir: f.to > f.from ? 1 : -1, t: 0, life: 0.65 });
        feel.ripples.push({ x: b.x, y: b.gateY + unitH * 0.4, t: 0, life: 0.55 });
      }
    }
    run.depths.forEach((d, i) => {
      const delta = d - beforeDepths[i];
      if (delta !== 0 && i > 0 && i < run.canal.summit) {
        const ch = layout.chambers[i];
        feel.pops.push({ x: ch.cx, y: layout.levelY(i + d) - unitH * 0.35, text: delta > 0 ? '+1' : '−1', t: 0, screen: true });
      }
    });
    if (run.canal.sidePound && run.sideDepth !== beforeSide && layout.side) {
      const delta = run.sideDepth - beforeSide;
      feel.pops.push({ x: layout.side.cx, y: layout.levelY(layout.side.bed + run.sideDepth) - unitH * 0.35, text: delta > 0 ? '+1' : '−1', t: 0, screen: true });
    }
    // Floating barges ride the new water — a visible bob on landing.
    run.barges.forEach((b, bi) => {
      if (b.chamber > 0 && b.chamber < run.canal.summit && run.depths[b.chamber] !== beforeDepths[b.chamber]) {
        feel.bobImpulse[bi] = 1;
      }
    });
  }
  if (ev.reservoirDry) toast('The reservoir is dry — the summit gives no more water.', 2600);
  if (ev.drifts && ev.drifts.length > 0) {
    sfx.wake();
    feel.trauma = Math.min(1, feel.trauma + 0.22);
    for (const d of ev.drifts) {
      const barge = run.barges[d.barge];
      const ch = layout.chambers[barge.chamber];
      burst(ch.cx, ch.waterY, '#7fb2d9', 11);
      feel.ripples.push({ x: ch.cx, y: ch.waterY, t: 0, life: 0.6 });
      feel.bobImpulse[d.barge] = 1;
      feel.pops.push({ x: ch.cx, y: ch.waterY - unitH * 1.0, text: 'DRIFTED', t: 0, screen: true });
      toast(`The current takes ${barge.name} downstream!`, 2600);
    }
  }
  // Delivery bundle.
  if (bargesDelivered(run) > beforeDelivered) {
    feel.fxCounts.delivered++;
    sfx.delivered();
    feel.trauma = Math.min(1, feel.trauma + 0.3);
    feel.hitStopT = Math.max(feel.hitStopT, 0.045);
    feel.flashColor = '255,230,180';
    feel.flashT = Math.max(feel.flashT, save.settings.flash ? 0.18 : 0);
    feel.flashMax = Math.max(feel.flashMax, 0.18);
    for (const b of run.barges) {
      if (bargeDelivered(run.canal, b)) {
        const ch = layout.chambers[b.chamber];
        burst(ch.cx, ch.waterY, '#e8c96a', 16);
        feel.shockwaves.push({ x: ch.cx, y: ch.waterY, t: 0, life: 0.45, screen: true });
        feel.ripples.push({ x: ch.cx, y: ch.waterY, t: 0, life: 0.7 });
        feel.pops.push({ x: ch.cx, y: ch.waterY - 24, text: 'DELIVERED', t: 0, screen: true });
      }
    }
    if (run.phase !== 'won') toast(`Delivered — ${bargesDelivered(run)}/${run.barges.length} home.`);
  }
  updateHud(true);
  if (run.phase !== 'playing') endRun();
  return true;
}

// Canvas taps: gates, paddle gear, barges, water (wait), side paddle.
function elementAtEvent(ev) {
  const run = state.run;
  if (!run) return null;
  const rect = canvas.getBoundingClientRect();
  const sx = (ev.clientX - rect.left) * (canvas.width / rect.width);
  const sy = (ev.clientY - rect.top) * (canvas.height / rect.height);
  const layout = computeLayout(run.canal);
  for (const hit of layout.hits) {
    if (sx >= hit.x0 && sx <= hit.x1 && sy >= hit.y0 && sy <= hit.y1) return hit;
  }
  return null;
}
canvas.addEventListener('pointerdown', (ev) => {
  ensureAudio();
  if (state.phase !== 'playing' || !state.run) return;
  const hit = elementAtEvent(ev);
  if (!hit) return;
  if (hit.kind === 'gate') tryAct({ type: 'gate', i: hit.i });
  else if (hit.kind === 'paddle') tryAct({ type: 'paddle', i: hit.i });
  else if (hit.kind === 'sidePaddle') tryAct({ type: 'sidePaddle' });
  else if (hit.kind === 'barge') {
    if (state.selected === hit.i) {
      // Tapping the selected barge again moves her toward her mooring.
      const b = state.run.barges[hit.i];
      const dir = b.dest >= b.chamber ? 1 : -1;
      tryAct({ type: 'move', barge: hit.i, dir });
    } else {
      selectBarge(hit.i);
      sfx.tick();
      toast(`${state.run.barges[hit.i].name} selected — tap again to move her on, or use the brass controls.`, 2200);
    }
  } else if (hit.kind === 'water') {
    tryAct({ type: 'wait' });
  }
});

window.addEventListener('keydown', (ev) => {
  ensureAudio();
  const k = ev.key;
  if (k === 'm' || k === 'M') {
    if (state.phase === 'playing') { tryAct({ type: 'moor', barge: state.selected }); return; }
    save.settings.muted = !save.settings.muted;
    if (masterGain) masterGain.gain.value = save.settings.muted ? 0 : save.settings.volume;
    persist();
    return;
  }
  if (state.phase === 'playing') {
    if (k === 'Escape') { pauseGame(); return; }
    if (k === 'r' || k === 'R') { restartCurrent(); return; }
    if (ev.repeat) return; // discrete taps only — never a hold
    const run = state.run;
    const sel = run.barges[state.selected];
    if (k === 'Tab') { ev.preventDefault(); selectBarge(state.selected + 1); sfx.tick(); }
    else if (k === 'ArrowLeft' || k === 'a' || k === 'A') { ev.preventDefault(); tryAct({ type: 'move', barge: state.selected, dir: -1 }); }
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') { ev.preventDefault(); tryAct({ type: 'move', barge: state.selected, dir: 1 }); }
    else if (k === 'g' || k === 'G') {
      const gi = sel.chamber >= run.canal.summit ? run.canal.locks : sel.chamber;
      tryAct({ type: 'gate', i: gi });
    } else if (k === 'p' || k === 'P') {
      const pi = sel.chamber >= run.canal.summit ? run.canal.locks : sel.chamber;
      tryAct({ type: 'paddle', i: pi });
    } else if (k === ' ' || k === 'Enter') { ev.preventDefault(); tryAct({ type: 'wait' }); }
  } else if (state.phase === 'pause' && (k === 'Escape' || k === 'Enter')) {
    resumeGame();
  }
});

function pauseGame() {
  if (state.phase !== 'playing') return;
  state.phase = 'pause';
  showScreen('pause');
}
function resumeGame() {
  if (state.phase !== 'pause') return;
  state.phase = 'playing';
  showScreen(null);
  $('hud').classList.remove('hidden');
  $('controls').classList.remove('hidden');
}

// Buttons (hover tick + press feedback via CSS).
function bind(id, fn) {
  const el = $(id);
  el.addEventListener('click', () => { ensureAudio(); sfx.tick(); fn(); });
  el.addEventListener('mouseenter', () => sfx.tick());
}
bind('btn-play', () => startCanal(Math.min(save.unlocked, CANALS.length)));
bind('btn-canals', () => { state.phase = 'canals'; showScreen('canals'); });
bind('btn-howto', () => { state.phase = 'howto'; showScreen('howto'); });
bind('btn-settings', () => { state.phase = 'settings'; showScreen('settings'); });
bind('btn-canals-back', () => { state.phase = 'menu'; showScreen('menu'); });
bind('btn-howto-back', () => { state.phase = 'menu'; showScreen('menu'); });
bind('btn-settings-back', () => { state.phase = 'menu'; showScreen('menu'); });
bind('btn-pause', () => pauseGame());
bind('btn-resume', () => resumeGame());
bind('btn-restart', () => restartCurrent());
bind('btn-quit', () => quitToMenu());
bind('btn-next', () => startCanal(Math.min(state.canalId + 1, CANALS.length)));
bind('btn-complete-menu', () => quitToMenu());
bind('btn-retry', () => startCanal(state.canalId));
bind('btn-gameover-menu', () => quitToMenu());
bind('btn-barge-prev', () => selectBarge(state.selected - 1));
bind('btn-barge-next', () => selectBarge(state.selected + 1));
bind('btn-move-down', () => tryAct({ type: 'move', barge: state.selected, dir: -1 }));
bind('btn-move-up', () => tryAct({ type: 'move', barge: state.selected, dir: 1 }));
bind('btn-moor', () => tryAct({ type: 'moor', barge: state.selected }));
bind('btn-wait', () => tryAct({ type: 'wait' }));
// Depth-system chips: in M1 canals they name their locks.
bind('chip-reservoir', () => {
  const run = state.run;
  if (!run) return;
  if (!run.canal.reservoir) { toast('The summit reservoir is locked in this canal — the summit water runs free here.', 3200); return; }
  toast(`Reservoir: ${run.reservoir}/${run.canal.reservoir.capacity} units. Every unit drawn from the summit costs one; the side pound refills it slowly while its paddle stands open.`, 3600);
});
bind('chip-current', () => {
  const run = state.run;
  if (!run) return;
  if (!run.canal.current) { toast('The downstream current is locked in this canal — the water is still here.', 3200); return; }
  const inTurns = run.canal.current.every - (run.turns % run.canal.current.every);
  toast(`The current pushes unmoored barges downstream every ${run.canal.current.every} turns. Next push in ${inTurns}.`, 3600);
});

// Settings wiring.
function applySettings() {
  const s = save.settings;
  $('set-volume').value = Math.round(s.volume * 100);
  $('set-shake').value = Math.round(s.shake * 100);
  $('set-music').checked = s.music;
  $('set-sfx').checked = s.sfx;
  $('set-flash').checked = s.flash;
  $('set-textlarge').checked = s.textSize === 'large';
  $('set-contrast').checked = s.contrast;
  document.body.classList.toggle('text-large', s.textSize === 'large');
  document.body.classList.toggle('high-contrast', s.contrast);
  if (masterGain) masterGain.gain.value = s.muted ? 0 : s.volume;
}
$('set-volume').addEventListener('input', (e) => { save.settings.volume = e.target.value / 100; applySettings(); persist(); });
$('set-shake').addEventListener('input', (e) => { save.settings.shake = e.target.value / 100; persist(); });
$('set-music').addEventListener('change', (e) => setMusic(e.target.checked));
$('set-sfx').addEventListener('change', (e) => { save.settings.sfx = e.target.checked; persist(); });
$('set-flash').addEventListener('change', (e) => { save.settings.flash = e.target.checked; persist(); });
$('set-textlarge').addEventListener('change', (e) => { save.settings.textSize = e.target.checked ? 'large' : 'normal'; applySettings(); persist(); });
$('set-contrast').addEventListener('change', (e) => { save.settings.contrast = !!e.target.checked; applySettings(); persist(); });

// ------------------------------------------------------------------ particles
// Particles live in SCREEN space (canvas pixels) for this side view.
function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 30 + Math.random() * 130;
    feel.particles.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40,
      t: 0, life: 0.4 + Math.random() * 0.4, color,
    });
  }
  if (feel.particles.length > 400) feel.particles.splice(0, feel.particles.length - 400);
}
function seedMotes() {
  feel.motes.length = 0;
  for (let i = 0; i < 42; i++) {
    feel.motes.push({
      x: Math.random(), y: Math.random(),
      vx: (Math.random() - 0.5) * 0.012, vy: -(0.008 + Math.random() * 0.02),
      r: 0.8 + Math.random() * 1.8, ph: Math.random() * Math.PI * 2,
    });
  }
}

// ------------------------------------------------------------------ layout
// Barges sharing a wide pound (several queued below, or delivered
// at the summit) fan out so every hull stays visible and tappable:
// a slight horizontal stagger plus a vertical raft step per mate.
// Single barges (and lock chambers, which hold one) get no offset.
function bargeMateOffset(run, idx, chamberW, unitH) {
  const chamber = run.barges[idx].chamber;
  let k = 0;
  let m = 0;
  run.barges.forEach((b, bi) => {
    if (b.chamber === chamber) {
      if (bi < idx) k++;
      m++;
    }
  });
  if (m <= 1) return { dx: 0, dy: 0 };
  return { dx: (k - (m - 1) / 2) * chamberW * 0.18, dy: -k * unitH * 0.62 };
}

// Side-view staircase: chambers left→right (lower pound → summit),
// each bed one unit higher. Layout is recomputed from the canvas
// size + canal shape; hit regions ride along for canvas taps.
function computeLayout(canal) {
  const W = canvas.width;
  const H = canvas.height;
  const portrait = H > W;
  const menuMode = state.phase === 'menu' || state.phase === 'canals' || state.phase === 'howto' || state.phase === 'settings';
  const n = canal.locks + 2; // chambers incl. pounds
  const maxLevel = canal.locks + 3; // summit water level
  const sideReserve = canal.sidePound ? 1.15 : 0; // extra width for the side pound
  const marginX = W * 0.04 + (menuMode && !portrait ? W * 0.10 : 0);
  const usableW = W - marginX * 2;
  const chamberW = usableW / (n + sideReserve);
  const topReserve = portrait ? H * (menuMode ? 0.18 : 0.27) : H * 0.17;
  const bottomReserve = menuMode ? H * 0.06 : H * 0.16;
  const usableH = H - topReserve - bottomReserve;
  const unitH = usableH / (maxLevel + 1.6);
  const baseY = topReserve + usableH; // y of level 0 (bed of lower pound)
  const levelY = (level) => baseY - level * unitH;
  const chambers = [];
  for (let i = 0; i < n; i++) {
    const x0 = marginX + i * chamberW;
    chambers.push({
      i, x0, x1: x0 + chamberW, cx: x0 + chamberW / 2,
      bed: i, bedY: levelY(i),
      waterY: levelY(i + POUND_DEPTH), // placeholder; draw() uses vis depths
    });
  }
  const boundaries = [];
  for (let i = 0; i <= canal.locks; i++) {
    const x = chambers[i].x1;
    boundaries.push({
      i, x,
      gateY: levelY(i + 1.5),
      // Paddle gear stands on the upper chamber's coping.
      paddleY: levelY(i + 1 + MAX_DEPTH + 0.55),
      topY: levelY(i + 1 + MAX_DEPTH + 0.55),
    });
  }
  let side = null;
  if (canal.sidePound) {
    const c = canal.sidePound.chamber;
    const x0 = marginX + n * chamberW + chamberW * 0.12;
    side = {
      chamber: c, x0, x1: x0 + chamberW * 0.9, x: x0 + chamberW * 0.45,
      cx: x0 + chamberW * 0.45, bed: c, bedY: levelY(c),
      waterY: levelY(c + POUND_DEPTH), paddleY: levelY(c + MAX_DEPTH + 0.55),
    };
  }
  // Hit regions (priority order: paddles, gates, barges, water).
  const hits = [];
  const run = state.run || state.demoRun;
  const vis = state.run ? state.vis : state.demoVis;
  if (run && vis) {
    for (const b of boundaries) {
      hits.push({ kind: 'paddle', i: b.i, x0: b.x - chamberW * 0.16, x1: b.x + chamberW * 0.16, y0: b.paddleY - unitH * 1.05, y1: b.paddleY + unitH * 0.2 });
    }
    if (side) hits.push({ kind: 'sidePaddle', x0: side.x - chamberW * 0.16, x1: side.x + chamberW * 0.16, y0: side.paddleY - unitH * 1.05, y1: side.paddleY + unitH * 0.2 });
    for (const b of boundaries) {
      hits.push({ kind: 'gate', i: b.i, x0: b.x - chamberW * 0.13, x1: b.x + chamberW * 0.13, y0: b.gateY - unitH * 1.1, y1: b.gateY + unitH * 1.3 });
    }
    run.barges.forEach((barge, bi) => {
      const vc = vis.barges[bi] ? vis.barges[bi].chamber : barge.chamber;
      const ch = chambers[Math.round(vc)];
      const depth = vis.depths[Math.round(vc)];
      const wy = levelY(Math.round(vc) + depth);
      const off = bargeMateOffset(run, bi, chamberW, unitH);
      hits.push({ kind: 'barge', i: bi, x0: ch.cx + off.dx - chamberW * 0.42, x1: ch.cx + off.dx + chamberW * 0.42, y0: wy + off.dy - unitH * 1.15, y1: wy + off.dy + unitH * 0.35 });
    });
    for (const ch of chambers) {
      hits.push({ kind: 'water', i: ch.i, x0: ch.x0 + 4, x1: ch.x1 - 4, y0: levelY(ch.bed + MAX_DEPTH) - unitH * 0.4, y1: ch.bedY });
    }
  }
  return { W, H, portrait, menuMode, chamberW, unitH, baseY, levelY, chambers, boundaries, side, hits };
}

const DPR_CAP = 2;
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  backdropLayer.key = null; // force backdrop rebuild at the new size
}
window.addEventListener('resize', resize);

// Deterministic per-cell hash for procedural texture variation.
function cellHash(x, y, salt = 0) {
  let h = (x * 374761393 + y * 668265263 + salt * 2246822519) >>> 0;
  h = (h ^ (h >> 13)) >>> 0;
  h = Math.imul(h, 1274126177) >>> 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}

// ------------------------------------------------------------------ render
// Dusk backdrop: gradient sky, layered hill ridges, towpath bank,
// lock-keeper's cottage + lamps. Pre-rendered per canvas size.
const backdropLayer = { canvas: null, key: null };
function buildBackdrop(W, H) {
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#12283d');
  sky.addColorStop(0.45, '#1d425f');
  sky.addColorStop(0.75, '#6b4a3a');
  sky.addColorStop(1, '#2a1c14');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  // Low sun glow at the summit end (right).
  const sun = g.createRadialGradient(W * 0.88, H * 0.62, 0, W * 0.88, H * 0.62, Math.max(W, H) * 0.5);
  sun.addColorStop(0, 'rgba(244,170,80,0.35)');
  sun.addColorStop(1, 'rgba(244,170,80,0)');
  g.fillStyle = sun;
  g.fillRect(0, 0, W, H);
  // Layered ridges.
  const ridge = (baseY, amp, color, salt) => {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, H);
    for (let x = 0; x <= W; x += W / 24) {
      const y = baseY - Math.abs(Math.sin(x * 0.004 + salt)) * amp - cellHash(Math.round(x), salt, 3) * amp * 0.3;
      g.lineTo(x, y);
    }
    g.lineTo(W, H);
    g.closePath();
    g.fill();
  };
  ridge(H * 0.52, H * 0.10, 'rgba(18,38,54,0.55)', 1);
  ridge(H * 0.62, H * 0.09, 'rgba(14,30,44,0.7)', 5);
  ridge(H * 0.74, H * 0.07, 'rgba(10,22,34,0.85)', 9);
  // Tree silhouettes on the near ridge.
  g.fillStyle = 'rgba(8,18,28,0.9)';
  for (let i = 0; i < 14; i++) {
    const x = cellHash(i, 7, 11) * W;
    const y = H * 0.74 - Math.abs(Math.sin(x * 0.004 + 9)) * H * 0.07;
    const h = 14 + cellHash(i, 8, 13) * 22;
    g.beginPath();
    g.moveTo(x, y - h);
    g.lineTo(x - h * 0.3, y);
    g.lineTo(x + h * 0.3, y);
    g.closePath();
    g.fill();
    g.fillRect(x - 1.5, y - 2, 3, 6);
  }
  backdropLayer.canvas = c;
  backdropLayer.key = W + 'x' + H;
  return c;
}
function backdropFor(W, H) {
  if (backdropLayer.key !== W + 'x' + H || !backdropLayer.canvas) return buildBackdrop(W, H);
  return backdropLayer.canvas;
}

// Wet stone chamber: dark hollow interior between two stone cheek
// pillars (small block courses), a floor band, coping stones on top
// with the chamber name stencilled on the coping band itself.
function drawChamberStone(g, layout, ch, depthVis, now) {
  const { unitH, chamberW } = layout;
  const x0 = ch.x0, x1 = ch.x1;
  const topY = layout.levelY(ch.bed + MAX_DEPTH + 0.55);
  const botY = ch.bedY + unitH * 0.5;
  const pillarW = Math.max(10, chamberW * 0.09);
  // Hollow interior (shadowed stone behind the water).
  g.fillStyle = '#16222d';
  g.fillRect(x0, topY, x1 - x0, botY - topY);
  // Cheek pillars with small block courses.
  const drawPillar = (px0) => {
    g.fillStyle = '#46525c';
    g.fillRect(px0, topY, pillarW, botY - topY);
    const rows = 9;
    const rh = (botY - topY) / rows;
    for (let r = 0; r < rows; r++) {
      const v = cellHash(ch.i * 7 + Math.round(px0), r, 5);
      const grey = 92 + Math.floor(v * 28);
      g.fillStyle = `rgb(${grey - 8},${grey},${grey + 8})`;
      g.fillRect(px0 + 1.5, topY + r * rh + 1.5, pillarW - 3, rh - 3);
    }
    g.fillStyle = 'rgba(255,235,200,0.14)';
    g.fillRect(px0, topY, 2, botY - topY);
  };
  drawPillar(x0);
  drawPillar(x1 - pillarW);
  // Floor band.
  g.fillStyle = '#39454f';
  g.fillRect(x0, ch.bedY, x1 - x0, unitH * 0.5);
  g.fillStyle = 'rgba(16,34,46,0.4)';
  g.fillRect(x0, ch.bedY, x1 - x0, Math.max(2, unitH * 0.08));
  // Coping stones.
  g.fillStyle = '#6b7885';
  g.fillRect(x0 - 3, topY - unitH * 0.16, x1 - x0 + 6, unitH * 0.18);
  g.fillStyle = 'rgba(255,235,200,0.18)';
  g.fillRect(x0 - 3, topY - unitH * 0.16, x1 - x0 + 6, 2);
  // Chamber name stencil on the coping band (scaled to fit).
  g.fillStyle = 'rgba(242,232,213,0.85)';
  const fontPx = Math.max(9, Math.min(unitH * 0.24, chamberW * 0.105));
  g.font = `bold ${fontPx}px Georgia, serif`;
  g.textAlign = 'center';
  g.fillText(chamberName(state.run ? state.run.canal : state.demoRun.canal, ch.i).toUpperCase(), ch.cx, topY - unitH * 0.03);
}

// Chamber water: deep canal blue, lighter surface band, animated
// ripple strokes, depth pips on the wall (state, never a hint).
function drawWater(g, layout, ch, depthVis, now) {
  const { unitH, chamberW } = layout;
  const pillarW = Math.max(10, chamberW * 0.09);
  const wx0 = ch.x0 + pillarW;
  const wx1 = ch.x1 - pillarW;
  const wy = layout.levelY(ch.bed + depthVis);
  const botY = ch.bedY;
  const grad = g.createLinearGradient(0, wy, 0, botY);
  grad.addColorStop(0, '#2e6b94');
  grad.addColorStop(0.25, '#1d4f73');
  grad.addColorStop(1, '#122f47');
  g.fillStyle = grad;
  g.fillRect(wx0, wy, wx1 - wx0, Math.max(0, botY - wy));
  // Surface line + ripples.
  g.strokeStyle = 'rgba(190,225,250,0.85)';
  g.lineWidth = Math.max(1.5, unitH * 0.045);
  g.beginPath();
  g.moveTo(wx0, wy);
  for (let x = wx0; x <= wx1; x += 14) {
    g.lineTo(x, wy + Math.sin(now * 2.2 + x * 0.08 + ch.i) * 1.6);
  }
  g.stroke();
  g.strokeStyle = 'rgba(150,200,235,0.28)';
  g.lineWidth = Math.max(1, unitH * 0.03);
  for (let r = 0; r < 3; r++) {
    const ry = wy + unitH * (0.22 + r * 0.24);
    if (ry > botY - 4) break;
    g.beginPath();
    const off = ((now * 18 + r * 40) % 60);
    for (let x = wx0 + 3 - off; x < wx1 - 3; x += 60) {
      g.moveTo(Math.max(wx0 + 2, x), ry);
      g.lineTo(Math.min(wx1 - 2, x + 26), ry);
    }
    g.stroke();
  }
  // Depth pips: one brass stud per whole unit of depth, on the pillar.
  const whole = Math.floor(depthVis + 0.001);
  for (let d = 1; d <= MAX_DEPTH; d++) {
    const py = layout.levelY(ch.bed + d);
    g.fillStyle = d <= whole ? '#e8c96a' : 'rgba(20,30,40,0.55)';
    g.beginPath();
    g.arc(ch.x0 + pillarW / 2, py, Math.max(2.5, unitH * 0.07), 0, Math.PI * 2);
    g.fill();
  }
}

// Timber mitre gates: two leaves meeting at the centre when shut,
// swung flat into their recesses when open; balance beams reach
// back over the towpath. Planks + iron straps, authored for this game.
// M3: a denied gate tap wobbles the leaves in the scene itself.
function drawGate(g, layout, b, openAmt, now = 0) {
  const { unitH } = layout;
  const wob = feel.gateWobble[b.i] ? Math.sin(now * 38) * unitH * 0.06 * (feel.gateWobble[b.i] / 0.45) : 0;
  const topY = layout.levelY(b.i + 1 + MAX_DEPTH + 0.35);
  const botY = layout.levelY(b.i);
  const h = botY - topY;
  const leafW = layout.chamberW * 0.24;
  const drawLeaf = (side) => {
    const hingeX = b.x + wob + side * leafW;
    // Shut: leaf reaches the centre line. Open: leaf folds back
    // against its recess (a thin sliver at the hinge).
    const tipX = hingeX - side * leafW * (1 - openAmt * 0.88);
    g.fillStyle = '#5d4632';
    g.beginPath();
    g.moveTo(hingeX, topY);
    g.lineTo(tipX, topY);
    g.lineTo(tipX, botY);
    g.lineTo(hingeX, botY);
    g.closePath();
    g.fill();
    // Planks.
    g.strokeStyle = 'rgba(30,20,12,0.55)';
    g.lineWidth = Math.max(1, unitH * 0.03);
    for (let p = 1; p < 4; p++) {
      const px = hingeX + (tipX - hingeX) * (p / 4);
      g.beginPath();
      g.moveTo(px, topY + 2);
      g.lineTo(px, botY - 2);
      g.stroke();
    }
    // Iron straps.
    g.fillStyle = '#2b2f33';
    for (const fy of [0.25, 0.55, 0.85]) {
      const y = topY + h * fy;
      g.fillRect(Math.min(hingeX, tipX), y, Math.abs(tipX - hingeX), Math.max(2, unitH * 0.06));
    }
    // Balance beam reaching back over the towpath.
    g.strokeStyle = '#4a3826';
    g.lineWidth = Math.max(3, unitH * 0.10);
    g.beginPath();
    g.moveTo(hingeX, topY + unitH * 0.10);
    g.lineTo(hingeX - side * leafW * 1.15, topY - unitH * 0.26);
    g.stroke();
  };
  drawLeaf(-1);
  drawLeaf(1);
}

// Brass paddle gear: post + rack + handwheel standing on the
// coping. Raised paddle: wheel turned, gear stem up, sluice mouth lit.
function drawPaddleGear(g, layout, x, paddleY, raisedAmt, now) {
  const { unitH } = layout;
  const postH = unitH * 0.62;
  g.fillStyle = '#3a2c1c';
  g.fillRect(x - unitH * 0.07, paddleY - postH, unitH * 0.14, postH);
  // Rack stem rises with the paddle.
  const stemY = paddleY - postH - raisedAmt * unitH * 0.22;
  g.fillStyle = '#8a6d1a';
  g.fillRect(x - unitH * 0.035, stemY, unitH * 0.07, postH * 0.55);
  // Handwheel.
  const wr = unitH * 0.26;
  const wy = paddleY - postH - unitH * 0.05;
  g.strokeStyle = '#c9a227';
  g.lineWidth = Math.max(2.5, unitH * 0.07);
  g.beginPath();
  g.arc(x, wy, wr, 0, Math.PI * 2);
  g.stroke();
  // M3: the wheel spins while water is running through its sluice.
  const flowing = feel.flowStreaks.length > 0;
  const rot = raisedAmt * Math.PI * 1.5 + now * (flowing ? 2.6 : 0.05);
  g.lineWidth = Math.max(1.5, unitH * 0.045);
  for (let s = 0; s < 3; s++) {
    const a = rot + (s * Math.PI * 2) / 3;
    g.beginPath();
    g.moveTo(x - Math.cos(a) * wr, wy - Math.sin(a) * wr);
    g.lineTo(x + Math.cos(a) * wr, wy + Math.sin(a) * wr);
    g.stroke();
  }
  g.fillStyle = '#e8c96a';
  g.beginPath();
  g.arc(x, wy, unitH * 0.07, 0, Math.PI * 2);
  g.fill();
  // Sluice mouth glow when raised.
  if (raisedAmt > 0.5) {
    const glow = g.createRadialGradient(x, paddleY + unitH * 0.4, 0, x, paddleY + unitH * 0.4, unitH * 0.7);
    glow.addColorStop(0, 'rgba(140,200,240,0.35)');
    glow.addColorStop(1, 'rgba(140,200,240,0)');
    g.fillStyle = glow;
    g.beginPath();
    g.arc(x, paddleY + unitH * 0.4, unitH * 0.7, 0, Math.PI * 2);
    g.fill();
  }
}

// Painted narrowboat (side view): long hull with swim ends, cabin,
// roses-and-castles folk art, brass chimney, tiller. Sits on the
// water surface; grounded boats rest on the chamber floor.
function drawBarge(g, layout, run, vis, barge, idx, now) {
  const { unitH, chamberW } = layout;
  const vc = vis.barges[idx] ? vis.barges[idx].chamber : barge.chamber;
  const chIdx = Math.round(vc);
  const ch = layout.chambers[chIdx];
  const depth = vis.depths[chIdx];
  const floats = depth >= 1 || chIdx === 0 || chIdx === run.canal.summit;
  // M3: a move/flow landing kicks the bob for a moment; a grounded
  // hull sits tilted on the stone so the fail reads in a still frame.
  const impulse = feel.bobImpulse[idx] || 0;
  const bob = floats ? Math.sin(now * (1.6 + impulse * 3) + idx * 2.1) * unitH * (0.035 + impulse * 0.09) : 0;
  const tilt = floats ? 0 : (idx % 2 === 0 ? 1 : -1) * 0.045;
  const waterY = layout.levelY(chIdx + Math.max(depth, 0));
  const floorY = ch.bedY + unitH * 0.5;
  const off = bargeMateOffset(run, idx, chamberW, unitH);
  const hullY = (floats ? waterY + bob + unitH * 0.10 : floorY - unitH * 0.34) + off.dy;
  const cx = ch.cx + (vc - chIdx) * chamberW * 0.0; // chamber-locked; tween via chamber float below
  const bx = layout.chambers[0].x0 + (vc + 0.5) * chamberW + off.dx;
  const L = chamberW * 0.86;
  const hullH = unitH * 0.42;
  if (tilt !== 0) {
    g.save();
    g.translate(bx, hullY);
    g.rotate(tilt);
    g.translate(-bx, -hullY);
  }
  const paint = barge.paint === 'castle'
    ? { hull: '#2e4a6b', trim: '#e8c96a', cabin: '#7a2e2e' }
    : barge.paint === 'willow'
      ? { hull: '#2e5a3a', trim: '#e8c96a', cabin: '#7a5a2e' }
      : { hull: '#7a2e2e', trim: '#e8c96a', cabin: '#2e4a6b' };
  // Reflection.
  g.fillStyle = 'rgba(20,50,75,0.35)';
  g.beginPath();
  g.ellipse(bx, hullY + hullH * 0.55, L * 0.5, unitH * 0.1, 0, 0, Math.PI * 2);
  g.fill();
  // Hull with swim ends.
  g.fillStyle = paint.hull;
  g.beginPath();
  g.moveTo(bx - L / 2, hullY - hullH * 0.55);
  g.lineTo(bx + L / 2, hullY - hullH * 0.55);
  g.lineTo(bx + L / 2 - L * 0.12, hullY + hullH * 0.45);
  g.lineTo(bx - L / 2 + L * 0.12, hullY + hullH * 0.45);
  g.closePath();
  g.fill();
  // Gunwale trim + waterline stripe.
  g.fillStyle = paint.trim;
  g.fillRect(bx - L / 2, hullY - hullH * 0.55, L, Math.max(2, unitH * 0.07));
  g.fillStyle = 'rgba(242,232,213,0.8)';
  g.fillRect(bx - L / 2 + L * 0.06, hullY + hullH * 0.12, L * 0.88, Math.max(1.5, unitH * 0.05));
  // Cabin.
  const cabW = L * 0.42, cabH = unitH * 0.52;
  const cabX = bx - cabW / 2, cabY = hullY - hullH * 0.55 - cabH;
  g.fillStyle = paint.cabin;
  g.fillRect(cabX, cabY, cabW, cabH);
  g.fillStyle = '#3a2c1c';
  g.fillRect(cabX - 3, cabY - unitH * 0.08, cabW + 6, unitH * 0.1); // roof
  // Cabin windows (lit at dusk).
  g.fillStyle = '#f4d98a';
  const winW = cabW * 0.2;
  g.fillRect(cabX + cabW * 0.14, cabY + cabH * 0.24, winW, cabH * 0.4);
  g.fillRect(cabX + cabW * 0.62, cabY + cabH * 0.24, winW, cabH * 0.4);
  // Roses-and-castles: roses on the hull panels, a castle on the cabin.
  const rose = (x, y, r) => {
    g.fillStyle = '#d94f6a';
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#f4d98a';
    g.beginPath(); g.arc(x, y, r * 0.42, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#4a7a4a';
    g.lineWidth = Math.max(1, r * 0.3);
    g.beginPath();
    g.moveTo(x - r * 1.3, y + r * 0.5);
    g.quadraticCurveTo(x, y + r * 1.1, x + r * 1.3, y + r * 0.5);
    g.stroke();
  };
  rose(bx - L * 0.36, hullY - hullH * 0.12, unitH * 0.11);
  rose(bx + L * 0.36, hullY - hullH * 0.12, unitH * 0.11);
  // Castle motif.
  g.fillStyle = '#f2e8d5';
  const kx = cabX + cabW * 0.44, ky = cabY + cabH * 0.62, kw = cabW * 0.14, kh = cabH * 0.3;
  g.fillRect(kx, ky - kh, kw, kh);
  g.fillRect(kx - kw * 0.25, ky - kh * 1.25, kw * 0.4, kh * 0.4);
  g.fillRect(kx + kw * 0.85, ky - kh * 1.25, kw * 0.4, kh * 0.4);
  // Brass chimney + tiller.
  g.fillStyle = '#c9a227';
  g.fillRect(cabX + cabW * 0.78, cabY - unitH * 0.3, unitH * 0.09, unitH * 0.22);
  g.strokeStyle = '#3a2c1c';
  g.lineWidth = Math.max(2, unitH * 0.06);
  g.beginPath();
  g.moveTo(bx - L / 2 + L * 0.05, hullY - hullH * 0.5);
  g.lineTo(bx - L / 2 - L * 0.04, hullY - hullH * 1.15);
  g.stroke();
  // Name board (+ midway mooring, so her destination rides with her).
  g.fillStyle = 'rgba(242,232,213,0.92)';
  g.font = `bold ${Math.max(9, unitH * 0.22)}px Georgia, serif`;
  g.textAlign = 'center';
  g.fillText(barge.name.toUpperCase(), bx, hullY - hullH * 0.18);
  if (barge.dest !== run.canal.summit && !bargeDelivered(run.canal, barge)) {
    g.fillStyle = '#f4d98a';
    g.font = `bold ${Math.max(8, unitH * 0.17)}px Georgia, serif`;
    g.fillText(`→ ${chamberName(run.canal, barge.dest).toUpperCase()}`, bx, hullY + hullH * 0.34);
  }
  // Mooring rope to the bollard when moored.
  if (barge.moored) {
    g.strokeStyle = 'rgba(242,232,213,0.7)';
    g.lineWidth = Math.max(1.5, unitH * 0.04);
    g.beginPath();
    g.moveTo(bx + L * 0.4, hullY - hullH * 0.5);
    g.quadraticCurveTo(bx + L * 0.52, hullY - hullH * 1.1, bx + L * 0.55, hullY - hullH * 1.5);
    g.stroke();
  }
  // Selected ring.
  if (state.run === run && state.selected === idx && state.phase === 'playing') {
    g.strokeStyle = 'rgba(232,201,106,0.9)';
    g.lineWidth = Math.max(2, unitH * 0.05);
    g.setLineDash([unitH * 0.14, unitH * 0.09]);
    g.beginPath();
    g.ellipse(bx, hullY - hullH * 0.4, L * 0.56, unitH * 0.68, 0, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
  }
  // Delivered glow at the summit.
  if (bargeDelivered(run.canal, barge)) {
    const glow = g.createRadialGradient(bx, hullY, 4, bx, hullY, L * 0.7);
    glow.addColorStop(0, 'rgba(244,184,96,0.28)');
    glow.addColorStop(1, 'rgba(244,184,96,0)');
    g.fillStyle = glow;
    g.beginPath();
    g.arc(bx, hullY, L * 0.7, 0, Math.PI * 2);
    g.fill();
  }
  if (tilt !== 0) g.restore();
}

function drawSidePound(g, layout, run, vis, now) {
  const side = layout.side;
  if (!side) return;
  const { unitH } = layout;
  const ch = { i: side.chamber, x0: side.x0, x1: side.x1, cx: side.cx, bed: side.bed, bedY: side.bedY };
  drawChamberStone(g, layout, ch, vis.sideDepth, now);
  drawWater(g, layout, ch, vis.sideDepth, now);
  // Culvert to its chamber.
  g.strokeStyle = 'rgba(90,103,115,0.8)';
  g.lineWidth = Math.max(3, unitH * 0.12);
  g.setLineDash([unitH * 0.16, unitH * 0.1]);
  g.beginPath();
  g.moveTo(layout.chambers[side.chamber].x1, layout.levelY(side.bed + 1));
  g.lineTo(side.x0, layout.levelY(side.bed + 1));
  g.stroke();
  g.setLineDash([]);
  drawPaddleGear(g, layout, side.x, side.paddleY, vis.sidePaddle, now);
  g.fillStyle = 'rgba(242,232,213,0.85)';
  const fontPx = Math.max(9, Math.min(unitH * 0.24, layout.chamberW * 0.105));
  g.font = `bold ${fontPx}px Georgia, serif`;
  g.textAlign = 'center';
  g.fillText('SIDE POUND', side.cx, layout.levelY(side.bed + MAX_DEPTH + 0.55) - unitH * 0.03);
}

function draw(run, vis, dt) {
  const W = canvas.width;
  const H = canvas.height;
  const now = performance.now() / 1000;
  ctx.drawImage(backdropFor(W, H), 0, 0);
  if (!run) { drawMotes(now); drawVignette(W, H); return; }
  const canal = run.canal;
  const layout = computeLayout(canal);
  const { unitH } = layout;

  const shakeAmp = feel.trauma * feel.trauma * 12 * save.settings.shake;
  const sx = (Math.random() - 0.5) * 2 * shakeAmp;
  const sy = (Math.random() - 0.5) * 2 * shakeAmp;
  ctx.save();
  ctx.translate(W / 2 + sx, H / 2 + sy);
  const zoom = 1 + (feel.zoomT > 0 ? feel.zoomT * 0.06 : 0);
  ctx.scale(zoom, zoom);
  ctx.translate(-W / 2, -H / 2);

  // Towpath bank under the stair.
  const bankY = layout.baseY + unitH * 0.55;
  ctx.fillStyle = '#24382c';
  ctx.fillRect(0, bankY, W, H - bankY);
  ctx.fillStyle = '#31493a';
  ctx.fillRect(0, bankY, W, Math.max(3, unitH * 0.12));
  // Lock-keeper's cottage at the summit end.
  const summitCh = layout.chambers[canal.summit];
  const cotX = summitCh.cx - unitH * 0.9, cotY = layout.levelY(canal.summit + POUND_DEPTH) - unitH * 1.7;
  ctx.fillStyle = '#2c2118';
  ctx.fillRect(cotX, cotY, unitH * 1.8, unitH * 1.2);
  ctx.fillStyle = '#1c140e';
  ctx.beginPath();
  ctx.moveTo(cotX - unitH * 0.15, cotY);
  ctx.lineTo(cotX + unitH * 0.9, cotY - unitH * 0.55);
  ctx.lineTo(cotX + unitH * 1.95, cotY);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#f4b860';
  ctx.fillRect(cotX + unitH * 0.3, cotY + unitH * 0.35, unitH * 0.35, unitH * 0.4);
  ctx.fillRect(cotX + unitH * 1.1, cotY + unitH * 0.35, unitH * 0.35, unitH * 0.4);
  const lampGlow = ctx.createRadialGradient(cotX + unitH * 0.9, cotY + unitH * 0.55, 0, cotX + unitH * 0.9, cotY + unitH * 0.55, unitH * 2.2);
  lampGlow.addColorStop(0, 'rgba(244,184,96,0.22)');
  lampGlow.addColorStop(1, 'rgba(244,184,96,0)');
  ctx.fillStyle = lampGlow;
  ctx.fillRect(cotX - unitH * 1.3, cotY - unitH * 1.7, unitH * 4.4, unitH * 4.4);

  // Chambers: stone, water, gates, paddle gear.
  for (const ch of layout.chambers) {
    drawChamberStone(ctx, layout, ch, vis.depths[ch.i], now);
  }
  drawSidePound(ctx, layout, run, vis, now);
  for (const ch of layout.chambers) {
    drawWater(ctx, layout, ch, vis.depths[ch.i], now);
  }
  for (const b of layout.boundaries) {
    drawGate(ctx, layout, b, vis.gates[b.i], now);
    drawPaddleGear(ctx, layout, b.x, b.paddleY, vis.paddles[b.i], now);
  }
  // Barges (delivered glow under hull handled inside drawBarge).
  run.barges.forEach((barge, i) => drawBarge(ctx, layout, run, vis, barge, i, now));

  // M3 flow streaks: dashes of water running downhill across every
  // boundary that flowed this turn — post-action state showing where
  // the water IS moving, fading inside a second. Never a hint.
  for (const s of feel.flowStreaks) {
    const k = s.t / s.life;
    ctx.globalAlpha = Math.max(0, 1 - k) * 0.85;
    ctx.strokeStyle = '#bfe2f7';
    ctx.lineWidth = Math.max(1.5, unitH * 0.055);
    ctx.lineCap = 'round';
    if (s.boundary >= 0) {
      const b = layout.boundaries[s.boundary];
      const y = b.gateY + unitH * 0.15;
      const span = layout.chamberW * 0.3;
      const phase = (s.t * 2.2) % 1;
      for (let d = 0; d < 3; d++) {
        const off = ((phase + d / 3) % 1 - 0.5) * span * 2 * s.dir;
        const cxp = b.x + off;
        ctx.beginPath();
        ctx.moveTo(cxp - span * 0.16 * s.dir, y);
        ctx.lineTo(cxp + span * 0.16 * s.dir, y);
        ctx.stroke();
      }
    } else if (layout.side) {
      const y = layout.side.waterY;
      const span = layout.chamberW * 0.25;
      const phase = (s.t * 2.2) % 1;
      for (let d = 0; d < 3; d++) {
        const off = ((phase + d / 3) % 1 - 0.5) * span * 2 * s.dir;
        const cxp = layout.side.cx + off;
        ctx.beginPath();
        ctx.moveTo(cxp - span * 0.16 * s.dir, y);
        ctx.lineTo(cxp + span * 0.16 * s.dir, y);
        ctx.stroke();
      }
    }
  }
  ctx.globalAlpha = 1;
  // M3 ripples: expanding surface rings answering waits, flows,
  // moves and denials so settling reads in under a second.
  for (const r of feel.ripples) {
    const k = r.t / r.life;
    ctx.globalAlpha = Math.max(0, 1 - k) * 0.6;
    ctx.strokeStyle = '#a8d4f0';
    ctx.lineWidth = Math.max(1, unitH * 0.04 * (1 - k) + 0.5);
    ctx.beginPath();
    ctx.ellipse(r.x, r.y, k * unitH * 1.6 + 4, (k * unitH * 1.6 + 4) * 0.32, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Midway-mooring plaques: a cream keeper's sign on the coping of
  // any chamber a barge must deliver to short of the summit, so the
  // destination reads in the scene (state, never a next-step hint).
  for (const barge of run.barges) {
    if (barge.dest === run.canal.summit || bargeDelivered(run.canal, barge)) continue;
    const ch = layout.chambers[barge.dest];
    const signY = layout.levelY(ch.bed + MAX_DEPTH + 0.55) + unitH * 0.22;
    const label = `${barge.name.toUpperCase()} MOORS HERE`;
    ctx.font = `bold ${Math.max(8, unitH * 0.16)}px Georgia, serif`;
    const tw = ctx.measureText(label).width + unitH * 0.3;
    ctx.fillStyle = 'rgba(242,232,213,0.95)';
    ctx.fillRect(ch.cx - tw / 2, signY, tw, unitH * 0.3);
    ctx.strokeStyle = '#8a6d1a';
    ctx.lineWidth = Math.max(1.5, unitH * 0.04);
    ctx.strokeRect(ch.cx - tw / 2, signY, tw, unitH * 0.3);
    ctx.fillStyle = '#22303c';
    ctx.textAlign = 'center';
    ctx.fillText(label, ch.cx, signY + unitH * 0.21);
    // Brass mooring bollard beside the sign.
    ctx.fillStyle = '#c9a227';
    ctx.fillRect(ch.cx + tw / 2 + unitH * 0.08, signY - unitH * 0.06, unitH * 0.12, unitH * 0.36);
    ctx.beginPath();
    ctx.arc(ch.cx + tw / 2 + unitH * 0.14, signY - unitH * 0.06, unitH * 0.09, 0, Math.PI * 2);
    ctx.fill();
  }

  // Shockwave rings (screen space).
  for (const s of feel.shockwaves) {
    const k = s.t / s.life;
    ctx.globalAlpha = Math.max(0, 1 - k) * 0.8;
    ctx.strokeStyle = '#e8c96a';
    ctx.lineWidth = Math.max(1, unitH * 0.07 * (1 - k));
    ctx.beginPath();
    ctx.arc(s.x, s.y, k * unitH * 4, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Particles (screen space).
  for (const p of feel.particles) {
    ctx.globalAlpha = Math.max(0, 1 - p.t / p.life);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
  }
  ctx.globalAlpha = 1;

  // Score pops.
  ctx.font = `bold ${Math.max(14, unitH * 0.38)}px Georgia, serif`;
  ctx.textAlign = 'center';
  for (const pop of feel.pops) {
    ctx.globalAlpha = Math.max(0, 1 - pop.t / 0.9);
    ctx.fillStyle = '#e8c96a';
    ctx.fillText(pop.text, pop.x, pop.y - pop.t * 30);
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  drawMotes(now);
  drawVignette(W, H);

  if (feel.flashT > 0 && save.settings.flash) {
    ctx.fillStyle = `rgba(${feel.flashColor},${(feel.flashT / Math.max(0.01, feel.flashMax)) * 0.32})`;
    ctx.fillRect(0, 0, W, H);
  }
}

function drawMotes(now) {
  const W = canvas.width;
  const H = canvas.height;
  for (const m of feel.motes) {
    const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(now * 1.3 + m.ph));
    ctx.globalAlpha = 0.22 * tw;
    ctx.fillStyle = '#cfe4f2';
    ctx.beginPath();
    ctx.arc(m.x * W, m.y * H, m.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
function drawVignette(W, H) {
  const v = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.78);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(4,10,16,0.55)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, W, H);
}

// ------------------------------------------------------------------ main loop
let lastT = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = Math.min(0.1, (now - lastT) / 1000);
  lastT = now;

  fpsFrames++; fpsTime += rawDt;
  if (fpsTime >= 1) {
    fpsShown = Math.round(fpsFrames / fpsTime);
    fpsFrames = 0; fpsTime = 0;
    const pr = $('perf-readout');
    if (pr) pr.textContent = `${fpsShown} fps`;
  }

  feel.trauma = Math.max(0, feel.trauma - rawDt * 1.6);
  feel.flashT = Math.max(0, feel.flashT - rawDt);
  feel.zoomT = Math.max(0, feel.zoomT - rawDt);
  feel.slowMoT = Math.max(0, feel.slowMoT - rawDt);
  feel.hitStopT = Math.max(0, feel.hitStopT - rawDt);
  feel.timeScale = feel.hitStopT > 0 ? 0.05 : (feel.slowMoT > 0 ? 0.35 : 1);
  for (let i = feel.particles.length - 1; i >= 0; i--) {
    const p = feel.particles[i];
    p.t += rawDt; p.x += p.vx * rawDt; p.y += p.vy * rawDt; p.vy += 260 * rawDt;
    if (p.t >= p.life) feel.particles.splice(i, 1);
  }
  for (let i = feel.pops.length - 1; i >= 0; i--) {
    feel.pops[i].t += rawDt;
    if (feel.pops[i].t >= 0.9) feel.pops.splice(i, 1);
  }
  for (let i = feel.shockwaves.length - 1; i >= 0; i--) {
    feel.shockwaves[i].t += rawDt;
    if (feel.shockwaves[i].t >= feel.shockwaves[i].life) feel.shockwaves.splice(i, 1);
  }
  for (let i = feel.flowStreaks.length - 1; i >= 0; i--) {
    feel.flowStreaks[i].t += rawDt;
    if (feel.flowStreaks[i].t >= feel.flowStreaks[i].life) feel.flowStreaks.splice(i, 1);
  }
  for (let i = feel.ripples.length - 1; i >= 0; i--) {
    feel.ripples[i].t += rawDt;
    if (feel.ripples[i].t >= feel.ripples[i].life) feel.ripples.splice(i, 1);
  }
  for (const k of Object.keys(feel.gateWobble)) {
    feel.gateWobble[k] -= rawDt;
    if (feel.gateWobble[k] <= 0) delete feel.gateWobble[k];
  }
  for (const k of Object.keys(feel.bobImpulse)) {
    feel.bobImpulse[k] -= rawDt * 1.4;
    if (feel.bobImpulse[k] <= 0) delete feel.bobImpulse[k];
  }
  for (const m of feel.motes) {
    m.x += m.vx * rawDt; m.y += m.vy * rawDt;
    if (m.y < -0.02) { m.y = 1.02; m.x = Math.random(); }
    if (m.x < -0.02) m.x = 1.02; else if (m.x > 1.02) m.x = -0.02;
  }

  const dt = rawDt * feel.timeScale;

  if (state.phase === 'playing' && state.run) {
    state.run.time += dt;
    const timeText = `Time ${formatTime(state.run.time)}`;
    const timeEl = $('hud-time');
    if (timeEl.textContent !== timeText) timeEl.textContent = timeText;
    if (state.autopilot) {
      state.autopilotTimer -= rawDt;
      if (state.autopilotTimer <= 0) {
        if (state.autopilotPath.length === 0 && state.run.phase === 'playing') {
          const sol = solveFrom(state.run);
          state.autopilotPath = sol ? [...sol.path] : [];
        }
        const next = state.autopilotPath.shift();
        if (next !== undefined) {
          tryAct(next);
          state.autopilotTimer = 0.3;
        }
      }
    }
    syncVis(state.vis, state.run, rawDt);
    draw(state.run, state.vis, dt);
  } else if (state.phase === 'menu' || state.phase === 'canals' || state.phase === 'howto' || state.phase === 'settings') {
    // Live attract demo: a demo keeper works canal 1 along the
    // solver route behind the panels. Canal 1's solution computes
    // in milliseconds and is cached — a menu must never freeze for
    // the demo (canal 3's exact solve takes seconds).
    if (!state.demoRun) {
      state.demoRun = startRun(1);
      state.demoVis = makeVis(state.demoRun);
      const sol = cachedSolution(state.demoRun.canal);
      state.demoPath = sol ? [...sol.path] : [];
      state.demoTimer = 0.8;
    }
    state.demoTimer -= rawDt;
    if (state.demoTimer <= 0) {
      if (state.demoRun.phase === 'won' || state.demoRun.phase === 'lost' || state.demoPath.length === 0) {
        state.demoRun = startRun(1);
        state.demoVis = makeVis(state.demoRun);
        const sol = cachedSolution(state.demoRun.canal);
        state.demoPath = sol ? [...sol.path] : [];
        state.demoTimer = 1.1;
      } else {
        const next = state.demoPath.shift();
        act(state.demoRun, next);
        const ev = state.demoRun.lastEvent;
        if (ev && ev.flows && ev.flows.length > 0) {
          const layout = computeLayout(state.demoRun.canal);
          for (const f of ev.flows) {
            const b = layout.boundaries[Math.min(f.from, f.to)];
            if (b) burst(b.x, b.gateY, '#7fb2d9', 5);
          }
        }
        state.demoTimer = 0.55;
      }
    }
    syncVis(state.demoVis, state.demoRun, rawDt);
    draw(state.demoRun, state.demoVis, dt);
  } else if (state.run && state.vis) {
    syncVis(state.vis, state.run, rawDt);
    draw(state.run, state.vis, dt);
  }
}

// ------------------------------------------------------------------ hooks (tests + playtests)
function info() {
  const run = state.run || state.demoRun;
  if (!run) return { time: 0, delivered: 0, total: 0, turns: 0, turnsLeft: 0, score: 0, phase: 'menu', depths: [], gates: [], paddles: [], barges: [] };
  const layout = computeLayout(run.canal);
  return {
    time: run.time,
    delivered: bargesDelivered(run),
    total: run.barges.length,
    turns: run.turns,
    turnsLeft: run.canal.budget - run.turns,
    score: run.score,
    phase: run.phase,
    failReason: run.failReason,
    depths: [...run.depths],
    gates: [...run.gates],
    paddles: [...run.paddles],
    sidePaddle: run.sidePaddle,
    sideDepth: run.sideDepth,
    barges: run.barges.map((b) => ({ name: b.name, chamber: b.chamber, dest: b.dest, moored: b.moored, delivered: bargeDelivered(run.canal, b) })),
    destMarkers: run.barges.filter((b) => b.dest !== run.canal.summit && !bargeDelivered(run.canal, b)).map((b) => ({ barge: b.name, chamber: b.dest })),
    selected: state.selected,
    reservoir: run.reservoir,
    // M3 gauge states + water readout (HUD mirrors these live).
    reservoirCap: run.canal.reservoir ? run.canal.reservoir.capacity : null,
    currentEvery: run.canal.current ? run.canal.current.every : null,
    currentIn: run.canal.current ? run.canal.current.every - (run.turns % run.canal.current.every) : null,
    waterReadout: run.depths.map((d, i) => ({ chamber: i, depth: d })),
    flowStreaks: feel.flowStreaks.length,
    ripples: feel.ripples.length,
    layout: { chamberW: layout.chamberW, unitH: layout.unitH, portrait: layout.portrait, W: canvas.width, H: canvas.height, chambers: layout.chambers.map((c) => ({ x0: c.x0, x1: c.x1, cx: c.cx, bedY: c.bedY })) },
  };
}

function elementScreen(kind, idx) {
  const run = state.run || state.demoRun;
  if (!run) return null;
  const layout = computeLayout(run.canal);
  const rect = canvas.getBoundingClientRect();
  const scaleX = rect.width / canvas.width;
  const scaleY = rect.height / canvas.height;
  const hit = layout.hits.find((h) => h.kind === kind && (idx === undefined || h.i === idx));
  if (!hit) return null;
  return {
    x: rect.left + ((hit.x0 + hit.x1) / 2) * scaleX,
    y: rect.top + ((hit.y0 + hit.y1) / 2) * scaleY,
  };
}

window.__stair = {
  version: VERSION,
  state,
  save,
  canals: () => CANALS.map((c) => ({ id: c.id, name: c.name, parTurns: c.parTurns, budget: c.budget, barges: c.barges.length, locks: c.locks })),
  solution: (n) => {
    const c = canalById(n);
    if (!c) return null;
    const sol = cachedSolution(c);
    return sol ? { turns: sol.turns, path: sol.path.map(actionLabel) } : null;
  },
  info,
  feel: () => ({
    trauma: feel.trauma, timeScale: feel.timeScale, flashT: feel.flashT, flashMax: feel.flashMax,
    zoomT: feel.zoomT, slowMoT: feel.slowMoT, particlesAlive: feel.particles.length,
    pops: feel.pops.length, shockwaves: feel.shockwaves.length,
    motes: feel.motes.length,
    flowStreaks: feel.flowStreaks.length,
    ripples: feel.ripples.length,
    gateWobbles: Object.keys(feel.gateWobble).length,
    shakeSetting: save.settings.shake,
    shakeAmp: feel.trauma * feel.trauma * 12 * save.settings.shake,
    flashEnabled: save.settings.flash,
    fxCounts: { ...feel.fxCounts },
    deniedByReason: { ...feel.deniedByReason },
    backdrop: !!backdropLayer.canvas,
    deliveredGlows: (state.run || state.demoRun) ? bargesDelivered(state.run || state.demoRun) : 0,
  }),
  audio: () => ({ ...audioState, musicOn: save.settings.music, lift: musicLift(), voices: musicVoices(), intervalMs: musicIntervalMs() }),
  fps: () => ({ fps: fpsShown }),
  startCanal,
  act: (a) => tryAct(typeof a === 'string' ? parseAction(a) : a),
  selectBarge,
  restart: restartCurrent,
  autopilot: (on) => { state.autopilot = !!on; state.autopilotPath = []; state.autopilotTimer = 0; },
  pause: pauseGame,
  resume: resumeGame,
  quitToMenu,
  elementScreen,
  setShake: (v) => { save.settings.shake = v; persist(); },
  setFlash: (v) => { save.settings.flash = !!v; persist(); },
  setMusic,
  setTextSize: (v) => { save.settings.textSize = v; applySettings(); persist(); },
  setContrast: (v) => { save.settings.contrast = !!v; applySettings(); persist(); },
  debugFlash: () => { feel.flashT = 0.3; feel.flashMax = 0.3; },
  debugToast: (msg, ms) => toast(msg, ms),
};

// ------------------------------------------------------------------ boot
resize();
applySettings();
seedMotes();
// Create the attract demo before the first frame so the menu's first
// paint already shows the live canal.
state.demoRun = startRun(1);
state.demoVis = makeVis(state.demoRun);
{ const sol = cachedSolution(state.demoRun.canal); state.demoPath = sol ? [...sol.path] : []; }
state.demoTimer = 0.8;
{ const pr = $('perf-readout'); if (pr) pr.textContent = '— fps'; }
const params = new URLSearchParams(location.search);
if (params.get('unlock') === '1') state.sessionUnlock = true;
const deepCanal = parseInt(params.get('canal') || '', 10);
if (deepCanal >= 1 && deepCanal <= CANALS.length) {
  state.sessionUnlock = true;
  startCanal(deepCanal);
} else {
  state.phase = 'menu';
  showScreen('menu');
}
requestAnimationFrame(frame);
