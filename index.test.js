const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const clutchEngine = require("./clutch-engine");

const html = fs.readFileSync(path.join(__dirname,"index.html"),"utf8");
const inlineScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function functionSlice(start,end) {
  const startAt = inlineScript.indexOf(start);
  const endAt = inlineScript.indexOf(end,startAt);
  assert.notEqual(startAt,-1,`missing ${start}`);
  assert.notEqual(endAt,-1,`missing ${end}`);
  return inlineScript.slice(startAt,endAt);
}

function makeSoloTutorialHarness(step) {
  const tutorialLayer = {hidden:false,innerHTML:""};
  let buttons = [], markup = "", selectedMove = null;
  const bottom = {
    set innerHTML(value) {
      markup = value;
      buttons = Array.from(value.matchAll(/<button class="move-choice[^\"]*" data-move="([a-z]+)"([^>]*)>/g),match => ({
        dataset:{move:match[1]},
        disabled:/\sdisabled(?:\s|$)/.test(match[2]),
        onclick:null
      }));
    },
    querySelectorAll(selector) {
      assert.equal(selector,"[data-move]");
      return buttons;
    }
  };
  const context = {
    document:{querySelectorAll:() => [],querySelector:() => null},
    performance:{now:() => 100000},
    clutchEngine,
    clutchState:clutchEngine.createRound({level:1,seed:12345}),
    clutchPracticeActive:false,
    clutchLevel:1,
    clutchConfig:clutchEngine.CLUTCH_DIFFICULTY_CONFIG,
    clutchDeadline:13000,
    clutchPauseStarted:1000,
    clutchTutorialStep:step,
    clutchTutorialContext:"solo",
    clutchTutorialSteps:[],
    clutchFeedback:"",
    clutchMoveInfo:Object.fromEntries(Object.keys(clutchEngine.CLUTCH_DIFFICULTY_CONFIG.moves).map(move => [move,clutchEngine.getMoveInfo(move)])),
    clutchMeta:() => "",
    clutchMeters:() => "",
    mode:"clutch-decision",
    top_:{innerHTML:""},bottom,
    $:() => null,
    saveClutchTutorialSeen() {},
    chooseClutchMove(move) { selectedMove = move; }
  };
  context.$ = id => id === "clutch-tutorial" ? tutorialLayer : null;
  vm.createContext(context);
  vm.runInContext([
    functionSlice("function renderClutchTutorial()", "async function advanceClutchTutorial("),
    functionSlice("async function advanceClutchTutorial(", "function clutchMeta()"),
    functionSlice("function renderClutchDecision()", "function chooseClutchMove(")
  ].join("\n"),context);
  context.renderClutchDecision();
  return {context,bottom,get buttons() { return buttons; },get markup() { return markup; },get selectedMove() { return selectedMove; },tutorialLayer};
}

