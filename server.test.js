const test = require("node:test");
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const PRACTICE_ROUNDS = require("./practice-rounds");
const CLUTCH_ENGINE = require("./clutch-engine");
const {createBoothServer,loadRounds} = require("./server");

async function listen(t,options) {
  const {server} = createBoothServer(options);
  await new Promise((resolve,reject) => {
    server.once("error",reject);
    server.listen(0,"127.0.0.1",resolve);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function jsonRequest(base,path,init={}) {
  const response = await fetch(base+path,init);
  return {response,body:await response.json()};
}

async function createRoom(base,gameType=null,options={}) {
  const init = gameType ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({gameType,...options})} : {method:"POST"};
  const {response,body} = await jsonRequest(base,"/api/rooms",init);
  assert.equal(response.status,201);
  assert.match(body.roomCode,/^[A-Z2-9]{6}$/);
  return body;
}

test("private rounds load only from an external local folder and Render stays practice-only",() => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),"ctc-private-rounds-"));
  const privateRound = {...PRACTICE_ROUNDS[0],privateMarker:"private-only"};
  try {
    fs.writeFileSync(path.join(directory,"real-rounds.json"),JSON.stringify([privateRound]));
    const local = loadRounds({env:{CTC_REAL_ROUNDS_DIR:directory,NODE_ENV:"development"},projectRoot:__dirname,practiceRounds:PRACTICE_ROUNDS,warn:()=>{}});
    assert.equal(local[0].privateMarker,"private-only");
    const deployed = loadRounds({env:{CTC_REAL_ROUNDS_DIR:directory,RENDER:"true",NODE_ENV:"production"},projectRoot:__dirname,practiceRounds:PRACTICE_ROUNDS,warn:()=>{}});
    assert.deepEqual(deployed,PRACTICE_ROUNDS);
    const insideProject = loadRounds({env:{CTC_REAL_ROUNDS_DIR:__dirname,NODE_ENV:"development"},projectRoot:__dirname,practiceRounds:PRACTICE_ROUNDS,warn:()=>{}});
    assert.deepEqual(insideProject,PRACTICE_ROUNDS);
  } finally {
    fs.rmSync(directory,{recursive:true,force:true});
  }
});

