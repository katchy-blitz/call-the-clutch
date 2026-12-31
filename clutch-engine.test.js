const test = require("node:test");
const assert = require("node:assert/strict");
const PRACTICE_ROUNDS = require("./practice-rounds");
const {
  CLUTCH_DIFFICULTY_CONFIG,
  createRound,
  getLegalMoves,
  getMoveInfo,
  getGoal,
  getEnemyPlan,
  getTimeBucket,
  describeMoveResult,
  resolveMove,
  chooseSeeded,
  scoreRound,
  lookupSituationStats
} = require("./clutch-engine");

function carefulRound(level,seed) {
  let state = createRound({level,seed});
  const events = [];
  const pick = seededPicker(seed ^ 0x9e3779b9);
  while (!state.complete) {
    const visible = state.enemies.filter(enemy => enemy.status === "active").map(getEnemyPlan).filter(Boolean);
    const choices = Object.entries(CLUTCH_DIFFICULTY_CONFIG.moves).map(([move,config]) => ({move,count:visible.filter(plan => plan === config.beats).length}));
    const best = Math.max(...choices.map(choice => choice.count));
    const move = pick(choices.filter(choice => choice.count === best).map(choice => choice.move));
    const result = resolveMove(state,move);
    state = result.state;
    events.push(...result.events);
  }
  return {state,events};
}

function randomRound(level,seed) {
  let state = createRound({level,seed});
  const events = [], pick = seededPicker(Math.imul(seed,0x45d9f3b)+0x27100001);
  while (!state.complete) {
    const result = resolveMove(state,pick(getLegalMoves(state)));
    state = result.state;
    events.push(...result.events);
  }
  return {state,events};
}

function seededPicker(seed) {
  const random = seededRandom(seed);
  return choices => choices[Math.floor(random()*choices.length)];
}

function seededRandom(seed) {
  let value = seed >>> 0 || 0x6d2b79f5;
  return () => {
    value ^= value << 13; value ^= value >>> 17; value ^= value << 5;
    return (value >>> 0)/0x100000000;
  };
}

test("difficulty levels use the requested enemies, turns, timers and hidden plans",() => {
  const levels = CLUTCH_DIFFICULTY_CONFIG.levels;
  assert.equal(levels.length,5);
  assert.deepEqual(levels.map(level => level.enemies),[1,2,2,3,3]);
  assert.deepEqual(levels.map(level => level.turns),[5,4,3,3,2]);
  assert.deepEqual(levels.map(level => level.decisionSeconds),[12,10,8,7,6]);
  assert.deepEqual(levels.map(level => level.hiddenPlans),[0,0,0,1,2]);
  assert.deepEqual(levels.map(level => level.waveringEnemies),[0,1,[{count:1,chance:.35},{count:2,chance:.65}],[{count:2,chance:.5},{count:3,chance:.5}],3]);
  assert.deepEqual(levels.map(level => level.waveringChance),[0,.3,.45,.55,.65]);
  assert.deepEqual(levels.map(level => level.startingHealth),[100,30,30,41,41]);
  assert.deepEqual(CLUTCH_DIFFICULTY_CONFIG.damage,{beaten:0,neutral:15,losing:30});
});

test("the three moves form the exact beats, neutral and loses counter matrix",() => {
  assert.deepEqual(Object.keys(CLUTCH_DIFFICULTY_CONFIG.moves),["stand","flank","duck"]);
  assert.deepEqual(CLUTCH_DIFFICULTY_CONFIG.moves.stand,{label:"Stand and shoot",description:"Hold your ground and fire.",beats:"charging",neutral:"waiting",loses:"sneaking"});
  assert.deepEqual(CLUTCH_DIFFICULTY_CONFIG.moves.flank,{label:"Go round the side",description:"Circle around the enemy.",beats:"waiting",neutral:"sneaking",loses:"charging"});
  assert.deepEqual(CLUTCH_DIFFICULTY_CONFIG.moves.duck,{label:"Duck and counter",description:"Duck low, then counter.",beats:"sneaking",neutral:"charging",loses:"waiting"});
  assert.equal(getLegalMoves(createRound({level:1,seed:1})).length,3);
  assert.deepEqual(getMoveInfo("stand"),{label:"Stand and shoot",description:"Hold your ground and fire.",hint:"Hold your ground and fire.",beats:"charging",beatsLabel:"Charging at you",chip:"Beats Charging"});
  assert.equal(getMoveInfo("unknown"),null);
});

