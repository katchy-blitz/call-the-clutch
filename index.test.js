const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const clutchEngine = require("./clutch-engine");

const html = fs.readFileSync(path.join(__dirname,"index.html"),"utf8");
const inlineScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const phoneHtml = fs.readFileSync(path.join(__dirname,"phone.html"),"utf8");
const phoneScript = phoneHtml.match(/<script>([\s\S]*?)<\/script>/)[1];
const ambienceSource = inlineScript.slice(inlineScript.indexOf("/* sound */"),inlineScript.indexOf("let secsLeft = 99;"));

function makeAmbienceHarness(protocol="https:") {
  let nextTimer = 0;
  const timers = new Map(), contexts = [], classes = new Set(["home-screen"]);
  class MockParam {
    constructor() { this.value = 0; this.events = []; }
    setValueAtTime(value,time) { this.value = value; this.events.push(["set",value,time]); }
    linearRampToValueAtTime(value,time) { this.value = value; this.events.push(["linear",value,time]); }
    exponentialRampToValueAtTime(value,time) { this.value = value; this.events.push(["exponential",value,time]); }
    cancelScheduledValues(time) { this.events.push(["cancel",time]); }
  }
  class MockNode {
    constructor(kind) {
      this.kind = kind; this.connections = []; this.gain = new MockParam(); this.frequency = new MockParam();
      this.detune = new MockParam(); this.Q = new MockParam(); this.threshold = new MockParam(); this.knee = new MockParam();
      this.ratio = new MockParam(); this.attack = new MockParam(); this.release = new MockParam();
      this.stops = 0; this.starts = 0; this.startTimes = []; this.stopTimes = []; this.disconnected = false;
    }
    connect(target) { this.connections.push(target); return target; }
    disconnect() { this.disconnected = true; }
    start(time) { this.starts++; this.startTimes.push(time); }
    stop(time) { this.stops++; this.stopTimes.push(time); }
  }
  class MockAudioContext {
    constructor() { this.state = "suspended"; this.sampleRate = 8000; this.currentTime = 10; this.destination = {}; this.nodes = []; this.resumeCount = 0; contexts.push(this); }
    createGain() { return this.addNode("gain"); }
    createOscillator() { return this.addNode("oscillator"); }
    createBiquadFilter() { return this.addNode("filter"); }
    createDynamicsCompressor() { return this.addNode("compressor"); }
    createBufferSource() { return this.addNode("buffer-source"); }
    createBuffer(channels,length) {
      const channel = new Float32Array(length);
      return {getChannelData:index => index === 0 && channels === 1 ? channel : new Float32Array(length)};
    }
    addNode(kind) { const node = new MockNode(kind); this.nodes.push(node); return node; }
    resume() { this.resumeCount++; this.state = "running"; return Promise.resolve(); }
  }
  const overlay = {hidden:true,onclick:null,focused:false,focus() { this.focused = true; }};
  const mute = {textContent:"Sound on",onclick:null,attributes:{},setAttribute(name,value) { this.attributes[name] = value; }};
  const document = {body:{classList:{add:name => classes.add(name),remove:name => classes.delete(name),contains:name => classes.has(name)}}};
  const context = {
    location:{protocol},window:{AudioContext:MockAudioContext},document,
    $:id => id === "title-overlay" ? overlay : id === "mute" ? mute : null,
    setTimeout(callback,delay) { const id = ++nextTimer; timers.set(id,{callback,delay}); return id; },
    clearTimeout(id) { timers.delete(id); },
    Math
  };
  vm.createContext(context);
  vm.runInContext(ambienceSource,context);
  mute.onclick = context.toggleSound;
  return {
    context,overlay,mute,timers,contexts,
    ambience:() => vm.runInContext("homeAmbience",context),
    runTimer(delay) {
      const entry = [...timers.entries()].find(([,timer]) => timer.delay === delay);
      assert.ok(entry,`expected a timer after ${delay}ms`);
      timers.delete(entry[0]); entry[1].callback();
    },
    advance(seconds) {
      const context = contexts[0];
      assert.ok(context,"expected an audio context before advancing the scheduler");
      context.currentTime += seconds;
      this.runTimer(25);
    }
  };
}

test("main and phone pages include an SVG favicon",() => {
  assert.match(html,/<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,/);
  assert.match(phoneHtml,/<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,/);
});

