---
sessionId: session-261225-191350-icv9
---

# Requirements

- Set the loss award to 25, labelled “Consolation points”. On a loss at zero Health, award and show no Health or Turns points; on a loss with Health remaining, retain those earned components. Totals must match the displayed components.
- Keep plan labels readable and separated from each other, enemy name tags and defeated robots, including at round end.
- Show the complete turn-feedback sentence, including practice feedback, at 1366×768 and phone widths.
- Preserve combat rules, damage, timers, level difficulty, win scoring, booth voting and other modes. The specified loss scoring adjustment is the only balance change.

# Technical Design

- `clutch-engine.js`: update `CLUTCH_DIFFICULTY_CONFIG.scoring.loss` and `scoreRound()` so a zero-Health loss contributes zero Health and Turns points to both the breakdown and total. Wins and surviving-loss components stay unchanged. The shared function serves solo and server-scored booth rounds.
- `index.html`: update `clutchScoreBreakdown()` for both solo and booth results. Rework `drawClutchArena()` and `drawPlanBadge()` to lay out all badges as a group in reserved space, with connectors as needed; account for projected robot and identity-label bounds, including fallen robots. Keep badge font size stable between active play and round-over screens and retain the resolved-plan timing and depth-sorted robots.
- Adjust the `#top` and clutch animation layout for solo and booth feedback, including practice, so long text wraps fully without obscuring the arena or booth controls. Resize the canvas when its allocated space changes.
- Preserve rooms, QR codes, vote timing, practice restoration and the existing guessing game; never inspect real match files.

# Testing

- Update `clutch-engine.test.js` and `index.test.js` with synthetic wins, surviving losses and zero-Health losses, checking component totals and labels.
- Test two and three enemies, mixed active/defeated states, resolved and hidden plans, and round-over badges with non-overlapping layout bounds and consistent font sizes.
- Check long solo, booth and practice feedback at 1366×768 and representative phone widths, including QR and controls. Use real browser viewport checks if available; otherwise report that limitation rather than treating CSS assertions as visual proof.
- Run the full `npm test` suite, including the existing 42 tests, and `git diff --check`.

# Delivery Steps

### ✓ Step 1: Adjust the loss score and breakdown
Losses award the requested consolation points with accurate displayed totals.

- Update loss scoring in `clutch-engine.js`, preserving win scoring and surviving-loss Health and Turns points.
- Label the loss component in `index.html` and omit zero components for solo and booth results.
- Update synthetic score and display tests, including a zero-Health loss with turns remaining.

### ✓ Step 2: Separate enemy plan labels from arena content
Enemy plans remain readable and distinct throughout play and round end.

- Rework grouped badge placement in `index.html` around robot, name-tag and fallen-robot bounds, retaining stable label sizing and plan-to-enemy association.
- Preserve resolved-plan visibility and robot depth order across solo and booth phases.
- Add layout regression tests for two or three enemies, defeated robots and round-over states.

### ✓ Step 3: Fit turn feedback on desktop and phones
Long move feedback is fully visible during solo and booth animations, including practice.

- Adjust the animation header and arena allocation without hiding booth QR codes or controls.
- Add feedback and responsive-layout regressions; check desktop and phone viewports in a browser if available.
- Run the complete test suite and `git diff --check`, reporting any unavailable visual verification.