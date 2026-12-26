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
    maxNoise:100,
    probabilities:{minPeekAccuracy:.05,maxPeekAccuracy:.95,maxEnemyHitChance:.92},
    moves:{
      peek:{time:4,noise:26,exposure:.08},
      hold:{time:7,noise:-30,cover:.13,focus:.12},
      sprint:{time:2,noise:38,evasion:.16,distance:8},
      decoy:{time:3,noise:15},
      plant:{time:3,noise:8,exposure:.18},
      defuse:{time:3,noise:8,exposure:.18}
    },
    moveLabels:{peek:"Peek",hold:"Hold",sprint:"Sprint",decoy:"Decoy",plant:"Place your bomb",defuse:"Switch off their bomb"},
    levels:[
      {seconds:35,decisionSeconds:12,moments:3,enemies:1,hiddenEnemies:0,peekAccuracy:.56,noiseShotPenalty:.14,repeatedPeekPenalty:.22,enemyHitChance:.36,noiseAggro:.34,repeatedAggro:.12,enemyDamage:32,revealNoise:52},
      {seconds:34,decisionSeconds:12,moments:3,enemies:2,hiddenEnemies:0,peekAccuracy:.8,noiseShotPenalty:.1,repeatedPeekPenalty:.1,enemyHitChance:.4,noiseAggro:.35,repeatedAggro:.14,enemyDamage:34,revealNoise:50},
      {seconds:31,decisionSeconds:9,moments:4,enemies:2,hiddenEnemies:0,peekAccuracy:.78,noiseShotPenalty:.12,repeatedPeekPenalty:.16,enemyHitChance:.42,noiseAggro:.37,repeatedAggro:.15,enemyDamage:35,revealNoise:48},
      {seconds:28,decisionSeconds:7,moments:4,enemies:3,hiddenEnemies:1,peekAccuracy:.7,noiseShotPenalty:.12,repeatedPeekPenalty:.15,enemyHitChance:.4,noiseAggro:.3,repeatedAggro:.12,enemyDamage:24,revealNoise:46},
      {seconds:26,decisionSeconds:7,moments:4,enemies:3,hiddenEnemies:2,peekAccuracy:.76,noiseShotPenalty:.2,repeatedPeekPenalty:.22,enemyHitChance:.5,noiseAggro:.42,repeatedAggro:.18,enemyDamage:24,revealNoise:44}
    ],
    scoring:{win:600,loss:300,health:6,time:3,streak:80},
    recommendation:{samples:96,confidenceMultiplier:1.96,minimumMargin:4}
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
    const planted = scenario && typeof scenario.planted === "boolean" ? scenario.planted : random(state) < .5;
    const enemies = [];
    for (let i=0;i<settings.enemies;i++) {
      let position = positions.enemies[i];
      if (!position) {
        const angle = (i / Math.max(settings.enemies,1)) * Math.PI * 2 + random(state) * .3;
        position = [50 + Math.cos(angle) * 34,50 + Math.sin(angle) * 24];
      }
      enemies.push({id:`enemy-${i+1}`,position,hidden:i < settings.hiddenEnemies,status:"active"});
    }
    return {
      level,
      side,
      moment:0,
      maxMoments:settings.moments,
      decisionSeconds:settings.decisionSeconds,
      secondsLeft:settings.seconds,
      maxSeconds:settings.seconds,
      health:CLUTCH_DIFFICULTY_CONFIG.maxHealth,
      maxHealth:CLUTCH_DIFFICULTY_CONFIG.maxHealth,
      noise:0,
      planted,
      startingPlanted:planted,
      atBomb:scenario && typeof scenario.atBomb === "boolean" ? scenario.atBomb : true,
      objectiveComplete:false,
      decoyAvailable:true,
      focus:0,
      lastMove:null,
      repeatedMoveCount:0,
      complete:false,
      won:false,
      rngState:state.rngState,
      hero:{side,position:positions.hero || [50,70]},
      enemies
    };
  }

  function getLegalMoves(state) {
    if (!state || state.complete) return [];
    const enemies = activeEnemies(state).length;
    const moves = enemies ? ["peek","hold","sprint"] : ["hold","sprint"];
    if (state.decoyAvailable && enemies) moves.push("decoy");
    if (state.atBomb && !state.objectiveComplete) moves.unshift(state.planted ? "defuse" : "plant");
    return moves;
  }

  function getMoveInfo(move) {
    const config = CLUTCH_DIFFICULTY_CONFIG.moves[move];
    if (!config) return null;
    const noise = config.noise > 0 ? `adds up to ${config.noise} Noise` : `lowers Noise by up to ${-config.noise}`;
    const cost = `Costs up to ${config.time}s and ${noise}`;
    const hints = {
      peek:`${cost}; may knock out 1 enemy.`,
      hold:`${cost}; cuts enemy hit chance by ${Math.round(config.cover*100)} points and adds ${Math.round(config.focus*100)} points to your next shot.`,
      sprint:`${cost}; saves ${CLUTCH_DIFFICULTY_CONFIG.moves.hold.time-config.time}s vs Hold, moves ${config.distance} units and cuts enemy hit chance by ${Math.round(config.evasion*100)} points.`,
      decoy:`${cost}; distracts 1 enemy (once per round).`,
      plant:`${cost}; completes the bomb job.`,
      defuse:`${cost}; completes the bomb job.`
    };
    return {label:CLUTCH_DIFFICULTY_CONFIG.moveLabels[move],hint:hints[move]};
  }

  function getGoal(state) {
    if (!state) return "Get ready for the round.";
    if (state.complete) return state.won ? "You won this round." : "Round over. Get ready for the next one.";
    const seconds = Math.max(1,Math.ceil(state.secondsLeft));
    const time = `${seconds} ${seconds === 1 ? "second" : "seconds"} ${seconds === 1 ? "runs" : "run"} out`;
    const enemies = activeEnemies(state).length;
    const enemy = enemies === 1 ? "enemy" : `${enemies} enemies`;
    if (!state.objectiveComplete && state.planted) return state.atBomb
      ? `Their bomb is ticking. Switch off their bomb before ${time}.`
      : `Their bomb is ticking. Reach it, then switch off their bomb before ${time}.`;
    if (enemies && state.objectiveComplete) return `Knock out the remaining ${enemy} before ${time}.`;
    if (enemies && !state.planted) return state.atBomb
      ? `Knock out the ${enemy}, then place your bomb before ${time}.`
      : `Knock out the ${enemy} and reach the bomb to place your bomb before ${time}.`;
    if (enemies) return `Knock out the remaining ${enemy} before ${time}.`;
    if (!state.objectiveComplete && state.atBomb) return `${state.planted ? "Switch off their bomb" : "Place your bomb"} before ${time}.`;
    if (!state.objectiveComplete) return state.planted
      ? `Reach the bomb and switch off their bomb before ${time}.`
      : `Reach the bomb and place your bomb before ${time}.`;
    return `Hold your ground until ${time}.`;
  }

  function getSuggestedMove(state) {
    const legal = getLegalMoves(state);
    if (!legal.length) return null;
    if (legal.length === 1) return legal[0];
    const config = CLUTCH_DIFFICULTY_CONFIG.recommendation;
    const signature = JSON.stringify([
      state.level,state.moment,state.maxMoments,state.secondsLeft,state.health,state.noise,
      state.planted,state.atBomb,state.objectiveComplete,state.decoyAvailable,state.focus,
      state.lastMove,state.repeatedMoveCount,state.hero.position,
      state.enemies.map(enemy => [enemy.status,enemy.hidden])
    ]);
    const seed = hashSeed(signature);
    const outcomes = legal.map(move => {
      let total = 0, totalSquares = 0;
      for (let sampleNumber=0;sampleNumber<config.samples;sampleNumber++) {
        const sampled = clone(state);
        sampled.rngState = hashSeed(`${seed}:${sampleNumber}`);
        let next = resolveMove(sampled,move).state;
        while (!next.complete) {
          const continuation = getContinuationMove(next);
          next = resolveMove(next,continuation).state;
        }
        const score = scoreRound(next).total;
        total += score;
        totalSquares += score*score;
      }
      const mean = total/config.samples;
      return {move,mean,variance:Math.max(0,totalSquares/config.samples-mean*mean)};
    }).sort((a,b) => b.mean-a.mean);
    const [best,runnerUp] = outcomes;
    const confidenceMargin = config.confidenceMultiplier*Math.sqrt((best.variance+runnerUp.variance)/config.samples);
    return best.mean-runnerUp.mean > Math.max(config.minimumMargin,confidenceMargin) ? best.move : null;
  }

  function getContinuationMove(state) {
    const legal = getLegalMoves(state), enemies = activeEnemies(state).length;
    if (enemies >= 3 && legal.includes("decoy")) return "decoy";
    if (enemies && legal.includes("peek")) return "peek";
    const objective = legal.find(move => move === "plant" || move === "defuse");
    if (objective) return objective;
    if (!state.atBomb && !state.objectiveComplete && legal.includes("sprint")) return "sprint";
    if (legal.includes("hold")) return "hold";
    return legal[0];
  }

  function describeMoveResult(before,move,result) {
    const after = result.state, events = result.events || [];
    const secondsUsed = Math.max(0,before.secondsLeft-after.secondsLeft);
    const noiseChange = after.noise-before.noise;
    const damage = Math.max(0,before.health-after.health);
    const hits = events.filter(event => event.type === "hit" && event.target === "hero");
    let message;
    if (move === "peek") {
      const shot = events.find(event => event.type === "shot");
      message = shot && shot.hit ? "You peeked and knocked out an enemy" : "You peeked but missed";
      message += "; the noise made enemies more likely to hit you";
    } else if (move === "hold") {
      message = `You held your position and lowered noise by ${Math.max(0,-noiseChange)}`;
      if (events.some(event => event.type === "hold")) message += ", giving you a steadier aim";
    } else if (move === "sprint") {
      message = events.some(event => event.type === "move-to-bomb") ? "You sprinted to the bomb" : "You sprinted to a safer spot";
      message += `, using ${secondsUsed} seconds and making noise`;
    } else if (move === "decoy") {
      message = events.some(event => event.type === "decoy") ? "Your decoy pulled one enemy away" : "You used your decoy";
      message += ", but its noise may draw fire";
    } else if (move === "plant" || move === "defuse") {
      message = move === "plant" ? "You placed your bomb" : "You switched off their bomb";
      message += ", but the action left you exposed";
    } else {
      message = "You made your move";
    }
    if (damage && hits.length) {
      const percent = Math.round(damage/before.maxHealth*100);
      const source = hits.length === 1 ? "an enemy shot you" : `${hits.length} enemies shot you`;
      const exposure = {
        peek:"you were exposed while peeking",
        hold:"you were still in the open while holding position",
        sprint:"you were sprinting in the open",
        decoy:"the decoy noise drew enemy fire",
        plant:"you were exposed while placing your bomb",
        defuse:"you were exposed while switching off their bomb"
      }[move] || "you were exposed to enemy fire";
      message += `; ${source} for ${percent}% because ${exposure}`;
    } else if (damage) message += `; you lost ${Math.round(damage/before.maxHealth*100)}% health during that move`;
    else if (move !== "peek" && move !== "sprint" && move !== "decoy" && noiseChange > 0) message += ` and raised noise by ${noiseChange}`;
    else if (move === "hold") message += ` and cost ${secondsUsed} seconds`;
    return `${message}.`;
  }

  function resolveMove(state,move) {
    if (!getLegalMoves(state).includes(move)) throw new RangeError(`Move is not legal: ${move}`);
    const next = clone(state), settings = levelConfig(next.level), moveConfig = CLUTCH_DIFFICULTY_CONFIG.moves[move];
    const events = [{type:"move",move,moment:next.moment+1}];
    const attackersAtStart = activeEnemies(next).map(enemy => enemy.id);
    next.moment++;
    next.secondsLeft = Math.max(0,next.secondsLeft-moveConfig.time);
    next.noise = clamp(next.noise+moveConfig.noise,0,CLUTCH_DIFFICULTY_CONFIG.maxNoise);
    next.repeatedMoveCount = next.lastMove === move ? next.repeatedMoveCount+1 : 0;
    next.lastMove = move;
    let defensiveBonus = 0;

    if (move === "peek") {
      const target = activeEnemies(next)[0];
      if (target) {
        const accuracy = clamp(settings.peekAccuracy - next.noise/100*settings.noiseShotPenalty - next.repeatedMoveCount*settings.repeatedPeekPenalty + next.focus,CLUTCH_DIFFICULTY_CONFIG.probabilities.minPeekAccuracy,CLUTCH_DIFFICULTY_CONFIG.probabilities.maxPeekAccuracy);
        const hit = random(next) < accuracy;
        events.push({type:"aim",accuracy,enemyId:target.id});
        events.push({type:"shot",from:next.hero.position.slice(),to:target.position.slice(),enemyId:target.id,hit});
        if (hit) {
          target.status = "eliminated";
          target.hidden = false;
          events.push({type:"enemy-down",enemyId:target.id,position:target.position.slice()});
        }
      }
      next.focus = 0;
    } else if (move === "hold") {
      next.focus = moveConfig.focus;
      defensiveBonus = moveConfig.cover;
      events.push({type:"hold",noise:next.noise});
    } else if (move === "sprint") {
      defensiveBonus = moveConfig.evasion;
      const from = next.hero.position.slice();
      if (!next.atBomb) {
        next.atBomb = true;
        next.hero.position = [50,50];
        events.push({type:"move-to-bomb",from,to:next.hero.position.slice()});
      } else {
        const direction = from[0] < 50 ? 1 : -1;
        next.hero.position = [clamp(from[0]+direction*moveConfig.distance,5,95),clamp(from[1]-moveConfig.distance*.55,5,90)];
        events.push({type:"sprint",from,to:next.hero.position.slice()});
      }
    } else if (move === "decoy") {
      const target = activeEnemies(next)[0];
      next.decoyAvailable = false;
      if (target) {
        target.status = "distracted";
        target.hidden = false;
        events.push({type:"decoy",enemyId:target.id,from:target.position.slice()});
      }
    } else {
      const action = move === "plant" ? "planted" : "defused";
      next.planted = move === "plant";
      next.objectiveComplete = true;
      events.push({type:"objective",action,position:next.hero.position.slice()});
    }

    for (const enemy of next.enemies) {
      if (enemy.hidden && next.noise >= settings.revealNoise) {
        enemy.hidden = false;
        events.push({type:"reveal",enemyId:enemy.id,position:enemy.position.slice()});
      }
    }

    const attackerIds = move === "peek" ? attackersAtStart : activeEnemies(next).map(enemy => enemy.id);
    const exposure = moveConfig.exposure || 0;
    const hitChance = clamp(settings.enemyHitChance + next.noise/100*settings.noiseAggro + next.repeatedMoveCount*settings.repeatedAggro + exposure - defensiveBonus,0,CLUTCH_DIFFICULTY_CONFIG.probabilities.maxEnemyHitChance);
    events.push({type:"enemy-volley",attackers:attackerIds.slice(),hitChance});
    for (const enemyId of attackerIds) {
      const enemy = next.enemies.find(item => item.id === enemyId);
      events.push({type:"enemy-fire",enemyId,position:enemy.position.slice()});
      if (random(next) < hitChance) {
        next.health = Math.max(0,next.health-settings.enemyDamage);
        events.push({type:"hit",target:"hero",enemyId,health:next.health});
      } else {
        events.push({type:"miss",target:"hero",enemyId});
      }
      if (!next.health) break;
    }

    const threatsRemain = activeEnemies(next).length > 0;
    const victory = next.health > 0 && next.secondsLeft > 0 && next.objectiveComplete && !threatsRemain;
    next.complete = victory || next.health <= 0 || next.secondsLeft <= 0 || next.moment >= next.maxMoments;
    next.won = victory;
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
    const health = Math.round(state.health*scoring.health);
    const time = Math.round(state.secondsLeft*scoring.time);
    const streakBonus = state.won ? Math.max(0,Math.floor(streak))*scoring.streak : 0;
    return {won:state.won,result,health,time,streakBonus,total:result+health+time+streakBonus};
  }

  function lookupSituationStats(stats,situation) {
    if (!stats || stats.version !== 1 || !Array.isArray(stats.situations)) return {status:"unavailable"};
    const match = stats.situations.find(item => item.side === situation.side && item.enemies === situation.enemies && item.planted === situation.planted && item.timeBucket === situation.timeBucket);
    if (!match || !Number.isInteger(match.cases) || match.cases < 10) return {status:"rare",cases:match && Number.isInteger(match.cases) ? match.cases : 0};
    if (!Number.isInteger(match.wins) || match.wins < 0 || match.wins > match.cases) return {status:"unavailable"};
    return {status:"available",cases:match.cases,wins:match.wins,percent:Math.round(match.wins*100/match.cases)};
  }

  return Object.freeze({CLUTCH_DIFFICULTY_CONFIG,createRound,getLegalMoves,getMoveInfo,getGoal,getSuggestedMove,describeMoveResult,resolveMove,chooseSeeded,scoreRound,lookupSituationStats});
});