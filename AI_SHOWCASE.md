# AI workflow: building Call the Clutch with WebStorm and Junie

I designed Call the Clutch and built it with Junie in WebStorm: I set the direction, approved each plan, tested each build and rejected what didn't work, and Junie wrote the code. This page explains how that worked, what I decided, what the tools did, and where things went wrong. I think the useful part of the story is the loop: describe, review the plan, test, play, reject, repeat.

## Tools

- **WebStorm** for the project, the terminal (`npm install`, `npm start`, `npm test`), version control and committing.
- **Junie**, inside WebStorm, with a JetBrains AI Ultimate workspace, for planning and writing the code. Junie shows up as a contributor on the GitHub repository, and its plans are saved in `.junie/plans/`.

## How I worked

1. **Describe the goal in plain words.** I wrote what the game should feel like, not how to code it.
2. **Read Junie's plan before it ran.** Junie shows a short plan first. I checked it against the rules of the game and the competition, and sent back changes before approving. Junie also asked me questions mid-task, for example *"Where should the active booth round be managed?"* and *"Should I change the game rules to allow either win condition?"*, and I chose the answer.
3. **Test every build.** Junie's tests ran in WebStorm's terminal. A second set of checks played the game in a real browser at desktop and phone sizes.
4. **Play it myself and reject what was bad.** Most of the quality came from this step.
5. **Commit each working version** in WebStorm, so any change can be rolled back.

## What I decided

The tools wrote the code. These decisions were mine:

- **The game had to be understood in 10 seconds.** My first builds were not. I said so plainly, for example: *"I ran the game and I don't understand it"* and *"I chose a move and I don't know why I picked it."* That feedback drove the biggest change in the project.
- **Making it feel less cheap.** After the first version I said the game felt basic, and asked for robot characters with hands, legs, a head and a gun, in an original style.
- **Making it unpredictable and harder** at each level, with a timer and a faster heartbeat sound as time runs out.
- **Rules and hints before play.** The player reads the rules, then presses Play.
- **A crowd mode,** where an audience votes from their phones.
- **Data safety.** The hackathon data licence forbids publishing the data. I kept match files outside the project, ran a local script that saves only aggregate totals, and told Junie never to open the data.

## The big change: from guessing to counters

The first game showed a replay of a real situation and asked the player to guess what happens. I didn't understand it, and a booth visitor wouldn't either.

I asked for something a stranger could grasp without knowing any shooter game. The redesign gave every enemy a visible plan and gave the player three moves, each of which beats one plan, ties one and loses to one. It is on screen as a small table before the player starts. The first practice turn has no timer, so nobody loses a round while reading.

Real pro statistics are still in the game, as a line that tells the player how often professionals win a similar situation.

## Prompts that worked

Specific, bounded prompts gave the best results. Two examples:

> Display wording only, no engine or scoring changes. In the "Pros win this situation" line, when the situation has 1 enemy, say "In 1v1 situations, one side always wins, so pros win about half." For 2 or 3 enemies, keep the percentage from stats.json. Update any tests that check this line.

> Approved. Keep it display-only: if you need to move robots on narrow screens, move only where they are drawn and leave all game state, rules and timing unchanged. Keep the tests focused. If you run out of steps, finish Step 1 first and tell me.

The second example matters. Without "display-only", a layout fix can quietly change game rules.

## Where it went wrong, and how it was fixed

| Problem | How it was found | Fix |
|---|---|---|
| After the tutorial, the move buttons stayed locked and the timer ran out, so a move was chosen for the player | A browser playthrough, not the unit tests | Junie fixed it and the test was kept |
| The booth QR code was cut off at 1366x768 | A screenshot at that size | Layout adjusted |
| A lost round still showed a "Win bonus" | Playing a round and losing | Losing now pays a small consolation amount only |
| Enemy plan labels overlapped, or were missing on phones | Screenshots at phone and desktop sizes | Labels moved clear of robots and numbers |
| The pros' percentage for 1v1 was exactly 50% | Reading the generated statistics | The game now explains that 1v1 is always even |
| The game was too easy: every plan was shown and the buttons said which move beat it, so a careful player always won | I played the whole game myself and found it had no suspense | Added wavering enemies that may change their plan, hid the hints from level 3, and made the later levels much harder |

Two lessons: automated tests passed while real problems remained, and a second pair of eyes, human or AI, found things Junie's own tests did not.

## Testing

The project has over 50 automated tests covering the game rules, the voting server and the statistics script. They run with `npm test`. Layout and feel were checked by playing in a browser and looking at screenshots, because tests cannot tell you whether a screen looks right.

I also had the finished project reviewed by an independent auditor. The review confirmed the game's core and listed what was missing from the submission.

## Screenshots


1. ![Junie plan in WebStorm](docs/Junie-Plan.png)
2. ![Junie question in WebStorm](docs/Junie-Question.png)
3. ![npm test in WebStorm Terminal](docs/npm-test.png)
4. ![Commit History](docs/Commit-History.png)
5. ![GitHub Contributors List](docs/Contributors.png).

## What I would do differently

I would write the three-move table on day one, and ask for the "10-second test" with a stranger before building any art. I lost the most time on a game that was clever but unclear.

Source code: https://github.com/katchy-blitz/call-the-clutch
Methodology: METHODOLOGY.md
