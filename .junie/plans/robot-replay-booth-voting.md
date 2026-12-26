---
sessionId: session-261225-191350-icv9
---

# Requirements

- On phone-width screens, show every living enemy’s plan above its head during feedback and the next turn, fully inside the arena. Preserve hidden-plan `?` and the existing resolved-plan timing.
- With three enemies, keep plan labels clear of one another, damage numbers, name tags and robots. Shorten the sneaking label if needed.
- Reduce unused space at the bottom of the phone arena. Make display-only changes; do not alter rules, balance, scoring, timers or levels.

# Technical Design

- In `index.html`, replace the all-or-nothing `clutchArrangePlanBadges()` placement used by `drawClutchArena()` with an adaptive layout that reserves space above each living enemy. Reflow projected robot positions and badge rows for narrow canvases when necessary, without changing engine state; keep labels readable, associated with their robots and within canvas bounds. Preserve the existing resolved-plan snapshots, hidden plans, depth ordering and practice behavior for both solo and booth.
- Include actual projected bounds for active and fallen robots, identity tags and floating damage numbers in layout decisions. Give damage numbers a separate safe area when needed; keep shots and connectors aligned with display-only positions. Use the shorter “Sneaks round the side” on canvas if useful, without modifying engine rules or shared wording.
- Adjust the Be the Clutch phone projection and canvas allocation to use vertical space better while preserving feedback, controls and booth QR visibility. Do not change the guessing-mode rendering.

# Testing

- Extend `index.test.js` with synthetic engine-generated positions and animation frames for one to three enemies, including overlapping source positions, fallen robots, multiple damage numbers, hidden plans, practice and solo/booth phase transitions. Assert that every required label is drawn above its enemy, inside the canvas and clear of obstacles; test both feedback and the next turn.
- Check representative phone widths and heights, long feedback and booth QR, plus desktop regression. Use browser viewport checks if available; report any limitation rather than treating geometry assertions as a visual review.
- Keep existing test coverage, run the full `npm test` suite and `git diff --check`; do not read real match files.

# Delivery Steps

### ✓ Step 1: Make enemy plans reliably visible
Every living enemy has a readable, correctly associated plan label throughout feedback and the next turn.

- Update the shared `index.html` canvas layout to adapt robot and badge placement to available arena space instead of dropping the entire badge group.
- Account for robots, name tags and floating damage numbers; retain hidden-plan and resolved-plan behavior without changing game state.
- Add synthetic regression tests using real projected game positions and animation frames for solo and booth play.

### ✓ Step 2: Fit the phone arena and verify displays
The phone arena uses more of its available space while its labels, feedback and booth controls remain visible.

- Adjust the phone-only Be the Clutch projection and layout; preserve desktop and guessing-mode rendering.
- Test representative phone sizes, desktop, long feedback and QR controls; perform browser checks if available.
- Run all existing and updated tests and `git diff --check`, reporting any visual-check limitation.