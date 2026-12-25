const test = require("node:test");
const assert = require("node:assert/strict");
const PRACTICE_ROUNDS = require("./practice-rounds");
const {
  CLUTCH_DIFFICULTY_CONFIG,
  createRound,
  getLegalMoves,
  resolveMove,
  chooseSeeded,
  scoreRound,
  lookupSituationStats
} = require("./clutch-engine");

function carefulRound(level,seed) {
  let state = createRound({level,seed,scenario:{planted:true,atBomb:true}});
  const events = [];
  while (!state.complete) {
    const active = state.enemies.filter(enemy => enemy.status === "active").length;
    let move;
    if (active >= 3 && state.decoyAvailable) move = "decoy";
    else if (active) move = "peek";
    else move = state.planted ? "defuse" : "plant";
    const result = resolveMove(state,move);
    state = result.state;
    events.push(...result.events);
  }
  return {state,events};
}

test("difficulty levels grow and tune the first and final level targets",t => {
  const levels = CLUTCH_DIFFICULTY_CONFIG.levels;
  assert.equal(levels.length,5);
  assert.equal(CLUTCH_DIFFICULTY_CONFIG.decisionSeconds,6);
  assert.ok(levels.every(level => level.moments >= 3 && level.moments <= 4));
  assert.ok(levels[4].enemies > levels[0].enemies);
  assert.ok(levels.every((level,index) => index === 0 || (level.seconds < levels[index-1].seconds && level.enemies >= levels[index-1].enemies)));
  assert.equal(levels[3].hiddenEnemies > 0,true);
  assert.equal(levels[4].hiddenEnemies > 0,true);

  const trials = 3000;
  const wins = levels.map((_,index) => {
    let total = 0;
    for (let seed=1;seed<=trials;seed++) {
      if (carefulRound(index+1,seed).state.won) total++;
    }
    return total/trials;
  });
  t.diagnostic(`careful-strategy win rates: ${wins.map(rate => `${(rate*100).toFixed(1)}%`).join(", ")}`);
  assert.ok(wins[0] >= .58 && wins[0] <= .76, `level 1 careful win rate: ${wins[0]}`);
  assert.ok(wins[4] >= .17 && wins[4] <= .34, `level 5 careful win rate: ${wins[4]}`);
  assert.ok(wins.every((rate,index) => index === 0 || wins[index-1] >= rate), `careful win rates should decrease by level: ${wins.join(", ")}`);
});

test("practice scenarios provide positions but never predetermined outcomes",() => {
  const scenario = PRACTICE_ROUNDS[0];
  const state = createRound({level:1,seed:"practice-start",scenario});
  assert.equal(state.planted,scenario.planted);
  assert.equal(state.enemies.length,CLUTCH_DIFFICULTY_CONFIG.levels[0].enemies);
  assert.ok(state.enemies.every(enemy => enemy.status === "active"));
  assert.equal(Object.hasOwn(state,"answer"),false);
  assert.equal(Object.hasOwn(state,"kills"),false);
  assert.deepEqual(state.hero.position,[scenario.units[0][1],scenario.units[0][2]]);
});

test("legal actions include the objective only at the bomb and decoy only once",() => {
  const planted = createRound({level:1,seed:1,scenario:{planted:true,atBomb:true}});
  assert.deepEqual(getLegalMoves(planted),["peek","hold","sprint","decoy","defuse"]);
  const unplanted = createRound({level:1,seed:2,scenario:{planted:false,atBomb:true}});
  assert.ok(getLegalMoves(unplanted).includes("plant"));
  assert.ok(!getLegalMoves(unplanted).includes("defuse"));
  const away = createRound({level:1,seed:3,scenario:{planted:false,atBomb:false}});
  assert.ok(!getLegalMoves(away).includes("plant"));
  assert.ok(!getLegalMoves(away).includes("defuse"));
  assert.throws(() => resolveMove(away,"plant"),/not legal/);
  const afterDecoy = resolveMove(planted,"decoy").state;
  assert.equal(afterDecoy.decoyAvailable,false);
  assert.ok(!getLegalMoves(afterDecoy).includes("decoy"));
});