test("countered, neutral and losing enemies produce exactly 0, 15 and 30 damage",() => {
  const config = CLUTCH_DIFFICULTY_CONFIG.moves.stand;
  for (const [plan,outcome,damage] of [[config.beats,"beaten",0],[config.neutral,"neutral",15],[config.loses,"losing",30]]) {
    const state = createRound({level:1,seed:1});
    state.enemies[0].plan = plan;
    const result = resolveMove(state,"stand");
    assert.equal(result.events.find(event => event.type === "plan-resolved").outcome,outcome);
    assert.equal(result.state.health,100-damage);
    assert.equal(result.events.find(event => event.type === "hit")?.damage || 0,damage);
    assert.equal(result.state.won,outcome === "beaten");
  }
});

test("one move resolves every living enemy independently and emits animation events",() => {
  const state = createRound({level:2,seed:9});
  state.enemies[0].plan = "charging";
  state.enemies[0].wavering = false;
  state.enemies[1].plan = "waiting";
  state.enemies[1].wavering = false;
  const result = resolveMove(state,"stand");
  assert.equal(result.state.enemies[0].status,"eliminated");
  assert.equal(result.state.enemies[1].status,"active");
  assert.equal(result.state.health,15);
  assert.ok(result.events.some(event => event.type === "shot" && event.enemyId === "enemy-1"));
  assert.ok(result.events.some(event => event.type === "enemy-fire" && event.enemyId === "enemy-2"));
  assert.ok(result.events.some(event => event.type === "hit" && event.damage === 15 && event.plan === "waiting"));
  assert.ok(result.events.some(event => event.type === "plan-change" && event.enemyId === "enemy-2"));
});

test("hidden plans become visible only after that enemy has acted",() => {
  const state = createRound({level:5,seed:"hidden-plans"});
  assert.equal(getEnemyPlan(state.enemies[0]),null);
  assert.equal(getEnemyPlan(state.enemies[1]),null);
  assert.ok(getEnemyPlan(state.enemies[2]));
  assert.notEqual(state.enemies[0].plan,state.enemies[1].plan);
  assert.notEqual(state.enemies[0].plan,state.enemies[2].plan);
  assert.notEqual(state.enemies[1].plan,state.enemies[2].plan);
  assert.equal(state.enemies.filter(enemy => enemy.hidden).length,2);

  const hiddenEnemy = state.enemies[0];
  hiddenEnemy.plan = "waiting";
  const result = resolveMove(state,"stand");
  assert.equal(result.state.enemies[0].hasActed,true);
  assert.ok(getEnemyPlan(result.state.enemies[0]));
  assert.ok(result.events.some(event => event.type === "plan-resolved" && event.enemyId === hiddenEnemy.id));
});

test("enemies sometimes repeat a plan once, then switch to a different plan",() => {
  let observedRepeat = false;
  for (let seed=1;seed<=200 && !observedRepeat;seed++) {
    let state = createRound({level:1,seed});
    const firstPlan = state.enemies[0].plan;
    const neutralMove = plan => Object.entries(CLUTCH_DIFFICULTY_CONFIG.moves).find(([,move]) => move.neutral === plan)[0];
    state = resolveMove(state,neutralMove(firstPlan)).state;
    if (state.enemies[0].plan !== firstPlan) continue;
    observedRepeat = true;
    state = resolveMove(state,neutralMove(firstPlan)).state;
    assert.notEqual(state.enemies[0].plan,firstPlan);
  }
  assert.equal(observedRepeat,true);
});

