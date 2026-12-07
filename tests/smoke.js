// Lockkeeper's Stair v0.4.0 — smoke tests for the pure sim (physics.js).
// Run: node tests/smoke.js
import {
  VERSION, CANALS, canalById, parseCanal, createRun, startRun, act,
  solve, solveFrom, rankFor, bargesDelivered, bargeDelivered, bargeFloats,
  levelOf, allActions, MAX_DEPTH, POUND_DEPTH,
} from '../physics.js';

function replayPath(run, path) {
  for (const a of path) {
    act(run, a);
    if (run.phase !== 'playing') break;
  }
  return run;
}

let passed = 0;
let failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  PASS ' + name); }
  else { failed++; console.error('  FAIL ' + name + (extra !== undefined ? ' — ' + extra : '')); }
}

console.log('smoke: Lockkeeper\'s Stair ' + VERSION);
check('version is 0.4.0', VERSION === '0.4.0', VERSION);

// Synthetic canal builder for rule tests (same parse shape as the
// shipped canals).
function synthetic(def) {
  return parseCanal({
    id: def.id || 97,
    name: def.name || 'Synthetic',
    hint: '',
    locks: def.locks ?? 1,
    startDepths: def.startDepths ?? [1],
    sidePound: def.sidePound || null,
    barges: def.barges || [{ name: 'Test', start: 0 }],
    reservoir: def.reservoir || null,
    current: def.current || null,
    budget: def.budget ?? 60,
    parTurns: def.parTurns ?? 0,
  });
}

// --- canal data sanity --------------------------------------------------------
check('12 canals defined (M2)', CANALS.length === 12);
check('solver pars strictly increasing (difficulty curve)',
  CANALS.every((c, i) => i === 0 || c.parTurns > CANALS[i - 1].parTurns),
  CANALS.map((c) => c.parTurns).join(','));
check('pars are 6/9/23/24/26/28/29/30/33/35/38/40', CANALS.map((c) => c.parTurns).join(',') === '6,9,23,24,26,28,29,30,33,35,38,40',
  CANALS.map((c) => c.parTurns).join(','));
check('M4: reservoir + current locked off in canals 1–3 (teaching canals)',
  CANALS.slice(0, 3).every((c) => c.reservoir === null && c.current === null));
check('M4: reservoir economy live on canals 4–12 (full at canal start)',
  CANALS.slice(3).every((c) => c.reservoir !== null && c.reservoir.start === c.reservoir.capacity));
check('M4: current schedule live on canals 10–11 only (every 3rd turn)',
  CANALS.filter((c) => c.current !== null).map((c) => c.id).join(',') === '10,11'
  && canalById(10).current.every === 3 && canalById(11).current.every === 3);
check('M4: canal 4 leat refills the reservoir (refill 1)',
  canalById(4).reservoir.refillPerTurn === 1);
check('M4: canals 5–12 run a hard reservoir cap (no refill)',
  CANALS.slice(4).every((c) => c.reservoir.refillPerTurn === 0));
check('M2: canal 7 carries the mid-stair mooring (Willow dest Lock 2)',
  (() => { const c = canalById(7); return c && c.barges.length === 3 && c.barges[2].name === 'Willow' && c.barges[2].dest === 2; })());
check('M2: side pounds seed canals 3 (Lock 2) and 4 (Lock 1)',
  canalById(3).sidePound.chamber === 2 && canalById(4).sidePound.chamber === 1);
for (const c of CANALS) {
  check(`canal ${c.id} ${c.name}: budget is par + 10`, c.budget === c.parTurns + 10, `budget=${c.budget} par=${c.parTurns}`);
  check(`canal ${c.id}: barges present`, c.barges.length >= 1);
  const run = startRun(c.id);
  check(`canal ${c.id}: starting state is NOT won (no-input loses)`,
    run.phase === 'playing' && bargesDelivered(run) < run.barges.length,
    `phase=${run.phase} delivered=${bargesDelivered(run)}/${run.barges.length}`);
  check(`canal ${c.id}: every barge starts afloat`,
    run.barges.every((b) => bargeFloats(c, run, b)));
  const sol = solve(c);
  check(`canal ${c.id}: solver finds a solution`, sol !== null);
  if (sol) {
    check(`canal ${c.id}: solver turns match parTurns`, sol.turns === c.parTurns, `solver=${sol.turns} par=${c.parTurns}`);
    check(`canal ${c.id}: solver turns within budget`, sol.turns <= c.budget);
    const replay = replayPath(startRun(c.id), sol.path);
    check(`canal ${c.id}: solver path replays to a win via public inputs`,
      replay.phase === 'won' && replay.turns === c.parTurns, `phase=${replay.phase} turns=${replay.turns}`);
  }
}

