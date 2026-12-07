// Lockkeeper's Stair v0.4.0 — bot harness (anti-slop gates).
// Run: node tests/bot.js
//
// Gates:
//  - Decision bot (A* solver over depths/gates/paddles/barges,
//    replayed through the public act() hook) clears every canal
//    within budget, in exactly parTurns.
//  - No-input bot loses every canal (starting state unwon).
//  - Spam bots lose every canal: always wait; always toggle one
//    paddle; gates-only (never touches a paddle); paddles-only
//    (never opens a gate or moves a barge).
//  - Greedy bot loses every canal: a naive keeper who moves the
//    lowest undelivered barge up whenever possible, else opens the
//    gate above her, else opens the paddle above her, else waits —
//    and never closes anything. Working without reading the water
//    floods a chamber, grounds a barge, or burns the budget.
//  - Random-act bot (uniform random action each attempt, 50 seeds
//    per canal) wins 0/50 on every canal: reading the water is the
//    skill, flailing is not. Budgets sit at par+10 so wrong working
//    floods/grounds or spends the budget before luck can deliver
//    every barge.
//  - M4 one-strategy bots lose on every canal where the system they
//    ignore is live: a keeper who never closes a paddle (leaves
//    every equalisation running) wastes the reservoir dry; a keeper
//    who never moors and never shuts a gate after moving leaves her
//    barges to the current. Both replays strip only that discipline
//    from the solver's own winning path — the systems, not the
//    core, beat them.
import { CANALS, startRun, act, solve, allActions, levelOf, mulberry32 } from '../physics.js';

function replayPath(run, path) {
  for (const a of path) {
    act(run, a);
    if (run.phase !== 'playing') break;
  }
  return run;
}

