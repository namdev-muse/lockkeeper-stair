// Lockkeeper's Stair v0.4.0 — pure simulation core (no DOM, no Canvas).
//
// A 2D canal-lock water puzzle. The ONE verb: WORK THE LOCK. A
// staircase of lock chambers climbs from a lower pound to a summit
// basin. Each turn the player taps ONE action — open/close a gate,
// raise/lower a paddle (sluice), move a barge one chamber, moor a
// barge, or wait and let the water settle — then the water
// equalises one deterministic step: one unit flows downhill across
// every open paddle (and every open gate), floating barges rise and
// fall with their chamber, and a barge may cross into the next
// chamber only when the levels match and the gate stands open.
// Every input is a discrete tap/click/key tap, never a hold, so
// tap-only playtest tooling can genuinely play it (Tide lesson).
//
// Feedback shows where things ARE — water levels, gate and paddle
// states, a barge sitting on the chamber floor — never where to act.
// There is no suggested move, no solution preview, no next-step
// indicator (no oracle, Orbit lesson). A tap that cannot act changes
// nothing, costs no turn, and names its reason — never silence.
//
// Water model (integer units, deterministic): chambers sit in a line
// 0..K+1 where 0 is the lower pound, 1..K are lock chambers and
// K+1 is the summit basin. Chamber i has bed height i; its water
// LEVEL is bed + depth. Lock chambers hold depth 0..3; the pounds
// are fixed at depth 2 (the lower pound is an endless sink at level
// 2, the summit an endless source at level K+3 unless the reservoir
// economy is live). A lock chamber level with the pound below sits
// at depth 1 (afloat); full, it meets the chamber above at depth 2.
// A gate between i and i+1 may open only when the two levels are
// equal. A barge floats at depth >= 1; an upper chamber drained to
// depth 0 under a barge grounds it (fail), and water forced into a
// full chamber overtops the gates (fail).
//
// Depth systems (seeded at M1, defined + unit-tested here, locked in
// the UI as "?" slots until M4):
//  (a) Reservoir economy — the summit reservoir is finite: every
//      unit drawn from the summit through an open paddle costs one
//      reservoir unit; side pounds (leats) refill it slowly while
//      their paddle stands open — the leat feeds the reservoir
//      through the open paddle, so refilling is a routing choice,
//      not free water. (M4 refinement: an unconditional refill
//      would make the reservoir endless, since at most one summit
//      unit can be drawn per turn.) Late canals are budgeted so
//      wasteful equalisation runs it dry.
//  (b) Current schedule — on named turns a downstream current pushes
//      floating, unmoored barges one chamber toward the lower pound
//      (through open, level-matched gates). Mooring is an action.
// The systems interact: reservoir scarcity changes which
// equalisations you can afford; current timing changes when a barge
// can sit unmoored in a full chamber. Canals 1–3 run with both
// systems off (summit endless, no current); canals 4–12 run the
// reservoir economy, canals 10–11 add the current schedule (M4).
// The rules below are live in the sim whenever a canal enables
// them, and the BFS solver models them exactly.

export const VERSION = '0.4.0';

export const MAX_DEPTH = 3; // lock chambers hold depth 0..3
export const FLOAT_DEPTH = 1; // a barge floats at depth >= 1
export const POUND_DEPTH = 2; // pounds are fixed at depth 2

// ---------------------------------------------------------------- canals
// Canals are authored as data: a staircase of `locks` chambers, the
// starting depth of each lock chamber, an optional side pound (a
// buffer chamber beside one lock, joined by its own paddle — it
// holds water, never barges), and the barges to deliver. Chamber
// indices: 0 = lower pound, 1..locks = lock chambers,
// locks+1 = summit basin. parTurns is certified by the BFS solver
// below (tests/bot.js replays it through the public act() hook);
// budget = par + slack, tuned so random/greedy bots fail every canal
// (the anti-slop gate outranks convenience — Windward M1 lesson).