test("seeded enemy plans and move outcomes are reproducible",() => {
  const first = carefulRound(5,"replayable-seed");
  const second = carefulRound(5,"replayable-seed");
  assert.deepEqual(first,second);
  assert.ok(first.events.some(event => event.type === "plan-resolved"));
  assert.ok(first.events.some(event => event.type === "hit" || event.type === "enemy-down"));

  const state = createRound({level:3,seed:"tie-seed"}), choices = ["stand","flank","duck"];
  const pickOne = chooseSeeded(state,choices), pickTwo = chooseSeeded(state,choices);
  assert.deepEqual(pickOne,pickTwo);
  assert.ok(choices.includes(pickOne.choice));
  assert.notEqual(pickOne.state.rngState,state.rngState);
});

test("wavering is seeded, limited by level, and resolves a different actual plan",() => {
  for (let level=1;level<=5;level++) {
    const first = createRound({level,seed:`wavering-${level}`});
    const second = createRound({level,seed:`wavering-${level}`});
    assert.deepEqual(first,second);
    const waveringCount = first.enemies.filter(enemy => enemy.wavering).length, configuredCount = CLUTCH_DIFFICULTY_CONFIG.levels[level-1].waveringEnemies;
    assert.ok(Array.isArray(configuredCount) ? configuredCount.some(option => option.count === waveringCount) : configuredCount === waveringCount);
    if (level === 1) assert.ok(first.enemies.every(enemy => !enemy.wavering));
  }

  let changed = 0, trials = 3000;
  for (let seed=1;seed<=trials;seed++) {
    const state = createRound({level:2,seed});
    const wavering = state.enemies.find(enemy => enemy.wavering), shownPlan = wavering.plan;
    const counter = Object.entries(CLUTCH_DIFFICULTY_CONFIG.moves).find(([,move]) => move.beats === shownPlan)[0];
    const result = resolveMove(state,counter), switchEvent = result.events.find(event => event.type === "wavering-change" && event.enemyId === wavering.id);
    if (switchEvent) {
      changed++;
      assert.equal(switchEvent.from,shownPlan);
      assert.notEqual(switchEvent.to,shownPlan);
      assert.equal(result.events.find(event => event.type === "plan-resolved" && event.enemyId === wavering.id).plan,switchEvent.to);
      assert.match(describeMoveResult(state,counter,result),/wavering enemy changed its mind.*(?:charging at you|waiting in cover|sneaking round the side)/);
    }
    assert.equal(result.events.some(event => event.type === "wavering-change" && event.enemyId !== wavering.id),false,"steady enemies never change their minds");
  }
  assert.ok(Math.abs(changed/trials-.3)<.04,`level 2 switch rate ${(changed*100/trials).toFixed(1)}% should be close to 30%`);
});

test("seeded wavering rates match the configured probabilities on levels 3 to 5",() => {
  const trials = 3000;
  let levelThreeOneWaver = 0, levelFourTwoWavers = 0;
  for (let level=3;level<=5;level++) {
    let opportunities = 0, changes = 0;
    for (let seed=1;seed<=trials;seed++) {
      const state = createRound({level,seed}), wavering = state.enemies.filter(enemy => enemy.wavering).length;
      if (level===3 && wavering===1) levelThreeOneWaver++;
      if (level===4 && wavering===2) levelFourTwoWavers++;
      const result = resolveMove(state,"stand");
      opportunities += wavering;
      changes += result.events.filter(event => event.type === "wavering-change").length;
    }
    const observed = changes/opportunities, expected = CLUTCH_DIFFICULTY_CONFIG.levels[level-1].waveringChance;
    assert.ok(Math.abs(observed-expected)<.025,`level ${level} observed ${(observed*100).toFixed(1)}% of ${opportunities} wavering turns; expected ${(expected*100).toFixed(0)}%`);
  }
  assert.ok(Math.abs(levelThreeOneWaver/trials-.35)<.03,`level 3 uses one wavering enemy ${(levelThreeOneWaver*100/trials).toFixed(1)}% of rounds`);
  assert.ok(Math.abs(levelFourTwoWavers/trials-.5)<.03,`level 4 uses two wavering enemies ${(levelFourTwoWavers*100/trials).toFixed(1)}% of rounds`);
});

