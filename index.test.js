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
  let buttons = [], selectedMove = null;
  const bottom = {
    set innerHTML(markup) {
      buttons = Array.from(markup.matchAll(/<button class="move-choice[^\"]*" data-move="([a-z]+)"([^>]*)>/g),match => ({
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
    clutchLevel:1,
    clutchConfig:clutchEngine.CLUTCH_DIFFICULTY_CONFIG,
    clutchDeadline:13000,
    clutchPauseStarted:1000,
    clutchTutorialStep:step,
    clutchTutorialContext:"solo",
    clutchTutorialSteps:[],
    clutchFeedback:"",
    clutchMoveInfo:{peek:{label:"Peek",hint:"Shoot"},hold:{label:"Hold",hint:"Wait"},sprint:{label:"Sprint",hint:"Move"},decoy:{label:"Decoy",hint:"Distract"},plant:{label:"Plant",hint:"Plant"},defuse:{label:"Defuse",hint:"Defuse"}},
    clutchMeta:() => "",
    clutchMeters:() => "",
    mode:"clutch-decision",
    top_:{innerHTML:""},bottom,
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
  return {context,bottom,get buttons() { return buttons; },get selectedMove() { return selectedMove; },tutorialLayer};
}

test("clutch booth host uses a compact, non-scrolling desktop layout",() => {
  assert.match(html,/@media\(min-width:641px\)\{\s*body\.booth-clutch-layout #bottom\{max-height:44vh;overflow:hidden\}/);
  assert.match(html,/\.booth-panel img\{width:min\(17vh,128px\);flex:0 0 min\(17vh,128px\)\}/);
  assert.match(inlineScript,/classList\.toggle\("booth-clutch-layout",gameType\s*===\s*"clutch"\)/);
  assert.match(inlineScript,/classList\.remove\("clutch-layout","booth-clutch-layout","clutch-result-layout"\)/);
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

test("moment label never exceeds the level total",() => {
  const context = {
    clutchLevel:1,clutchState:{moment:3,maxMoments:3},clutchStreak:0
  };
  vm.createContext(context);
  vm.runInContext(functionSlice("function clutchMeta()","function clutchMeters("),context);
  assert.match(context.clutchMeta(),/Moment 3\/3/);
});

for (const ending of [
  {name:"Skip",step:0,skip:true},
  {name:"Got it",step:2,skip:false}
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