export function parseCanal(def) {
  const locks = def.locks;
  if (!Number.isInteger(locks) || locks < 1) throw new Error(`canal ${def.id}: bad locks`);
  if (!Array.isArray(def.startDepths) || def.startDepths.length !== locks) {
    throw new Error(`canal ${def.id}: startDepths must have one entry per lock`);
  }
  for (const d of def.startDepths) {
    if (!Number.isInteger(d) || d < 0 || d > MAX_DEPTH) throw new Error(`canal ${def.id}: depth out of range`);
  }
  const summit = locks + 1;
  const barges = (def.barges || []).map((b, i) => ({
    id: i,
    name: b.name || `Barge ${i + 1}`,
    paint: b.paint || 'rose',
    start: b.start,
    dest: b.dest !== undefined ? b.dest : summit,
  }));
  if (barges.length === 0) throw new Error(`canal ${def.id}: needs at least one barge`);
  for (const b of barges) {
    if (b.start < 0 || b.start > summit || b.dest < 0 || b.dest > summit) {
      throw new Error(`canal ${def.id}: barge chamber out of range`);
    }
    if (b.start === b.dest) throw new Error(`canal ${def.id}: barge starts delivered`);
    // A barge starting in a lock chamber must start afloat.
    if (b.start >= 1 && b.start <= locks && def.startDepths[b.start - 1] < FLOAT_DEPTH) {
      throw new Error(`canal ${def.id}: barge starts grounded`);
    }
  }
  const sidePound = def.sidePound
    ? { chamber: def.sidePound.chamber, startDepth: def.sidePound.startDepth }
    : null;
  if (sidePound && (sidePound.chamber < 1 || sidePound.chamber > locks)) {
    throw new Error(`canal ${def.id}: side pound chamber out of range`);
  }
  return {
    ...def,
    locks,
    summit,
    barges,
    sidePound,
    reservoir: def.reservoir || null, // null | { capacity, start, refillPerTurn }
    current: def.current || null, // null | { every } — downstream push schedule
  };
}