test("practice scenarios provide original robot positions without fixed outcomes",() => {
  const scenario = PRACTICE_ROUNDS[0];
  const state = createRound({level:1,seed:"practice-start",scenario});
  assert.equal(state.enemies.length,1);
  assert.equal(state.enemies[0].status,"active");
  assert.equal(Object.hasOwn(state,"answer"),false);
  assert.equal(Object.hasOwn(state,"kills"),false);
  assert.equal(Object.hasOwn(state,"planted"),false);
  assert.deepEqual(state.hero.position,[scenario.units[0][1],scenario.units[0][2]]);
});

test("goal and move feedback explain the objective and actual cause of damage",() => {
  const state = createRound({level:1,seed:2});
  state.enemies[0].plan = "waiting";
  assert.match(getGoal(state),/Knock out every enemy.*1 enemy left; 5 turns left/);
  assert.doesNotMatch(getGoal(state),/bomb|noise|seconds/i);
  const result = resolveMove(state,"stand");
  const feedback = describeMoveResult(state,"stand",result);
  assert.match(feedback,/You stood and shot/);
  assert.match(feedback,/waiting in cover hit you for 15 Health/);
  assert.equal((feedback.match(/[.!?]/g) || []).length,1);

  const killState = createRound({level:1,seed:4});
  killState.enemies[0].plan = "charging";
  assert.match(describeMoveResult(killState,"stand",resolveMove(killState,"stand")),/charging enemy went down/);
});

test("turn feedback groups enemies with the same plan and result",() => {
  const state = createRound({level:4,seed:"grouped-feedback"});
  state.enemies.forEach((enemy,index) => { enemy.wavering = false; enemy.plan = index === 2 ? "charging" : "waiting"; });
  const result = resolveMove(state,"stand");
  const feedback = describeMoveResult(state,"stand",result);

  assert.match(feedback,/two enemies waiting in cover hit you for 15 each/);
  assert.match(feedback,/charging enemy went down/);
  assert.equal((feedback.match(/[.!?]/g) || []).length,1);
});

test("round scoring gives a small consolation award and suppresses components at zero Health",() => {
  const won = createRound({level:1,seed:8});
  won.enemies[0].plan = "charging";
  const finishedWin = resolveMove(won,"stand").state;
  assert.equal(finishedWin.complete,true);
  assert.equal(finishedWin.won,true);
  const score = scoreRound(finishedWin,2);
  assert.equal(score.health,CLUTCH_DIFFICULTY_CONFIG.maxHealth*CLUTCH_DIFFICULTY_CONFIG.scoring.health);
  assert.equal(score.turns,4*CLUTCH_DIFFICULTY_CONFIG.scoring.turn);
  assert.equal(score.streakBonus,2*CLUTCH_DIFFICULTY_CONFIG.scoring.streak);
  assert.equal(score.total,score.result+score.health+score.turns+score.streakBonus);

  const lost = createRound({level:1,seed:11});
  lost.enemies[0].plan = "waiting";
  lost.turnsLeft = 1;
  const finishedLoss = resolveMove(lost,"stand").state;
  assert.equal(finishedLoss.complete,true);
  assert.equal(finishedLoss.won,false);
  assert.ok(finishedLoss.health > 0);
  const lossScore = scoreRound(finishedLoss,2);
  assert.equal(lossScore.streakBonus,0);
  assert.equal(lossScore.result,25);
  assert.equal(lossScore.health,finishedLoss.health*CLUTCH_DIFFICULTY_CONFIG.scoring.health);
  assert.equal(lossScore.turns,0);
  assert.equal(lossScore.total,lossScore.result+lossScore.health+lossScore.turns+lossScore.streakBonus);
  assert.ok(lossScore.result < score.result);

  const zeroHealth = createRound({level:4,seed:12});
  zeroHealth.health = 30;
  zeroHealth.enemies.forEach(enemy => { enemy.plan = "waiting"; });
  const finishedAtZero = resolveMove(zeroHealth,"stand").state;
  assert.equal(finishedAtZero.complete,true);
  assert.equal(finishedAtZero.won,false);
  assert.equal(finishedAtZero.health,0);
  assert.equal(finishedAtZero.turnsLeft,2);
  const zeroHealthScore = scoreRound(finishedAtZero,2);
  assert.equal(zeroHealthScore.result,25);
  assert.equal(zeroHealthScore.health,0);
  assert.equal(zeroHealthScore.turns,0);
  assert.equal(zeroHealthScore.streakBonus,0);
  assert.equal(zeroHealthScore.total,25);
});