test("standalone game script parses and shared practice rounds remain available",() => {
  const html = fs.readFileSync(path.join(__dirname,"index.html"),"utf8");
  const inline = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(inline);
  assert.doesNotThrow(() => new vm.Script(inline[1]));
  const phoneHtml = fs.readFileSync(path.join(__dirname,"phone.html"),"utf8");
  const phone = phoneHtml.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(phone);
  assert.doesNotThrow(() => new vm.Script(phone[1]));
  assert.equal(PRACTICE_ROUNDS.length,10);
  assert.match(html,/src="clutch-engine\.js"/);
  assert.match(html,/id="start-clutch"/);
  assert.match(html,/id="start-guess"/);
  assert.match(html,/id="booth-start"/);
  assert.match(html,/id="start-classic-booth"/);
  assert.match(html,/id="start-clutch-booth"/);
  assert.match(html,/id="simulate-crowd"/);
  for (const move of Object.values(CLUTCH_ENGINE.CLUTCH_DIFFICULTY_CONFIG.moves).map(move => move.label)) assert.ok(html.includes(move) || phoneHtml.includes(move) || fs.readFileSync(path.join(__dirname,"clutch-engine.js"),"utf8").includes(move),`missing ${move} move guidance`);
  for (const meter of ["Health","Turns left"]) assert.ok(html.includes(meter),`missing ${meter} meter`);
  assert.match(html,/Enemies sometimes repeat a plan once/);
  assert.match(html,/Try any move\. Nothing is lost\./);
  assert.match(html,/ctc-clutch-intro/);
  assert.match(html,/practice:true/);
  assert.match(html,/Stand and shoot plays automatically/);
  assert.match(html,/getGoal\(state\)/);
  assert.match(html,/Good choice/);
  assert.match(html,/clutchLevel <= 2/);
  assert.match(html,/max-height:52vh/);
  assert.match(html,/body\.clutch-layout #stage\{display:grid/);
  assert.match(html,/function drawPlanBadge/);
  assert.doesNotMatch(html,/Place your bomb|Switch off their bomb|label\("BOMB"/);
  assert.doesNotMatch(html,/enemyies/);
  assert.match(html,/Pros win this situation/);
  assert.match(html,/rare situation/);
  assert.match(html,/Professional stats unavailable/);
  assert.match(phoneHtml,/availableChoices/);
  assert.match(phoneHtml,/payload\.roundNumber/);
  assert.match(phoneHtml,/payload\.momentNumber/);
  assert.match(phoneHtml,/personalMoveStatus/);
  assert.match(phoneHtml,/Quick tour on the big screen/);
  assert.match(phoneHtml,/class="beats-chip"/);
  assert.match(phoneHtml,/src="\/clutch-engine\.js"/);
  assert.match(phoneHtml,/data\.phase === "practice"/);
});

test("round generator writes only to an external output folder",() => {
  const inputDir = fs.mkdtempSync(path.join(os.tmpdir(),"ctc-match-input-"));
  const outputDir = fs.mkdtempSync(path.join(os.tmpdir(),"ctc-round-output-"));
  const generator = path.join(__dirname,"make-rounds.js");
  try {
    const written = spawnSync(process.execPath,[generator,inputDir],{encoding:"utf8",env:{...process.env,CTC_REAL_ROUNDS_DIR:outputDir}});
    assert.equal(written.status,0,written.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(outputDir,"real-rounds.json"),"utf8")),[]);
    const rejected = spawnSync(process.execPath,[generator,inputDir],{encoding:"utf8",env:{...process.env,CTC_REAL_ROUNDS_DIR:__dirname}});
    assert.notEqual(rejected.status,0);
  } finally {
    fs.rmSync(inputDir,{recursive:true,force:true});
    fs.rmSync(outputDir,{recursive:true,force:true});
  }
});

test("rooms isolate votes and phone routes never return round data",async t => {
  let time = 1000;
  const privateRound = {...PRACTICE_ROUNDS[0],privateMarker:"phone-must-not-see-this"};
  const base = await listen(t,{env:{NODE_ENV:"test",PUBLIC_BASE_URL:"https://booth.example"},rounds:[privateRound],now:()=>time,voteMs:1000,splitMs:200,replayMs:300});
  const first = await createRoom(base), second = await createRoom(base);
  assert.notEqual(first.roomCode,second.roomCode);
  assert.equal(first.phoneUrl,`https://booth.example/phone.html?room=${first.roomCode}`);
  assert.match(first.qrCode,/^data:image\/png;base64,/);
  assert.equal(Object.hasOwn(first,"round"),false);

  const phonePath = `/api/rooms/${first.roomCode}/phone?voterId=11111111-1111-4111-8111-111111111111`;
  const phoneBefore = await jsonRequest(base,phonePath);
  assert.equal(phoneBefore.response.status,200);
  assert.equal(Object.hasOwn(phoneBefore.body,"round"),false);
  assert.equal(Object.hasOwn(phoneBefore.body,"answer"),false);
  assert.equal(JSON.stringify(phoneBefore.body).includes(privateRound.privateMarker),false);

  const noToken = await jsonRequest(base,`/api/rooms/${first.roomCode}/screen`);
  assert.equal(noToken.response.status,401);
  const screenPath = `/api/rooms/${first.roomCode}/screen`;
  const screenRequest = () => jsonRequest(base,screenPath,{headers:{"x-room-screen-token":first.screenToken}});
  const screenBefore = await screenRequest();
  assert.equal(screenBefore.body.round.privateMarker,privateRound.privateMarker);
  const phonePage = await fetch(base+"/phone.html");
  assert.equal(phonePage.status,200);
  assert.equal((await phonePage.text()).includes(privateRound.privateMarker),false);
  assert.equal((await fetch(base+"/practice-rounds.js")).status,200);
  assert.equal((await fetch(base+"/clutch-engine.js")).status,200);
  const statsResponse = await fetch(base+"/stats.json");
  assert.equal(statsResponse.status,200);
  const statsBody = await statsResponse.json();
  assert.equal(statsBody.version,1);
  assert.ok(Array.isArray(statsBody.situations));
  assert.ok(statsBody.situations.every(item => Object.keys(item).sort().join(",") === "cases,enemies,timeBucket,wins"));
  for (const route of ["/real-rounds.json","/real-rounds.js","/server.js","/package.json","/.gitignore"]) {
    const response = await fetch(base+route);
    assert.equal(response.status,404,route);
  }
});