test("same seed and move sequence produce identical states and animation events",() => {
  const first = carefulRound(5,"replayable-seed");
  const second = carefulRound(5,"replayable-seed");
  assert.deepEqual(first,second);
  assert.ok(first.events.some(event => event.type === "shot"));
  assert.ok(first.events.some(event => event.type === "enemy-volley"));
});

test("seeded tie choices are repeatable and do not mutate the source state",() => {
  const state = createRound({level:3,seed:"tie-seed"}), choices = ["peek","hold","sprint"];
  const first = chooseSeeded(state,choices), second = chooseSeeded(state,choices);
  assert.deepEqual(first,second);
  assert.ok(choices.includes(first.choice));
  assert.notEqual(first.state.rngState,state.rngState);
});

test("move effects change meters and repeated peeks become less effective",() => {
  const base = {...createRound({level:2,seed:15,scenario:{planted:true,atBomb:false}}),noise:35};
  const sprint = resolveMove(base,"sprint");
  assert.ok(sprint.state.noise > base.noise);
  assert.ok(sprint.state.secondsLeft < base.secondsLeft);
  assert.equal(sprint.state.atBomb,true);
  assert.notDeepEqual(sprint.state.hero.position,base.hero.position);
  assert.ok(sprint.events.some(event => event.type === "move-to-bomb"));
  const noisy = {...base,noise:80,rngState:base.rngState};
  const quietResult = resolveMove(base,"hold");
  const noisyResult = resolveMove(noisy,"hold");
  assert.ok(quietResult.state.noise < base.noise);
  assert.ok(noisyResult.events.find(event => event.type === "enemy-volley").hitChance > quietResult.events.find(event => event.type === "enemy-volley").hitChance);

  const firstPeek = resolveMove(base,"peek");
  const secondPeek = resolveMove(firstPeek.state,"peek");
  const firstAccuracy = firstPeek.events.find(event => event.type === "aim").accuracy;
  const secondAccuracy = secondPeek.events.find(event => event.type === "aim").accuracy;
  assert.ok(secondAccuracy < firstAccuracy);
  assert.ok(secondPeek.events.some(event => event.type === "shot"));
});

test("decoy diverts one enemy and round scoring includes result, health, time and streak",() => {
  const state = createRound({level:5,seed:77,scenario:{planted:true,atBomb:true}});
  const decoy = resolveMove(state,"decoy");
  assert.equal(decoy.state.enemies.filter(enemy => enemy.status === "distracted").length,1);
  assert.ok(decoy.events.some(event => event.type === "decoy"));

  const finished = carefulRound(1,21).state;
  const score = scoreRound(finished,3);
  assert.equal(score.won,finished.won);
  assert.equal(score.health,Math.round(finished.health*CLUTCH_DIFFICULTY_CONFIG.scoring.health));
  assert.equal(score.time,Math.round(finished.secondsLeft*CLUTCH_DIFFICULTY_CONFIG.scoring.time));
  assert.equal(score.streakBonus,finished.won ? 3*CLUTCH_DIFFICULTY_CONFIG.scoring.streak : 0);
  assert.equal(score.total,score.result+score.health+score.time+score.streakBonus);
  const winScore = scoreRound({...finished,won:true},3);
  const lossScore = scoreRound({...finished,won:false},3);
  assert.equal(winScore.streakBonus,3*CLUTCH_DIFFICULTY_CONFIG.scoring.streak);
  assert.equal(lossScore.streakBonus,0);
});

test("aggregate lookup matches the full situation and hides percentages below ten cases",() => {
  const situation = {side:"attacker",enemies:2,planted:true,timeBucket:"30-59"};
  const stats = {version:1,situations:[
    {...situation,cases:9,wins:8},
    {side:"attacker",enemies:2,planted:true,timeBucket:"15-29",cases:40,wins:30}
  ]};
  assert.deepEqual(lookupSituationStats(stats,situation),{status:"rare",cases:9});
  stats.situations[0] = {...situation,cases:10,wins:6};
  assert.deepEqual(lookupSituationStats(stats,situation),{status:"available",cases:10,wins:6,percent:60});
  assert.deepEqual(lookupSituationStats({version:1,situations:[]},situation),{status:"rare",cases:0});
  assert.deepEqual(lookupSituationStats(null,situation),{status:"unavailable"});
});