test("time buckets convert remaining turns at ten seconds per turn",() => {
  assert.equal(getTimeBucket(0),"0-14");
  assert.equal(getTimeBucket(1),"0-14");
  assert.equal(getTimeBucket(2),"15-29");
  assert.equal(getTimeBucket(3),"30-59");
  assert.equal(getTimeBucket(6),"60+");
});

test("aggregate lookup keys only enemy count and turns bucket with the ten-case threshold",() => {
  const situation = {enemies:2,timeBucket:"30-59"};
  const stats = {version:1,situations:[
    {...situation,cases:9,wins:8},
    {enemies:2,timeBucket:"15-29",cases:40,wins:30}
  ]};
  assert.deepEqual(lookupSituationStats(stats,situation),{status:"rare",cases:9});
  stats.situations[0] = {...situation,cases:10,wins:6};
  assert.deepEqual(lookupSituationStats(stats,situation),{status:"available",cases:10,wins:6,percent:60});
  assert.deepEqual(lookupSituationStats({version:1,situations:[]},situation),{status:"rare",cases:0});
  assert.deepEqual(lookupSituationStats(null,situation),{status:"unavailable"});
});

test("seeded careful and random play simulations meet the calibrated level targets",t => {
  const trials = 3000;
  const rates = Array.from({length:5},(_,index) => {
    const level = index+1;
    let carefulWins = 0, randomWins = 0;
    for (let seed=1;seed<=trials;seed++) {
      if (carefulRound(level,seed).state.won) carefulWins++;
      if (randomRound(level,seed).state.won) randomWins++;
    }
    return {careful:carefulWins/trials,random:randomWins/trials};
  });
  t.diagnostic(`careful: ${rates.map(rate => (rate.careful*100).toFixed(1)+"%").join(", ")}; random: ${rates.map(rate => (rate.random*100).toFixed(1)+"%").join(", ")}`);
  const targets = [.9,.6,.4,.25,.12];
  assert.ok(rates[0].careful>=targets[0],"level 1's single visible enemy remains a safe tutorial");
  for (let index=1;index<rates.length;index++) assert.ok(Math.abs(rates[index].careful-targets[index])<.04,`level ${index+1} careful win rate ${(rates[index].careful*100).toFixed(1)}% should be near ${(targets[index]*100).toFixed(0)}%`);
  const carefulAverage = rates.reduce((sum,rate) => sum+rate.careful,0)/rates.length;
  const randomAverage = rates.reduce((sum,rate) => sum+rate.random,0)/rates.length;
  assert.ok(randomAverage<carefulAverage-.15,`random play average ${(randomAverage*100).toFixed(1)}% should trail careful play ${(carefulAverage*100).toFixed(1)}%`);
});