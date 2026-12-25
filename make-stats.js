// Usage (Node 22.15+): set CTC_REAL_ROUNDS_DIR to an external folder, then run npm run make-stats.
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");
const zlib = require("node:zlib");

const PROJECT_ROOT = fs.realpathSync(__dirname);
const ROUND_SECONDS = 100;
const BOMB_SECONDS = 45;
const TIME_BUCKET_ORDER = new Map([["0-14",0],["15-29",1],["30-59",2],["60+",3]]);

function isInside(root,target) {
  const relative = path.relative(root,target);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function resolveInputDirectory(candidate,projectRoot=PROJECT_ROOT) {
  if (!candidate) throw new Error("CTC_REAL_ROUNDS_DIR is required");
  const root = fs.realpathSync(projectRoot), directory = fs.realpathSync(path.resolve(candidate));
  if (isInside(root,directory)) throw new Error("CTC_REAL_ROUNDS_DIR must resolve outside the project");
  if (!fs.statSync(directory).isDirectory()) throw new Error("CTC_REAL_ROUNDS_DIR must be a directory");
  return directory;
}

function timeBucket(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return null;
  if (seconds < 15) return "0-14";
  if (seconds < 30) return "15-29";
  if (seconds < 60) return "30-59";
  return "60+";
}

function requireNodeSupport() {
  const [major,minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || major === 22 && minor < 15 || typeof zlib.createZstdDecompress !== "function") {
    throw new Error("make-stats.js requires Node 22.15 or newer with Zstandard support");
  }
}

function activeGame(event) {
  const games = event.seriesState && event.seriesState.games;
  return Array.isArray(games) ? games.filter(game => game.started && !game.finished).at(-1) || null : null;
}

function addFullStatePlayers(game,players,reset) {
  for (const team of game.teams || []) for (const player of team.players || []) {
    if (!player.id) continue;
    const previous = players.get(player.id);
    players.set(player.id,{teamId:team.id,side:team.side,alive:reset || !previous ? true : previous.alive});
  }
}

function remainingSeconds(round,time) {
  return round.planted && round.plantedAt !== null
    ? BOMB_SECONDS-(time-round.plantedAt)/1000
    : ROUND_SECONDS-(time-round.startedAt)/1000;
}

function collectSituations(round,players,time) {
  const alive = Array.from(players.values()).filter(player => player.alive);
  for (const side of ["attacker","defender"]) {
    const lone = alive.filter(player => player.side === side);
    const enemies = alive.filter(player => player.side !== side && (player.side === "attacker" || player.side === "defender")).length;
    if (lone.length !== 1 || enemies < 1 || enemies > 3) continue;
    const bucket = timeBucket(remainingSeconds(round,time));
    if (!bucket) continue;
    const situation = {side,enemies,planted:round.planted,timeBucket:bucket,teamId:lone[0].teamId};
    const key = `${side}|${enemies}|${round.planted ? 1 : 0}|${bucket}`;
    if (!round.situations.has(key)) round.situations.set(key,situation);
  }
}

function aggregateCompletedRound(round,winnerTeamId,aggregate) {
  for (const situation of round.situations.values()) {
    const key = `${situation.side}|${situation.enemies}|${situation.planted ? 1 : 0}|${situation.timeBucket}`;
    let totals = aggregate.get(key);
    if (!totals) {
      totals = {side:situation.side,enemies:situation.enemies,planted:situation.planted,timeBucket:situation.timeBucket,cases:0,wins:0};
      aggregate.set(key,totals);
    }
    totals.cases++;
    if (situation.teamId === winnerTeamId) totals.wins++;
  }
}

function processEvent(event,time,context,aggregate) {
  if (!event || !Number.isFinite(time)) return;
  if (event.type === "series-!started-game") {
    if (context.round && context.round.gameId === event.target?.id) { context.round = null; context.players.clear(); }
    return;
  }

  if (event.includesFullState && (event.type === "round-ended-freezetime" || event.type === "player-completed-plantBomb")) {
    const game = activeGame(event);
    if (game) {
      if (event.type === "round-ended-freezetime") {
        context.players.clear(); addFullStatePlayers(game,context.players,true);
        context.round = {gameId:game.id,startedAt:time,planted:false,plantedAt:null,situations:new Map()};
      } else {
        if (context.round && context.round.gameId === game.id) addFullStatePlayers(game,context.players,false);
      }
    }
  }

  const round = context.round;
  if (!round) return;
  if (event.type === "player-completed-plantBomb") { round.planted = true; round.plantedAt = time; }
  else if (event.type === "player-completed-defuseBomb") { round.planted = false; round.plantedAt = null; }

  const died = /^player-(killed|teamkilled)-player$/.test(event.type || "") ? event.target?.id
    : event.type === "player-selfkilled-player" ? event.actor?.id : null;
  if (died && context.players.has(died)) context.players.get(died).alive = false;
  if (/revived/.test(event.type || "")) {
    const revived = event.target?.id || event.actor?.id;
    if (revived && context.players.has(revived)) context.players.get(revived).alive = true;
  }

  collectSituations(round,context.players,time);
  if (event.type === "team-won-round" && event.actor?.id) {
    aggregateCompletedRound(round,event.actor.id,aggregate);
    context.round = null; context.players.clear();
  }
}

async function processFile(file,aggregate) {
  const source = fs.createReadStream(file), decompressor = zlib.createZstdDecompress();
  const output = source.pipe(decompressor), lines = readline.createInterface({input:output,crlfDelay:Infinity});
  let rejectStream;
  const streamError = new Promise((resolve,reject) => { rejectStream = reject; });
  const fail = error => rejectStream(error);
  source.once("error",fail); decompressor.once("error",fail);
  const context = {players:new Map(),round:null};
  const consume = (async () => {
    for await (const line of lines) {
      if (!line.trim()) continue;
      let envelope;
      try { envelope = JSON.parse(line); }
      catch { throw new Error("Invalid JSONL event record in compressed input"); }
      const time = Date.parse(envelope.occurredAt);
      for (const event of envelope.events || []) processEvent(event,time,context,aggregate);
    }
  })();
  try { await Promise.race([consume,streamError]); }
  finally {
    lines.close(); source.removeListener("error",fail); decompressor.removeListener("error",fail);
    source.destroy(); decompressor.destroy();
  }
}

function sortedSituations(aggregate) {
  return Array.from(aggregate.values()).sort((a,b) => a.side.localeCompare(b.side) || a.enemies-b.enemies || Number(a.planted)-Number(b.planted) || TIME_BUCKET_ORDER.get(a.timeBucket)-TIME_BUCKET_ORDER.get(b.timeBucket));
}

async function generateStats({inputDir=process.env.CTC_REAL_ROUNDS_DIR,outputFile=path.join(PROJECT_ROOT,"stats.json"),projectRoot=PROJECT_ROOT}={}) {
  requireNodeSupport();
  const directory = resolveInputDirectory(inputDir,projectRoot);
  const files = fs.readdirSync(directory).filter(file => /^events_\d+_grid\.jsonl\.zst$/.test(file)).sort();
  const aggregate = new Map();
  for (const file of files) await processFile(path.join(directory,file),aggregate);
  const stats = {version:1,situations:sortedSituations(aggregate)};
  fs.writeFileSync(outputFile,`${JSON.stringify(stats,null,2)}\n`,"utf8");
  return {stats,filesProcessed:files.length};
}

if (require.main === module) {
  generateStats().then(({stats,filesProcessed}) => {
    console.log(`Processed ${filesProcessed} compressed event files; wrote ${stats.situations.length} aggregate situations to stats.json.`);
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {generateStats,timeBucket,resolveInputDirectory};