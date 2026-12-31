(function(root,factory) {
  const engine = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = engine;
  if (root) root.ClutchEngine = engine;
})(typeof globalThis !== "undefined" ? globalThis : this,function() {
  "use strict";

  const freeze = value => {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.freeze(value);
      Object.values(value).forEach(freeze);
    }
    return value;
  };

  const CLUTCH_DIFFICULTY_CONFIG = freeze({
    maxHealth:100,
    damage:{beaten:0,neutral:15,losing:30},
    plans:{
      charging:{label:"Charging at you",counterLabel:"Charging",short:"charging",icon:"⚡"},
      waiting:{label:"Waiting in cover",counterLabel:"Waiting",short:"waiting",icon:"▰"},
      sneaking:{label:"Sneaking round the side",counterLabel:"Sneaking",short:"sneaking",icon:"↗"}
    },
    moves:{
      stand:{label:"Stand and shoot",description:"Hold your ground and fire.",beats:"charging",neutral:"waiting",loses:"sneaking"},
      flank:{label:"Go round the side",description:"Circle around the enemy.",beats:"waiting",neutral:"sneaking",loses:"charging"},
      duck:{label:"Duck and counter",description:"Duck low, then counter.",beats:"sneaking",neutral:"charging",loses:"waiting"}
    },
    levels:[
      {enemies:1,turns:5,decisionSeconds:12,hiddenPlans:0,repeatPlanChance:.65,waveringEnemies:0,waveringChance:0,startingHealth:100},
      {enemies:2,turns:4,decisionSeconds:10,hiddenPlans:0,repeatPlanChance:.6,waveringEnemies:1,waveringChance:.3,startingHealth:30},
      {enemies:2,turns:3,decisionSeconds:8,hiddenPlans:0,repeatPlanChance:.55,waveringEnemies:[{count:1,chance:.35},{count:2,chance:.65}],waveringChance:.45,startingHealth:30},
      {enemies:3,turns:3,decisionSeconds:7,hiddenPlans:1,repeatPlanChance:.5,waveringEnemies:[{count:2,chance:.5},{count:3,chance:.5}],waveringChance:.55,startingHealth:41},
      {enemies:3,turns:2,decisionSeconds:6,hiddenPlans:2,repeatPlanChance:.45,waveringEnemies:3,waveringChance:.65,startingHealth:41}
    ],
    scoring:{win:250,loss:25,health:2,turn:40,streak:50}
  });

  function hashSeed(seed) {
    let hash;
    if (Number.isFinite(seed)) hash = Math.trunc(seed) >>> 0;
    else {
      const text = String(seed ?? "clutch");
      hash = 2166136261;
      for (let i=0;i<text.length;i++) hash = Math.imul(hash ^ text.charCodeAt(i),16777619);
    }
    hash = Math.imul(hash ^ hash >>> 16,0x85ebca6b);
    hash = Math.imul(hash ^ hash >>> 13,0xc2b2ae35);
    return (hash ^ hash >>> 16) >>> 0 || 0x6d2b79f5;
  }

  function random(state) {
    let value = state.rngState >>> 0;
    value ^= value << 13;
    value ^= value >>> 17;
    value ^= value << 5;
    state.rngState = value >>> 0;
    return state.rngState / 0x100000000;
  }

  function clamp(value,min,max) { return Math.min(max,Math.max(min,value)); }
  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function activeEnemies(state) { return state.enemies.filter(enemy => enemy.status === "active"); }

  function levelConfig(level) {
    if (!Number.isInteger(level) || level < 1 || level > CLUTCH_DIFFICULTY_CONFIG.levels.length) throw new RangeError("Level must be between 1 and 5");
    return CLUTCH_DIFFICULTY_CONFIG.levels[level-1];
  }

  function scenarioPositions(scenario,side) {
    if (!scenario || !Array.isArray(scenario.units)) return {hero:null,enemies:[]};
    const heroUnit = scenario.units.find(unit => unit[0] === side);
    return {
      hero:heroUnit ? [heroUnit[1],heroUnit[2]] : null,
      enemies:scenario.units.filter(unit => unit[0] !== side).map(unit => [unit[1],unit[2]])
    };
  }

  function createRound({level=1,seed=1,scenario=null}={}) {
    const settings = levelConfig(level), rngState = hashSeed(seed), state = {rngState};
    const side = scenario && (scenario.hero === "a" || scenario.hero === "d") ? scenario.hero : "a";
    const positions = scenarioPositions(scenario,side);
    const planNames = Object.keys(CLUTCH_DIFFICULTY_CONFIG.plans);
    const initialPlans = [];
    if (settings.hiddenPlans === 2 && settings.enemies === 3) {
      const visiblePlan = randomPlan(state), hiddenPlans = planNames.filter(plan => plan !== visiblePlan);
      if (random(state) < .5) hiddenPlans.reverse();
      initialPlans.push(visiblePlan,...hiddenPlans);
    } else {
      for (let i=0;i<settings.enemies;i++) initialPlans.push(randomPlan(state));
    }
    let waveringEnemyCount = settings.waveringEnemies;
    if (Array.isArray(waveringEnemyCount)) {
      const roll = random(state);
      let totalChance = 0;
      waveringEnemyCount = waveringEnemyCount.find(option => (totalChance += option.chance) > roll)?.count || waveringEnemyCount.at(-1).count;
    }
    const waveringOrder = Array.from({length:settings.enemies},(_,index) => index);
    for (let index=waveringOrder.length-1;index>0;index--) {
      const swap = Math.floor(random(state)*(index+1));
      [waveringOrder[index],waveringOrder[swap]] = [waveringOrder[swap],waveringOrder[index]];
    }
    const waveringIndices = new Set(waveringOrder.slice(0,waveringEnemyCount));
    const enemies = [];
    for (let i=0;i<settings.enemies;i++) {
      let position = positions.enemies[i];
      if (!position) {
        const angle = (i / Math.max(settings.enemies,1)) * Math.PI * 2 + random(state) * .3;
        position = [50 + Math.cos(angle) * 34,50 + Math.sin(angle) * 24];
      }
      enemies.push({id:`enemy-${i+1}`,position,hidden:i < settings.hiddenPlans,status:"active",plan:initialPlans[i],repeatCount:0,hasActed:false,wavering:waveringIndices.has(i),waveringChance:settings.waveringChance});
    }
    return {
      level,
      side,
      moment:0,
      turn:0,
      maxMoments:settings.turns,
      turnsLeft:settings.turns,
      maxTurns:settings.turns,
      decisionSeconds:settings.decisionSeconds,
      health:settings.startingHealth,
      maxHealth:settings.startingHealth,
      complete:false,
      won:false,
      rngState:state.rngState,
      hero:{side,position:positions.hero || [50,70]},
      enemies
    };
  }

  function randomPlan(state) {
    const plans = Object.keys(CLUTCH_DIFFICULTY_CONFIG.plans);
    return plans[Math.floor(random(state)*plans.length)];
  }

  function nextEnemyPlan(state,enemy,repeatChance) {
    if (enemy.repeatCount === 0 && random(state) < repeatChance) {
      enemy.repeatCount = 1;
      return enemy.plan;
    }
    const alternatives = Object.keys(CLUTCH_DIFFICULTY_CONFIG.plans).filter(plan => plan !== enemy.plan);
    enemy.repeatCount = 0;
    return alternatives[Math.floor(random(state)*alternatives.length)];
  }

  function getLegalMoves(state) {
    if (!state || state.complete) return [];
    return activeEnemies(state).length ? Object.keys(CLUTCH_DIFFICULTY_CONFIG.moves) : [];
  }

  function getMoveInfo(move) {
    const config = CLUTCH_DIFFICULTY_CONFIG.moves[move];
    if (!config) return null;
    const plan = CLUTCH_DIFFICULTY_CONFIG.plans[config.beats];
    return {label:config.label,description:config.description,hint:config.description,beats:config.beats,beatsLabel:plan.label,chip:`Beats ${plan.counterLabel}`};
  }

  function getGoal(state) {
    if (!state) return "Get ready for the round.";
    if (state.complete) return state.won ? "You won this round." : "Round over. Get ready for the next one.";
    const enemies = activeEnemies(state).length;
    return `Knock out every enemy before turns run out. ${enemies} ${enemies === 1 ? "enemy" : "enemies"} left; ${state.turnsLeft} ${state.turnsLeft === 1 ? "turn" : "turns"} left.`;
  }

  function getSuggestedMove(state) {
    const visible = activeEnemies(state).map(getEnemyPlan).filter(Boolean);
    if (!visible.length) return null;
    const scores = Object.entries(CLUTCH_DIFFICULTY_CONFIG.moves).map(([move,config]) => ({move,count:visible.filter(plan => plan === config.beats).length})).sort((a,b) => b.count-a.count);
    return scores[0].count > 0 && scores[0].count > scores[1].count ? scores[0].move : null;
  }

  function getEnemyPlan(enemy) {
    return !enemy || enemy.hidden && !enemy.hasActed ? null : enemy.plan;
  }

  function getEnemyPlanInfo(plan) {
    return CLUTCH_DIFFICULTY_CONFIG.plans[plan] || null;
  }

  function getTimeBucket(turnsLeft) {
    const seconds = Math.max(0,Number(turnsLeft) || 0)*10;
    return seconds <= 14 ? "0-14" : seconds <= 29 ? "15-29" : seconds <= 59 ? "30-59" : "60+";
  }

  function describeMoveResult(before,move,result) {
    const events = result.events || [];
    const pastMove = {stand:"You stood and shot",flank:"You went round the side",duck:"You ducked and countered"}[move];
    const parts = [pastMove];
    const countLabel = count => ({1:"one",2:"two",3:"three"})[count] || String(count);
    const downs = new Map(), hits = new Map();
    for (const event of events) {
      if (event.type === "enemy-down") downs.set(event.plan,(downs.get(event.plan) || 0)+1);
      if (event.type === "hit" && event.target === "hero") {
        const key = `${event.plan}:${event.outcome}:${event.damage}`;
        const group = hits.get(key) || {plan:event.plan,outcome:event.outcome,damage:event.damage,count:0};
        group.count++;
        hits.set(key,group);
      }
    }
    const changed = new Map();
    for (const event of events) if (event.type === "wavering-change") changed.set(event.to,(changed.get(event.to) || 0)+1);
    for (const [planName,count] of changed) {
      const plan = getEnemyPlanInfo(planName), subject = count === 1 ? "the wavering enemy" : `${countLabel(count)} wavering enemies`;
      parts.push(`${subject} changed ${count === 1 ? "its" : "their"} mind and used the ${plan.label.toLowerCase()} plan`);
    }
    for (const [planName,count] of downs) {
      const plan = getEnemyPlanInfo(planName);
      parts.push(count === 1 ? `the ${plan.short} enemy went down` : `${countLabel(count)} ${plan.short} enemies went down`);
    }
    for (const group of hits.values()) {
      const plan = getEnemyPlanInfo(group.plan), label = plan.label.toLowerCase();
      parts.push(group.count === 1
        ? `the enemy ${label} hit you for ${group.damage} Health`
        : `${countLabel(group.count)} enemies ${label} hit you for ${group.damage} each`);
    }
    if (parts.length === 1) parts.push(`you have ${result.state.turnsLeft} turns left`);
    return `${parts.join("; ")}.`;
  }

  function resolveMove(state,move) {
    if (!getLegalMoves(state).includes(move)) throw new RangeError(`Move is not legal: ${move}`);
    const next = clone(state), settings = levelConfig(next.level), moveConfig = CLUTCH_DIFFICULTY_CONFIG.moves[move];
    const events = [{type:"move",move,moment:next.moment+1}];
    next.turn++;
    next.moment = next.turn;
    next.turnsLeft = Math.max(0,next.turnsLeft-1);

    for (const enemy of activeEnemies(next)) {
      const shownPlan = enemy.plan;
      let plan = shownPlan;
      if (enemy.wavering && random(next)<enemy.waveringChance) {
        const alternatives = Object.keys(CLUTCH_DIFFICULTY_CONFIG.plans).filter(candidate => candidate !== shownPlan);
        plan = alternatives[Math.floor(random(next)*alternatives.length)];
        events.push({type:"wavering-change",enemyId:enemy.id,from:shownPlan,to:plan});
      }
      enemy.plan = plan;
      const outcome = plan === moveConfig.beats ? "beaten" : plan === moveConfig.neutral ? "neutral" : "losing";
      events.push({type:"plan-resolved",enemyId:enemy.id,plan,shownPlan,wavering:enemy.wavering,outcome});
      enemy.hasActed = true;
      if (outcome === "beaten") {
        enemy.status = "eliminated";
        enemy.hidden = false;
        events.push({type:"shot",from:next.hero.position.slice(),to:enemy.position.slice(),enemyId:enemy.id,plan,hit:true});
        events.push({type:"enemy-down",enemyId:enemy.id,position:enemy.position.slice(),plan});
        continue;
      }

      const damage = CLUTCH_DIFFICULTY_CONFIG.damage[outcome];
      events.push({type:"enemy-fire",enemyId:enemy.id,position:enemy.position.slice(),plan,damage});
      next.health = Math.max(0,next.health-damage);
      events.push({type:"hit",target:"hero",enemyId:enemy.id,health:next.health,damage,plan,outcome});
      if (plan === "charging" || plan === "sneaking") {
        const from = enemy.position.slice();
        if (plan === "charging") {
          enemy.position = [
            clamp(from[0]+Math.sign(next.hero.position[0]-from[0])*5,5,95),
            clamp(from[1]+Math.sign(next.hero.position[1]-from[1])*5,5,95)
          ];
        } else {
          enemy.position = [clamp(from[0]+(Number(enemy.id.slice(-1)) % 2 ? 7 : -7),5,95),clamp(from[1]-3,5,95)];
        }
        events.push({type:"enemy-move",enemyId:enemy.id,plan,from,to:enemy.position.slice()});
      }
      enemy.plan = nextEnemyPlan(next,enemy,settings.repeatPlanChance);
      events.push({type:"plan-change",enemyId:enemy.id,plan:enemy.plan,hidden:false});
    }

    const enemiesRemain = activeEnemies(next).length > 0;
    next.won = !enemiesRemain && next.health > 0;
    next.complete = next.won || next.health <= 0 || next.turnsLeft <= 0;
    if (next.complete) events.push({type:"round-end",won:next.won});
    return {state:next,events};
  }

  function chooseSeeded(state,choices) {
    if (!state || !Array.isArray(choices) || !choices.length) throw new RangeError("At least one tie choice is required");
    const next = clone(state), choice = choices[Math.floor(random(next)*choices.length)];
    return {choice,state:next};
  }

  function scoreRound(state,streak=0) {
    if (!state || !state.complete) throw new RangeError("Cannot score an unfinished round");
    const scoring = CLUTCH_DIFFICULTY_CONFIG.scoring;
    const result = state.won ? scoring.win : scoring.loss;
    const zeroHealthLoss = !state.won && state.health <= 0;
    const health = zeroHealthLoss ? 0 : Math.round(state.health*scoring.health);
    const turns = zeroHealthLoss ? 0 : Math.round(state.turnsLeft*scoring.turn);
    const streakBonus = state.won ? Math.max(0,Math.floor(streak))*scoring.streak : 0;
    return {won:state.won,result,health,turns,streakBonus,total:result+health+turns+streakBonus};
  }

  function lookupSituationStats(stats,situation) {
    if (!stats || stats.version !== 1 || !Array.isArray(stats.situations) || !situation) return {status:"unavailable"};
    const match = stats.situations.find(item => item.enemies === situation.enemies && item.timeBucket === situation.timeBucket);
    if (!match || !Number.isInteger(match.cases) || match.cases < 10) return {status:"rare",cases:match && Number.isInteger(match.cases) ? match.cases : 0};
    if (!Number.isInteger(match.wins) || match.wins < 0 || match.wins > match.cases) return {status:"unavailable"};
    return {status:"available",cases:match.cases,wins:match.wins,percent:Math.round(match.wins*100/match.cases)};
  }

  return Object.freeze({CLUTCH_DIFFICULTY_CONFIG,createRound,getLegalMoves,getMoveInfo,getGoal,getSuggestedMove,getEnemyPlan,getEnemyPlanInfo,getTimeBucket,describeMoveResult,resolveMove,chooseSeeded,scoreRound,lookupSituationStats});
});