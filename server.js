const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const QRCode = require("qrcode");
const PRACTICE_ROUNDS = require("./practice-rounds");
const CLUTCH_ENGINE = require("./clutch-engine");

const PROJECT_ROOT = fs.realpathSync(__dirname);
const ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_ROOMS = 100;
const ROOM_TTL_MS = 60 * 60 * 1000;
const MAX_BODY_BYTES = 8192;
const STATIC_FILES = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/phone.html", "phone.html"],
  ["/practice-rounds.js", "practice-rounds.js"],
  ["/clutch-engine.js", "clutch-engine.js"],
  ["/stats.json", "stats.json"]
]);

function isInside(root, target) {
  const relative = path.relative(root,target);
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function validRound(round) {
  return round && (round.answer === 0 || round.answer === 1) && Array.isArray(round.units) && round.units.length > 1 && Array.isArray(round.kills) && typeof round.why === "string";
}

function loadRounds({env=process.env,projectRoot=PROJECT_ROOT,practiceRounds=PRACTICE_ROUNDS,warn=console.warn}={}) {
  if ((env.RENDER && env.RENDER !== "false") || env.RENDER_EXTERNAL_URL || env.NODE_ENV === "production") return practiceRounds;
  const configured = env.CTC_REAL_ROUNDS_DIR;
  if (!configured) return practiceRounds;
  try {
    const root = fs.realpathSync(projectRoot), directory = fs.realpathSync(path.resolve(configured));
    if (isInside(root,directory)) throw new Error("CTC_REAL_ROUNDS_DIR must resolve outside the project");
    const file = fs.realpathSync(path.join(directory,"real-rounds.json"));
    if (isInside(root,file)) throw new Error("Private rounds must resolve outside the project");
    const rounds = JSON.parse(fs.readFileSync(file,"utf8"));
    if (!Array.isArray(rounds) || !rounds.length || !rounds.every(validRound)) throw new Error("real-rounds.json has an invalid format");
    return rounds;
  } catch (error) {
    warn(`Private rounds unavailable; using practice rounds (${error.message}).`);
    return practiceRounds;
  }
}

function duration(value,fallback,min,max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max,Math.max(min,number)) : fallback;
}

function randomCode(rooms) {
  let code;
  do { code = Array.from({length:6},() => ROOM_CHARS[crypto.randomInt(ROOM_CHARS.length)]).join(""); }
  while (rooms.has(code));
  return code;
}

function clone(value) { return JSON.parse(JSON.stringify(value)); }

function sameToken(actual,expected) {
  if (typeof actual !== "string") return false;
  const a = Buffer.from(actual), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a,b);
}

function roomPhase(room,time) {
  if (time < room.deadline) return "voting";
  if (time < room.deadline+room.splitMs) return "split";
  if (time < room.deadline+room.splitMs+room.replayMs) return "replay";
  return "done";
}

function voteCounts(room) {
  let wins = 0;
  for (const vote of room.votes.values()) if (vote.choice === 0) wins++;
  const total = room.votes.size, win = total ? Math.round(wins*100/total) : 0;
  return {total,wins,losses:total-wins,percentages:{win,lose:total ? 100-win : 0}};
}

function clutchVoteCounts(votes) {
  const choices = {};
  for (const vote of votes.values()) choices[vote.choice] = (choices[vote.choice] || 0)+1;
  return {total:votes.size,choices};
}