test("vote deadline, duplicate rejection, zero-vote split, result timing and next round work",async t => {
  let time = 5000;
  const base = await listen(t,{env:{NODE_ENV:"test"},rounds:[PRACTICE_ROUNDS[0]],now:()=>time,voteMs:1000,splitMs:200,replayMs:300});
  const first = await createRoom(base), empty = await createRoom(base);
  const voterId = "22222222-2222-4222-8222-222222222222", secondVoterId = "44444444-4444-4444-8444-444444444444";
  const votePath = `/api/rooms/${first.roomCode}/votes`;
  const postVote = () => jsonRequest(base,votePath,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({voterId,choice:PRACTICE_ROUNDS[0].answer})});
  assert.equal((await postVote()).response.status,201);
  assert.equal((await postVote()).response.status,409);
  const secondVote = await jsonRequest(base,votePath,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({voterId:secondVoterId,choice:1-PRACTICE_ROUNDS[0].answer})});
  assert.equal(secondVote.response.status,201);

  time += 1000;
  const late = await postVote();
  assert.equal(late.response.status,410);
  const firstScreenPath = `/api/rooms/${first.roomCode}/screen`;
  const firstScreen = await jsonRequest(base,firstScreenPath,{headers:{"x-room-screen-token":first.screenToken}});
  assert.equal(firstScreen.body.phase,"split");
  assert.equal(firstScreen.body.voteCount,2);
  assert.deepEqual(firstScreen.body.percentages,{win:50,lose:50});
  const emptyScreen = await jsonRequest(base,`/api/rooms/${empty.roomCode}/screen`,{headers:{"x-room-screen-token":empty.screenToken}});
  assert.equal(emptyScreen.body.voteCount,0);
  assert.deepEqual(emptyScreen.body.percentages,{win:0,lose:0});
  const statusDuringSplit = await jsonRequest(base,`/api/rooms/${first.roomCode}/phone?voterId=${voterId}`);
  assert.equal(statusDuringSplit.body.correct,null);

  time += 200;
  const statusDuringReplay = await jsonRequest(base,`/api/rooms/${first.roomCode}/phone?voterId=${voterId}`);
  assert.equal(statusDuringReplay.body.phase,"replay");
  assert.equal(statusDuringReplay.body.correct,true);
  const secondResult = await jsonRequest(base,`/api/rooms/${first.roomCode}/phone?voterId=${secondVoterId}`);
  assert.equal(secondResult.body.correct,false);
  time += 300;
  const next = await jsonRequest(base,`/api/rooms/${first.roomCode}/next`,{method:"POST",headers:{"x-room-screen-token":first.screenToken}});
  assert.equal(next.response.status,200);
  assert.equal(next.body.roundNumber,2);
  const resetStatus = await jsonRequest(base,`/api/rooms/${first.roomCode}/phone?voterId=${voterId}`);
  assert.equal(resetStatus.body.hasVoted,false);
});