export const CANALS = [
  parseCanal({
    id: 1,
    name: 'First Lock',
    hint: 'Open the lower gate, bring the barge in, shut the gate, then work the top paddle and wait for the chamber to fill.',
    locks: 1,
    startDepths: [1], // chamber at lower-pound level: the gate can open
    barges: [{ name: 'Rose', paint: 'rose', start: 0 }],
    budget: 16, parTurns: 6,
  }),
  parseCanal({
    id: 2,
    name: 'The Two Stair',
    hint: 'Two locks now. The upper chamber must meet the lower one half-full — fill it right up and the water has nowhere to go.',
    locks: 2,
    startDepths: [1, 0],
    barges: [{ name: 'Rose', paint: 'rose', start: 0 }],
    budget: 19, parTurns: 9,
  }),
  parseCanal({
    id: 3,
    name: 'Three Locks & the Side Pound',
    hint: 'Two barges and a side pound beside the middle lock. The side pound holds spare water — its paddle tops the middle chamber up fast.',
    locks: 3,
    startDepths: [1, 0, 0],
    sidePound: { chamber: 2, startDepth: 3 },
    barges: [
      { name: 'Rose', paint: 'rose', start: 0 },
      { name: 'Castle', paint: 'castle', start: 1 },
    ],
    budget: 33, parTurns: 23,
  }),
  // M2 canal craft (v0.2.0): canals 4–12 complete the twelve in a
  // strictly increasing solver-par curve (24 → 40). Identities vary
  // staircase shape (3–4 locks), barge count and queueing (both
  // below / pre-placed / three abreast), start water (dry / uneven /
  // brimming), side-pound placement (low leat beside Lock 1), and
  // one mid-stair mooring (Willow delivers to Lock 2, not the
  // summit). M4 depth systems (v0.4.0): the reservoir economy goes
  // live on canals 4–12 and the current schedule on canals 10–11.
  //  - Canal 4 teaches the reservoir with a safety net: its side
  //    pound (leat) refills the reservoir while its paddle stands
  //    open, so the keeper learns the gauge before the cap bites.
  //  - Canals 5–9 run a hard reservoir cap (no side pound, no
  //    refill): every summit unit counts, wasteful equalisation
  //    runs it dry. Caps sit at solver-draws + 3.
  //  - Canals 10–11 add the current (every 3rd turn): unmoored
  //    barges drift downstream through open, level-matched gates,
  //    so the keeper moors or shuts gates after moving. Caps stay
  //    tight (C10 draws 22/25, C11 draws 24/25) so the two systems
  //    interact — reservoir scarcity changes which equalisations
  //    you can afford, current timing changes when a barge can sit
  //    unmoored. One-strategy bots fail here (tests/bot.js).
  //  - Canal 12, the finale, runs reservoir-only on the dry stair
  //    (cap 23, solver draws 20): the current stays off because
  //    the solver cannot certify it there within the 2M-state cap
  //    (every=3 needed 4M states / 345s; every=2 left zero
  //    reservoir margin). Pars re-certified under the live rules:
  //    6/9/23/24/26/28/29/30/33/35/38/40, budgets par+10.
  parseCanal({
    id: 4,
    name: 'The Low Leat',
    hint: 'The summit reservoir is live now — every unit drawn from the summit costs one, and the gauge counts it down. The side pound refills it while its paddle stands open.',
    locks: 3,
    startDepths: [1, 0, 0],
    sidePound: { chamber: 1, startDepth: 3 },
    reservoir: { capacity: 20, start: 20, refillPerTurn: 1 },
    barges: [
      { name: 'Rose', paint: 'rose', start: 0 },
      { name: 'Castle', paint: 'castle', start: 0 },
    ],
    budget: 34, parTurns: 24,
  }),
  parseCanal({
    id: 5,
    name: 'Prime the Stair',
    hint: 'The stair stands empty and the reservoir is capped — no leat here to refill it. Water must cascade down from the summit, and every unit counts.',
    locks: 3,
    startDepths: [0, 0, 0],
    reservoir: { capacity: 15, start: 15, refillPerTurn: 0 },
    barges: [
      { name: 'Rose', paint: 'rose', start: 0 },
      { name: 'Castle', paint: 'castle', start: 0 },
    ],
    budget: 36, parTurns: 26,
  }),
  parseCanal({
    id: 6,
    name: 'The Uneven Stair',
    hint: 'Four locks now, the water stands uneven — and the reservoir holds only what you need, no more. Read every chamber before you work a paddle.',
    locks: 4,
    startDepths: [2, 1, 2, 0],
    reservoir: { capacity: 19, start: 19, refillPerTurn: 0 },
    barges: [
      { name: 'Rose', paint: 'rose', start: 0 },
      { name: 'Castle', paint: 'castle', start: 1 },
    ],
    budget: 38, parTurns: 28,
  }),
  parseCanal({
    id: 7,
    name: 'The Midway Mooring',
    hint: 'Willow moors at Lock 2; she need not reach the summit. Mind she does not block the stair for the others — and mind the reservoir: three barges drink deep.',
    locks: 3,
    startDepths: [1, 1, 1],
    reservoir: { capacity: 16, start: 16, refillPerTurn: 0 },
    barges: [
      { name: 'Rose', paint: 'rose', start: 0 },
      { name: 'Castle', paint: 'castle', start: 1 },
      { name: 'Willow', paint: 'willow', start: 0, dest: 2 },
    ],
    budget: 39, parTurns: 29,
  }),
  parseCanal({
    id: 8,
    name: 'The Four Stair',
    hint: 'Four locks, both barges below. Work them up one at a time — the chambers hold one barge each, and the reservoir will not forgive a flooded equalisation.',
    locks: 4,
    startDepths: [1, 0, 0, 0],
    reservoir: { capacity: 26, start: 26, refillPerTurn: 0 },
    barges: [
      { name: 'Rose', paint: 'rose', start: 0 },
      { name: 'Castle', paint: 'castle', start: 0 },
    ],
    budget: 40, parTurns: 30,
  }),
  parseCanal({
    id: 9,
    name: 'The Brimming Stair',
    hint: 'The chambers stand brimming. Drain before you fill, or the water will overtop the gates — and every unit you drain away is a unit the reservoir cannot give back.',
    locks: 4,
    startDepths: [3, 3, 3, 0],
    reservoir: { capacity: 21, start: 21, refillPerTurn: 0 },
    barges: [
      { name: 'Rose', paint: 'rose', start: 0 },
      { name: 'Castle', paint: 'castle', start: 0 },
    ],
    budget: 43, parTurns: 33,
  }),
  parseCanal({
    id: 10,
    name: 'Three Abreast',
    hint: 'Three barges, already spread up the stair — and now the current runs. Every third turn it takes any unmoored barge downstream through an open gate. Moor her, or shut the gate behind her.',
    locks: 3,
    startDepths: [1, 1, 1],
    reservoir: { capacity: 25, start: 25, refillPerTurn: 0 },
    current: { every: 3 },
    barges: [
      { name: 'Rose', paint: 'rose', start: 0 },
      { name: 'Castle', paint: 'castle', start: 1 },
      { name: 'Willow', paint: 'willow', start: 2 },
    ],
    budget: 45, parTurns: 35,
  }),
  parseCanal({
    id: 11,
    name: 'The Queue',
    hint: 'Three barges queue for three locks, the reservoir nearly dry by design, and the current every third turn. The top chamber fills last — plan the order of working, and never leave a barge unmoored above an open gate.',
    locks: 3,
    startDepths: [1, 1, 0],
    reservoir: { capacity: 25, start: 25, refillPerTurn: 0 },
    current: { every: 3 },
    barges: [
      { name: 'Rose', paint: 'rose', start: 0 },
      { name: 'Castle', paint: 'castle', start: 0 },
      { name: 'Willow', paint: 'willow', start: 1 },
    ],
    budget: 48, parTurns: 38,
  }),
  parseCanal({
    id: 12,
    name: 'The Summit Trial',
    hint: 'A dry stair and three barges below — and a reservoir that holds only just enough. Everything you know, keeper: waste nothing, leave no paddle open.',
    locks: 3,
    startDepths: [0, 0, 0],
    reservoir: { capacity: 23, start: 23, refillPerTurn: 0 },
    barges: [
      { name: 'Rose', paint: 'rose', start: 0 },
      { name: 'Castle', paint: 'castle', start: 0 },
      { name: 'Willow', paint: 'willow', start: 0 },
    ],
    budget: 50, parTurns: 40,
  }),
];

