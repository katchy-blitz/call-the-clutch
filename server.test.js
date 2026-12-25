const test = require("node:test");
const assert = require("node:assert/strict");
const {spawnSync} = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const PRACTICE_ROUNDS = require("./practice-rounds");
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

async function createRoom(base) {
  const {response,body} = await jsonRequest(base,"/api/rooms",{method:"POST"});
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
  const phone = fs.readFileSync(path.join(__dirname,"phone.html"),"utf8").match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(phone);
  assert.doesNotThrow(() => new vm.Script(phone[1]));
  assert.equal(PRACTICE_ROUNDS.length,10);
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