// --- gate + paddle rules --------------------------------------------------------
{
  const canal = synthetic({ locks: 1, startDepths: [1], budget: 60 });
  const run = createRun(canal);
  check('lower gate opens at matching levels (chamber at lower-pound level)',
    act(run, { type: 'gate', i: 0 }) === true && run.gates[0] === true && run.turns === 1);
  check('gate event is named', run.lastEvent && run.lastEvent.kind === 'gate' && run.lastEvent.opened === true);
  const turnsBefore = run.turns;
  check('summit gate against unequal levels is denied as levels, free, state untouched',
    act(run, { type: 'gate', i: 1 }) === false && run.deniedReason === 'levels'
    && run.turns === turnsBefore && run.gates[1] === false);
  check('moving the barge through the open gate costs 1 turn',
    act(run, { type: 'move', barge: 0, dir: 1 }) === true && run.barges[0].chamber === 1 && run.turns === turnsBefore + 1);
  check('closing the lower gate always succeeds',
    act(run, { type: 'gate', i: 0 }) === true && run.gates[0] === false);
  // Fill from the summit: depth 1 -> 2 -> 3 (level 4 = summit).
  act(run, { type: 'paddle', i: 1 });
  check('open paddle equalises one unit per turn (depth 1 -> 2)',
    run.depths[1] === 2 && run.lastEvent.flows.length === 1, `depth=${run.depths[1]}`);
  act(run, { type: 'wait' });
  check('waiting lets the water keep settling (depth 2 -> 3, level with summit)',
    run.depths[1] === 3 && levelOf(canal, run, 1) === levelOf(canal, run, 2), `depth=${run.depths[1]}`);
  check('summit gate opens once levels match',
    act(run, { type: 'gate', i: 1 }) === true && run.gates[1] === true);
  check('barge crosses to the summit and wins',
    act(run, { type: 'move', barge: 0, dir: 1 }) === true && run.phase === 'won');
}
{
  // Denials: closed gate, drifted levels, occupied chamber, bad actions.
  const canal = synthetic({ locks: 2, startDepths: [1, 0], barges: [{ name: 'A', start: 0 }, { name: 'B', start: 1 }], budget: 60 });
  const run = createRun(canal);
  check('moving toward a closed gate is denied as gateclosed',
    act(run, { type: 'move', barge: 0, dir: 1 }) === false && run.deniedReason === 'gateclosed' && run.turns === 0);
  check('a bad action is denied as badaction', act(run, { type: 'bogus' }) === false && run.deniedReason === 'badaction');
  check('a missing barge is denied as nobarge', act(run, { type: 'move', barge: 9, dir: 1 }) === false && run.deniedReason === 'nobarge');
  check('moving off the stair is denied as nobarge', act(run, { type: 'move', barge: 0, dir: -1 }) === false && run.deniedReason === 'nobarge');
  act(run, { type: 'gate', i: 0 }); // open lower gate (levels match)
  check('moving into an occupied lock chamber is denied as occupied',
    act(run, { type: 'move', barge: 0, dir: 1 }) === false && run.deniedReason === 'occupied');
  // Drifted: open gate 1 (lock1 level 2 == lock2 level 2), then fill lock2.
  act(run, { type: 'gate', i: 1 });
  act(run, { type: 'paddle', i: 2 }); // summit fills lock2: depth 0 -> 1 (level 3); gate1 also flows lock2 -> lock1
  const driftRun = createRun(synthetic({ locks: 2, startDepths: [1, 0], barges: [{ name: 'A', start: 1 }], budget: 60 }));
  act(driftRun, { type: 'gate', i: 1 }); // levels 2 == 2
  driftRun.depths[2] = 2; // simulate drift (white-box: levels now differ behind an open gate)
  check('moving at drifted levels behind an open gate is denied as drifted',
    act(driftRun, { type: 'move', barge: 0, dir: 1 }) === false && driftRun.deniedReason === 'drifted');
}
{
  // Open gate equalises too: fill lock1 with the lower gate open and
  // the water runs back to the lower pound.
  const canal = synthetic({ locks: 1, startDepths: [1], budget: 60 });
  const run = createRun(canal);
  act(run, { type: 'gate', i: 0 });
  act(run, { type: 'paddle', i: 1 }); // summit in +1, lower gate out -1 (order: boundary 0 first)
  // Boundary 0 (gate open): levels equal (2 == 2) no flow. Boundary 1
  // (paddle open): summit level 4 > chamber 2 -> +1 (depth 2).
  check('first fill turn lands one unit', run.depths[1] === 2, `depth=${run.depths[1]}`);
  act(run, { type: 'wait' });
  // Boundary 0: chamber level 3 > lower 2 -> -1 (depth 1). Boundary 1:
  // summit 4 > chamber 2 -> +1 (depth 2). Net: stuck at depth 2.
  check('an open lower gate leaks the fill away (depth stuck at 2)', run.depths[1] === 2, `depth=${run.depths[1]}`);
}
{
  // Flood: force water into a full chamber.
  const canal = synthetic({ locks: 2, startDepths: [3, 3], barges: [{ name: 'A', start: 0 }], budget: 60 });
  const run = createRun(canal);
  // Lock1 full (level 4), lock2 full (level 5). Open paddle 1: lock2
  // tries to flow into full lock1 -> flood.
  act(run, { type: 'paddle', i: 1 });
  check('water forced into a full chamber floods (named fail)',
    run.phase === 'lost' && run.failReason === 'flood', `phase=${run.phase} fail=${run.failReason}`);
}
{
  // Grounded: drain lock2 to depth 0 under a barge.
  const canal = synthetic({ locks: 2, startDepths: [1, 1], barges: [{ name: 'A', start: 2 }], budget: 60 });
  const run = createRun(canal);
  // Lock1 level 2 (depth 1), lock2 level 3 (depth 1). Open paddle 1:
  // lock2 -> lock1 until equal: lock2 depth 0 (level 2), lock1 depth 2 (level 3)... one unit per turn:
  act(run, { type: 'paddle', i: 1 }); // lock2 depth 0 -> grounded
  check('a chamber emptied under a barge grounds it (named fail)',
    run.phase === 'lost' && run.failReason === 'grounded' && run.lastEvent.grounded === 0,
    `phase=${run.phase} fail=${run.failReason}`);
  check('grounded barge does not float', bargeFloats(canal, run, run.barges[0]) === false);
}

