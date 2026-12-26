---
sessionId: session-261225-191350-icv9
---

# Requirements

### Scope
- Redesign Be the Clutch around the gold robot defeating 1–3 red enemies with exactly three moves countering three readable enemy plans; remove bombs, Noise and seconds-based round-time mechanics.
- Show Health and Turns left; turns have 12/10/8/7/6-second decisions by level, with Stand and shoot on timeout. Resolve each enemy as countered (0 damage), neutral (15 damage) or losing (30 damage), with all damage and difficulty tuning in one config object.
- Use seeded, partly patterned enemy plans; provide five levels, hidden plans from level 4 until each enemy acts, turn-based scoring and a level-1 untimed practice turn. Tune careful win rates toward 2/3 on level 1 and 1/4 on level 5.
- Preserve original robots/art, heartbeat, guessing mode, room-based booth voting, QR codes, Simulate crowd, and aggregate professional percentages. Stats match enemy count and turns remaining × 10 seconds, combine bomb states, and remain aggregate-only.
- Never inspect real match files during development; Render remains practice-only and phones/public routes must not access private rounds.

# Technical Design

### Approach
- Implement the shared seeded rules engine first, then update solo UI, server-authoritative booth rooms and phone voting; preserve the existing classic game and privacy boundaries.
- Plans are one of Charging at you, Waiting in cover or Sneaking round the side. The move counter matrix is: Stand and shoot beats Charging, loses to Sneaking, neutral to Waiting; Go round the side beats Waiting, loses to Charging, neutral to Sneaking; Duck and counter beats Sneaking, loses to Waiting, neutral to Charging.
- Show the plan above each living enemy, except hidden plans show `?` until that enemy has acted. Generate each enemy's next plan with a seeded pattern that is partly repeatable and partly unpredictable.
- Collapse professional stats across side and planted state, keying by enemy count and time bucket; convert turns to seconds at 10 seconds per turn, then use 0–14, 15–29, 30–59 and 60+ buckets. Count distinct situations per round and lone side, exclude incomplete cases, and output aggregate fields only.

### Files and contracts
- Update `clutch-engine.js`, `index.html`, `server.js`, `phone.html`, `make-stats.js`, `stats.json` and their existing tests.
- Keep `stats.json` aggregate-only and phone responses limited to room/game phase, deadline, legal choices and personal vote status. Preserve existing room tokens and isolation.

```mermaid
graph LR
  Rules[Shared rules] --> Solo[Browser solo]
  Rules --> Server[Booth server]
  Screen[Booth screen] --> Server
  Phone -->|move vote| Server
  Files[Local match files] -->|user runs generator| Stats[Aggregate stats]
  Stats --> Screen
  Stats --> Solo
```

### Validation
Use synthetic scenarios only. Check deterministic plans, move counter relationships, damage, difficulty, level progression, scoring and practice restoration; stats bucketing/privacy/streaming/10-case threshold; booth room isolation, vote timing, simulation and reconnects; existing guessing mode, reduced motion and practice-only Render behavior. Run `npm test` and `git diff --check`.

# Delivery Steps

### ✓ Step 1: Replace the shared clutch rules
The engine resolves readable three-plan combat with deterministic seeded behavior.

- Replace bomb/noise/time state with enemy plans, three moves, Health, Turns left and the requested 0/15/30 damage relationships.
- Keep tuning in one clear config and use fixed-seed simulations to approach the level 1 and level 5 careful-play targets.
- Add synthetic tests for plans, move legality, damage, hidden-plan reveal, progression, scoring and reproducibility.

### ✓ Step 2: Redesign solo play and onboarding
The intro, practice turn and arena teach the new rules quickly and clearly.

- Rewrite the intro with the goal, meters, turn flow, scoring and the counter/neutral/loses table; keep the untimed level 1 practice turn.
- Update controls, plan icons/words, Health and Turns left; enlarge robots/arena and add shot, hit, floating damage and reduced-motion-aware shake effects.
- Preserve the heartbeat, five levels, existing guessing mode and pros' percentage display; check desktop and phone layouts.

### ✓ Step 3: Adapt booth rooms and phones
Server-authoritative room voting uses the same three move choices and timed turns.

- Update server state, timeout choice and simulation to the new engine while retaining room isolation, QR codes and classic booth behavior.
- Match phone choices/status to the new plain wording without exposing plans or round data.
- Add booth regression coverage for voting, deadlines, practice, reconnects and simulation.

### ✓ Step 4: Re-key aggregate professional stats
Stats match enemy count and remaining-turn time buckets with bomb state combined.

- Update streaming aggregation and tests to collapse side and planted state, convert remaining turns to seconds at 10 seconds per turn, and preserve aggregate-only output.
- Update browser lookup and rare/unavailable messaging without reading real match files.

### ✓ Step 5: Verify the complete redesign
All tests and safety/layout checks cover the updated game while preserving existing modes.

- Update obsolete tests and add synthetic rules, onboarding, animation, booth, stats and regression coverage.
- Run targeted tests during work, then full `npm test` and `git diff --check`; check requested viewports/reduced motion if browser tooling is available.