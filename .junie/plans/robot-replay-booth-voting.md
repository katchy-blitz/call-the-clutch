---
sessionId: session-261225-191350-icv9
---

# Requirements

### Scope
1. Replace the canvas pillars with original, rounded robot soldiers: a larger gold lone player and distinctive red enemies. Animate walking, aiming, laser fire, hits and a non-graphic sparks/fall/grey power-down; retain labels, depth order, reduced-motion support and laptop performance.
2. Add **Booth vs You** alongside the unchanged single-player experience. Each booth screen creates its own short-code room; its QR, countdown, votes, crowd percentages, replay and personal phone results are isolated to that room. Include a screen control to simulate crowd votes without phones.

Keep all artwork original. Render must use practice rounds only. Real match rounds may be loaded only when running locally, from a folder outside the project configured by an environment variable; never copy them into the repository or serve them publicly. Phones must never be able to request round data or private files. A browser identifier enforces one vote per room per round in normal use; clearing site data or using another browser can bypass it.

# Technical Design

### Approach
- Extend `index.html`’s existing `draw()`, depth-sorted units and `kills` timeline with lightweight canvas robot poses and effects. Preserve its single-player `round()`, `call()` and `verdict()` flow.
- Add an in-memory Node server that creates an independent room whenever a booth screen opens, with a short room code and isolated round, deadline, votes, split and results. No configured host credential is required; phone APIs are explicitly allowlisted and expose only room voting status and the caller's correctness, never round data or private files.
- Use practice rounds for every Render deployment. In local runs only, optionally load real rounds from an environment-configured directory outside the project; keep them server-side and never expose them through static paths or phone APIs. Update `make-rounds.js` so generated private data is written only to that external configured directory. Preserve standalone practice play.
- Display a room-specific QR code using a small QR library and a configured LAN/public base URL. Listen on `0.0.0.0` and `PORT` for local Wi-Fi and Render. In-memory rooms reset on restart and require a single server instance.
- `.gitignore` already excludes `real-rounds.js` and raw match inputs; retain these exclusions and ensure no generated private-round file is written into the project.

```mermaid
graph LR
  Screen -->|create room, control and display state| Server
  Server -->|room timing and split| Screen
  Phone -->|room vote| Server
  Server -->|room status and personal correctness| Phone
```

### Files
- `index.html`: robot rendering, mode selection and booth screen integration.
- `server.js`: room creation, screen and phone routes, local-only private-round loading, and in-memory room/vote state.
- `phone.html`: mobile voting and personal result interface.
- `package.json` and lockfile: server start command and QR dependency.
- `make-rounds.js`: write generated private rounds only to the external directory configured for local use.
- `.gitignore`: retain private-data exclusions; add dependency exclusions if needed.

# Testing

### Checks
- Exercise existing single-player scoring, labels, depth sorting, replay and reduced-motion behavior with practice rounds and, when available, local private rounds.
- Check independent room codes and state, timed voting, duplicate and late votes, zero-vote percentages, reconnects, split-before-replay, personal results and simulated crowd totals across separate browsers/screens.
- Verify Render uses practice data even if private-round configuration is present; local private rounds load only from outside the project, are not generated into the repository, and cannot be requested by phones or static paths. Smoke-test LAN access and Render-compatible configuration.

# Delivery Steps

### ✓ Step 1: Draw the new robot soldiers
The arena displays original robots in place of pillars without changing single-player gameplay.

- Replace the unit drawing in `index.html` with distinct gold and red canvas designs, retaining labels and depth sorting.
- Check silhouettes, readability and normal single-player screens.

### ✓ Step 2: Animate the replay robots
Replay events drive movement, combat and non-graphic power-down animations.

- Use the existing positions and `kills` timing for walking, aiming, muzzle flashes, bolts, hit reactions, sparks and falls.
- Check reduced motion, unknown attackers and rendering performance.

### ✓ Step 3: Add room-based booth round and voting state
A local Node server creates isolated rooms and manages timed rounds, accepting at most one vote per browser identifier per room and round.

- Add `server.js`, `package.json` and a lockfile; configure `PORT`, LAN/public URL and an environment variable for a local private-round folder outside the project.
- Make Render practice-only and local private-round loading server-side; remove the host credential and keep phone routes allowlisted with no round-data or private-file access.
- Check room isolation, deadlines, duplicate votes, zero votes, restart behavior, deployment data selection and route restrictions.

### ✓ Step 4: Connect the booth screen and phones
Visitors can scan, vote and see their result while the screen presents the split and replay.

- Add the booth mode, room QR display and **Simulate crowd** control to `index.html`, and create the mobile voting page `phone.html`.
- Synchronize each room's countdown, split, replay and personal correctness with server state; retain standalone single-player access.
- Exercise the complete flow with multiple screens and phones, with and without simulation, and verify LAN and Render-compatible operation.