// --- win / fail / score / rank --------------------------------------------------
{
  const run = startRun(1);
  const sol = solve(run.canal);
  for (const a of sol.path) act(run, a);
  check('replaying the solver path wins canal 1', run.phase === 'won', `phase=${run.phase}`);
  check('won run delivered every barge', bargesDelivered(run) === run.barges.length);
  check('won run turns == par', run.turns === run.canal.parTurns, `turns=${run.turns} par=${run.canal.parTurns}`);
  check('score = 1000 clear + 500/barge + 50/unused turn',
    run.score === 1000 + run.barges.length * 500 + (run.canal.budget - run.turns) * 50,
    `score=${run.score}`);
  check('score at par on canal 1 is 2000', run.score === 2000, `score=${run.score}`);
  check('won run names its score parts', run.scoreParts && run.scoreParts.clear === 1000);
  check('score parts sum to the score',
    run.scoreParts.clear + run.scoreParts.barges + run.scoreParts.efficiency === run.score,
    JSON.stringify(run.scoreParts) + ' vs ' + run.score);
  check('par play ranks S', rankFor(run) === 'S', `rank=${rankFor(run)}`);
  const after = act(run, { type: 'wait' });
  check('acting after the run ends is denied (named reason)', after === false && run.deniedReason === 'none');
}
{
  // Budget exhaustion loses; winning on the final turn still wins.
  const run = startRun(1);
  let guard = 0;
  while (run.phase === 'playing' && guard++ < 500) act(run, { type: 'wait' });
  check('spending the budget without delivering loses with named reason',
    run.phase === 'lost' && run.failReason === 'turns', `phase=${run.phase} fail=${run.failReason}`);
  check('lost run scores delivered barges only', run.scoreParts && run.scoreParts.barges === run.score);

  const canal = synthetic({ locks: 1, startDepths: [3], barges: [{ name: 'A', start: 1 }], budget: 2, parTurns: 2 });
  const run2 = createRun(canal);
  act(run2, { type: 'gate', i: 1 }); // levels match (4 == 4)
  act(run2, { type: 'move', barge: 0, dir: 1 }); // winning move lands exactly on the budget
  check('winning on the final budgeted turn wins (not a budget loss)',
    run2.phase === 'won' && run2.turns === 2, `phase=${run2.phase} turns=${run2.turns}`);
}
{
  // Ranks: S ≤ par+2, A ≤ par+8, B otherwise — all reachable in budget.
  const mk = (extra) => {
    const run = startRun(1);
    const sol = solve(run.canal);
    for (const a of sol.path) act(run, a);
    run.turns = run.canal.parTurns + extra;
    return run;
  };
  check('rank S at par', rankFor(mk(0)) === 'S');
  check('rank S at par+2', rankFor(mk(2)) === 'S');
  check('rank A at par+3', rankFor(mk(3)) === 'A');
  check('rank A at par+8', rankFor(mk(8)) === 'A');
  check('rank B at par+9', rankFor(mk(9)) === 'B');
  check('rank null when not won', rankFor(startRun(1)) === null);
  check('every canal budget reaches the B band (par+9 ≤ budget)',
    CANALS.every((c) => c.budget >= c.parTurns + 9));
}
{
  // Determinism: same actions, same state.
  const a = startRun(2);
  const b = startRun(2);
  const sol = solve(a.canal);
  for (const actn of sol.path.slice(0, 5)) { act(a, actn); act(b, actn); }
  check('act rules are deterministic',
    JSON.stringify(a.depths) === JSON.stringify(b.depths) && a.turns === b.turns
    && JSON.stringify(a.barges.map((x) => x.chamber)) === JSON.stringify(b.barges.map((x) => x.chamber)));
}
{
  // solveFrom recovers from a mid-run state.
  const run = startRun(2);
  const sol = solve(run.canal);
  act(run, sol.path[0]);
  act(run, sol.path[1]);
  const rec = solveFrom(run);
  check('solveFrom finds a recovery path mid-run', rec !== null);
  if (rec) {
    for (const a of rec.path) act(run, a);
    check('solveFrom path wins from the mid-run state', run.phase === 'won', `phase=${run.phase}`);
  }
  check('solveFrom returns null once the run is over', solveFrom(run) === null);
}
check('startRun rejects unknown canal', startRun(999) === null);
check('canalById rejects unknown canal', canalById(999) === null);
check('pounds are fixed at depth 2', (() => {
  const run = startRun(3);
  return run.depths[0] === POUND_DEPTH && run.depths[run.canal.summit] === POUND_DEPTH;
})());
check('allActions covers gates, paddles, moves, moor, wait', (() => {
  const acts = allActions(CANALS[2]);
  return acts.some((a) => a.type === 'gate') && acts.some((a) => a.type === 'paddle')
    && acts.some((a) => a.type === 'sidePaddle') && acts.some((a) => a.type === 'move')
    && acts.some((a) => a.type === 'moor') && acts.some((a) => a.type === 'wait');
})());

