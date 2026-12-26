const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const {generateStats,timeBucket,resolveInputDirectory} = require("./make-stats");

const at = seconds => new Date(seconds*1000).toISOString();
function record(seconds,event) { return JSON.stringify({occurredAt:at(seconds),events:[event]}); }

function syntheticRound(gameId,winner,complete=true) {
  const teams = [
    {id:`${gameId}-TEAM_PRIVATE_ATTACKERS`,side:"attacker",players:[{id:`${gameId}-PLAYER_PRIVATE_A1"`},{id:`${gameId}-PLAYER_PRIVATE_A2"`}]},
    {id:`${gameId}-TEAM_PRIVATE_DEFENDERS`,side:"defender",players:[{id:`${gameId}-PLAYER_PRIVATE_D1"`},{id:`${gameId}-PLAYER_PRIVATE_D2"`}]}
  ];
  const start = {type:"round-ended-freezetime",includesFullState:true,seriesState:{games:[{id:gameId,started:true,finished:false,teams}]}};
  const events = [
    record(0,start),
    record(50,{type:"player-killed-player",actor:{id:`${gameId}-PLAYER_PRIVATE_D1"`},target:{id:`${gameId}-PLAYER_PRIVATE_A2"`}}),
    record(51,{type:"player-fired",actor:{id:`${gameId}-PLAYER_PRIVATE_A1"`}}),
    record(52,{type:"player-completed-plantBomb",actor:{id:`${gameId}-PLAYER_PRIVATE_A1"`}}),
    record(60,{type:"player-killed-player",actor:{id:`${gameId}-PLAYER_PRIVATE_A1"`},target:{id:`${gameId}-PLAYER_PRIVATE_D2"`}}),
    record(80,{type:"player-fired",actor:{id:`${gameId}-PLAYER_PRIVATE_A1"`}}),
    record(90,{type:"player-fired",actor:{id:`${gameId}-PLAYER_PRIVATE_A1"`}})
  ];
  if (complete) events.push(record(90,{type:"team-won-round",actor:{id:winner}}));
  return events.join("\n")+"\n";
}

test("time buckets use the required remaining-time boundaries",() => {
  assert.equal(timeBucket(0),"0-14");
  assert.equal(timeBucket(14.99),"0-14");
  assert.equal(timeBucket(15),"15-29");
  assert.equal(timeBucket(29.99),"15-29");
  assert.equal(timeBucket(30),"30-59");
  assert.equal(timeBucket(59.99),"30-59");
  assert.equal(timeBucket(60),"60+");
  assert.equal(timeBucket(-1),null);
  assert.deepEqual([1,2,3,6].map(turns => timeBucket(turns*10)),["0-14","15-29","30-59","60+"]);
});

test("streamed synthetic rounds combine sides and planted states, exclude incomplete cases and write aggregates only",async () => {
  const inputDir = fs.mkdtempSync(path.join(os.tmpdir(),"ctc-stats-input-"));
  const outputFile = path.join(inputDir,"stats-output.json");
  const rounds = [
    syntheticRound("game-one","game-one-TEAM_PRIVATE_ATTACKERS"),
    syntheticRound("game-two","game-two-TEAM_PRIVATE_DEFENDERS"),
    syntheticRound("game-incomplete","game-incomplete-TEAM_PRIVATE_ATTACKERS",false)
  ];
  try {
    rounds.forEach((text,index) => {
      const file = path.join(inputDir,`events_${index+1}_grid.jsonl.zst`);
      fs.writeFileSync(file,zlib.zstdCompressSync(Buffer.from(text)));
    });
    const result = await generateStats({inputDir,outputFile,projectRoot:__dirname});
    const output = JSON.parse(fs.readFileSync(outputFile,"utf8"));
    assert.equal(result.filesProcessed,3);
    assert.equal(output.version,1);
    assert.equal(output.situations.length,4);
    assert.deepEqual(Object.keys(output.situations[0]).sort(),["cases","enemies","timeBucket","wins"]);
    assert.deepEqual(output.situations.find(item => item.enemies === 2),{enemies:2,timeBucket:"30-59",cases:2,wins:1});
    assert.deepEqual(output.situations.find(item => item.enemies === 1 && item.timeBucket === "30-59"),{enemies:1,timeBucket:"30-59",cases:4,wins:2});
    assert.deepEqual(output.situations.find(item => item.enemies === 1 && item.timeBucket === "15-29"),{enemies:1,timeBucket:"15-29",cases:4,wins:2});
    assert.deepEqual(output.situations.find(item => item.enemies === 1 && item.timeBucket === "0-14"),{enemies:1,timeBucket:"0-14",cases:4,wins:2});
    const json = JSON.stringify(output);
    assert.doesNotMatch(json,/PLAYER_PRIVATE|TEAM_PRIVATE|game-one|position|occurredAt|events|attacker|defender|planted|side/);
  } finally {
    fs.rmSync(inputDir,{recursive:true,force:true});
  }
});

test("input directories resolving inside the repository are rejected",() => {
  assert.throws(() => resolveInputDirectory(__dirname,__dirname),/outside the project/);
});