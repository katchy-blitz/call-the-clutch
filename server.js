const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const QRCode = require("qrcode");
const PRACTICE_ROUNDS = require("./practice-rounds");

const PROJECT_ROOT = fs.realpathSync(__dirname);
const ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_ROOMS = 100;
const ROOM_TTL_MS = 60 * 60 * 1000;
const MAX_BODY_BYTES = 8192;
const STATIC_FILES = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/phone.html", "phone.html"],
  ["/practice-rounds.js", "practice-rounds.js"]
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

function createBoothServer(options={}) {
  const env = options.env || process.env, now = options.now || Date.now;
  const rounds = options.rounds || loadRounds({env,projectRoot:options.projectRoot || PROJECT_ROOT,practiceRounds:options.practiceRounds || PRACTICE_ROUNDS,warn:options.warn || console.warn});
  const voteMs = options.voteMs ?? duration(env.VOTE_SECONDS,20,5,120)*1000;
  const splitMs = options.splitMs ?? 4000, replayMs = options.replayMs ?? 4500;
  const rooms = new Map();

  function pruneRooms(time) {
    for (const [code,room] of rooms) if (time-room.createdAt > ROOM_TTL_MS) rooms.delete(code);
  }

  function chooseRound() { return rounds[crypto.randomInt(rounds.length)]; }

  function findRoom(code) { return /^[A-Z0-9]{6}$/i.test(code || "") ? rooms.get(code.toUpperCase()) : null; }

  function getBaseUrl(req) {
    const configured = env.PUBLIC_BASE_URL || env.RENDER_EXTERNAL_URL;
    if (configured) return configured.replace(/\/+$/g, "");
    const protocol = req.socket.encrypted ? "https" : "http";
    return `${protocol}://${req.headers.host || "localhost"}`;
  }

  function screenData(room,time) {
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
      const code = randomCode(rooms), screenToken = crypto.randomBytes(32).toString("base64url");
      const phoneUrl = new URL("/phone.html",getBaseUrl(req)); phoneUrl.searchParams.set("room",code);
      const room = {code,screenToken,roundNumber:1,round:chooseRound(),votes:new Map(),createdAt:time,deadline:time+voteMs,voteMs,splitMs,replayMs,phoneUrl:phoneUrl.toString(),qrCode:null};
      rooms.set(code,room);
      try { room.qrCode = await QRCode.toDataURL(phoneUrl.toString(),{width:256,margin:1,errorCorrectionLevel:"M"}); }
      catch (error) { rooms.delete(code); throw error; }
      return sendJson(res,201,{roomCode:code,screenToken,phoneUrl:room.phoneUrl,qrCode:room.qrCode});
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
      if (roomPhase(room,time) !== "done") return sendJson(res,409,{error:"Round is still active"});
      room.roundNumber++; room.round = chooseRound(); room.votes.clear(); room.deadline = time+voteMs;
      return sendJson(res,200,{roomCode:room.code,roundNumber:room.roundNumber});
    }

    const simulateRoute = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/simulate$/i);
    if (simulateRoute && req.method === "POST") {
      const room = findRoom(simulateRoute[1]);
      if (!room) return sendJson(res,404,{error:"Room not found"});
      if (!sameToken(req.headers["x-room-screen-token"],room.screenToken)) return sendJson(res,401,{error:"Screen access required"});
      const body = await readJson(req);
      if (!body || !Number.isInteger(body.count) || body.count < 1 || body.count > 100) return sendJson(res,400,{error:"Invalid simulation count"});
      if (roomPhase(room,now()) !== "voting") return sendJson(res,410,{error:"Voting has ended"});
      if (room.votes.size+body.count > 1000) return sendJson(res,409,{error:"Simulation limit reached"});
      for (let i=0;i<body.count;i++) {
        let voterId;
        do { voterId = `sim-${crypto.randomBytes(16).toString("hex")}`; } while (room.votes.has(voterId));
        room.votes.set(voterId,{choice:crypto.randomInt(2),simulated:true});
      }
      return sendJson(res,201,{added:body.count,voteCount:room.votes.size});
    }

    const voteRoute = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{6})\/votes$/i);
    if (voteRoute && req.method === "POST") {
      const room = findRoom(voteRoute[1]);
      if (!room) return sendJson(res,404,{error:"Room not found"});
      const body = await readJson(req);
      if (!body || typeof body.voterId !== "string" || !/^[A-Za-z0-9_-]{16,80}$/.test(body.voterId) || (body.choice !== 0 && body.choice !== 1)) return sendJson(res,400,{error:"Invalid vote"});
      if (roomPhase(room,now()) !== "voting") return sendJson(res,410,{error:"Voting has ended"});
      if (room.votes.has(body.voterId)) return sendJson(res,409,{error:"Already voted"});
      room.votes.set(body.voterId,{choice:body.choice,simulated:false});
      return sendJson(res,201,{accepted:true});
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
        const content = fs.readFileSync(file), type = file.endsWith(".js") ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8";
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