export function canalById(id) {
  return CANALS.find((c) => c.id === id) || null;
}

// ---------------------------------------------------------------- levels
export function bedOf(canal, chamber) {
  return chamber; // chamber i sits on bed i — the stair rises one unit per lock
}

export function levelOf(canal, run, chamber) {
  return bedOf(canal, chamber) + run.depths[chamber];
}

export function isPound(canal, chamber) {
  return chamber === 0 || chamber === canal.summit;
}

// A barge floats in the pounds always, in a lock chamber at depth >= 1.
export function bargeFloats(canal, run, barge) {
  if (isPound(canal, barge.chamber)) return true;
  return run.depths[barge.chamber] >= FLOAT_DEPTH;
}

export function bargeDelivered(canal, barge) {
  return barge.chamber === barge.dest;
}

export function bargesDelivered(run) {
  return run.barges.filter((b) => bargeDelivered(run.canal, b)).length;
}

// Lock chambers hold one barge each; the pounds are wide water.
function bargeAt(run, chamber) {
  if (isPound(run.canal, chamber)) return null;
  return run.barges.find((b) => b.chamber === chamber) || null;
}

// ---------------------------------------------------------------- runs
export function createRun(canal) {
  const depths = new Array(canal.locks + 2).fill(POUND_DEPTH);
  for (let i = 1; i <= canal.locks; i++) depths[i] = canal.startDepths[i - 1];
  const run = {
    canal,
    depths, // depths[0] and depths[summit] stay 1 (fixed pounds)
    sideDepth: canal.sidePound ? canal.sidePound.startDepth : 0,
    gates: new Array(canal.locks + 1).fill(false), // gates[i] between i and i+1
    paddles: new Array(canal.locks + 1).fill(false),
    sidePaddle: false,
    barges: canal.barges.map((b) => ({ ...b, chamber: b.start, moored: false })),
    reservoir: canal.reservoir ? canal.reservoir.start : null,
    turns: 0,
    time: 0,
    phase: 'playing', // 'playing' | 'won' | 'lost'
    failReason: null, // 'grounded' | 'flood' | 'turns'
    deniedReason: null, // named denials — see act()
    lastEvent: null, // { kind, flows, ... } for feel bundles
    score: 0,
    scoreParts: null,
  };
  refreshScore(run);
  return run;
}

export function startRun(canalId) {
  const canal = canalById(canalId);
  if (!canal) return null;
  return createRun(canal);
}

export function finishScore(run) {
  const delivered = bargesDelivered(run);
  if (run.phase === 'won') {
    const eff = Math.max(0, run.canal.budget - run.turns) * 50;
    run.scoreParts = { clear: 1000, barges: delivered * 500, efficiency: eff };
    run.score = 1000 + delivered * 500 + eff;
  } else {
    run.scoreParts = { barges: delivered * 500 };
    run.score = delivered * 500;
  }
  return run.score;
}

function refreshScore(run) {
  if (run.phase === 'won' || run.phase === 'lost') finishScore(run);
  else run.score = bargesDelivered(run) * 500;
}