// --- side pound rules (M1 seed, live in canal 3) --------------------------------
{
  const run = startRun(3);
  check('side pound starts full beside lock 2', run.sideDepth === 3 && run.canal.sidePound.chamber === 2);
  act(run, { type: 'sidePaddle' });
  // Lock2 depth 0 (level 2), side level 5: one unit flows side -> lock2.
  check('side paddle tops the chamber up one unit per turn',
    run.depths[2] === 1 && run.sideDepth === 2, `lock2=${run.depths[2]} side=${run.sideDepth}`);
  check('side flow is named in the event',
    run.lastEvent.flows.some((f) => f.from === 'side' && f.to === 2));
  act(run, { type: 'wait' });
  check('side pound keeps feeding while open', run.depths[2] === 2 && run.sideDepth === 1,
    `lock2=${run.depths[2]} side=${run.sideDepth}`);
}

// --- reservoir economy rules (seeded M1, locked in UI) --------------------------
{
  const canal = synthetic({
    locks: 1, startDepths: [1], barges: [{ name: 'A', start: 1 }],
    reservoir: { capacity: 5, start: 2, refillPerTurn: 0 }, budget: 60,
  });
  const run = createRun(canal);
  act(run, { type: 'paddle', i: 1 }); // summit unit 1: depth 2, reservoir 1
  check('reservoir: drawing from the summit costs one unit',
    run.depths[1] === 2 && run.reservoir === 1, `depth=${run.depths[1]} res=${run.reservoir}`);
  act(run, { type: 'wait' }); // summit unit 2: depth 3, reservoir 0
  check('reservoir: second unit empties the reservoir', run.depths[1] === 3 && run.reservoir === 0);
  // Drain back down and try to refill with a dry reservoir.
  act(run, { type: 'paddle', i: 0 }); // chamber -> lower pound (depth 2); paddle1 still open: summit dry, no inflow
  check('reservoir: a dry reservoir gives no water (named in the event)',
    run.depths[1] === 2 && run.lastEvent.reservoirDry === true, `depth=${run.depths[1]} dry=${run.lastEvent.reservoirDry}`);
}
{
  // The side pound (leat) refills the reservoir slowly — but only
  // while its paddle stands open (M4: an unconditional refill
  // would make the reservoir endless, since at most one summit
  // unit can be drawn per turn).
  const canal = synthetic({
    locks: 2, startDepths: [1, 0], sidePound: { chamber: 2, startDepth: 3 },
    barges: [{ name: 'A', start: 0 }],
    reservoir: { capacity: 5, start: 0, refillPerTurn: 1 }, budget: 60,
  });
  const run = createRun(canal);
  act(run, { type: 'wait' });
  check('reservoir: a closed leat paddle refills nothing', run.reservoir === 0, `res=${run.reservoir}`);
  act(run, { type: 'sidePaddle' }); // open the leat paddle
  check('reservoir: the open leat refills one unit per turn', run.reservoir === 1, `res=${run.reservoir}`);
  act(run, { type: 'wait' });
  check('reservoir: refill keeps coming while the leat stands open', run.reservoir === 2, `res=${run.reservoir}`);
  act(run, { type: 'sidePaddle' }); // shut the leat paddle
  act(run, { type: 'wait' });
  check('reservoir: shutting the leat stops the refill', run.reservoir === 2, `res=${run.reservoir}`);
}