test("clutch booth host uses a compact, non-scrolling desktop layout",() => {
  assert.match(html,/@media\(min-width:641px\)\{\s*body\.booth-clutch-layout #bottom\{max-height:44vh;overflow:hidden\}/);
  assert.match(html,/\.booth-panel img\{width:min\(17vh,128px\);flex:0 0 min\(17vh,128px\)\}/);
  assert.match(html,/\.booth-info\{flex:1;min-width:0;text-align:left\}/);
  assert.match(inlineScript,/classList\.toggle\("booth-clutch-layout",gameType\s*===\s*"clutch"\)/);
  assert.match(inlineScript,/classList\.remove\("clutch-layout","booth-clutch-layout","clutch-result-layout","clutch-feedback-layout"\)/);
  for (const [width,height] of [[1366,768],[1280,720]]) {
    const qrSide = Math.min(height*.17,128), panelLimit = height*.44;
    assert.ok(qrSide <= 128 && qrSide < panelLimit,`QR fits the compact booth panel at ${width}x${height}`);
  }
});

test("phone-width booth layout keeps its QR and information in a scroll-safe panel",() => {
  assert.match(html,/@media\(max-width:640px\)\{\.booth-panel\{gap:10px;padding:8px\}\.booth-panel img\{width:96px\}/);
  assert.match(html,/#bottom\{margin-top:auto;[^}]*max-height:52vh;overflow-y:auto/);
  assert.match(html,/@media\(max-width:640px\)\{[\s\S]*?#bottom\{grid-column:1;grid-row:4;[^}]*max-height:36vh/);
  assert.match(inlineScript,/<div class="booth-panel"><img src="\$\{data\.qrCode\}"[^>]*><div class="booth-info">/);
});

test("turn feedback gets an unclipped wrapping header while booth QR and controls remain rendered",() => {
  assert.match(html,/body\.clutch-layout\.clutch-feedback-layout #top\{max-height:none;overflow:visible/);
  assert.match(html,/\.clutch-feedback-copy\{[^}]*white-space:normal;overflow-wrap:anywhere/);
  assert.match(html,/body\.clutch-layout\.clutch-feedback-layout #top \.clutch-feedback-copy/);
  const feedback = "Practice only: You ducked and countered. Three sneaking enemies hit you for 30 Health each, so your Health fell by 90. This is the complete practice feedback sentence.";
  const soloClasses = new Set();
  let soloSizes = 0;
  const solo = {
    clutchPracticeActive:true,clutchPracticeBase:clutchEngine.createRound({level:1,seed:77}),clutchState:null,
    clutchLevel:1,clutchStreak:0,clutchFeedback:feedback,
    clutchMoveInfo:{duck:{label:"Duck and counter"}},clutchEngine,
    clutchMeta:() => "",clutchMeters:() => "",
    top_:{innerHTML:""},bottom:{innerHTML:""},size() { soloSizes++; },
    document:{body:{classList:{contains:name => soloClasses.has(name),toggle(name,value) { if (value) soloClasses.add(name); else soloClasses.delete(name); }}}}
  };
  vm.createContext(solo);
  vm.runInContext(functionSlice("function setClutchFeedbackLayout(","function P("),solo);
  vm.runInContext(functionSlice("function renderClutchAnimation(","function finishClutchAnimation("),solo);
  solo.renderClutchAnimation("duck");
  assert.ok(solo.top_.innerHTML.includes(feedback));
  assert.match(solo.top_.innerHTML,/class="clutch-feedback-copy" role="status"/);
  assert.equal(soloClasses.has("clutch-feedback-layout"),true);
  assert.equal(soloSizes,1,"canvas resizes when the feedback header changes arena allocation");
  assert.doesNotMatch(solo.top_.innerHTML,/Try any move\. Nothing is lost\./);

  const elements = {}, boothClasses = new Set();
  let boothSizes = 0;
  const booth = {
    booth:{clutchFeedback:feedback},clutchEngine,clutchMoveInfo:{duck:{label:"Duck and counter"}},
    clutchMeters:() => "<div>Health and Turns</div>",clutchScoreBreakdown:() => "",
    boothClutchMeta:() => "<div>Room Q7K9</div>",renderClutchTutorial() {},
    simulateCrowd() {},finishBoothPractice() {},nextBoothRound() {},home() {},
    top_:{innerHTML:""},bottom:{innerHTML:""},size() { boothSizes++; },document:{body:{classList:{contains:name => boothClasses.has(name),toggle(name,value) { elements.feedbackClass=[name,value]; if (value) boothClasses.add(name); else boothClasses.delete(name); }}}},
    $:id => elements[id] || (elements[id]={onclick:null}),
    updateBoothClutchStats() {},clutchTutorialContext:"solo"
  };
  vm.createContext(booth);
  vm.runInContext(functionSlice("function setClutchFeedbackLayout(","function P("),booth);
  vm.runInContext(functionSlice("function boothClutchMeta(","async function finishBoothTutorial("),booth);
  const state = clutchEngine.createRound({level:4,seed:79});
  booth.renderBoothClutch({
    state,phase:"animation",selectedMove:"duck",roomCode:"Q7K9",roundNumber:4,momentNumber:1,
    qrCode:"qr-image",voteCounts:{duck:2},voteCount:2,secondsLeft:0,durationSeconds:7
  });
  assert.ok(booth.top_.innerHTML.includes(feedback));
  assert.match(booth.top_.innerHTML,/class="clutch-feedback-copy" role="status"/);
  assert.match(booth.bottom.innerHTML,/src="qr-image"/);
  assert.match(booth.bottom.innerHTML,/id="end-booth"/);
  assert.deepEqual(elements.feedbackClass,["clutch-feedback-layout",true]);
  assert.equal(boothSizes,1,"booth canvas resizes when feedback takes extra header space");
});

test("level-end results get enough header space to keep the score line visible",() => {
  assert.match(html,/body\.clutch-result-layout #top\{max-height:46vh\}/);
  assert.match(html,/body\.clutch-layout\.clutch-result-layout #top\{max-height:42vh\}/);
  assert.match(inlineScript,/setClutchResultLayout\(true\)/);
  assert.match(inlineScript,/classList\.remove\([^)]*"clutch-result-layout"/);
});

test("phone layout reserves a Sound row outside the enlarged arena",() => {
  assert.match(html,/@media\(max-width:640px\)\{\s*#stage\{display:grid;grid-template-columns:minmax\(0,1fr\);grid-template-rows:auto auto minmax\(0,1fr\) auto\}/);
  assert.match(html,/#mute\{position:relative;grid-column:1;grid-row:2/);
  assert.match(html,/canvas\{position:relative;grid-column:1;grid-row:3/);
  assert.match(html,/#bottom\{grid-column:1;grid-row:4/);
  assert.match(html,/body\.clutch-layout #stage\{grid-template-rows:auto auto minmax\(0,1fr\) auto\}/);
  assert.match(html,/body\.clutch-layout canvas\{grid-row:3/);
  assert.match(html,/body\.clutch-layout #bottom\{grid-row:4;max-height:34vh;gap:4px;padding-bottom:max\(4px,env\(safe-area-inset-bottom,0px\)\)\}/);
  assert.match(html,/body\.clutch-layout \.clutch-panel\{padding:6px 8px\}/);
  assert.match(html,/body\.clutch-layout \.move-grid\{grid-template-columns:repeat\(3/);
});

test("solo clutch shows exactly three concise counter buttons",() => {
  const harness = makeSoloTutorialHarness(-1);
  assert.deepEqual(harness.buttons.map(button => button.dataset.move).sort(),["duck","flank","stand"]);
  assert.match(harness.markup,/<strong>Stand and shoot<\/strong>/);
  assert.match(harness.markup,/<small>Hold your ground and fire\.<\/small>/);
  assert.match(harness.markup,/<span class="beats-chip">Beats Charging<\/span>/);
  assert.match(harness.markup,/<span class="beats-chip">Beats Waiting<\/span>/);
  assert.match(harness.markup,/<span class="beats-chip">Beats Sneaking<\/span>/);
  assert.doesNotMatch(harness.markup.slice(harness.markup.indexOf(`<div class="move-grid">`)),/\d/);
});

test("clutch canvas scales up robots and draws plan, shot, hit and reduced-motion effects",() => {
  assert.match(inlineScript,/size:2\.3/);
  assert.match(inlineScript,/function drawPlanBadge\(/);
  assert.match(inlineScript,/function clutchPlanFontSize\(width,height\).*?width\/24,height\/12/);
  assert.match(inlineScript,/obstacles\.every\(box =>/);
  assert.match(inlineScript,/function clutchDisplayBases\(/);
  assert.match(inlineScript,/function clutchDamageBounds\(/);
  assert.match(inlineScript,/getEnemyPlanInfo\(plan\)/);
  assert.match(inlineScript,/const identityPoint = \[base\[0\],base\[1\]\+8\*base\[2\]\]/);
  assert.match(inlineScript,/event\.damage/);
  assert.match(inlineScript,/totalHit >= 30/);
  assert.match(inlineScript,/!calm && animation/);
});

test("plan labels fit above engine-generated enemies and clear damage on phone and desktop",() => {
  const context = {clutchEngine};
  vm.createContext(context);
  vm.runInContext(functionSlice("function P(","function drawPlanBadge("),context);
  assert.equal(context.clutchPlanBadgeText(null),"?");
  assert.match(context.clutchPlanBadgeText("sneaking"),/Sneaks round the side/);
  const scenarios = [{width:320,height:220},{width:390,height:260},{width:1366,height:380}];
  for (const scenario of scenarios) for (const [level,enemyCount] of [[1,1],[2,2],[4,3]]) {
    context.W = scenario.width; context.H = scenario.height;
    const before = clutchEngine.createRound({level,seed:`geometry-${scenario.width}-${enemyCount}`});
    const plans = enemyCount === 1 ? ["waiting"] : enemyCount === 2 ? ["charging","waiting"] : ["charging","waiting","sneaking"];
    before.enemies.forEach((enemy,index) => {
      enemy.position = enemyCount === 3 ? [50,45] : enemy.position.slice();
      enemy.plan = plans[index];
    });
    const result = clutchEngine.resolveMove(before,"stand");
    assert.ok(result.events.some(event => event.type === "hit"),"feedback frame includes floating damage");
    for (const frame of ["feedback","next"]) {
      const planFor = enemy => {
        const resolved = result.events.find(event => event.type === "plan-resolved" && event.enemyId === enemy.id);
        const plan = frame === "feedback" && resolved ? resolved.plan : clutchEngine.getEnemyPlan(enemy);
        return plan ? `${clutchEngine.getEnemyPlanInfo(plan).icon} ${clutchEngine.getEnemyPlanInfo(plan).label.replace("Sneaking round","Sneaks round")}` : "?";
      };
      const shownEnemies = frame === "feedback"
        ? result.state.enemies.filter(enemy => enemy.status === "active" || result.events.some(event => event.type === "plan-resolved" && event.enemyId === enemy.id))
        : result.state.enemies.filter(enemy => enemy.status === "active");
      const fontSize = context.clutchPlanFontSize(scenario.width,scenario.height);
      const slotGap = 4, slotWidth = (scenario.width-16-slotGap*(enemyCount-1))/enemyCount;
      const plansShown = shownEnemies.map(enemy => ({enemy,text:planFor(enemy)}));
      const requests = plansShown.map(({enemy,text}) => {
        const maxWidth = scenario.width <= 640 ? Math.max(72,slotWidth-4) : Math.max(72,Math.min(260,scenario.width-20));
        return {enemy,text,...context.clutchPlanBadgeMetrics(text,fontSize,maxWidth,value => value.length*fontSize*.52)};
      });
      const maxBadgeHeight = Math.max(0,...requests.map(request => request.height));
      const actors = [{id:"hero",me:true,position:result.state.hero.position},...result.state.enemies.map(enemy => ({id:enemy.id,me:false,position:enemy.position,status:enemy.status}))];
      const bases = context.clutchDisplayBases(actors,scenario.width,scenario.height,context.P,maxBadgeHeight);
      if (scenario.width<=640) {
        const labelSize = Math.max(11,bases[0][2]*3.2), bottomSafe = 8*bases[0][2]+labelSize*.4+5;
        assert.ok(bases[0][1]>scenario.height*.86,`hero uses more of the phone arena at ${scenario.width}x${scenario.height}`);
        assert.ok(bases[0][1]<=scenario.height-bottomSafe,`hero identity remains inside the phone canvas at ${scenario.width}x${scenario.height}`);
      }
      const occupied = [];
      actors.forEach((actor,index) => {
        const base = bases[index], name = actor.me ? "LONE PLAYER" : actor.status === "eliminated" ? "POWERED DOWN" : "ENEMY";
        const identity = [base[0],base[1]+8*base[2]], nameWidth = name.length*fontSize*.55;
        occupied.push(...context.clutchActorLayoutBounds(base,identity,nameWidth,fontSize*.72,actor.status === "eliminated",actor.me,actor.position[0]<50?1:-1));
      });
      const hits = frame === "feedback" ? result.events.filter(event => event.type === "hit" && event.target === "hero") : [];
      const heroBase = bases[0];
      occupied.push(...context.clutchDamageBounds(hits,heroBase,.25,false));
      const layouts = requests.map(request => {
        const index = actors.findIndex(actor => actor.id === request.enemy.id), base = bases[index];
        const robotBounds = context.clutchActorLayoutBounds(base,[base[0],base[1]+8*base[2]],request.enemy.status === "eliminated" ? 90 : 50,fontSize*.72,request.enemy.status === "eliminated",false,request.enemy.position[0]<50?1:-1)[0];
        const enemyIndex = Number(request.enemy.id.slice(-1))-1;
        const slot = scenario.width <= 640 ? {left:8+enemyIndex*(slotWidth+slotGap),right:8+(enemyIndex+1)*slotWidth+enemyIndex*slotGap} : null;
        return {...request,anchor:[base[0],base[1]-30*base[2]],above:robotBounds.top,slot};
      });
      const placements = context.clutchArrangePlanBadges(layouts,occupied,scenario.width,scenario.height);
      assert.ok(placements,`${enemyCount} ${frame} plan labels fit at ${scenario.width}px`);
      assert.equal(placements.length,shownEnemies.length,`${enemyCount} ${frame} plan labels fit at ${scenario.width}px`);
      for (let index=0;index<placements.length;index++) {
        const placement = placements[index], request = layouts[index];
        assert.ok(placement.left>=8 && placement.top>=8 && placement.right<=scenario.width-8 && placement.bottom<=scenario.height-8,`label stays inside ${scenario.width}px canvas`);
        assert.ok(placement.bottom<=request.above-4,`label remains above its enemy at ${scenario.width}px`);
        for (const box of occupied) assert.equal(context.clutchRectsOverlap(placement,box),false,`label avoids robots, identity tags and damage at ${scenario.width}px`);
        for (const other of placements.slice(index+1)) assert.equal(context.clutchRectsOverlap(placement,other),false,`labels do not overlap at ${scenario.width}px`);
      }
    }
  }
});

test("solo and booth score breakdown labels consolation and omits zero-Health components",() => {
  const context = {};
  vm.createContext(context);
  vm.runInContext(functionSlice("function clutchScoreBreakdown(","function clutchMeters("),context);
  const survivingLoss = context.clutchScoreBreakdown({won:false,total:195,result:25,health:170,turns:0,streakBonus:0});
  assert.match(survivingLoss,/Points earned: 195/);
  assert.match(survivingLoss,/Consolation points 25/);
  assert.match(survivingLoss,/Health points 170/);
  assert.doesNotMatch(survivingLoss,/Win bonus|Turns points|Streak bonus|points 0/);
  const zeroHealthLoss = context.clutchScoreBreakdown({won:false,total:25,result:25,health:0,turns:0,streakBonus:0});
  assert.match(zeroHealthLoss,/Points earned: 25/);
  assert.match(zeroHealthLoss,/Consolation points 25/);
  assert.doesNotMatch(zeroHealthLoss,/Health points|Turns points|Win bonus|points 0/);
  const win = context.clutchScoreBreakdown({won:true,total:490,result:250,health:200,turns:40,streakBonus:0});
  assert.match(win,/Win bonus 250/);
  assert.match(win,/Points earned: 490/);
  assert.doesNotMatch(win,/Streak bonus 0/);
});

test("solo and booth professional stats explain 1v1 and retain multi-enemy statistics",async () => {
  const oneVOne = "In 1v1 situations, one side always wins, so pros win about half.";
  const cases = [
    {enemies:1,stats:null,expected:oneVOne},
    {enemies:2,stats:{version:1,situations:[{enemies:2,timeBucket:"30-59",cases:20,wins:12}]},expected:"Pros win this situation 60% of the time (20 cases)."},
    {enemies:3,stats:{version:1,situations:[{enemies:3,timeBucket:"30-59",cases:20,wins:7}]},expected:"Pros win this situation 35% of the time (20 cases)."},
    {enemies:2,stats:{version:1,situations:[{enemies:2,timeBucket:"30-59",cases:5,wins:2}]},expected:"Pros win this situation: rare situation (fewer than 10 cases)."},
    {enemies:3,stats:null,expected:"Professional stats unavailable."}
  ];

  for (const boothMode of [false,true]) {
    for (const scenario of cases) {
      const state = {enemies:Array.from({length:scenario.enemies},(_,index) => ({id:`enemy-${index+1}`})),maxTurns:4};
      const element = {textContent:""};
      const context = {
        clutchEngine,
        clutchState:state,
        clutchLevel:1,
        mode:"clutch-result",
        loadClutchStats:async () => scenario.stats,
        $:id => id === (boothMode ? "booth-clutch-stats" : "clutch-pro-stats") ? element : null
      };
      if (boothMode) {
        const active = {roundNumber:1,phase:"level-done"};
        context.booth = active;
        vm.createContext(context);
        vm.runInContext(functionSlice("function clutchStatsMessage(","async function updateClutchStats("),context);
        vm.runInContext(functionSlice("function boothClutchSituation(","function renderBoothClutch("),context);
        vm.runInContext(functionSlice("async function updateBoothClutchStats(","function renderBooth("),context);
        await context.updateBoothClutchStats({state,roundNumber:1});
      } else {
        vm.createContext(context);
        vm.runInContext(functionSlice("function clutchStatsMessage(","async function updateClutchStats("),context);
        vm.runInContext(functionSlice("async function updateClutchStats(","function boothStory("),context);
        await context.updateClutchStats();
      }
      assert.equal(element.textContent,scenario.expected,`${boothMode ? "booth" : "solo"}, ${scenario.enemies} enemies`);
    }
  }
});

test("turn display keeps resolved plans with feedback, then clears both at the next vote",() => {
  const context = {clutchEngine,calm:false,performance:{now:() => 1000}};
  vm.createContext(context);
  vm.runInContext(functionSlice("function clutchPlanSnapshot(","function draw(now)"),context);
  vm.runInContext(functionSlice("function syncBoothClutchDisplay(","async function createBooth("),context);

  const before = clutchEngine.createRound({level:5,seed:"display-hidden-plan"});
  before.enemies[0].plan = "waiting";
  assert.equal(clutchEngine.getEnemyPlan(before.enemies[0]),null);
  const result = clutchEngine.resolveMove(before,"stand");
  const active = {clutchState:before,clutchAnimation:null,clutchFeedback:"",clutchResolvedPlans:null};
  const animation = {phase:"animation",state:result.state,events:result.events,selectedMove:"stand"};
  context.syncBoothClutchDisplay(active,animation,"practice",false);
  assert.equal(active.clutchResolvedPlans[before.enemies[0].id],"waiting");
  assert.equal(context.clutchDisplayedPlan(result.state.enemies[0],result.events,active.clutchResolvedPlans),"waiting");
  assert.match(active.clutchFeedback,/waiting in cover hit you for 15 Health/);

  context.syncBoothClutchDisplay(active,{...animation,phase:"voting",events:[]},"animation",false);
  assert.equal(active.clutchAnimation,null);
  assert.equal(active.clutchResolvedPlans,null);
  assert.equal(active.clutchFeedback,"");
  assert.equal(context.clutchDisplayedPlan(result.state.enemies[0],[],active.clutchResolvedPlans),clutchEngine.getEnemyPlan(result.state.enemies[0]));
});

test("solo decision clears the previous result when the next turn begins",() => {
  let rendered = false;
  const context = {
    clutchState:{complete:false,turn:1,decisionSeconds:10},clutchPracticeActive:false,
    clutchResolvedPlans:{"enemy-1":"waiting"},clutchFeedback:"Previous turn feedback.",
    clutchTutorialStep:-1,clutchPauseStarted:0,clutchDeadline:0,secsLeft:0,mode:"clutch-animation",
    document:{body:{classList:{remove(){}}}},setClutchFeedbackLayout() {},setClutchResultLayout() {},performance:{now:() => 1000},
    renderClutchDecision(){ rendered = true; },renderClutchTutorial(){}
  };
  vm.createContext(context);
  vm.runInContext(functionSlice("function beginClutchDecision()","function renderClutchDecision()"),context);
  context.beginClutchDecision();
  assert.equal(context.clutchResolvedPlans,null);
  assert.equal(context.clutchFeedback,"");
  assert.equal(rendered,true);
});

test("moment label never exceeds the level total",() => {
  const context = {
    clutchLevel:1,clutchState:{turn:3,maxTurns:3},clutchStreak:0,mode:"clutch-animation"
  };
  vm.createContext(context);
  vm.runInContext(functionSlice("function clutchMeta()","function clutchMeters("),context);
  assert.match(context.clutchMeta(),/Turn 3\/3/);
});

test("first clutch start waits for one intro Start and the home link can reopen it",() => {
  const rules = {hidden:true,scrollTop:40,innerHTML:""}, startButton = {onclick:null}, values = new Map();
  const context = {
    clutchEngine,clutchConfig:clutchEngine.CLUTCH_DIFFICULTY_CONFIG,clutchIntroSeen:false,
    launches:0,
    localStorage:{getItem:key => values.get(key) || null,setItem:(key,value) => values.set(key,value)},
    document:{body:{classList:{add(){}}}},
    $:id => id === "rules" ? rules : id === "start-clutch-intro" ? startButton : null
  };
  vm.createContext(context);
  vm.runInContext([
    functionSlice("function showClutchIntro(","function startClutch()"),
    functionSlice("function startClutch()","function launchClutch()"),
    "function launchClutch(){ launches++; }"
  ].join("\n"),context);

  context.startClutch();
  assert.equal(context.launches,0,"the level must not launch before Start");
  assert.equal(rules.hidden,false);
  assert.equal((rules.innerHTML.match(/id="start-clutch-intro"/g) || []).length,1);
  for (const phrase of ["gold robot","last one left on your team","every red enemy","Turns left","Health","zero","15","30","Charging","Waiting","Sneaking","Points","streak bonus"]) assert.ok(rules.innerHTML.toLowerCase().includes(phrase.toLowerCase()),`missing intro detail: ${phrase}`);
  assert.doesNotMatch(rules.innerHTML,/bomb|noise|peek|hold|sprint|decoy|plant|defuse/i);
  assert.equal((rules.innerHTML.match(/<button/g) || []).length,1,"intro should have one Start button");
  assert.match(html,/id="how-to-play"/);
  assert.match(inlineScript,/showClutchIntro\(startClutch\)/);

  startButton.onclick();
  assert.equal(context.launches,1);
  assert.equal(values.get("ctc-clutch-intro"),"done");
  context.startClutch();
  assert.equal(context.launches,2,"returning players should skip the one-time card");
});

test("first solo practice is untimed, disposable, and hands off a full scored timer",() => {
  const initial = clutchEngine.createRound({level:1,seed:12345});
  const baseline = JSON.parse(JSON.stringify(initial));
  const context = {
    clutchState:initial,clutchPracticeBase:JSON.parse(JSON.stringify(initial)),clutchPracticeActive:true,
    clutchEngine,clutchConfig:clutchEngine.CLUTCH_DIFFICULTY_CONFIG,clutchLevel:1,clutchStreak:0,
    clutchTutorialStep:-1,clutchDeadline:0,clutchPauseStarted:0,clutchAnimation:null,
    clutchFeedback:"",clutchRunScore:0,clutchRoundScore:null,clutchMoveInfo:Object.fromEntries(Object.keys(clutchEngine.CLUTCH_DIFFICULTY_CONFIG.moves).map(move => [move,clutchEngine.getMoveInfo(move)])),
    mode:"clutch-decision",secsLeft:0,calm:true,
    performance:{now:() => 1000},document:{body:{classList:{remove(){}}}},setClutchFeedbackLayout() {},setClutchResultLayout() {},
    $:() => null,
    top_:{innerHTML:""},bottom:{innerHTML:"",querySelectorAll:() => []},
    renderClutchDecision(){ this.practiceMarkup = true; },renderClutchTutorial(){},renderClutchAnimation(){},
    drawClutchArena(){},tone(){},finishClutchRound(){ throw new Error("practice must not score a round"); },
    clutchMeta:() => "",clutchMeters:() => ""
  };
  vm.createContext(context);
  vm.runInContext([
    functionSlice("function beginClutchDecision()","function renderClutchDecision()"),
    functionSlice("function renderClutchDecision()","function chooseClutchMove("),
    functionSlice("function chooseClutchMove(","function renderClutchAnimation("),
    functionSlice("function finishClutchAnimation()","function finishClutchRound()"),
    functionSlice("function drawClutchFrame(","function drawClutchArena(")
  ].join("\n"),context);

  context.beginClutchDecision();
  assert.equal(context.clutchDeadline,0);
  assert.match(context.top_.innerHTML,/Knock out every enemy/);
  assert.match(context.top_.innerHTML,/Try any move\. Nothing is lost\./);
  assert.match(context.top_.innerHTML,/turns left/i);
  context.drawClutchFrame(100000);
  assert.equal(context.mode,"clutch-decision","the practice timer must never auto-select a move");
  assert.equal(context.secsLeft,12);
  assert.match(inlineScript,/Try any move\. Nothing is lost\./);

  context.chooseClutchMove("stand");
  assert.equal(context.mode,"clutch-animation");
  assert.match(context.top_.innerHTML,/Knock out every enemy/);
  assert.match(context.top_.innerHTML,/Try any move\. Nothing is lost\./);
  assert.notDeepEqual(context.clutchState,baseline,"the preview should animate a resolved copy");
  context.finishClutchAnimation();
  assert.deepEqual(context.clutchState,baseline,"the scored moment starts with the exact original state");
  assert.equal(context.clutchPracticeActive,false);
  assert.equal(context.clutchDeadline,13000);
  assert.equal(context.clutchRoundScore,null);
  assert.equal(context.clutchRunScore,0);
});

test("the retained clutch tutorial contains exactly two steps",() => {
  const start = inlineScript.indexOf("const clutchTutorialSteps = [");
  const end = inlineScript.indexOf("function saveClutchTutorialSeen()",start);
  const steps = inlineScript.slice(start,end);
  assert.equal((steps.match(/\{selector:/g) || []).length,2);
});

for (const ending of [
  {name:"Skip",step:0,skip:true},
  {name:"Got it",step:1,skip:false}
]) {
  test(`solo move can be clicked immediately after tutorial ${ending.name}`,async () => {
    const harness = makeSoloTutorialHarness(ending.step);
    assert.ok(harness.buttons.length > 0);
    assert.ok(harness.buttons.every(button => button.disabled));

    await harness.context.advanceClutchTutorial(ending.skip);

    assert.equal(harness.tutorialLayer.hidden,true);
    assert.equal(harness.context.clutchTutorialStep,-1);
    assert.equal(harness.context.clutchPauseStarted,0);
    assert.equal(harness.context.clutchDeadline,112000);
    const moveButton = harness.buttons.find(button => !button.disabled);
    assert.ok(moveButton,"a legal move button should be enabled after the tour");
    moveButton.onclick();
    assert.equal(harness.selectedMove,moveButton.dataset.move);
  });
}