// Clear ranks by turns vs solver par: S ≤ par+2, A ≤ par+8, B otherwise.
export function rankFor(run) {
  if (run.phase !== 'won') return null;
  if (run.turns <= run.canal.parTurns + 2) return 'S';
  if (run.turns <= run.canal.parTurns + 8) return 'A';
  return 'B';
}

// ---------------------------------------------------------------- equalisation
// One deterministic water step. Boundaries are processed low → high
// (then the side paddle), each moving at most one unit downhill
// across an open paddle or an open gate, using levels as updated by
// earlier boundaries this step. Returns { flows, flood, reservoirDry }.
function equalise(run) {
  const canal = run.canal;
  const flows = [];
  let flood = false;
  let reservoirDry = false;

  const tryFlow = (from, to) => {
    // from/to are chamber indices; water moves from the higher level.
    const lf = levelOf(canal, run, from);
    const lt = levelOf(canal, run, to);
    if (lf === lt) return;
    const src = lf > lt ? from : to;
    const dst = lf > lt ? to : from;
    const srcIsPound = isPound(canal, src);
    const dstIsPound = isPound(canal, dst);
    if (!srcIsPound && run.depths[src] <= 0) return; // nothing to give
    if (src === canal.summit && canal.reservoir) {
      if (run.reservoir <= 0) { reservoirDry = true; return; }
    }
    if (!dstIsPound && run.depths[dst] >= MAX_DEPTH) { flood = true; return; }
    if (!srcIsPound) run.depths[src] -= 1;
    else if (src === canal.summit && canal.reservoir) run.reservoir -= 1;
    if (!dstIsPound) run.depths[dst] += 1;
    flows.push({ from: src, to: dst });
  };

  for (let i = 0; i <= canal.locks; i++) {
    if (run.paddles[i] || run.gates[i]) tryFlow(i, i + 1);
    if (flood) break;
  }
  if (!flood && canal.sidePound && run.sidePaddle) {
    const c = canal.sidePound.chamber;
    const lc = levelOf(canal, run, c);
    const ls = bedOf(canal, c) + run.sideDepth;
    if (lc !== ls) {
      if (ls > lc && run.sideDepth > 0 && run.depths[c] < MAX_DEPTH) {
        run.sideDepth -= 1;
        run.depths[c] += 1;
        flows.push({ from: 'side', to: c });
      } else if (lc > ls && run.depths[c] > 0 && run.sideDepth < MAX_DEPTH) {
        run.depths[c] -= 1;
        run.sideDepth += 1;
        flows.push({ from: c, to: 'side' });
      }
    }
  }
  // The side pound (leat) slowly refills the summit reservoir —
  // but only while its paddle stands open: the leat feeds the
  // reservoir through the open paddle, so refilling is a routing
  // choice, not free water. (M4: unconditional refill would make
  // the reservoir endless, since at most one summit unit can be
  // drawn per turn.)
  if (canal.reservoir && canal.sidePound && run.sidePaddle) {
    run.reservoir = Math.min(canal.reservoir.capacity, run.reservoir + canal.reservoir.refillPerTurn);
  }
  return { flows, flood, reservoirDry };
}

// The current (seeded system): every Nth turn, floating unmoored
// barges drift one chamber downstream through an open, level-matched
// gate. Deterministic barge order.
function applyCurrent(run) {
  const canal = run.canal;
  const drifts = [];
  if (!canal.current || canal.current.every <= 0) return drifts;
  if (run.turns % canal.current.every !== 0) return drifts;
  for (const b of run.barges) {
    if (b.moored || b.chamber === 0) continue;
    if (!bargeFloats(canal, run, b)) continue;
    const target = b.chamber - 1;
    const gate = target; // gate index between target and b.chamber
    if (!run.gates[gate]) continue;
    if (levelOf(canal, run, b.chamber) !== levelOf(canal, run, target)) continue;
    if (bargeAt(run, target)) continue;
    drifts.push({ barge: b.id, from: b.chamber, to: target });
    b.chamber = target;
  }
  return drifts;
}