// --- current schedule rules (seeded M1, locked in UI) ---------------------------
{
  const canal = synthetic({
    locks: 2, startDepths: [1, 0], barges: [{ name: 'A', start: 1 }],
    current: { every: 2 }, budget: 60,
  });
  const run = createRun(canal);
  act(run, { type: 'gate', i: 0 }); // turn 1: gate open, levels match
  check('current: no drift off-schedule', run.barges[0].chamber === 1 && run.lastEvent.drifts.length === 0);
  act(run, { type: 'wait' }); // turn 2: current pushes the unmoored barge downstream
  check('current: unmoored barge drifts one chamber downstream on schedule',
    run.barges[0].chamber === 0 && run.lastEvent.drifts.length === 1,
    `chamber=${run.barges[0].chamber} drifts=${JSON.stringify(run.lastEvent.drifts)}`);
}
{
  // Mooring holds against the current; moving casts off.
  const canal = synthetic({
    locks: 2, startDepths: [1, 0], barges: [{ name: 'A', start: 1 }],
    current: { every: 2 }, budget: 60,
  });
  const run = createRun(canal);
  act(run, { type: 'gate', i: 0 }); // turn 1
  act(run, { type: 'moor', barge: 0 }); // turn 2: moored before the current fires
  check('current: a moored barge holds against the current',
    run.barges[0].chamber === 1 && run.barges[0].moored === true, `chamber=${run.barges[0].chamber}`);
  act(run, { type: 'move', barge: 0, dir: -1 }); // turn 3: move casts off
  check('current: moving casts off the mooring', run.barges[0].moored === false && run.barges[0].chamber === 0);
}
{
  // The current cannot push through a closed gate.
  const canal = synthetic({
    locks: 2, startDepths: [1, 0], barges: [{ name: 'A', start: 1 }],
    current: { every: 1 }, budget: 60,
  });
  const run = createRun(canal);
  act(run, { type: 'wait' }); // current fires, gate shut
  check('current: a closed gate holds the barge', run.barges[0].chamber === 1 && run.lastEvent.drifts.length === 0);
}

