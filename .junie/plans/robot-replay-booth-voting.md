---
sessionId: session-261225-191350-icv9
---

# Requirements

### Scope
- Add **Be the Clutch** alongside the existing guessing game and Booth vs You. Five increasingly difficult levels each contain 3–4 roughly six-second decisions, animated using the existing robots; level 4 onward hides some enemies. Show Time left, Health and Noise, and score the result, remaining health and time, and streak.
- Tune one clearly named difficulty config so a careful player wins about two-thirds of level 1 rounds and one-quarter of level 5 rounds.
- Peek is risky and noisy; Hold is quiet but costs time; Sprint saves time but makes noise; the once-per-round Decoy draws one enemy away. Offer Plant or Defuse at the bomb. Enemies respond to noise and repeated moves; seeded randomness makes outcomes varied and reproducible. In the new booth variant, phones vote each moment and the most-voted legal move plays.
- Update the rules and hints screen with all five moves, the Time, Health and Noise meters, and two or three strategic hints. Show a short dismissible quiet-versus-loud-moves tip in the first moment of the first round.
- Make Be the Clutch the highlighted main start-screen choice, with the guessing game and Booth vs You as clearly labelled alternatives.
- Show the matching aggregate professional win rate after each round, or “rare situation” below 10 cases. Keep existing guessing and booth experiences, room isolation, QR codes and simulated crowds working.
- Use only original artwork and practice scenarios on Render. Never inspect real match files during development; the user runs the generator locally. Match files and private rounds remain outside the repository and unavailable to phones or public routes. Commit only aggregate `stats.json`, initially empty until the user generates real totals.

# Technical Design

### Approach
- Share one deterministic rules engine between browser solo play and server-authoritative booth play; seed each round separately, keep booth seeds server-side during play, and derive animation events from resolved moves rather than the fixed `answer` and `kills` of a practice replay. Use practice scenarios as starting situations, not predetermined outcomes. Reuse `index.html`'s `drawRobot()`, depth ordering, timer and heartbeat, and preserve existing guessing functions.
- Give booth rooms an explicit game type. Extend `server.js`'s existing screen-token, per-room deadline and vote state for moment votes; `phone.html` receives only legal move choices and voting status, never scene or match data. Identify each vote by round and moment, reject duplicate, stale and late submissions, reset votes each moment, and adapt Simulate crowd to legal choices. Resolve ties with the seeded engine; default to Hold if nobody votes or a solo player times out. Existing win/lose rooms retain their current contract.
- `make-stats.js` streams one external `.jsonl.zst` file at a time with Node's streaming Zstandard decompressor and line reader, following `make-rounds.js` event conventions while retaining only current-round state and aggregate counters. Count each distinct situation at most once per round and lone side; exclude incomplete cases. Bucket remaining time as 0–14, 15–29, 30–59 and 60+ seconds. Write only side, enemy count, planted state, time bucket, case count and wins to `stats.json`; never output names, IDs, positions or event records. Require Node 22.15+ for this script and reject an input folder resolving inside the project.
- Match statistics to the initial situation of each interactive round. Serve `stats.json` through the static allowlist; an empty or missing bucket is rare, and a failed fetch displays statistics unavailable. Standalone `file:` play remains usable even where the browser blocks local JSON fetches. Leave production private-round safeguards unchanged.

### Files and contracts
- Add `clutch-engine.js`: shared browser/Node rules, seeded state transitions and animation events, with difficulty values in one clearly named config object; add focused synthetic tests.
- Update `index.html`: mode selection, solo moments, robot animation, meters, results and booth screen integration.
- Update `server.js`, `phone.html` and `server.test.js`: room game type, moment polling/voting, simulation and isolation tests; allowlist the shared engine and aggregate statistics.
- Add `make-stats.js`, `stats.json` and synthetic generator tests; update `package.json` with a generator command and document its Node requirement. Commit the initial empty aggregate file; the user can populate and recommit it after running the script locally.
- Aggregate shape: `{version: 1, situations: [{side, enemies, planted, timeBucket, cases, wins}]}`. Phone move submissions include `{voterId, roundNumber, momentNumber, choice}`; phone responses expose only mode, phase, deadline, available choices and personal vote status.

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
Use synthetic event streams only. Check deterministic moves, repetition and noise reactions, level progression, score and reduced motion; statistics bucketing, privacy, streaming and the 10-case threshold; and booth room isolation, moment voting, ties, zero/late/duplicate votes, simulation and reconnects. Regression-check both existing modes and Render's practice-only behavior.

# Delivery Steps

### ✓ Step 1: Build the shared clutch rules
The new rules resolve seeded decisions and emit moment animation events.

- Add `clutch-engine.js` with level setup, legal moves, meters, enemy reactions, one-use decoys and round scoring.
- Keep tunable difficulty values together in a clearly named config object; use fixed-seed synthetic trials of a careful strategy to target about 2/3 wins at level 1 and 1/4 at level 5.
- Use practice starting situations and test seeded reproducibility, move legality, difficulty and scoring with synthetic scenarios.