// ---------------------------------------------------------------- actions
// One keeper action per turn. Successful actions cost 1 turn and are
// followed by one equalisation step (+ current, when live). Denied
// actions cost nothing, change nothing, and NAME the reason:
//   'levels'     gate opened against unequal levels
//   'gateclosed' barge moved toward a closed gate
//   'drifted'    levels no longer match at an open gate
//   'occupied'   destination lock chamber already holds a barge
//   'nobarge'    no such barge / barge cannot move that way
//   'badaction'  not a known action
//   'none'       run over
// Returns true when the action happened.
export function act(run, action) {
  run.deniedReason = null;
  run.lastEvent = null;
  if (run.phase !== 'playing') { run.deniedReason = 'none'; return false; }
  if (!action || typeof action.type !== 'string') { run.deniedReason = 'badaction'; return false; }
  const canal = run.canal;

  let event = { kind: action.type };

  switch (action.type) {
    case 'gate': {
      const i = action.i;
      if (!Number.isInteger(i) || i < 0 || i > canal.locks) { run.deniedReason = 'badaction'; return false; }
      if (!run.gates[i]) {
        if (levelOf(canal, run, i) !== levelOf(canal, run, i + 1)) {
          run.deniedReason = 'levels';
          return false;
        }
        run.gates[i] = true;
        event.opened = true;
      } else {
        run.gates[i] = false;
        event.opened = false;
      }
      event.i = i;
      break;
    }
    case 'paddle': {
      const i = action.i;
      if (!Number.isInteger(i) || i < 0 || i > canal.locks) { run.deniedReason = 'badaction'; return false; }
      run.paddles[i] = !run.paddles[i];
      event.i = i;
      event.opened = run.paddles[i];
      break;
    }
    case 'sidePaddle': {
      if (!canal.sidePound) { run.deniedReason = 'badaction'; return false; }
      run.sidePaddle = !run.sidePaddle;
      event.opened = run.sidePaddle;
      break;
    }
    case 'move': {
      const b = run.barges[action.barge];
      const dir = action.dir;
      if (!b || (dir !== 1 && dir !== -1)) { run.deniedReason = 'nobarge'; return false; }
      const target = b.chamber + dir;
      if (target < 0 || target > canal.summit) { run.deniedReason = 'nobarge'; return false; }
      const gate = Math.min(b.chamber, target);
      if (!run.gates[gate]) { run.deniedReason = 'gateclosed'; return false; }
      if (levelOf(canal, run, b.chamber) !== levelOf(canal, run, target)) {
        run.deniedReason = 'drifted';
        return false;
      }
      if (bargeAt(run, target)) { run.deniedReason = 'occupied'; return false; }
      event.barge = b.id;
      event.from = b.chamber;
      event.to = target;
      b.chamber = target;
      b.moored = false; // casting off to move unmoors the barge
      break;
    }
    case 'moor': {
      const b = run.barges[action.barge];
      if (!b) { run.deniedReason = 'nobarge'; return false; }
      b.moored = !b.moored;
      event.barge = b.id;
      event.moored = b.moored;
      break;
    }
    case 'wait': {
      break; // let the water settle
    }
    default:
      run.deniedReason = 'badaction';
      return false;
  }

  run.turns++;

  const eq = equalise(run);
  event.flows = eq.flows;
  event.reservoirDry = eq.reservoirDry;

  if (eq.flood) {
    run.phase = 'lost';
    run.failReason = 'flood';
    run.lastEvent = event;
    finishScore(run);
    return true;
  }

  event.drifts = applyCurrent(run);

  const grounded = run.barges.find((b) => !bargeFloats(canal, run, b));
  if (grounded) {
    run.phase = 'lost';
    run.failReason = 'grounded';
    event.grounded = grounded.id;
    run.lastEvent = event;
    finishScore(run);
    return true;
  }

  run.lastEvent = event;

  if (bargesDelivered(run) === run.barges.length) {
    run.phase = 'won';
    finishScore(run);
  } else if (run.turns >= canal.budget) {
    run.phase = 'lost';
    run.failReason = 'turns';
    finishScore(run);
  } else {
    refreshScore(run);
  }
  return true;
}

// Every action the keeper could tap from this state (solver + bots
// share this enumeration so they play through public inputs only).
export function allActions(canal) {
  const acts = [];
  for (let i = 0; i <= canal.locks; i++) acts.push({ type: 'gate', i });
  for (let i = 0; i <= canal.locks; i++) acts.push({ type: 'paddle', i });
  if (canal.sidePound) acts.push({ type: 'sidePaddle' });
  for (const b of canal.barges) {
    acts.push({ type: 'move', barge: b.id, dir: 1 });
    acts.push({ type: 'move', barge: b.id, dir: -1 });
    acts.push({ type: 'moor', barge: b.id });
  }
  acts.push({ type: 'wait' });
  return acts;
}