test("simulated voters require the room screen token and count toward the split",async t => {
  let time = 9000;
  const base = await listen(t,{env:{NODE_ENV:"test"},rounds:[PRACTICE_ROUNDS[0]],now:()=>time,voteMs:1000,splitMs:200,replayMs:300});
  const room = await createRoom(base), route = `/api/rooms/${room.roomCode}/simulate`;
  const payload = JSON.stringify({count:25});
  const noToken = await jsonRequest(base,route,{method:"POST",headers:{"Content-Type":"application/json"},body:payload});
  assert.equal(noToken.response.status,401);
  const headers = {"Content-Type":"application/json","x-room-screen-token":room.screenToken};
  const simulated = await jsonRequest(base,route,{method:"POST",headers,body:payload});
  assert.equal(simulated.response.status,201);
  assert.equal(simulated.body.added,25);
  assert.equal(simulated.body.voteCount,25);
  const simulatedId = await jsonRequest(base,`/api/rooms/${room.roomCode}/phone?voterId=33333333-3333-4333-8333-333333333333`);
  assert.equal(simulatedId.body.hasVoted,false);
  time += 1000;
  const screen = await jsonRequest(base,`/api/rooms/${room.roomCode}/screen`,{headers:{"x-room-screen-token":room.screenToken}});
  assert.equal(screen.body.voteCount,25);
  assert.equal(screen.body.percentages.win+screen.body.percentages.lose,100);
  const late = await jsonRequest(base,route,{method:"POST",headers,body:payload});
  assert.equal(late.response.status,410);
});

test("clutch rooms isolate moment votes, resolve ties from the server seed, and keep phone state private",async t => {
  let time = 12000;
  const privateMarkerRound = {...PRACTICE_ROUNDS[0],privateMarker:"private-clutch-round"};
  const base = await listen(t,{env:{NODE_ENV:"test",PUBLIC_BASE_URL:"https://booth.example"},rounds:[privateMarkerRound],practiceRounds:PRACTICE_ROUNDS,now:()=>time,voteMs:1000,clutchAnimationMs:200,seedForRound:()=>98765,choosePracticeRound:()=>PRACTICE_ROUNDS[0]});
  const invalidType = await jsonRequest(base,"/api/rooms",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({gameType:"unknown"})});
  assert.equal(invalidType.response.status,400);
  const first = await createRoom(base,"clutch"), second = await createRoom(base,"clutch");
  assert.equal(first.gameType,"clutch");
  assert.notEqual(first.roomCode,second.roomCode);
  const screenPath = room => `/api/rooms/${room.roomCode}/screen`;
  const screen = room => jsonRequest(base,screenPath(room),{headers:{"x-room-screen-token":room.screenToken}});
  const firstBefore = await screen(first), secondBefore = await screen(second);
  assert.equal(firstBefore.body.phase,"voting");
  assert.equal(firstBefore.body.roundNumber,1);
  assert.equal(firstBefore.body.momentNumber,1);
  assert.equal(firstBefore.body.durationSeconds,12);
  assert.ok(firstBefore.body.availableChoices.includes("stand"));
  assert.deepEqual(firstBefore.body.availableChoices,CLUTCH_ENGINE.getLegalMoves(firstBefore.body.state));
  assert.equal(Object.hasOwn(firstBefore.body.state,"rngState"),false);
  assert.equal(JSON.stringify(firstBefore.body).includes(privateMarkerRound.privateMarker),false);
  const noToken = await jsonRequest(base,screenPath(first));
  assert.equal(noToken.response.status,401);

  const voterA = "11111111-1111-4111-8111-111111111111", voterB = "22222222-2222-4222-8222-222222222222";
  const phonePath = room => `/api/rooms/${room.roomCode}/phone?voterId=${voterA}`;
  const phone = await jsonRequest(base,phonePath(first));
  assert.equal(phone.body.mode,"clutch");
  assert.equal(phone.body.hasVoted,false);
  assert.equal(JSON.stringify(phone.body).includes(privateMarkerRound.privateMarker),false);
  for (const privateField of ["round","state","scene","answer","units","positions","rngState"]) assert.equal(Object.hasOwn(phone.body,privateField),false,privateField);

  const choices = ["stand","flank"];
  const vote = (room,voterId,choice,roundNumber=1,momentNumber=1) => jsonRequest(base,`/api/rooms/${room.roomCode}/votes`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({voterId,roundNumber,momentNumber,choice})});
  assert.equal((await vote(first,voterA,choices[0])).response.status,201);
  assert.equal((await screen(second)).body.voteCount,0);
  assert.equal((await vote(first,voterA,choices[0])).response.status,409);
  assert.equal((await vote(first,voterB,"not-a-move")).response.status,400);
  assert.equal((await vote(first,"33333333-3333-4333-8333-333333333333",choices[0],0,0)).response.status,409);
  assert.equal((await vote(first,"44444444-4444-4444-8444-444444444444",choices[1])).response.status,201);
  assert.equal((await vote(second,voterB,choices[1])).response.status,201);
  assert.equal((await vote(second,voterA,choices[0])).response.status,201);

  const afterVote = await screen(first), isolated = await screen(second);
  assert.equal(afterVote.body.voteCount,2);
  assert.equal(isolated.body.voteCount,2);
  time += 12000;
  const firstAnimation = await screen(first), secondAnimation = await screen(second);
  assert.equal(firstAnimation.body.phase,"animation");
  assert.equal(firstAnimation.body.selectedMove,secondAnimation.body.selectedMove);
  assert.ok(choices.includes(firstAnimation.body.selectedMove));
  const phoneDuringAnimation = await jsonRequest(base,phonePath(first));
  assert.equal(phoneDuringAnimation.body.phase,"animation");
  assert.equal(phoneDuringAnimation.body.hasVoted,true);
  assert.equal(phoneDuringAnimation.body.choice,"stand");
  assert.equal(typeof phoneDuringAnimation.body.played,"boolean");
  for (const privateField of ["round","state","scene","answer","units","positions","events","selectedMove"]) assert.equal(Object.hasOwn(phoneDuringAnimation.body,privateField),false,privateField);
  assert.equal((await vote(first,"55555555-5555-4555-8555-555555555555",choices[0])).response.status,410);

  time += 200;
  const nextMoment = await screen(first);
  assert.equal(nextMoment.body.phase,"voting");
  assert.equal(nextMoment.body.momentNumber,2);
  assert.equal(nextMoment.body.voteCount,0);
  const phoneNextMoment = await jsonRequest(base,phonePath(first));
  assert.equal(phoneNextMoment.body.hasVoted,false);
  assert.equal(phoneNextMoment.body.lastVote.momentNumber,1);
  assert.equal(typeof phoneNextMoment.body.lastVote.played,"boolean");
  assert.equal((await vote(first,"66666666-6666-4666-8666-666666666666",choices[0],1,1)).response.status,409);
});