### ✓ Step 2: Add solo Be the Clutch play
Players can choose the new mode and play five animated decision rounds.

- Extend `index.html` with mode selection, six-second decisions, heartbeat, meters, progressive difficulty and final scores.
- Update the rules and hints screen with the five moves, three meters and two or three hints; add a dismissible quiet-versus-loud tip on the first moment of the first round.
- Highlight Be the Clutch as the main start-screen choice and clearly label the guessing and Booth vs You alternatives.
- Animate resolved moments with existing robot rendering and check the existing guessing mode still works.

### ✓ Step 3: Generate and display aggregate statistics
Each interactive round can show the appropriate aggregate win rate or rare-situation message.

- Add streaming `make-stats.js`, an initially empty tracked `stats.json`, and the generator command; read only from the user's external directory when they run it.
- Match the initial situation in `index.html`, handle unavailable data, and test aggregation and privacy using synthetic files only.

### ✓ Step 4: Add moment voting to booth rooms
Each interactive booth room independently resolves the crowd's choice at every moment.

- Extend `server.js` with server-authoritative shared rules, moment deadlines, legal move voting, seeded tie resolution and simulated voters.
- Keep existing win/lose rooms and phone data boundaries intact; test isolation, deadlines, repeated and stale votes, ties and empty votes.

### ✓ Step 5: Connect booth screens and phones
Visitors can vote on moves from phones while the screen animates the selected move.

- Extend `index.html` and `phone.html` for interactive rooms, QR access, moment status, simulated crowds and round results.
- Exercise both booth variants and solo play, including reconnects, reduced motion, unavailable stats and Render practice-only behavior.

### ✓ Step 6: Clarify Be the Clutch decisions
Players get an immediate goal, meaningful choices, useful feedback and a skippable first-time tutorial.

- Add level-based decision timing, legal choice cleanup and early-level move suggestions to the shared rules.
- Explain the goal and resolved outcome in the solo and booth screens; pause first-time onboarding and synchronize booth timing.
- Fix enemy wording and arena layout, then test solo and booth behavior.

### ✓ Step 7: Resume play immediately after the tutorial
Solo and booth players can make a move as soon as the tour is dismissed.

- Re-enable solo move buttons and restart the full decision timer after Skip or Got it.
- Start booth voting with a fresh full decision window after tour completion.
- Add regression coverage proving a player can move immediately after the tour; run tests.

### ✓ Step 8: Fit the booth host display
The QR code, room code, timer and vote counts fit at 1366x768 and 1280x720.

- Rework the booth host layout without obscuring essential controls or requiring scrolling at the requested sizes.
- Run tests and check the layout at both viewport sizes where browser tooling is available.

### ✓ Step 9: Fix level-end visibility and moment counts
The complete score line remains visible and the moment counter never exceeds its total.

- Resolve the arena overlap on the level-end screen.
- Clamp displayed moment progress to the configured total and run tests.

### ✓ Step 10: Make suggested moves evidence-based
“Good choice” appears only when the engine supports that move as the best expected option.

- Compare legal choices using synthetic engine outcomes and avoid suggestions when evidence is tied or uncertain.
- Test suggestions, including situations where an enemy can shoot, and run tests.

### ✓ Step 11: Explain health loss
Move feedback identifies the actual source and reason for health lost.

- Derive the explanation from resolved enemy-fire events and describe the player's exposure plainly.
- Test damage and no-damage feedback; run tests.

### ✓ Step 12: Rebalance win and loss scores
Strong play still earns meaningful points in a loss, while wins remain rewarded.

- Adjust scoring in the centralized engine configuration and validate representative win/loss outcomes synthetically.
- Run tests.

### ✓ Step 13: Improve the phone arena layout
The arena is larger on phone screens and the Sound control cannot cover a robot.

- Reposition the Sound button and adjust the mobile arena viewport.
- Run tests and check the mobile layout where browser tooling is available.

### ✓ Step 14: Explain the game before level 1
New players see a plain-language introduction before any game timer starts.

- Add the one-time intro with a single Start button and a start-screen “How to play” link; accurately explain that winning requires finishing the bomb job and clearing the enemies.
- Store completion per browser and only begin level 1 after Start.

### ✓ Step 15: Add an untimed practice moment
The first decision is safe to try and excluded from scoring.

- Add level 1 moment 1 practice to solo and booth play, with “Try any move. Nothing is lost.”
- Restore all engine state after the demonstration and start the scored first moment with a full deadline.

### ✓ Step 16: Clarify bomb actions and move tradeoffs
Move names and descriptions explain their numerical costs and gains consistently.

- Rename Plant and Defuse in all screens, phone choices and feedback.
- Derive numerical move descriptions from shared engine values.

### ✓ Step 17: Shorten the tutorial tour
The existing tour has two concise steps after the intro covers the basics.

- Keep the meter and move guidance, reducing the tour to two steps.

### ✓ Step 18: Verify onboarding and practice
Automated checks cover solo and booth entry, safe practice, labels and descriptions.

- Add synthetic intro, practice, timer, booth authorization and score regression coverage.
- Run targeted and full tests plus `git diff --check`.