// --- M3 feel tier: every event is named for its feedback bundle -----------------
{
  // Each successful action kind lands a named lastEvent the shell
  // turns into a full bundle (sound + particles + shake + pop).
  const canal = synthetic({ locks: 2, startDepths: [1, 0], sidePound: { chamber: 2, startDepth: 3 }, barges: [{ name: 'A', start: 0 }], budget: 60 });
  const run = createRun(canal);
  act(run, { type: 'gate', i: 0 });
  check('M3: gate event named with opened flag', run.lastEvent.kind === 'gate' && run.lastEvent.opened === true);
  act(run, { type: 'move', barge: 0, dir: 1 });
  check('M3: move event names barge + from/to', run.lastEvent.kind === 'move' && run.lastEvent.barge === 0 && run.lastEvent.from === 0 && run.lastEvent.to === 1);
  act(run, { type: 'moor', barge: 0 });
  check('M3: moor event names moored state', run.lastEvent.kind === 'moor' && run.lastEvent.moored === true);
  act(run, { type: 'sidePaddle' });
  check('M3: sidePaddle event named with flow into its chamber',
    run.lastEvent.kind === 'sidePaddle' && run.lastEvent.flows.some((f) => f.from === 'side'));
  act(run, { type: 'wait' });
  check('M3: wait event named (settle bundle hook)', run.lastEvent.kind === 'wait');
  act(run, { type: 'paddle', i: 2 });
  check('M3: paddle event named with flows', run.lastEvent.kind === 'paddle' && Array.isArray(run.lastEvent.flows));
  // Denial reasons stay distinct so each gets its own bundle + toast.
  const reasons = new Set();
  const r2 = createRun(synthetic({ locks: 2, startDepths: [1, 0], barges: [{ name: 'A', start: 0 }, { name: 'B', start: 1 }], budget: 60 }));
  act(r2, { type: 'gate', i: 2 }); reasons.add(r2.deniedReason);
  act(r2, { type: 'move', barge: 0, dir: 1 }); reasons.add(r2.deniedReason);
  act(r2, { type: 'gate', i: 0 });
  act(r2, { type: 'move', barge: 0, dir: 1 }); reasons.add(r2.deniedReason);
  check('M3: denial reasons are distinct (levels/gateclosed/occupied)', reasons.has('levels') && reasons.has('gateclosed') && reasons.has('occupied'), [...reasons].join(','));
  // Fail events name their cause for the large-tier bundle.
  const rf = createRun(synthetic({ locks: 2, startDepths: [3, 3], barges: [{ name: 'A', start: 0 }], budget: 60 }));
  act(rf, { type: 'paddle', i: 1 });
  check('M3: flood fail names its reason', rf.phase === 'lost' && rf.failReason === 'flood');
  const rg = createRun(synthetic({ locks: 2, startDepths: [1, 1], barges: [{ name: 'A', start: 2 }], budget: 60 }));
  act(rg, { type: 'paddle', i: 1 });
  check('M3: grounded fail names barge + reason', rg.phase === 'lost' && rg.failReason === 'grounded' && rg.lastEvent.grounded === 0);
}

console.log(`smoke: ${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