test("home title overlay is an accessible gesture gate and respects reduced motion",() => {
  assert.match(html,/<button id="title-overlay" aria-label="[^"]+" hidden>[\s\S]*?TAP TO START[\s\S]*?<\/button>/);
  assert.match(html,/#title-overlay\[hidden\]\{display:none\}/);
  assert.match(html,/@media\(prefers-reduced-motion:reduce\)\{\.title-overlay-prompt\{animation:none\}\}/);
  assert.match(inlineScript,/addEventListener\("keydown",\s*e\s*=>\s*\{\s*const overlay = \$\("title-overlay"\);\s*if \(overlay && !overlay\.hidden\) \{ if \(e\.key !== "Tab"\) e\.preventDefault\(\); dismissTitleOverlay\(\);/);
  const harness = makeAmbienceHarness();
  harness.context.enterHomeScreen();
  assert.equal(harness.overlay.hidden,false,"the first home screen reveals the overlay");
  assert.equal(harness.overlay.focused,true,"the full-screen button receives keyboard focus");
  assert.equal(harness.contexts.length,0,"home load alone must not create an AudioContext");
  harness.overlay.onclick();
  assert.equal(harness.overlay.hidden,true);
  assert.equal(harness.contexts.length,1,"the overlay gesture unlocks audio");
  assert.equal(harness.contexts[0].resumeCount,1);
  assert.ok(harness.ambience());
});

test("generated home ambience fades out on mode entry and restarts on return",() => {
  for (const transition of [
    /function startGuess\(\)\s*\{\s*leaveHomeScreen\(\);/,
    /function showBoothOptions\(\)\s*\{\s*leaveHomeScreen\(\);/,
    /function showClutchIntro\(onStart\)\s*\{\s*leaveHomeScreen\(\);/,
    /function createBooth\(gameType,buttonId\)\s*\{\s*leaveHomeScreen\(\);/
  ]) assert.match(inlineScript,transition);
  const harness = makeAmbienceHarness();
  harness.context.enterHomeScreen(); harness.overlay.onclick();
  const first = harness.ambience(), firstMaster = first.master;
  harness.contexts[0].currentTime = 11;
  harness.context.leaveHomeScreen();
  assert.equal(harness.ambience(),null);
  assert.ok(firstMaster.gain.events.some(event => event[0] === "set" && event[1] === .8 && event[2] === 11),"fade-out begins from the scheduled master level");
  assert.ok(firstMaster.gain.events.some(event => event[0] === "linear" && event[1] === 0 && event[2] === 11.8),"mode entry ramps the ambience to silence over 0.8 seconds");
  harness.runTimer(800);
  assert.equal(first.nodes.size,0,"the faded graph is disconnected");
  assert.ok(harness.contexts[0].nodes.every(node => node.disconnected),"all audio nodes are cleaned up");
  harness.context.enterHomeScreen();
  assert.ok(harness.ambience(),"returning home starts a fresh ambience graph");
  assert.equal(harness.overlay.hidden,true,"the one-time title overlay does not return");
  assert.notEqual(harness.ambience().master,firstMaster);
});

test("home battle theme is compressed, loud, and schedules its generated drum and brass loop to AudioContext time",() => {
  const harness = makeAmbienceHarness();
  harness.context.enterHomeScreen(); harness.overlay.onclick();
  const instance = harness.ambience(), context = harness.contexts[0];
  assert.ok(instance.master.gain.events.some(event => event[0] === "linear" && event[1] >= .6),"master gain reaches at least 0.6");
  assert.equal(instance.compressor.threshold.value,-18);
  assert.equal(instance.compressor.ratio.value,4);
  assert.ok(instance.master.connections.includes(instance.compressor));
  assert.ok(instance.compressor.connections.includes(context.destination));
  assert.equal(instance.stepSeconds,.125,"120 BPM sixteenth notes stay on the audio clock");
  assert.equal(instance.loopSteps,128,"the sequence spans eight bars of 4/4");
  assert.ok(context.nodes.some(node => node.kind === "oscillator" && node.frequency.events.some(event => event[0] === "set" && event[1] === 180) && node.frequency.events.some(event => event[0] === "exponential" && event[1] === 70)),"the opening war-drum hit drops from 180 Hz to 70 Hz");
  assert.ok(context.nodes.some(node => node.kind === "filter" && node.frequency.events.some(event => event[0] === "set" && event[1] === 600) && node.frequency.events.some(event => event[0] === "exponential" && event[1] === 2500)),"brass notes open their low-pass filter into the midrange");
  assert.ok(context.nodes.some(node => node.kind === "oscillator" && node.type === "sawtooth" && node.startTimes.includes(10.05)),"the generated brass motif starts on the first scheduled beat");
  harness.advance(.32);
  assert.ok(context.nodes.some(node => node.kind === "filter" && node.type === "highpass" && node.frequency.events.some(event => event[0] === "set" && event[1] === 1750 && event[2] === 10.3)),"the off-beat snare is scheduled at its exact AudioContext timestamp");
  harness.advance(14.9);
  assert.ok(context.nodes.some(node => node.kind === "filter" && node.type === "highpass" && node.frequency.events.some(event => event[0] === "set" && event[1] === 1750 && event[2] > 25)),"the final-bar snare roll is scheduled into the loop restart");
});

test("home Sound control immediately silences generated ambience and only restarts it at home",() => {
  assert.match(inlineScript,/\$\("mute"\)\.onclick = toggleSound/);
  const harness = makeAmbienceHarness();
  harness.context.enterHomeScreen(); harness.overlay.onclick();
  const instance = harness.ambience();
  harness.mute.onclick();
  assert.equal(harness.mute.textContent,"Sound off");
  assert.equal(harness.mute.attributes["aria-pressed"],"true");
  assert.equal(harness.ambience(),null);
  assert.equal(instance.master.gain.value,0,"mute sets master gain to zero immediately");
  assert.equal(instance.nodes.size,0,"mute disconnects all ambience nodes immediately");
  harness.context.leaveHomeScreen();
  harness.mute.onclick();
  assert.equal(harness.mute.textContent,"Sound on");
  assert.equal(harness.ambience(),null,"unmuting in a game does not start menu ambience");
  harness.context.enterHomeScreen();
  assert.ok(harness.ambience(),"unmuted ambience starts again only after returning home");
});

test("file pages skip the title overlay and ambience; audio uses no files or external sources",() => {
  const harness = makeAmbienceHarness("file:");
  harness.context.enterHomeScreen();
  assert.equal(harness.overlay.hidden,true);
  assert.equal(harness.contexts.length,0);
  assert.doesNotMatch(html,/<audio\b/i);
  assert.doesNotMatch(ambienceSource,/https?:\/\/|\.(?:mp3|wav|ogg|m4a|aac)\b/i);
  assert.match(ambienceSource,/createBuffer\(1,noiseLength/);
  assert.match(ambienceSource,/createOscillator\(\)/);
});

function functionSlice(start,end) {
  const startAt = inlineScript.indexOf(start);
  const endAt = inlineScript.indexOf(end,startAt);
  assert.notEqual(startAt,-1,`missing ${start}`);
  assert.notEqual(endAt,-1,`missing ${end}`);
  return inlineScript.slice(startAt,endAt);
}

function phoneFunctionSlice(start,end) {
  const startAt = phoneScript.indexOf(start);
  const endAt = phoneScript.indexOf(end,startAt);
  assert.notEqual(startAt,-1,`missing phone ${start}`);
  assert.notEqual(endAt,-1,`missing phone ${end}`);
  return phoneScript.slice(startAt,endAt);
}

function makeSoloTutorialHarness(step,{practice=false,level=1}={}) {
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
    clutchState:clutchEngine.createRound({level,seed:12345}),
    clutchPracticeActive:practice,
    clutchLevel:level,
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
  assert.match(inlineScript,/classList\.remove\("clutch-layout","booth-clutch-layout","clutch-result-layout","clutch-feedback-layout","clutch-final-layout"\)/);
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

test("final comparison uses phone height without an internally scrolling result area",() => {
  assert.match(html,/\.clutch-comparison\{width:min\(100%,760px\)/);
  assert.match(html,/\.clutch-comparison li\{display:grid;grid-template-columns:minmax\(5rem/);
  assert.match(html,/@media\(max-width:640px\)\{[\s\S]*?\.clutch-comparison li\{grid-template-columns:minmax\(4\.5rem/);
  assert.match(html,/body\.clutch-final-layout #stage\{grid-template-rows:minmax\(0,1fr\) auto\}/);
  assert.match(html,/body\.clutch-final-layout #arena,body\.clutch-final-layout #mute\{display:none\}/);
  assert.match(html,/body\.clutch-final-layout #top\{grid-column:1;grid-row:1;min-height:0;max-height:none;overflow-y:auto/);
  assert.match(html,/body\.clutch-final-layout #bottom\{grid-column:1;grid-row:2;margin-top:0;max-height:40vh;overflow-y:auto/);
  assert.match(html,/@media\(max-width:640px\)\{[\s\S]*?body\.clutch-final-layout #top\{max-height:none;overflow:visible/);
  assert.match(html,/@media\(max-width:640px\)\{[\s\S]*?body\.clutch-final-layout #bottom\{max-height:none;overflow:visible/);
  for (const [width,height] of [[1366,768],[1280,720],[390,844],[375,667]]) {
    const qrSide = width <= 640 ? 96 : Math.min(height*.17,128);
    assert.ok(qrSide < height*.4,`the final booth QR fits the reserved lower panel at ${width}x${height}`);
  }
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
  const harness = makeSoloTutorialHarness(-1,{practice:true});
  assert.deepEqual(harness.buttons.map(button => button.dataset.move).sort(),["duck","flank","stand"]);
  assert.match(harness.markup,/<strong>Stand and shoot<\/strong>/);
  assert.match(harness.markup,/<small>Hold your ground and fire\.<\/small>/);
  assert.match(harness.markup,/<span class="beats-chip">Beats Charging<\/span>/);
  assert.match(harness.markup,/<span class="beats-chip">Beats Waiting<\/span>/);
  assert.match(harness.markup,/<span class="beats-chip">Beats Sneaking<\/span>/);
  assert.doesNotMatch(harness.markup.slice(harness.markup.indexOf(`<div class="move-grid">`)),/\d/);
});

test("counter hints appear only on levels one and two while move text remains clear",() => {
  const duringPractice = makeSoloTutorialHarness(-1,{practice:true});
  assert.match(duringPractice.markup,/Beats Charging/);
  for (const level of [1,2]) {
    const markup = makeSoloTutorialHarness(-1,{level}).markup;
    assert.match(markup,/Beats Charging/);
    assert.match(markup,/Beats Waiting/);
    assert.match(markup,/Beats Sneaking/);
    assert.match(markup,/aria-label="[^"]*Beats/);
  }
  const afterPractice = makeSoloTutorialHarness(-1);
  const levelOneButtons = afterPractice.markup.slice(afterPractice.markup.indexOf(`<div class="move-grid">`));
  assert.doesNotMatch(levelOneButtons,/Good choice|suggested/i,"level-one counter suggestions stay suppressed after practice");
  for (const level of [3,4,5]) {
    const markup = makeSoloTutorialHarness(-1,{level}).markup;
    const moveButtons = markup.slice(markup.indexOf(`<div class="move-grid">`));
    assert.doesNotMatch(moveButtons,/beats-chip|Beats Charging|Beats Waiting|Beats Sneaking/i,`level ${level} buttons do not reveal counters`);
    assert.doesNotMatch(moveButtons,/aria-label="[^"]*Beats/);
    assert.match(moveButtons,/<small>Hold your ground and fire\.<\/small>/);
  }
});

test("booth screen and phone show counter hints only through level two without changing votes",() => {
  const context = {
    clutchEngine,clutchMoveInfo:Object.fromEntries(Object.keys(clutchEngine.CLUTCH_DIFFICULTY_CONFIG.moves).map(move => [move,clutchEngine.getMoveInfo(move)])),
    booth:{clutchFeedback:"",clutchRunResults:{}},clutchTutorialContext:"solo",clutchRunResults:{},
    setClutchFeedbackLayout(){},setClutchFinalLayout(){},clutchMeters:() => "<div>Health and Turns left</div>",
    clutchScoreBreakdown:() => "",boothClutchMeta:() => "<div>Room A1B2</div>",renderClutchTutorial(){},
    simulateCrowd(){},finishBoothPractice(){},nextBoothRound(){},home(){},updateBoothClutchStats(){},
    clutchComparisonMarkup:() => "",top_:{innerHTML:""},bottom:{innerHTML:""},
    $:id => elements[id] || (elements[id]={onclick:null}),
  };
  const elements = {};
  vm.createContext(context);
  vm.runInContext(functionSlice("function boothClutchMeta(","async function finishBoothTutorial("),context);
  vm.runInContext(functionSlice("function renderBoothClutch(","async function finishBoothTutorial("),context);
  const common = {roomCode:"A1B2",momentNumber:1,qrCode:"qr",voteCounts:{stand:2},voteCount:2,secondsLeft:8,durationSeconds:12};
  context.renderBoothClutch({...common,state:clutchEngine.createRound({level:1,seed:313}),roundNumber:1,phase:"practice"});
  assert.match(context.bottom.innerHTML,/Beats Charging/);
  for (const level of [1,2,3,4,5]) {
    context.renderBoothClutch({...common,state:clutchEngine.createRound({level,seed:313}),roundNumber:level,phase:"voting"});
    if (level <= 2) assert.match(context.bottom.innerHTML,/Beats Charging/);
    else assert.doesNotMatch(context.bottom.innerHTML,/beats-chip|Beats Charging|Beats Waiting|Beats Sneaking/i,`level ${level} booth buttons do not reveal counters`);
  }
  assert.match(context.bottom.innerHTML,/src="qr"/);
  assert.match(context.bottom.innerHTML,/Stand and shoot/);
  assert.match(phoneHtml,/const showCounterHints = data\.phase !== "voting" \|\| data\.roundNumber <= 2/);
  assert.match(phoneHtml,/showCounterHints \? `<span class="beats-chip">\$\{info\[2\]\}<\/span>` : ""/);
  assert.match(phoneHtml,/data-choice="\$\{choice\}"/);
  assert.match(phoneHtml,/vote\(button\.dataset\.choice\)/);

  const calls = {dataset:{},innerHTML:"",querySelectorAll:() => []};
  const phoneContext = {
    currentMode:"classic",currentRoundNumber:0,currentMomentNumber:0,buttons:[],
    title:{textContent:""},prompt:{textContent:""},roundLabel:{textContent:""},calls,
    moveNames:Object.fromEntries(Object.keys(clutchEngine.CLUTCH_DIFFICULTY_CONFIG.moves).map(move => {
      const info = clutchEngine.getMoveInfo(move);
      return [move,[info.label,info.description,info.chip]];
    })),
    vote() {},
  };
  vm.createContext(phoneContext);
  vm.runInContext(phoneFunctionSlice("function updateMode(data)","function personalMoveStatus("),phoneContext);
  for (const level of [1,2,3,4,5]) {
    phoneContext.updateMode({mode:"clutch",roundNumber:level,momentNumber:1,phase:"voting",availableChoices:["stand","flank","duck"]});
    assert.equal(/class="beats-chip"/.test(calls.innerHTML),level<=2,`phone level ${level} counter chips`);
    assert.match(calls.innerHTML,/data-choice="stand"/);
    assert.match(calls.innerHTML,/Stand and shoot/);
  }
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
  assert.match(inlineScript,/↯ MAY CHANGE/);
  assert.match(inlineScript,/badge\.mayChange && !calm/);
  assert.match(inlineScript,/height:lines\.length\*fontSize\*1\.15\+14\+\(mayChange\?Math\.max\(8/);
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
      const plansShown = shownEnemies.map(enemy => ({enemy,text:planFor(enemy),mayChange:frame === "next" && enemy.wavering}));
      const requests = plansShown.map(({enemy,text,mayChange}) => {
        const maxWidth = scenario.width <= 640 ? Math.max(72,slotWidth-4) : Math.max(72,Math.min(260,scenario.width-20));
        return {enemy,text,mayChange,...context.clutchPlanBadgeMetrics(text,fontSize,maxWidth,value => value.length*fontSize*.52,mayChange)};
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
        clutchConfig:{levels:[{},{},{},{},{}]},
        clutchRunResults:{1:{played:0,wins:0},2:{played:0,wins:0},3:{played:0,wins:0}},
        mode:"clutch-result",
        loadClutchStats:async () => scenario.stats,
        $:id => id === (boothMode ? "booth-clutch-stats" : "clutch-pro-stats") ? element : null
      };
      if (boothMode) {
        const active = {roundNumber:1,phase:"level-done",clutchState:state};
        context.booth = active;
        vm.createContext(context);
        vm.runInContext(functionSlice("function clutchStatsMessage(","async function updateClutchStats("),context);
        vm.runInContext(functionSlice("function boothClutchSituation(","function renderBoothClutch("),context);
        vm.runInContext(functionSlice("async function updateBoothClutchStats(","function renderBooth("),context);
        await context.updateBoothClutchStats({state,roundNumber:1,phase:"level-done"});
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

test("final comparison uses weighted multi-bucket rates and omits unplayed enemy counts",() => {
  const context = {};
  vm.createContext(context);
  vm.runInContext(functionSlice("function clutchProfessionalRunStats(","function boothStory("),context);
  const stats = {version:1,situations:[
    {enemies:2,timeBucket:"0-14",cases:3,wins:2},
    {enemies:2,timeBucket:"15-29",cases:97,wins:48},
    {enemies:3,timeBucket:"30-59",cases:12,wins:5}
  ]};
  const weighted = context.clutchProfessionalRunStats(stats,2);
  assert.equal(weighted.status,"available");
  assert.equal(weighted.cases,100);
  assert.equal(weighted.wins,50);
  assert.equal(weighted.percent,50,"the percentage must use combined wins/cases, not an average of bucket rates");

  const tally = {1:{played:1,wins:1},2:{played:2,wins:1},3:{played:0,wins:0}};
  const solo = context.clutchComparisonMarkup("You vs the pros",tally,stats,"clutch-comparison");
  assert.match(solo,/<h3>You vs the pros<\/h3>/);
  assert.match(solo,/1 enemy/);
  assert.match(solo,/You: 1 \/ 1 rounds won/);
  assert.match(solo,/1v1 is always even for pros/);
  assert.match(solo,/2 enemies/);
  assert.match(solo,/You: 1 \/ 2 rounds won/);
  assert.match(solo,/Pros win 50% \(100 cases\)/);
  assert.doesNotMatch(solo,/3 enemies/);
  assert.match(solo,/Different game, so this is just for fun\./);

  const booth = context.clutchComparisonMarkup("The crowd vs the pros",tally,stats,"booth-clutch-comparison");
  assert.match(booth,/<h3>The crowd vs the pros<\/h3>/);
  assert.match(booth,/Different game, so this is just for fun\./);
});

test("final comparison reports missing, invalid and zero-case professional stats as unavailable",() => {
  const context = {};
  vm.createContext(context);
  vm.runInContext(functionSlice("function clutchProfessionalRunStats(","function boothStory("),context);
  const invalidCases = [
    null,
    {},
    {version:1,situations:[]},
    {version:1,situations:[{enemies:2,timeBucket:"0-14",cases:0,wins:0}]},
    {version:1,situations:[{enemies:2,timeBucket:"0-14",cases:10,wins:11}]},
    {version:1,situations:[{enemies:2,timeBucket:"0-14",cases:"10",wins:5}]}
  ];
  for (const stats of invalidCases) {
    assert.equal(context.clutchProfessionalRunStats(stats,2).status,"unavailable");
  }
  const oneEnemy = context.clutchProfessionalRunStats(null,1);
  assert.equal(oneEnemy.status,"even");
  const panel = context.clutchComparisonMarkup("You vs the pros",{
    1:{played:1,wins:0},2:{played:1,wins:0},3:{played:0,wins:0}
  },null,"clutch-comparison");
  assert.match(panel,/1v1 is always even for pros/);
  assert.match(panel,/Professional stats unavailable\./);
});

test("comparison panels render only on the final solo and booth results",() => {
  const soloFinalLayouts = [];
  const context = {
    clutchEngine,clutchConfig:{levels:[{},{},{},{},{}]},clutchLevel:4,
    clutchState:clutchEngine.createRound({level:5,seed:"final-panel"}),clutchRoundScore:{total:100},clutchRunScore:100,
    clutchRunResults:{1:{played:1,wins:1},2:{played:0,wins:0},3:{played:0,wins:0}},
    setClutchResultLayout(){},setClutchFinalLayout(enabled) { soloFinalLayouts.push(enabled); },clutchMeta:() => "",clutchScoreBreakdown:() => "",clutchMeters:() => "",
    top_:{innerHTML:""},bottom:{innerHTML:""},$id:null,$:id => ({onclick:null}),
    clutchComparisonMarkup:(title,tally,stats,id) => `<section id="${id}"><h3>${title}</h3></section>`
  };
  vm.createContext(context);
  vm.runInContext(functionSlice("function renderClutchResult()","function clutchStatsMessage("),context);
  context.renderClutchResult();
  assert.doesNotMatch(context.top_.innerHTML,/clutch-comparison/);
  assert.equal(soloFinalLayouts.at(-1),false);
  context.clutchLevel = 5;
  context.renderClutchResult();
  assert.match(context.top_.innerHTML,/id="clutch-comparison"><h3>You vs the pros<\/h3>/);
  assert.match(context.top_.innerHTML,/<p class="clutch-goal">Run complete\.<\/p>/);
  assert.doesNotMatch(context.top_.innerHTML,/Round over\. Get ready for the next one\./);
  assert.equal(soloFinalLayouts.at(-1),true);
  assert.match(context.bottom.innerHTML,/id="clutch-next"/);
  assert.match(context.bottom.innerHTML,/Choose a mode/);

  const elements = {};
  const boothFinalLayouts = [];
  const booth = {
    clutchEngine,booth:{clutchFeedback:""},clutchTutorialContext:"solo",
    clutchMoveInfo:{},clutchMeters:() => "",clutchScoreBreakdown:() => "",boothClutchMeta:() => "",
    setClutchFeedbackLayout(){},setClutchFinalLayout(enabled) { boothFinalLayouts.push(enabled); },renderClutchTutorial(){},updateBoothClutchStats(){},simulateCrowd(){},finishBoothPractice(){},nextBoothRound(){},home(){},
    clutchRunResults:{1:{played:0,wins:0},2:{played:1,wins:1},3:{played:0,wins:0}},
    clutchComparisonMarkup:(title,tally,stats,id) => `<section id="${id}"><h3>${title}</h3></section>`,
    top_:{innerHTML:""},bottom:{innerHTML:""},$:id => elements[id] || (elements[id]={onclick:null})
  };
  vm.createContext(booth);
  vm.runInContext(functionSlice("function renderBoothClutch(data)","async function finishBoothTutorial("),booth);
  const state = clutchEngine.createRound({level:5,seed:"booth-final-panel"});
  const shared = {state,roomCode:"AB12CD",roundNumber:5,momentNumber:1,qrCode:"qr",voteCount:0,voteCounts:{},
    runScore:123,roundScore:{won:true,total:123},gameType:"clutch"};
  booth.renderBoothClutch({...shared,phase:"level-done"});
  assert.doesNotMatch(booth.top_.innerHTML,/booth-clutch-comparison/);
  assert.equal(boothFinalLayouts.at(-1),false);
  booth.renderBoothClutch({...shared,phase:"done"});
  assert.match(booth.top_.innerHTML,/id="booth-clutch-comparison"><h3>The crowd vs the pros<\/h3>/);
  assert.match(booth.top_.innerHTML,/<p class="clutch-goal">Run complete\.<\/p>/);
  assert.doesNotMatch(booth.top_.innerHTML,/Round over\. Get ready for the next one\./);
  assert.equal(boothFinalLayouts.at(-1),true);
  assert.match(booth.bottom.innerHTML,/src="qr"/);
  assert.match(booth.bottom.innerHTML,/id="end-booth"/);
});

test("late professional-stat responses cannot update a new run, room or stale panel",async () => {
  const deferred = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return {promise,resolve};
  };
  const stats = {version:1,situations:[{enemies:2,timeBucket:"0-14",cases:20,wins:11}]};
  const state = clutchEngine.createRound({level:5,seed:"stale-stats"});
  state.enemies = [{id:"a"},{id:"b"}];
  const soloWait = deferred(), soloStat = {textContent:"old"}, oldSoloPanel = {innerHTML:"old panel"};
  let soloPanel = oldSoloPanel;
  const solo = {
    clutchEngine,clutchState:state,clutchLevel:5,clutchConfig:{levels:[{},{},{},{},{}]},mode:"clutch-result",
    clutchRunResults:{1:{played:0,wins:0},2:{played:1,wins:1},3:{played:0,wins:0}},
    loadClutchStats:() => soloWait.promise,
    $:id => id === "clutch-pro-stats" ? soloStat : id === "clutch-comparison" ? soloPanel : null
  };
  vm.createContext(solo);
  vm.runInContext(functionSlice("function clutchProfessionalRunStats(","function boothStory("),solo);
  vm.runInContext(functionSlice("async function updateClutchStats()","function clutchProfessionalRunStats("),solo);
  const soloRequest = solo.updateClutchStats();
  soloPanel = {innerHTML:"replacement panel"};
  soloWait.resolve(stats);
  await soloRequest;
  assert.equal(oldSoloPanel.innerHTML,"old panel");
  assert.equal(soloStat.textContent,"old");

  const newRunWait = deferred();
  solo.loadClutchStats = () => newRunWait.promise;
  const newRunRequest = solo.updateClutchStats();
  solo.clutchState = clutchEngine.createRound({level:5,seed:"new-solo-run"});
  solo.mode = "home";
  newRunWait.resolve(stats);
  await newRunRequest;
  assert.equal(soloStat.textContent,"old","a response from the previous solo run must not update a new screen");

  const boothWait = deferred(), boothStat = {textContent:"old"}, oldBoothPanel = {innerHTML:"old panel"};
  let boothPanel = oldBoothPanel;
  const active = {roundNumber:5,phase:"done",clutchState:state,clutchRunResults:{1:{played:0,wins:0},2:{played:1,wins:1},3:{played:0,wins:0}}};
  const booth = {
    clutchEngine,booth:active,loadClutchStats:() => boothWait.promise,
    $:id => id === "booth-clutch-stats" ? boothStat : id === "booth-clutch-comparison" ? boothPanel : null
  };
  vm.createContext(booth);
  vm.runInContext(functionSlice("function clutchProfessionalRunStats(","function boothStory("),booth);
  vm.runInContext(functionSlice("async function updateBoothClutchStats(","function renderBooth("),booth);
  const boothRequest = booth.updateBoothClutchStats({state,roundNumber:5,phase:"done"});
  booth.booth = {...active};
  boothWait.resolve(stats);
  await boothRequest;
  assert.equal(oldBoothPanel.innerHTML,"old panel");
  assert.equal(boothStat.textContent,"old");

  const panelWait = deferred();
  booth.booth = active;
  booth.loadClutchStats = () => panelWait.promise;
  const panelRequest = booth.updateBoothClutchStats({state,roundNumber:5,phase:"done"});
  boothPanel = {innerHTML:"replacement panel"};
  panelWait.resolve(stats);
  await panelRequest;
  assert.equal(oldBoothPanel.innerHTML,"old panel","a response must not update a detached booth panel");
  assert.equal(boothStat.textContent,"old");
});

test("solo run results count completed scored rounds once and exclude practice",() => {
  const context = {
    clutchPracticeActive:false,clutchState:null,clutchLevel:1,
    clutchRunResults:null,clutchCountedLevels:new Set()
  };
  vm.createContext(context);
  vm.runInContext(functionSlice("function newClutchRunResults()","const clutchTutorialSteps ="),context);
  Object.assign(context,{
    clutchEngine:{scoreRound:() => ({total:0})},clutchStreak:0,clutchRunScore:0,clutchAnimation:null,
    setClutchFeedbackLayout(){},shout(){},renderClutchResult(){},updateClutchStats(){}
  });
  vm.runInContext(functionSlice("function finishClutchRound()","function renderClutchResult()"),context);
  context.clutchRunResults = context.newClutchRunResults();
  context.clutchState = {complete:true,won:true,enemies:[{}]};
  context.finishClutchRound();
  assert.equal(context.clutchRunResults[1].played,1);
  context.finishClutchRound();
  assert.equal(context.clutchRunResults[1].played,1,"a duplicate completion must not count twice");

  context.clutchLevel = 2;
  context.clutchState = {complete:true,won:false,enemies:[{},{}]};
  context.finishClutchRound();
  context.clutchLevel = 3;
  context.clutchState = {complete:true,won:true,enemies:[{},{},{}]};
  context.finishClutchRound();
  context.clutchLevel = 4;
  context.clutchState = {complete:true,won:true,enemies:[{}]};
  context.clutchPracticeActive = true;
  context.finishClutchRound();
  assert.equal(context.clutchRunResults[1].played,1,"practice must not enter the scored tally");
  context.clutchState = {complete:false,won:true,enemies:[{}]};
  context.clutchPracticeActive = false;
  assert.equal(context.recordSoloClutchResult(),false,"an unfinished round must not count");

  assert.deepEqual(JSON.parse(JSON.stringify(context.clutchRunResults)),{
    1:{played:1,wins:1},2:{played:1,wins:0},3:{played:1,wins:1}
  });
});

test("solo launches and booth rooms each start with independent empty tallies",async () => {
  const context = {
    clutchRunResults:{1:{played:2,wins:1},2:{played:1,wins:0},3:{played:0,wins:0}},
    clutchCountedLevels:new Set([1,2]),clutchLevel:4,clutchRunScore:900,clutchStreak:3,clutchFeedback:"old",
    clutchTutorialSeen:true,document:{body:{classList:{add(){}}}},size(){},loadClutchStats(){},leaveHomeScreen(){},
    $:id => id === "rules" ? {hidden:false} : null,startClutchRound(){},
    fetch:async () => ({ok:true,json:async () => ({roomCode:"AB12CD",screenToken:"synthetic"})}),
    booth:null,top_:{innerHTML:""},bottom:{innerHTML:""},mode:"home",scene:null,ROUNDS:[{}],
    AudioContext:undefined,ac:null,showTutorial:false,clutchIntroSeen:true,
    clutchTutorialContext:"solo",clutchTutorialStep:-1,boothTutorialSeen:false,
    documentClassCalls:[],pollBooth(){},
    document:{body:{classList:{add(){},remove(){},toggle(){}}}}
  };
  const startButton = {disabled:false};
  context.$ = id => id === "rules" ? {hidden:false} : id === "start-clutch-booth" ? startButton : null;
  vm.createContext(context);
  vm.runInContext(functionSlice("function newClutchRunResults()","const clutchTutorialSteps ="),context);
  vm.runInContext(functionSlice("function launchClutch()","function startClutchRound()")+"\nfunction startClutchRound() {}",context);
  context.launchClutch();
  assert.deepEqual(JSON.parse(JSON.stringify(context.clutchRunResults)),{
    1:{played:0,wins:0},2:{played:0,wins:0},3:{played:0,wins:0}
  });
  assert.equal(context.clutchCountedLevels.size,0);

  vm.runInContext(functionSlice("async function createBooth(","function startBooth()"),context);
  await context.createBooth("clutch","start-clutch-booth");
  const firstRoom = context.booth;
  assert.deepEqual(JSON.parse(JSON.stringify(firstRoom.clutchRunResults)),{
    1:{played:0,wins:0},2:{played:0,wins:0},3:{played:0,wins:0}
  });
  firstRoom.clutchRunResults[1].played = 1;
  firstRoom.clutchRunResults[1].wins = 1;
  await context.createBooth("clutch","start-clutch-booth");
  assert.notEqual(context.booth,firstRoom);
  assert.deepEqual(JSON.parse(JSON.stringify(context.booth.clutchRunResults)),{
    1:{played:0,wins:0},2:{played:0,wins:0},3:{played:0,wins:0}
  });
});

test("booth polling records scored completion once and ignores practice",async () => {
  let data;
  const active = {
    gameType:"clutch",phase:null,roundNumber:0,momentNumber:0,rendered:false,polling:false,
    clutchRunResults:null,clutchCountedLevels:new Set()
  };
  const context = {
    booth:active,clutchEngine,performance:{now:() => 1000},
    fetch:async () => ({status:200,ok:true,json:async () => data}),
    syncBoothClutchDisplay(){},renderBoothClutch(){},updateBoothClutch(){},
    setTimeout(){return 1},clearTimeout(){},
    mode:"booth-clutch-voting",scene:null
  };
  vm.createContext(context);
  vm.runInContext(functionSlice("function newClutchRunResults()","const clutchTutorialSteps ="),context);
  active.clutchRunResults = context.newClutchRunResults();
  vm.runInContext(functionSlice("async function pollBooth()","function boothClutchMeta(data)"),context);

  const state = count => ({enemies:Array.from({length:count},() => ({}))});
  for (const result of [
    {phase:"practice",roundNumber:1,state:state(1),roundScore:null},
    {phase:"level-done",roundNumber:1,state:state(1),roundScore:{won:true}},
    {phase:"level-done",roundNumber:1,state:state(1),roundScore:{won:true}},
    {phase:"done",roundNumber:1,state:state(1),roundScore:{won:true}},
    {phase:"level-done",roundNumber:2,state:state(2),roundScore:{won:false}}
  ]) {
    data = {gameType:"clutch",momentNumber:1,...result};
    await context.pollBooth();
  }
  assert.deepEqual(JSON.parse(JSON.stringify(active.clutchRunResults)),{
    1:{played:1,wins:1},2:{played:1,wins:0},3:{played:0,wins:0}
  });
});

test("turn display keeps resolved plans with feedback, then clears both at the next vote",() => {
  const context = {clutchEngine,calm:false,performance:{now:() => 1000}};
  vm.createContext(context);
  vm.runInContext(functionSlice("function clutchPlanSnapshot(","function draw(now)"),context);
  vm.runInContext(functionSlice("function syncBoothClutchDisplay(","async function createBooth("),context);

  const before = clutchEngine.createRound({level:5,seed:"display-hidden-plan"});
  before.enemies.forEach(enemy => { enemy.wavering = false; });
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
    document:{body:{classList:{add(){}}}},leaveHomeScreen(){},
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
  for (const phrase of ["gold robot","last one left on your team","every red enemy","Turns left","Health","zero","15","30","Charging","Waiting","Sneaking","Flickering enemies may change their mind.","Points","streak bonus"]) assert.ok(rules.innerHTML.toLowerCase().includes(phrase.toLowerCase()),`missing intro detail: ${phrase}`);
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