test("clutch booth practice waits for the host, restores the round, and accepts a fresh scored vote",async t => {
  let time = 24000;
  const base = await listen(t,{env:{NODE_ENV:"test"},practiceRounds:PRACTICE_ROUNDS,now:()=>time,clutchAnimationMs:200,seedForRound:()=>24680,choosePracticeRound:()=>PRACTICE_ROUNDS[0]});
  const room = await createRoom(base,"clutch",{tutorial:true,practice:true});
  const headers = {"x-room-screen-token":room.screenToken};
  const screenPath = `/api/rooms/${room.roomCode}/screen`, screen = () => jsonRequest(base,screenPath,{headers});
  const phonePath = `/api/rooms/${room.roomCode}/phone?voterId=77777777-7777-4777-8777-777777777777`;
  const initial = await screen();
  assert.equal(initial.body.phase,"tutorial");
  assert.equal(initial.body.deadline,0);
  assert.equal(initial.body.secondsLeft,0);
  assert.equal(initial.body.roundScore,null);

  const tutorialStart = await jsonRequest(base,`/api/rooms/${room.roomCode}/tutorial`,{method:"POST",headers});
  assert.equal(tutorialStart.response.status,200);
  assert.equal(tutorialStart.body.phase,"practice");
  assert.equal(tutorialStart.body.deadline,0);
  assert.equal((await jsonRequest(base,phonePath)).body.phase,"practice");

  const before = await screen(), originalState = before.body.state;
  assert.equal(before.body.secondsLeft,0);
  const choices = before.body.availableChoices;
  const simulated = await jsonRequest(base,`/api/rooms/${room.roomCode}/simulate`,{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({count:1})});
  assert.equal(simulated.response.status,201);
  assert.equal(simulated.body.voteCount,1);
  time += 120000;
  assert.equal((await screen()).body.phase,"practice","practice does not time out");

  const phoneStatus = await jsonRequest(base,phonePath);
  assert.equal(phoneStatus.body.hasVoted,false);
  assert.deepEqual(phoneStatus.body.availableChoices,choices);
  for (const privateField of ["state","scene","round","events","selectedMove","rngState"]) assert.equal(Object.hasOwn(phoneStatus.body,privateField),false,privateField);
  const unauthorized = await jsonRequest(base,`/api/rooms/${room.roomCode}/practice`,{method:"POST"});
  assert.equal(unauthorized.response.status,401);

  const voterId = "77777777-7777-4777-8777-777777777777";
  const practiceVote = await jsonRequest(base,`/api/rooms/${room.roomCode}/votes`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({voterId,roundNumber:1,momentNumber:1,choice:choices[0]})});
  assert.equal(practiceVote.response.status,201);
  assert.equal((await jsonRequest(base,`/api/rooms/${room.roomCode}/votes`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({voterId,roundNumber:1,momentNumber:1,choice:choices[0]})})).response.status,409);

  const played = await jsonRequest(base,`/api/rooms/${room.roomCode}/practice`,{method:"POST",headers});
  assert.equal(played.response.status,200);
  assert.equal(played.body.phase,"animation");
  assert.ok(choices.includes(played.body.selectedMove));
  assert.equal((await jsonRequest(base,phonePath)).body.phase,"animation");
  assert.equal((await jsonRequest(base,`/api/rooms/${room.roomCode}/practice`,{method:"POST",headers})).response.status,409);

  time += 200;
  const scoredMoment = await screen();
  assert.equal(scoredMoment.body.phase,"voting");
  assert.equal(scoredMoment.body.roundNumber,1);
  assert.equal(scoredMoment.body.momentNumber,1);
  assert.equal(scoredMoment.body.secondsLeft,12);
  assert.equal(scoredMoment.body.deadline,time+12000);
  assert.equal(scoredMoment.body.voteCount,0);
  assert.deepEqual(scoredMoment.body.state,originalState,"practice must restore the exact initial state");
  assert.equal(scoredMoment.body.roundScore,null);
  assert.equal(scoredMoment.body.runScore,0);

  const afterPractice = await jsonRequest(base,phonePath);
  assert.equal(afterPractice.body.hasVoted,false);
  assert.equal(afterPractice.body.lastVote.practice,true);
  const scoredVote = await jsonRequest(base,`/api/rooms/${room.roomCode}/votes`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({voterId,roundNumber:1,momentNumber:1,choice:choices[0]})});
  assert.equal(scoredVote.response.status,201,"practice votes must not block the scored moment");
});

