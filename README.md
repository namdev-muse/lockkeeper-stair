# Lockkeeper's Stair

A 2D canal-lock water puzzle built with vanilla Canvas 2D. Work the gates and paddles, raise the water, and take every painted narrowboat up the stair to the summit basin before your turns run out. Reading the water is the skill — a gate opened against unequal levels will not move, and the keeper tells you why.

**Status: v0.1.0 — M1 core (3 canals, solver-certified pars, seeded depth systems), built locally; not yet deployed.**

![Lockkeeper's Stair menu — the demo keeper at work behind the panels](docs/screenshots/menu-1280x720.png)

![Canal gameplay — raising the water in the first lock](docs/screenshots/gameplay-1280x720.png)

3 hand-crafted canals with solver-certified pars in a strictly increasing difficulty curve (par 6 → 23), a live animated menu (a demo keeper works the first lock behind the panels), full feedback bundles for every event (gate creak / paddle ratchet / water rush / hull knock / denied thud that always names its reason / delivery bell / clear peal / fail / restart — gates and paddles read by state in one still frame), Web Audio SFX + generative canal music that lifts as barges are delivered, particles / trauma shake / hit-stop, per-canal best scores with S/A/B clear ranks, accessibility toggles, and bot-verified sim rules. **Depth systems are seeded at M1** (defined and unit-tested in the sim, locked in the UI until M4): the **reservoir economy** (the summit reservoir is finite; every unit drawn from the summit costs one, side pounds refill it slowly) and the **current schedule** (on named turns a downstream current pushes unmoored barges one chamber toward the lower pound; mooring is an action).

## How to play

- **Work the lock.** Each turn you tap ONE action: open/close a **gate**, raise/lower a **paddle** (sluice), move a **barge** one chamber, moor her, or **wait** and let the water settle. After your action the water equalises one step — one unit flows downhill across every open paddle and open gate. Tap the gates, paddle gear and barges on the canal itself, use the brass control bar, or use the keyboard. Discrete taps only, never holds.
- **Levels rule everything.** A gate opens only when the water on both sides is level. A barge crosses only through an open gate at matching levels. An open gate leaks water just like an open paddle — shut it before you fill.
- **Take every barge to the summit basin** before your **turns** run out. Denied actions cost nothing and always name the reason. Drain a chamber dry under a barge and she **grounds**; force water into a full chamber and it **overtops the gates** — either way the working fails. Restarting is instant and free.
- Score: 1000 for the clear + 500 per barge delivered + 50 per turn left over. Best score and rank (S within 2 turns of par · A within 8 · B any other clear) are saved per canal; clearing unlocks the next.
- **Side pounds** (from Canal 3) hold spare water beside a lock; their paddle tops the chamber up — or drains it — without touching the summit.

## Canals (3)

| # | Canal | Locks | Barges | Par turns | Budget | Identity |
|---|-------|-------|--------|-----------|--------|----------|
| 1 | First Lock | 1 | 1 | 6 | 16 | Teaching canal — open, bring her in, shut, fill, cross |
| 2 | The Two Stair | 2 | 1 | 9 | 19 | The upper chamber must meet the lower one half-full |
| 3 | Three Locks & the Side Pound | 3 | 2 | 23 | 33 | Two barges sequenced through three locks; a side pound tops up the middle chamber |

## Design rules

- **One verb: work the lock.** Discrete taps only, never holds — so tap-only playtest tooling can genuinely play it.
- **No oracle:** no solution preview, no "open this gate" hint, no next-move indicator. Feedback shows where things *are* (water levels, gate/paddle states, depth studs), never where to act.
- **Every denied action names its reason** (levels don't match / gate shut / levels drifted / chamber occupied) — never silence.
- Budgets sit at solver par + 10, so flailing floods a chamber, grounds a barge, or spends the budget before luck can deliver every barge (random-act bot: 0/50 per canal; greedy naive-keeper bot fails everywhere).

## Tech

- Vanilla Canvas 2D, no build step, static files.
- `physics.js` is a pure, deterministic simulation core (chamber levels, gate/paddle rules, equalisation, grounding/flood fails, exact A* solver over depths/gates/paddles/barges with an admissible heuristic, seeded reservoir + current rules — no DOM/Canvas, no randomness). `game.js` is the presentation layer (rendering, input, audio, feel, screen stack).
- Web Audio synth SFX + generative music that lifts as barges are delivered. Accessibility toggles: shake %, reduce flashing, text size, high contrast.

## Tests

```sh
npm test              # smoke + bot gates
npm run smoke         # sim rules (gates/paddles/equalisation/denials/
                      # grounded/flood/win/fail/score/rank, par
                      # certification, seeded reservoir + current rules)
npm run bot           # anti-slop gates: solver clears all 3 canals in
                      # exactly par turns; greedy / gates-only /
                      # paddles-only / spam / no-input bots fail
                      # everywhere; random-act bot 0/50 per canal
npm run render-check  # headless browser: menu over live demo, real
                      # button/canvas/key actions, denied named,
                      # solver route clears canal 1 at par, portrait,
                      # zero errors
npm run screenshots   # size sweep 1280x720 / 2560x1080 / 1080x2340
npm run serve         # local server on port 8956
```

## Playtest path (not in the player UI)

- `?canal=N` jumps straight into canal N; `?unlock=1` unlocks all canals.

## License

MIT — see [LICENSE](LICENSE).
