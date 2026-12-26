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
  assert.match(inlineScript,/classList\.remove\("clutch-layout","booth-clutch-layout","clutch-result-layout"\)/);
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

test("level-end results get enough header space to keep the score line visible",() => {
  assert.match(html,/body\.clutch-result-layout #top\{max-height:46vh\}/);
  assert.match(html,/body\.clutch-layout\.clutch-result-layout #top\{max-height:42vh\}/);
  assert.match(inlineScript,/classList\.add\("clutch-result-layout"\)/);
  assert.match(inlineScript,/classList\.remove\([^)]*"clutch-result-layout"/);
});

test("phone layout reserves a Sound row outside the enlarged arena",() => {
  assert.match(html,/@media\(max-width:640px\)\{\s*#stage\{display:grid;grid-template-columns:minmax\(0,1fr\);grid-template-rows:auto auto minmax\(0,1fr\) auto\}/);
  assert.match(html,/#mute\{position:relative;grid-column:1;grid-row:2/);
  assert.match(html,/canvas\{position:relative;grid-column:1;grid-row:3/);
  assert.match(html,/#bottom\{grid-column:1;grid-row:4/);
  assert.match(html,/body\.clutch-layout #stage\{grid-template-rows:auto auto minmax\(0,1fr\) auto\}/);
  assert.match(html,/body\.clutch-layout canvas\{grid-row:3/);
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
  assert.match(inlineScript,/fontSize = Math\.max\(15,Math\.min\(22/);
  assert.match(inlineScript,/occupied\.every\(box =>/);
  assert.match(inlineScript,/getEnemyPlanInfo\(plan\)/);
  assert.match(inlineScript,/P\(actor\.position\[0\],actor\.position\[1\],-8\)/);
  assert.match(inlineScript,/event\.damage/);
  assert.match(inlineScript,/totalHit >= 30/);
  assert.match(inlineScript,/!calm && animation/);
});

test("losses list only earned points and never label a loss as a win bonus",() => {
  const context = {};
  vm.createContext(context);
  vm.runInContext(functionSlice("function clutchScoreBreakdown(","function clutchMeters("),context);
  const loss = context.clutchScoreBreakdown({won:false,total:315,result:125,health:150,turns:40,streakBonus:0});
  assert.match(loss,/Points earned: 315/);
  assert.match(loss,/Round points 125/);
  assert.doesNotMatch(loss,/Win bonus|Streak bonus|points 0/);
  const win = context.clutchScoreBreakdown({won:true,total:490,result:250,health:200,turns:40,streakBonus:0});
  assert.match(win,/Win bonus 250/);
  assert.doesNotMatch(win,/Streak bonus 0/);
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
    document:{body:{classList:{remove(){}}}},performance:{now:() => 1000},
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
    performance:{now:() => 1000},document:{body:{classList:{remove(){}}}},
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