test("clutch simulation uses legal moves, empty turns default to Stand and shoot, and levels advance only after results",async t => {
  let time = 18000;
  const base = await listen(t,{env:{NODE_ENV:"test"},practiceRounds:PRACTICE_ROUNDS,now:()=>time,voteMs:1000,clutchAnimationMs:100,seedForRound:()=>13579,choosePracticeRound:()=>PRACTICE_ROUNDS[0]});
  const room = await createRoom(base,"clutch"), screenPath = `/api/rooms/${room.roomCode}/screen`;
  const headers = {"x-room-screen-token":room.screenToken}, screen = () => jsonRequest(base,screenPath,{headers});
  const simulatePath = `/api/rooms/${room.roomCode}/simulate`, payload = JSON.stringify({count:20});
  assert.equal((await jsonRequest(base,simulatePath,{method:"POST",headers:{"Content-Type":"application/json"},body:payload})).response.status,401);
  const simulated = await jsonRequest(base,simulatePath,{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:payload});
  assert.equal(simulated.response.status,201);
  assert.equal(simulated.body.voteCount,20);
  const choices = (await screen()).body.availableChoices;
  time += 12000;
  const resolvedSimulation = await screen();
  assert.ok(choices.includes(resolvedSimulation.body.selectedMove));
  assert.equal(resolvedSimulation.body.voteCount,20);

  for (let moment=1;moment<5;moment++) {
    time += 100;
    const voting = await screen();
    assert.equal(voting.body.phase,"voting");
    time += 12000;
    const emptyResult = await screen();
    assert.equal(emptyResult.body.phase,"animation");
    assert.equal(emptyResult.body.selectedMove,"stand");
  }
  time += 100;
  const levelResult = await screen();
  assert.equal(levelResult.body.phase,"level-done");
  assert.equal(levelResult.body.roundScore.won,false);
  const next = await jsonRequest(base,`/api/rooms/${room.roomCode}/next`,{method:"POST",headers});
  assert.equal(next.response.status,200);
  assert.equal(next.body.roundNumber,2);
  assert.equal((await screen()).body.phase,"voting");
  assert.equal((await screen()).body.durationSeconds,10);
});