export function cloneRun(run) {
  return {
    canal: run.canal,
    depths: [...run.depths],
    sideDepth: run.sideDepth,
    gates: [...run.gates],
    paddles: [...run.paddles],
    sidePaddle: run.sidePaddle,
    barges: run.barges.map((b) => ({ ...b })),
    reservoir: run.reservoir,
    turns: run.turns,
    time: run.time,
    phase: run.phase,
    failReason: run.failReason,
    deniedReason: run.deniedReason,
    lastEvent: run.lastEvent,
    score: run.score,
    scoreParts: run.scoreParts,
  };
}

// ---------------------------------------------------------------- solver
// Exact minimum-turn solver: A* over (lock depths, side depth, gate
// mask, paddle mask, side paddle, barge chambers, moored mask,
// reservoir units, current phase) with every successful action
// costing 1 turn (denied actions are no-ops and never solver moves).
// Certifies each canal's par under the FULL rules — the solver
// replays candidate actions through the same act() the player uses,
// on cloned runs, so it can never drift from the shipped sim.
// The heuristic (sum of barge chamber-distances to their
// destinations) never overestimates: one turn moves at most one
// barge by one chamber, so the first goal popped is optimal.
// Returns { turns, path } or null if unsolvable within the budget.

function stateKey(run) {
  const canal = run.canal;
  let key = '';
  for (let i = 1; i <= canal.locks; i++) key += run.depths[i];
  key += '|' + run.sideDepth + '|';
  for (const g of run.gates) key += g ? '1' : '0';
  key += '|';
  for (const p of run.paddles) key += p ? '1' : '0';
  key += run.sidePaddle ? '1' : '0';
  key += '|';
  // Barges with the same destination are interchangeable in the sim
  // (moves/mooring/current act on chamber + moored only), so the key
  // sorts barge descriptors: states that differ only by which named
  // barge sits where merge into one search state. Parent actions
  // stay concrete, so replayed paths remain valid public inputs.
  const descs = run.barges.map((b) => b.dest + ':' + b.chamber + (b.moored ? 'm' : '.'));
  descs.sort();
  key += descs.join(',');
  key += '|' + (run.reservoir === null ? '-' : run.reservoir);
  if (canal.current && canal.current.every > 0) key += '|' + (run.turns % canal.current.every);
  return key;
}

// Dominance key: the stateKey minus the reservoir units — the
// configuration + current phase. From the same configuration and
// phase, a state with no more turns spent and at least as much
// reservoir dominates one with more turns and less reservoir: any
// continuation from the dominated state can be replayed from the
// dominator (closing a paddle first if the extra water would flood,
// at most one extra turn) in no more turns. Keeping only the
// non-dominated (turns, reservoir) pairs per dominance key
// collapses the reservoir dimension: without this, a capacity-99
// reservoir multiplies the state space ~100x and the solver OOMs
// on 4-lock canals (M4 tuning: C6 unsolved after 63s / 2M states).
function dominanceKey(run) {
  const canal = run.canal;
  let key = '';
  for (let i = 1; i <= canal.locks; i++) key += run.depths[i];
  key += '|' + run.sideDepth + '|';
  for (const g of run.gates) key += g ? '1' : '0';
  key += '|';
  for (const p of run.paddles) key += p ? '1' : '0';
  key += run.sidePaddle ? '1' : '0';
  key += '|';
  const descs = run.barges.map((b) => b.dest + ':' + b.chamber + (b.moored ? 'm' : '.'));
  descs.sort();
  key += descs.join(',');
  if (canal.current && canal.current.every > 0) key += '|' + (run.turns % canal.current.every);
  return key;
}

function heuristic(run) {
  // Admissible: one turn moves at most one barge by one chamber,
  // and a gate-open turn is never a move turn — so remaining turns
  // >= (barge chamber-distances) + (closed gates some barge must
  // still cross, each needing at least one opening turn).
  let h = 0;
  const needGate = new Set();
  for (const b of run.barges) {
    h += Math.abs(b.dest - b.chamber);
    const lo = Math.min(b.chamber, b.dest);
    const hi = Math.max(b.chamber, b.dest);
    for (let g = lo; g < hi; g++) needGate.add(g);
  }
  for (const g of needGate) if (!run.gates[g]) h += 1;
  return h;
}

