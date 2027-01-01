# Methodology

Call the Clutch is a mini game for esports event booths. This document explains the problem it addresses, how it works, and how its numbers were made.

**Live demo:** https://call-the-clutch.onrender.com

**Source:** https://github.com/katchy-blitz/call-the-clutch

## The problem

At an esports event, most visitors watch. A booth that only shows a screen asks little of them. The moment fans remember from a VALORANT match is the clutch: one player left against several opponents. It is tense, and anyone can feel it without knowing the rules.

The aim was a game built on that moment that a stranger understands in about ten seconds, can play on a booth screen alone, and that a crowd can play together from their phones.

## Who it is for

- Fans and visitors at an esports booth, whether or not they have played VALORANT or any other shooter.
- Booth staff who need a game that runs from a browser, needs no installation, and resets between visitors.

## The game

You are the gold robot. One to three red enemy robots each show a plan above their head. You choose one of three moves each turn:

| Your move         | Beats                   | Is even against         | Loses to                |
| ----------------- | ----------------------- | ----------------------- | ----------------------- |
| Stand and shoot   | Charging at you         | Waiting in cover        | Sneaking round the side |
| Go round the side | Waiting in cover        | Sneaking round the side | Charging at you         |
| Duck and counter  | Sneaking round the side | Charging at you         | Waiting in cover        |

A plan your move beats is knocked out. An even match costs you 15 Health. A losing match costs you 30. Across the five levels there are 1, 2, 2, 3 and 3 enemies, 5, 4, 3, 3 and 2 turns, and 12, 10, 8, 7 and 6 seconds per decision.

Starting at level 2, some enemies are wavering: their plan label flickers and shows a “MAY CHANGE” marker. After the player chooses, each wavering enemy may switch to one of the other plans before the turn resolves, so the player has to judge that risk. The chance is 30% on level 2, 45% on level 3, 55% on level 4 and 65% on level 5. One enemy wavers on level 2; level 3 has one wavering enemy in 35% of rounds and two in 65%; level 4 has two in 50% and three in 50%; all three enemies waver on level 5. Levels 4 and 5 also hide some plans until that enemy has acted. From level 3, move buttons no longer show which plan they beat; the full counter table remains on the rules card.

Points come from a win bonus, remaining Health, remaining Turns and a streak bonus. A lost round pays only a small consolation amount, so winning is clearly worth more.

### Why three counters

A trio of moves where each beats one and loses to another can be read from a single table and needs no game knowledge. It also stays unpredictable: against several enemies, the best move depends on which plan matters most.

## Two ways to play

1. **Be the Clutch (solo).** One person at the screen reads the plans and picks the moves.
2. **Booth vs You (crowd).** The big screen shows a room code and a QR code. Visitors scan it, open a phone page, and vote on the move for each turn. When the timer ends, the server plays the winning move. This turns one player's game into a shared moment.

There is also a replay-guessing mode that shows a situation and asks which way the round went.

## How crowd voting works

- The server (Node.js) owns each booth room. A room has a six-character code and lives in server memory.
- The screen creates a room and shows its QR code. Phones open the phone page for that room.
- Each phone generates a random voter ID the first time it opens and keeps it in the browser. The server accepts one vote per voter ID per turn.
- The server decides when voting opens and closes. Votes that arrive after the deadline are rejected.
- At the deadline the server picks the move with the most votes, then plays it with the same game engine that powers solo play. If nobody votes, it plays Stand and shoot. A tie is broken by the engine's seeded random choice, so it is reproducible.
- Phones check the server about every 800 ms for the room state, so the phone and the screen stay in step.
- A host control lets booth staff play a practice move, simulate a crowd for demonstrations, or end the room.

Votes are anonymous and one per device, which suits a casual booth game. It does not claim to be a secure election. Simulated votes are produced by the host's Simulate crowd button and are separate from votes sent by phones.

## One engine for every mode

The rules live in one shared, deterministic engine (`clutch-engine.js`). Solo play, the server and the tests all use it. A seeded random generator makes rounds reproducible, so a result can be replayed and tested; wavering switches use that same generator. Difficulty comes from the number of enemies, the turn limit, the damage values, hidden plans, decision timers and the pattern of plans, never from changing the rules.

In a test simulation of 3,000 seeded rounds per level, a careful player who counters the most common visible plan each turn (with seeded tie-breaks and no guesses about hidden plans) wins 100.0%, 61.6%, 40.4%, 25.5% and 12.9% of rounds on levels 1 to 5. The test suite checks the rules and server (more than 50 tests).

## How the pro statistics were made

After each turn the game shows how often professional players won a comparable situation. The numbers come from the hackathon's GRID starter data for VALORANT, used under its hackathon-only licence.

1. A local script (`make-stats.js`) runs on the author's own computer. It reads the match event files in a folder outside the project, one at a time.
2. A situation is a moment when one side has exactly one player alive against one to three living opponents.
3. Each situation is filed by the number of enemies and by the time left in the round (0 to 14, 15 to 29, 30 to 59, or 60 and more seconds). The script records whether that lone player's team went on to win the round.
4. Only totals are saved, in `stats.json`: enemy count, time bucket, number of cases and number of wins. No match, team or player names, identifiers or positions are kept, and the match files are never copied into the project or the repository.

About 63,000 situations were counted. For two enemies the pros win about 16% of the time, and for three enemies about 4%. For one enemy the figure is 50% by construction, because both sides are counted in a one against one. The game says so in words instead of showing a misleading percentage.

The deployed game uses practice scenarios, not real match rounds, and the original data is not published anywhere.

## Responsible use of data and assets

- The match data is never committed or hosted. The repository ignores data files and the starter data folder.
- All robots and artwork are original, and the sound effects are generated in the browser. The game uses no Riot Games or Cloud9 names, logos or art, and is not affiliated with or endorsed by either.

## Running it at an event

- Deploy as a single web service (for example on Render) with `npm install` as the build command and `npm start` as the start command. Set `PUBLIC_BASE_URL` to the service address so the QR code points to it.
- Use one server instance, because rooms live in that server's memory. They are lost if the server restarts.
- For a reliable booth, run it on a laptop on local Wi-Fi as described in the README, and use the cloud demo as a backup.
- Free hosting can sleep after inactivity. Visit the page a minute before the event, or use a monitoring service to keep it awake.

## Built with JetBrains tools

The project was developed in WebStorm with Junie. The `.idea` and `.junie` folders are committed as evidence, and `AI_SHOWCASE.md` describes the workflow in detail: the plans Junie proposed, what was reviewed and corrected, and how the automated tests were used.

## Limits and next steps

- Rooms are not saved across a server restart.
- Voting is anonymous and one per device, not one per person.
- The pro statistics are a simple measure from a small data sample and do not account for the map, weapons or players involved.
- Next steps: save rooms to a database, add a leaderboard for each event, and let organisers tune difficulty.