test("first-time clutch room stays paused through its skippable screen tutorial",async t => {
  let time = 24000;
  const base = await listen(t,{env:{NODE_ENV:"test"},practiceRounds:PRACTICE_ROUNDS,now:()=>time,voteMs:1000,seedForRound:()=>24680,choosePracticeRound:()=>PRACTICE_ROUNDS[0]});
  const room = await createRoom(base,"clutch",{tutorial:true});
  const screenPath = `/api/rooms/${room.roomCode}/screen`, headers = {"x-room-screen-token":room.screenToken};
  const screen = () => jsonRequest(base,screenPath,{headers});
  const tutorial = await screen();
  assert.equal(tutorial.body.phase,"tutorial");
  assert.equal(tutorial.body.secondsLeft,0);
  assert.equal(tutorial.body.availableChoices.length,0);
  const phone = await jsonRequest(base,`/api/rooms/${room.roomCode}/phone?voterId=11111111-1111-4111-8111-111111111111`);
  assert.equal(phone.body.phase,"tutorial");
  for (const privateField of ["state","scene","answer","events","selectedMove"]) assert.equal(Object.hasOwn(phone.body,privateField),false,privateField);
  const vote = await jsonRequest(base,`/api/rooms/${room.roomCode}/votes`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({voterId:"11111111-1111-4111-8111-111111111111",roundNumber:1,momentNumber:1,choice:"stand"})});
  assert.equal(vote.response.status,410);
  const simulate = await jsonRequest(base,`/api/rooms/${room.roomCode}/simulate`,{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({count:5})});
  assert.equal(simulate.response.status,410);
  time += 60000;
  assert.equal((await screen()).body.phase,"tutorial");
  const noToken = await jsonRequest(base,`/api/rooms/${room.roomCode}/tutorial`,{method:"POST"});
  assert.equal(noToken.response.status,401);
  const started = await jsonRequest(base,`/api/rooms/${room.roomCode}/tutorial`,{method:"POST",headers});
  assert.equal(started.response.status,200);
  const voting = await screen();
  assert.equal(voting.body.phase,"voting");
  assert.equal(voting.body.durationSeconds,12);
  assert.equal(voting.body.secondsLeft,12);
  const activeDeadline = voting.body.deadline;
  time += 1000;
  const duplicateStart = await jsonRequest(base,`/api/rooms/${room.roomCode}/tutorial`,{method:"POST",headers});
  assert.equal(duplicateStart.response.status,200);
  assert.equal(duplicateStart.body.deadline,activeDeadline);
  const afterTour = await screen();
  assert.equal(afterTour.body.secondsLeft,11);
  const move = afterTour.body.availableChoices[0], voterId = "99999999-9999-4999-8999-999999999999";
  const moveVote = await jsonRequest(base,`/api/rooms/${room.roomCode}/votes`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({voterId,roundNumber:1,momentNumber:1,choice:move})});
  assert.equal(moveVote.response.status,201);
  time += 11000;
  const resolvedMove = await screen();
  assert.equal(resolvedMove.body.phase,"animation");
  assert.equal(resolvedMove.body.selectedMove,move);
});