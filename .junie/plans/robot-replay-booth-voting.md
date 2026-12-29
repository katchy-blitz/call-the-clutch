---
sessionId: session-261225-191350-icv9
---

# Requirements

- Add a final Be the Clutch results panel titled “You vs the pros” in solo play and “The crowd vs the pros” in booth play. For each enemy count faced, show rounds won out of rounds played; omit counts not faced.
- For two and three enemies, show the professional win rate calculated from the combined cases and wins across time buckets. For one enemy, show no professional percentage and say “1v1 is always even for pros”.
- Beneath the panel in both modes, show “Different game, so this is just for fun.”
- Display-only: preserve rules, scoring, timers, levels, existing per-round statistics and other game modes. Do not read match files.

# Technical Design

- In `index.html`, track completed, scored rounds by starting enemy count and win/loss. Reset the tally on each new solo run or booth room; deduplicate by level so repeated booth polls cannot double-count, and exclude practice. Use the existing solo `finishClutchRound()` and booth `pollBooth()` completion data; do not change the engine or server.
- Reuse `loadClutchStats()` and sum `cases` and `wins` from all `stats.json` rows for each enemy count. Calculate the rounded percentage from total wins divided by total cases, not by averaging percentages. Show “Professional stats unavailable” for missing, invalid or zero-case data; the one-enemy message does not depend on the file.
- Add a shared comparison renderer to the last solo result and booth `done` result, selecting the mode-specific title and displaying the disclaimer beneath the panel. Retain the current per-round statistics and guard asynchronous updates against navigation, a new run or room, and stale screen elements. Make the panel readable at desktop and phone widths without obscuring controls or the booth QR code.

# Testing

- Extend `index.test.js` with synthetic solo and booth run results: wins and losses, omitted rows, practice exclusion, repeated polls, independent new runs and final-only rendering.
- Verify the exact solo and booth titles and disclaimer, weighted multi-bucket rates, the exact 1v1 message, missing/invalid/empty statistics and stale asynchronous responses. Retain existing per-round statistics tests.
- Run `npm test` and `git diff --check`; check desktop and phone layouts in a browser if available, otherwise report that limitation. Do not read match files.

# Delivery Steps

### ✓ Step 1: Record run results for the comparison
Solo and booth runs have an independent, display-only tally of completed rounds by enemy count.

- Add and reset the tally in `index.html` at solo launch and booth room creation.
- Record each scored round once from the existing result transitions; ignore practice and deduplicate repeated booth polls.
- Add focused synthetic tests for tallying, resets, practice and repeated polls.

### ✓ Step 2: Show the final comparison panel
Final solo and booth results show the player’s record alongside the appropriate professional comparison.

- Add shared weighted aggregation and rendering in `index.html`, with the mode-specific titles, disclaimer, specified 1v1 wording and unavailable-data fallback.
- Integrate the panel into final results only, preserving existing per-round statistics and guarding asynchronous updates.
- Test aggregation, all row types, stale updates and both final screens; run the full test suite and check layout where feasible.

### ✓ Step 3: Keep final comparison results fully visible
The completed solo and booth screens show the full comparison and completion message while keeping navigation and booth QR controls visible.

- Hide or shrink the arena and allow the result region to use available space or scroll at desktop and phone widths.
- Replace the final result's next-round message with “Run complete.” without changing non-final screens.
- Add layout and wording regressions; run tests and `git diff --check`.

### ✓ Step 4: Use phone height for final results
On phone-width screens, the final solo and booth comparison fits without scrolling inside the results area while the mode button remains visible.

- Let the final results area use available vertical space and preserve the booth QR and navigation controls.
- Add focused phone CSS cascade and final-screen control tests; run the requested validation.