let failed = 0;
function check(name, cond, extra) {
  if (cond) console.log('  PASS ' + name);
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

const GUARD = 10000;

// The greedy naive keeper: always push the lowest undelivered barge
// upward; never close a gate or lower a paddle.
function greedyAction(run) {
  const canal = run.canal;
  const barge = run.barges.find((b) => b.chamber !== b.dest);
  if (!barge) return { type: 'wait' };
  const dir = barge.dest > barge.chamber ? 1 : -1;
  const gate = Math.min(barge.chamber, barge.chamber + dir);
  const target = barge.chamber + dir;
  const levelsMatch = levelOf(canal, run, barge.chamber) === levelOf(canal, run, target);
  if (run.gates[gate] && levelsMatch) return { type: 'move', barge: barge.id, dir };
  if (!run.gates[gate] && levelsMatch) return { type: 'gate', i: gate };
  // Levels don't match: open the paddle on the far side of the gate
  // (fill from above when going up, drain below when going down).
  const paddle = dir > 0 ? gate + 1 : gate;
  if (paddle <= canal.locks && !run.paddles[paddle]) return { type: 'paddle', i: paddle };
  return { type: 'wait' };
}

// Lazy replay: the solver's winning path with one discipline
// stripped — never close a paddle, never moor, never shut a gate
// after moving. Denied follow-on actions cost nothing, so the
// replay keeps walking the path where it still applies; a phase
// other than 'won' at the end means the stripped discipline was
// load-bearing. (M4 one-strategy gates.)
function lazyReplay(canal, path, flags) {
  const run = startRun(canal.id);
  for (const a of path) {
    if (flags.skipPaddleClose && a.type === 'paddle' && run.paddles[a.i]) continue;
    if (flags.skipMoor && a.type === 'moor') continue;
    if (flags.skipGateClose && a.type === 'gate' && run.gates[a.i]) continue;
    act(run, a);
    if (run.phase !== 'playing') break;
  }
  return run;
}

for (const canal of CANALS) {
  const sol = solve(canal);
  check(`canal ${canal.id} ${canal.name}: solver finds a solution`, sol !== null);
  if (sol) {
    const run = replayPath(startRun(canal.id), sol.path);
    check(`canal ${canal.id}: decision bot clears within budget`,
      run.phase === 'won' && run.turns <= canal.budget,
      `phase=${run.phase} turns=${run.turns}/${canal.budget}`);
    check(`canal ${canal.id}: decision bot turns == parTurns (${canal.parTurns})`,
      sol.turns === canal.parTurns && run.turns === canal.parTurns,
      `solver=${sol.turns} replayed=${run.turns}`);
    // M4 one-strategy gates: strip only the discipline the live
    // system demands from the solver's own winning path.
    if (canal.reservoir) {
      const lazy = lazyReplay(canal, sol.path, { skipPaddleClose: true });
      check(`canal ${canal.id}: never-closes-a-paddle bot loses (reservoir waste)`,
        lazy.phase !== 'won', `phase=${lazy.phase} fail=${lazy.failReason} turns=${lazy.turns}`);
    }
    if (canal.current) {
      const lazy = lazyReplay(canal, sol.path, { skipMoor: true, skipGateClose: true });
      check(`canal ${canal.id}: current-blind bot loses (never moors / never shuts a gate)`,
        lazy.phase !== 'won', `phase=${lazy.phase} fail=${lazy.failReason} turns=${lazy.turns}`);
    }
  }

  const idle = startRun(canal.id);
  check(`canal ${canal.id}: no-input bot loses`, idle.phase !== 'won');

  // Spam: always wait.
  {
    const run = startRun(canal.id);
    let guard = 0;
    while (run.phase === 'playing' && guard++ < GUARD) act(run, { type: 'wait' });
    check(`canal ${canal.id}: always-wait bot loses`, run.phase !== 'won', `phase=${run.phase}`);
  }
  // Spam: always toggle the top paddle.
  {
    const run = startRun(canal.id);
    let guard = 0;
    while (run.phase === 'playing' && guard++ < GUARD) act(run, { type: 'paddle', i: canal.locks });
    check(`canal ${canal.id}: paddle-spam bot loses`, run.phase !== 'won', `phase=${run.phase}`);
  }
  // Gates-only: cycle through gate toggles + barge moves, never a paddle.
  {
    const run = startRun(canal.id);
    const acts = allActions(canal).filter((a) => a.type === 'gate' || a.type === 'move');
    let guard = 0;
    while (run.phase === 'playing' && guard++ < GUARD) act(run, acts[guard % acts.length]);
    check(`canal ${canal.id}: gates-only (no paddles) bot loses`, run.phase !== 'won', `phase=${run.phase}`);
  }
  // Paddles-only: cycle paddle toggles + waits, never a gate or move.
  {
    const run = startRun(canal.id);
    const acts = allActions(canal).filter((a) => a.type === 'paddle' || a.type === 'sidePaddle' || a.type === 'wait');
    let guard = 0;
    while (run.phase === 'playing' && guard++ < GUARD) act(run, acts[guard % acts.length]);
    check(`canal ${canal.id}: paddles-only (no gates/moves) bot loses`, run.phase !== 'won', `phase=${run.phase}`);
  }
  // Greedy naive keeper.
  {
    const run = startRun(canal.id);
    let guard = 0;
    while (run.phase === 'playing' && guard++ < GUARD) {
      const before = run.turns;
      act(run, greedyAction(run));
      if (run.turns === before) {
        // Greedy action was denied: fall back to waiting (still naive).
        act(run, { type: 'wait' });
        if (run.turns === before) break;
      }
    }
    check(`canal ${canal.id}: greedy naive-keeper bot loses`, run.phase !== 'won',
      `phase=${run.phase} fail=${run.failReason} turns=${run.turns}`);
  }

  let wins = 0;
  const SEEDS = 50;
  const acts = allActions(canal);
  for (let s = 0; s < SEEDS; s++) {
    const rng = mulberry32(1000 + canal.id * 101 + s);
    const run = startRun(canal.id);
    let guard = 0;
    while (run.phase === 'playing' && guard++ < GUARD) {
      act(run, acts[Math.floor(rng() * acts.length)]);
    }
    if (run.phase === 'won') wins++;
  }
  check(`canal ${canal.id}: random-act bot wins 0/${SEEDS}`, wins === 0, `wins=${wins}`);
}

if (failed > 0) { console.error(`bot: ${failed} failure(s)`); process.exit(1); }
console.log('bot: all gates pass');