// Would a wait this turn change anything? (Water moving, or a
// current drift due.) A wait that changes nothing only burns the
// budget, so the solver never generates it.
function waitWouldChange(run) {
  const canal = run.canal;
  for (let i = 0; i <= canal.locks; i++) {
    if ((run.paddles[i] || run.gates[i]) && levelOf(canal, run, i) !== levelOf(canal, run, i + 1)) return true;
  }
  if (canal.sidePound && run.sidePaddle) {
    const c = canal.sidePound.chamber;
    if (levelOf(canal, run, c) !== bedOf(canal, c) + run.sideDepth) return true;
  }
  if (canal.current && canal.current.every > 0 && (run.turns + 1) % canal.current.every === 0) return true;
  return false;
}

function solveFromState(startRun, maxTurns, opts = {}) {
  const maxStates = opts.maxStates || 2000000;
  const canal = startRun.canal;
  const actions = allActions(canal).filter((a) => {
    if (opts.noMoor && a.type === 'moor') return false;
    if (opts.noWait && a.type === 'wait') return false;
    // Mooring only matters under a live current; without one it is
    // a state-space multiplier with no effect on the outcome.
    if (!canal.current && a.type === 'moor') return false;
    return true;
  });
  const start = cloneRun(startRun);
  start.turns = startRun.turns;
  if (bargesDelivered(start) === start.barges.length) return { turns: 0, path: [] };

  const parent = new Map(); // key -> { prevKey, action }
  const gScore = new Map(); // key -> best turns known
  const reconstruct = (key) => {
    const path = [];
    let k = key;
    while (parent.has(k)) {
      const rec = parent.get(k);
      path.unshift(rec.action);
      k = rec.prevKey;
    }
    return path;
  };

  // Binary heap ordered by f = g + h (ties: deeper g first).
  const heap = [];
  const heapPush = (node) => {
    heap.push(node);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p].f < heap[i].f || (heap[p].f === heap[i].f && heap[p].g >= heap[i].g)) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const heapPop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < heap.length && (heap[l].f < heap[m].f || (heap[l].f === heap[m].f && heap[l].g > heap[m].g))) m = l;
        if (r < heap.length && (heap[r].f < heap[m].f || (heap[r].f === heap[m].f && heap[r].g > heap[m].g))) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };

  const startKey = stateKey(start);
  gScore.set(startKey, 0);
  heapPush({ run: start, key: startKey, g: 0, f: heuristic(start) });
  let capped = false;

  // Reservoir dominance frontier: dominanceKey -> non-dominated
  // [{ g, res }] pairs. A state with reservoir null never enters.
  const dominance = new Map();
  const dominated = (run, g) => {
    if (run.reservoir === null) return false;
    const pairs = dominance.get(dominanceKey(run));
    if (!pairs) return false;
    return pairs.some((p) => p.g <= g && p.res >= run.reservoir);
  };
  const recordDominance = (run, g) => {
    if (run.reservoir === null) return;
    const dk = dominanceKey(run);
    const pairs = dominance.get(dk) || [];
    const kept = pairs.filter((p) => !(g <= p.g && run.reservoir >= p.res));
    kept.push({ g, res: run.reservoir });
    dominance.set(dk, kept);
  };
  recordDominance(start, 0);

  while (heap.length > 0 && !capped) {
    const node = heapPop();
    if (gScore.get(node.key) < node.g) continue; // stale heap entry
    if (node.run.phase === 'won') {
      return { turns: node.g, path: reconstruct(node.key) };
    }
    if (node.g >= maxTurns) continue;
    for (const a of actions) {
      if (a.type === 'wait' && !waitWouldChange(node.run)) continue;
      const child = cloneRun(node.run);
      child.turns = node.run.turns; // act() increments from the parent's count
      if (!act(child, a)) continue; // denied: not a solver move
      if (child.phase === 'lost') continue;
      const key = stateKey(child);
      const g = node.g + 1;
      if (gScore.has(key) && gScore.get(key) <= g) continue;
      if (dominated(child, g)) continue;
      if (gScore.size >= maxStates) { capped = true; break; }
      gScore.set(key, g);
      recordDominance(child, g);
      parent.set(key, { prevKey: node.key, action: a });
      heapPush({ run: child, key, g, f: g + heuristic(child) });
    }
  }
  return null;
}

export function solve(canal, opts = {}) {
  return solveFromState(createRun(canal), canal.budget, opts);
}

export function solveFrom(run) {
  if (run.phase !== 'playing') return null;
  return solveFromState(run, run.canal.budget - run.turns);
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