function createBoothServer(options={}) {
  const env = options.env || process.env, now = options.now || Date.now;
  const rounds = options.rounds || loadRounds({env,projectRoot:options.projectRoot || PROJECT_ROOT,practiceRounds:options.practiceRounds || PRACTICE_ROUNDS,warn:options.warn || console.warn});
  const practiceScenarios = options.practiceRounds || PRACTICE_ROUNDS;
  const voteMs = options.voteMs ?? duration(env.VOTE_SECONDS,20,5,120)*1000;
  const splitMs = options.splitMs ?? 4000, replayMs = options.replayMs ?? 4500;
  const clutchAnimationMs = options.clutchAnimationMs ?? 1100;
  const seedForRound = options.seedForRound || (() => crypto.randomBytes(4).readUInt32LE(0));
  const choosePracticeRound = options.choosePracticeRound || (() => practiceScenarios[crypto.randomInt(practiceScenarios.length)]);
  const rooms = new Map();

  function pruneRooms(time) {
    for (const [code,room] of rooms) if (time-room.createdAt > ROOM_TTL_MS) rooms.delete(code);
  }

  function chooseRound() { return rounds[crypto.randomInt(rounds.length)]; }

  function createClutchState(level) {
    return CLUTCH_ENGINE.createRound({level,seed:seedForRound(),scenario:choosePracticeRound()});
  }

  function startClutchLevel(room,level,time) {
    const state = createClutchState(level);
    room.roundNumber = level; room.momentNumber = 1; room.phase = room.tutorialPending ? "tutorial" : room.practicePending ? "practice" : "voting";
    room.deadline = room.phase === "voting" ? time+state.decisionSeconds*1000 : 0;
    room.votes.clear();
    room.clutch = {...room.clutch,state,events:[],selectedMove:null,voteCounts:{total:0,choices:{}},lastVotes:new Map(),roundScore:null,practiceBase:null,practiceActive:false,practiceRngState:room.practicePending ? state.rngState : null};
  }

  function chooseClutchMove(state,votes) {
    const counts = clutchVoteCounts(votes);
    if (!counts.total) return {state,move:"stand",counts};
    const highest = Math.max(...Object.values(counts.choices));
    const tied = Object.keys(counts.choices).filter(choice => counts.choices[choice] === highest).sort();
    if (tied.length === 1) return {state,move:tied[0],counts};
    const selected = CLUTCH_ENGINE.chooseSeeded(state,tied);
    return {state:selected.state,move:selected.choice,counts};
  }

  function resolveClutchMoment(room,time) {
    const state = room.clutch.state;
    const selected = chooseClutchMove(state,room.votes);
    let selectedMove = selected.move;
    room.clutch.state = selected.state;
    const legal = CLUTCH_ENGINE.getLegalMoves(room.clutch.state);
    if (!legal.includes(selectedMove)) selectedMove = "stand";
    const resolved = CLUTCH_ENGINE.resolveMove(room.clutch.state,selectedMove);
    room.clutch.state = resolved.state; room.clutch.events = resolved.events;
    room.clutch.selectedMove = selectedMove; room.clutch.voteCounts = selected.counts; room.clutch.practiceActive = false;
    room.phase = "animation"; room.deadline = time+clutchAnimationMs;
  }

  function resolveClutchPractice(room,time) {
    const original = room.clutch.state, practiceState = clone(original);
    if (room.clutch.practiceRngState !== null) practiceState.rngState = room.clutch.practiceRngState;
    const selected = chooseClutchMove(practiceState,room.votes);
    const resolved = CLUTCH_ENGINE.resolveMove(selected.state,selected.move);
    room.clutch.practiceBase = clone(original); room.clutch.practiceActive = true;
    room.clutch.state = resolved.state; room.clutch.events = resolved.events;
    room.clutch.selectedMove = selected.move; room.clutch.voteCounts = selected.counts;
    room.phase = "animation"; room.deadline = time+clutchAnimationMs;
  }

  function advanceClutchRoom(room,time) {
    if (room.gameType !== "clutch") return;
    if (room.phase === "voting") {
      if (time >= room.deadline) resolveClutchMoment(room,time);
      return;
    }
    if (room.phase !== "animation" || time < room.deadline) return;
    room.clutch.lastVotes = new Map(Array.from(room.votes,([voterId,vote]) => [voterId,{...vote,played:vote.choice === room.clutch.selectedMove,practice:room.clutch.practiceActive}]));
    room.votes.clear();
    if (room.clutch.practiceActive) {
      room.clutch.state = room.clutch.practiceBase; room.clutch.practiceBase = null; room.clutch.practiceActive = false; room.clutch.practiceRngState = null;
      room.practicePending = false; room.momentNumber = 1; room.phase = "voting";
      room.deadline = time+room.clutch.state.decisionSeconds*1000;
      room.clutch.events = []; room.clutch.selectedMove = null; room.clutch.voteCounts = {total:0,choices:{}};
      return;
    }
    if (room.clutch.state.complete) {
      room.clutch.streak = room.clutch.state.won ? room.clutch.streak+1 : 0;
      room.clutch.roundScore = CLUTCH_ENGINE.scoreRound(room.clutch.state,room.clutch.streak);
      room.clutch.runScore = (room.clutch.runScore || 0)+room.clutch.roundScore.total;
      room.phase = room.roundNumber >= CLUTCH_ENGINE.CLUTCH_DIFFICULTY_CONFIG.levels.length ? "done" : "level-done";
      room.deadline = time;
    } else {
      room.momentNumber++; room.phase = "voting"; room.deadline = time+room.clutch.state.decisionSeconds*1000;
      room.clutch.events = []; room.clutch.selectedMove = null; room.clutch.voteCounts = {total:0,choices:{}};
    }
  }

  function findRoom(code) { return /^[A-Z0-9]{6}$/i.test(code || "") ? rooms.get(code.toUpperCase()) : null; }

  function getBaseUrl(req) {
    const configured = env.PUBLIC_BASE_URL || env.RENDER_EXTERNAL_URL;
    if (configured) return configured.replace(/\/+$/g, "");
    const protocol = req.socket.encrypted ? "https" : "http";
    return `${protocol}://${req.headers.host || "localhost"}`;
  }

  function screenData(room,time) {
    if (room.gameType === "clutch") {
      advanceClutchRoom(room,time);
      const state = {...room.clutch.state}; delete state.rngState;
      const counts = room.phase === "voting" || room.phase === "practice" || room.phase === "animation" ? clutchVoteCounts(room.votes) : room.clutch.voteCounts;
      return {
        roomCode:room.code,
        gameType:"clutch",
        roundNumber:room.roundNumber,
        momentNumber:room.momentNumber,
        phase:room.phase,
        deadline:room.deadline,
        durationSeconds:room.clutch.state.decisionSeconds,
        secondsLeft:room.phase === "voting" || room.phase === "animation" ? Math.max(0,Math.ceil((room.deadline-time)/1000)) : 0,
        voteCount:counts.total,
        voteCounts:counts.choices,
        availableChoices:room.phase === "voting" || room.phase === "practice" ? CLUTCH_ENGINE.getLegalMoves(room.clutch.state) : [],
        selectedMove:room.clutch.selectedMove,
        events:room.phase === "animation" ? room.clutch.events : [],
        state,
        roundScore:room.clutch.roundScore,
        runScore:room.clutch.runScore || 0,
        streak:room.clutch.streak,
        phoneUrl:room.phoneUrl,
        qrCode:room.qrCode
      };
    }
    const phase = roomPhase(room,time), counts = voteCounts(room);
    return {
      roomCode:room.code,
      roundNumber:room.roundNumber,
      phase,
      deadline:room.deadline,
      durationSeconds:Math.ceil(room.voteMs/1000),
      secondsLeft:phase === "voting" ? Math.max(0,Math.ceil((room.deadline-time)/1000)) : 0,
      voteCount:counts.total,
      percentages:phase === "voting" ? null : counts.percentages,
      round:room.round,
      phoneUrl:room.phoneUrl,
      qrCode:room.qrCode
    };
  }

  function phoneStatus(room,voterId,time) {
    if (room.gameType === "clutch") {
      advanceClutchRoom(room,time);
      const currentVote = room.votes.get(voterId), previousVote = room.clutch.lastVotes.get(voterId), phase = room.phase;
      return {
        roomCode:room.code,
        mode:"clutch",
        phase,
        roundNumber:room.roundNumber,
        momentNumber:room.momentNumber,
        deadline:room.deadline,
        secondsLeft:phase === "voting" ? Math.max(0,Math.ceil((room.deadline-time)/1000)) : 0,
        availableChoices:phase === "voting" || phase === "practice" ? CLUTCH_ENGINE.getLegalMoves(room.clutch.state) : [],
        hasVoted:!!currentVote,
        choice:currentVote ? currentVote.choice : null,
        played:currentVote && phase === "animation" ? currentVote.choice === room.clutch.selectedMove : null,
        lastVote:previousVote && previousVote.roundNumber === room.roundNumber ? {roundNumber:previousVote.roundNumber,momentNumber:previousVote.momentNumber,choice:previousVote.choice,played:previousVote.played,practice:previousVote.practice === true} : null
      };
    }
    const phase = roomPhase(room,time), vote = room.votes.get(voterId), resultReady = phase === "replay" || phase === "done";
    return {
      roomCode:room.code,
      roundNumber:room.roundNumber,
      phase,
      durationSeconds:Math.ceil(room.voteMs/1000),
      secondsLeft:phase === "voting" ? Math.max(0,Math.ceil((room.deadline-time)/1000)) : 0,
      hasVoted:!!vote,
      correct:resultReady && vote ? vote.choice === room.round.answer : null
    };
  }

  function sendJson(res,status,data) {
    res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"});
    res.end(JSON.stringify(data));
  }

  async function readJson(req) {
    if (!req.headers["content-type"]?.toLowerCase().startsWith("application/json")) throw Object.assign(new Error("JSON required"),{status:415});
    const chunks = []; let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) throw Object.assign(new Error("Request too large"),{status:413});
      chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
    catch { throw Object.assign(new Error("Invalid JSON"),{status:400}); }
  }

  async function handle(req,res) {
    let url;
    try { url = new URL(req.url,"http://localhost"); }
    catch { return sendJson(res,400,{error:"Bad request"}); }
    const time = now();

    if (req.method === "GET" && url.pathname === "/api/health") return sendJson(res,200,{ok:true});

    if (req.method === "POST" && url.pathname === "/api/rooms") {
      pruneRooms(time);
      if (rooms.size >= MAX_ROOMS) return sendJson(res,503,{error:"Room limit reached"});
      const body = req.headers["content-type"] ? await readJson(req) : null;
      if (body !== null && (!body || typeof body !== "object" || Array.isArray(body))) return sendJson(res,400,{error:"Invalid room options"});
      const gameType = body?.gameType ?? "classic";
      if (gameType !== "classic" && gameType !== "clutch") return sendJson(res,400,{error:"Invalid game type"});
      if (body?.tutorial !== undefined && typeof body.tutorial !== "boolean") return sendJson(res,400,{error:"Invalid tutorial option"});
      if (body?.practice !== undefined && typeof body.practice !== "boolean") return sendJson(res,400,{error:"Invalid practice option"});
      const code = randomCode(rooms), screenToken = crypto.randomBytes(32).toString("base64url");
      const phoneUrl = new URL("/phone.html",getBaseUrl(req)); phoneUrl.searchParams.set("room",code);
      const room = {code,screenToken,gameType,roundNumber:1,round:gameType === "classic" ? chooseRound() : null,votes:new Map(),createdAt:time,deadline:time+voteMs,voteMs,splitMs,replayMs,phoneUrl:phoneUrl.toString(),qrCode:null};
      if (gameType === "clutch") {
        room.tutorialPending = body?.tutorial === true;
        room.practicePending = body?.practice === true;
        room.momentNumber = 1; room.phase = room.tutorialPending ? "tutorial" : room.practicePending ? "practice" : "voting";
        const state = createClutchState(1);
        room.clutch = {state,events:[],selectedMove:null,voteCounts:{total:0,choices:{}},lastVotes:new Map(),streak:0,roundScore:null,runScore:0,practiceBase:null,practiceActive:false,practiceRngState:room.practicePending ? state.rngState : null};
        room.deadline = room.phase === "voting" ? time+room.clutch.state.decisionSeconds*1000 : 0;
      }
      rooms.set(code,room);
      try { room.qrCode = await QRCode.toDataURL(phoneUrl.toString(),{width:256,margin:1,errorCorrectionLevel:"M"}); }
      catch (error) { rooms.delete(code); throw error; }
      const response = {roomCode:code,screenToken,phoneUrl:room.phoneUrl,qrCode:room.qrCode};
      if (gameType === "clutch") response.gameType = gameType;
      return sendJson(res,201,response);
    }

    const screenRoute = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/screen$/i);
    if (screenRoute && req.method === "GET") {
      const room = findRoom(screenRoute[1]);
      if (!room) return sendJson(res,404,{error:"Room not found"});
      if (!sameToken(req.headers["x-room-screen-token"],room.screenToken)) return sendJson(res,401,{error:"Screen access required"});
      return sendJson(res,200,screenData(room,time));
    }

    const nextRoute = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/next$/i);
    if (nextRoute && req.method === "POST") {
      const room = findRoom(nextRoute[1]);
      if (!room) return sendJson(res,404,{error:"Room not found"});
      if (!sameToken(req.headers["x-room-screen-token"],room.screenToken)) return sendJson(res,401,{error:"Screen access required"});
      if (room.gameType === "clutch") {
        const time = now(); advanceClutchRoom(room,time);
        if (room.phase !== "level-done") return sendJson(res,409,{error:"Level is still active"});
        startClutchLevel(room,room.roundNumber+1,time);
        return sendJson(res,200,{roomCode:room.code,gameType:"clutch",roundNumber:room.roundNumber,momentNumber:room.momentNumber});
      }
      if (roomPhase(room,time) !== "done") return sendJson(res,409,{error:"Round is still active"});
      room.roundNumber++; room.round = chooseRound(); room.votes.clear(); room.deadline = time+voteMs;
      return sendJson(res,200,{roomCode:room.code,roundNumber:room.roundNumber});
    }

    const tutorialRoute = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/tutorial$/i);
    if (tutorialRoute && req.method === "POST") {
      const room = findRoom(tutorialRoute[1]);
      if (!room) return sendJson(res,404,{error:"Room not found"});
      if (!sameToken(req.headers["x-room-screen-token"],room.screenToken)) return sendJson(res,401,{error:"Screen access required"});
      if (room.gameType !== "clutch") return sendJson(res,409,{error:"Tutorial is not active"});
      if (room.phase !== "tutorial") {
        if (room.tutorialCompleted && (room.phase === "practice" || room.phase === "voting")) return sendJson(res,200,{accepted:true,phase:room.phase,deadline:room.deadline});
        return sendJson(res,409,{error:"Tutorial is not active"});
      }
      const startedAt = now();
      room.tutorialPending = false; room.tutorialCompleted = true; room.phase = room.practicePending ? "practice" : "voting";
      room.deadline = room.phase === "voting" ? startedAt+room.clutch.state.decisionSeconds*1000 : 0;
      return sendJson(res,200,{accepted:true,phase:room.phase,deadline:room.deadline});
    }

    const practiceRoute = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/practice$/i);
    if (practiceRoute && req.method === "POST") {
      const room = findRoom(practiceRoute[1]);
      if (!room) return sendJson(res,404,{error:"Room not found"});
      if (!sameToken(req.headers["x-room-screen-token"],room.screenToken)) return sendJson(res,401,{error:"Screen access required"});
      if (room.gameType !== "clutch" || room.phase !== "practice" || !room.practicePending) return sendJson(res,409,{error:"Practice is not active"});
      resolveClutchPractice(room,now());
      return sendJson(res,200,{accepted:true,phase:room.phase,selectedMove:room.clutch.selectedMove});
    }

    const simulateRoute = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/simulate$/i);
    if (simulateRoute && req.method === "POST") {
      const room = findRoom(simulateRoute[1]);
      if (!room) return sendJson(res,404,{error:"Room not found"});
      if (!sameToken(req.headers["x-room-screen-token"],room.screenToken)) return sendJson(res,401,{error:"Screen access required"});
      const body = await readJson(req);
      if (!body || !Number.isInteger(body.count) || body.count < 1 || body.count > 100) return sendJson(res,400,{error:"Invalid simulation count"});
      const simulationTime = now();
      if (room.gameType === "clutch") advanceClutchRoom(room,simulationTime);
      else if (roomPhase(room,simulationTime) !== "voting") return sendJson(res,410,{error:"Voting has ended"});
      if (room.gameType === "clutch" && room.phase !== "voting" && room.phase !== "practice") return sendJson(res,410,{error:"Voting has ended"});
      if (room.votes.size+body.count > 1000) return sendJson(res,409,{error:"Simulation limit reached"});
      for (let i=0;i<body.count;i++) {
        let voterId;
        do { voterId = `sim-${crypto.randomBytes(16).toString("hex")}`; } while (room.votes.has(voterId));
        if (room.gameType === "clutch") {
          const practice = room.phase === "practice", voteState = practice ? clone(room.clutch.state) : room.clutch.state;
          if (practice && room.clutch.practiceRngState !== null) voteState.rngState = room.clutch.practiceRngState;
          const seeded = CLUTCH_ENGINE.chooseSeeded(voteState,CLUTCH_ENGINE.getLegalMoves(room.clutch.state));
          if (practice) room.clutch.practiceRngState = seeded.state.rngState;
          else room.clutch.state = seeded.state;
          room.votes.set(voterId,{choice:seeded.choice,roundNumber:room.roundNumber,momentNumber:room.momentNumber,simulated:true});
        } else room.votes.set(voterId,{choice:crypto.randomInt(2),simulated:true});
      }
      return sendJson(res,201,{added:body.count,voteCount:room.votes.size});
    }

    const voteRoute = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/votes$/i);
    if (voteRoute && req.method === "POST") {
      const room = findRoom(voteRoute[1]);
      if (!room) return sendJson(res,404,{error:"Room not found"});
      const body = await readJson(req);
      if (!body || typeof body.voterId !== "string" || !/^[A-Za-z0-9_-]{16,80}$/.test(body.voterId)) return sendJson(res,400,{error:"Invalid vote"});
      const votingTime = now();
      if (room.gameType === "clutch") {
        advanceClutchRoom(room,votingTime);
        if (room.phase !== "voting" && room.phase !== "practice") return sendJson(res,410,{error:"Voting has ended"});
        if (!Number.isInteger(body.roundNumber) || !Number.isInteger(body.momentNumber) || body.roundNumber !== room.roundNumber || body.momentNumber !== room.momentNumber) return sendJson(res,409,{error:"Stale vote"});
        if (typeof body.choice !== "string" || !CLUTCH_ENGINE.getLegalMoves(room.clutch.state).includes(body.choice)) return sendJson(res,400,{error:"Invalid move"});
      } else {
        if (body.choice !== 0 && body.choice !== 1) return sendJson(res,400,{error:"Invalid vote"});
        if (roomPhase(room,votingTime) !== "voting") return sendJson(res,410,{error:"Voting has ended"});
      }
      if (room.votes.has(body.voterId)) return sendJson(res,409,{error:"Already voted"});
      room.votes.set(body.voterId,room.gameType === "clutch"
        ? {choice:body.choice,roundNumber:room.roundNumber,momentNumber:room.momentNumber,simulated:false}
        : {choice:body.choice,simulated:false});
      return sendJson(res,201,room.gameType === "clutch" ? {accepted:true,roundNumber:room.roundNumber,momentNumber:room.momentNumber} : {accepted:true});
    }

    const phoneRoute = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/phone$/i);
    if (phoneRoute && req.method === "GET") {
      const room = findRoom(phoneRoute[1]);
      if (!room) return sendJson(res,404,{error:"Room not found"});
      const voterId = url.searchParams.get("voterId");
      if (!voterId || !/^[A-Za-z0-9_-]{16,80}$/.test(voterId)) return sendJson(res,400,{error:"Invalid voter identifier"});
      return sendJson(res,200,phoneStatus(room,voterId,time));
    }

    if (req.method === "GET" && STATIC_FILES.has(url.pathname)) {
      const file = path.join(PROJECT_ROOT,STATIC_FILES.get(url.pathname));
      try {
        const content = fs.readFileSync(file), type = file.endsWith(".js") ? "text/javascript; charset=utf-8" : file.endsWith(".json") ? "application/json; charset=utf-8" : "text/html; charset=utf-8";
        res.writeHead(200,{"Content-Type":type,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"});
        return res.end(content);
      } catch { return sendJson(res,404,{error:"Not found"}); }
    }

    return sendJson(res,404,{error:"Not found"});
  }

  const server = http.createServer((req,res) => {
    handle(req,res).catch(error => {
      if (!res.headersSent) sendJson(res,error.status || 500,{error:error.status ? error.message : "Server error"});
      else res.destroy();
    });
  });
  return {server,rooms};
}

if (require.main === module) {
  const app = createBoothServer();
  app.server.listen(Number(process.env.PORT) || 3000,"0.0.0.0",() => {
    console.log(`Call the Clutch listening on 0.0.0.0:${app.server.address().port}`);
  });
}

module.exports = {createBoothServer,loadRounds,roomPhase,voteCounts};