// Turns GRID match files into external real-rounds.json. The OUTPUT contains licensed data: never commit it.
// Usage (Node 22.15+):  set CTC_REAL_ROUNDS_DIR to an external folder, then node make-rounds.js <folder with .jsonl.zst match files> [seriesId ...]
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const [dir, ...ids] = process.argv.slice(2);
const outputDir = process.env.CTC_REAL_ROUNDS_DIR, projectRoot = fs.realpathSync(__dirname);
const isInside = (root, target) => { const relative = path.relative(root,target); return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)); };
function external(candidate, name) {
  if (!candidate) throw new Error(`${name} is required`);
  const absolute = path.resolve(candidate); let existing = absolute;
  while (!fs.existsSync(existing)) {
    const parent = path.dirname(existing);
    if (parent === existing) throw new Error(`${name} cannot be resolved`);
    existing = parent;
  }
  const canonical = path.resolve(fs.realpathSync(existing),path.relative(existing,absolute));
  if (isInside(projectRoot,canonical)) throw new Error(`${name} must resolve outside the project`);
  return absolute;
}
if (!dir || !outputDir) { console.log('Usage: set CTC_REAL_ROUNDS_DIR to an external folder, then node make-rounds.js <folder> [seriesId ...]'); process.exit(1); }
const inputDir = fs.realpathSync(external(dir,'match folder')), destination = external(outputDir,'CTC_REAL_ROUNDS_DIR');
const files = fs.readdirSync(inputDir).filter(f => /events_\d+_grid\.jsonl\.zst$/.test(f) && (!ids.length || ids.some(i => f.includes(i))));
const out = [];
for (const file of files) {
  const events = zlib.zstdDecompressSync(fs.readFileSync(path.join(inputDir, file)), { maxOutputLength: 2 ** 30 }).toString()
    .split('\n').filter(Boolean).flatMap(l => { const j = JSON.parse(l); return j.events.map(e => (e.t = Date.parse(j.occurredAt), e)); });
  let players = {}, round = null, game = null;
  const found = [];
  const see = (p, t) => { const x = p?.state?.game?.position; if (x && players[p.id]) { players[p.id].pos = x; players[p.id].seen = t; } };
  for (const e of events) {
    if (e.type === 'series-!started-game') { for (let i = found.length - 1; i >= 0; i--) if (found[i].game === e.target.id) found.splice(i, 1); continue; }
    if (e.includesFullState && (e.type === 'round-ended-freezetime' || e.type === 'player-completed-plantBomb')) {
      game = e.seriesState.games.filter(g => g.started && !g.finished).at(-1);
      if (game) {
        if (e.type === 'round-ended-freezetime') { players = {}; round = { start: e.t }; }
        for (const team of game.teams) for (const p of team.players) if (p.position) {
          players[p.id] = { ...players[p.id], team: team.id, side: team.side, pos: p.position, seen: e.t };
          if (e.type === 'round-ended-freezetime') players[p.id].alive = true;
        }
      }
    }
    if (!round) continue;
    if (/^player-(damaged|killed|teamkilled|teamdamaged)-player$/.test(e.type)) { see(e.actor, e.t); see(e.target, e.t); }
    else if (e.type.startsWith('player-')) see(e.actor, e.t);
    if (e.type === 'player-completed-plantBomb') { round.plant = e.t; round.charge = e.actor.state.game?.position || players[e.actor.id]?.pos; }
    if (e.type === 'player-completed-defuseBomb') round.how = 'The charge was defused.';
    if (e.type === 'player-completed-explodeBomb') round.how = 'The charge exploded.';
    if (/revived/.test(e.type)) { const p = players[e.target?.id] || players[e.actor.id]; if (p) p.alive = true; }
    const died = /^player-(killed|teamkilled)-player$/.test(e.type) ? e.target.id : e.type === 'player-selfkilled-player' ? e.actor.id : null;
    if (died && players[died]) {
      players[died].alive = false;
      if (round.snap) { round.snap.deaths.add(died); round.snap.feed.push({ k: e.type === 'player-killed-player' ? e.actor.id : null, v: died, t: e.t }); if (e.type === 'player-killed-player' && e.actor.id === round.snap.hero) round.snap.kills++; }
      else {
        const alive = Object.entries(players).filter(([, p]) => p.alive);
        for (const side of ['attacker', 'defender']) {
          const mine = alive.filter(([, p]) => p.side === side), theirs = alive.filter(([, p]) => p.side !== side);
          if (mine.length === 1 && theirs.length >= 1 && theirs.length <= 3) {
            const age = Math.max(...alive.map(([, p]) => e.t - p.seen)) / 1000;
            const left = Math.round(round.plant ? 45 - (e.t - round.plant) / 1000 : 100 - (e.t - round.start) / 1000);
            if (age <= 20 && left > 3) round.snap = { hero: mine[0][0], team: mine[0][1].team, side, left, planted: !!round.plant, kills: 0, deaths: new Set(), feed: [], t0: e.t,
              enemies: theirs.length, at: alive.map(([id, p]) => ({ id, side: p.side, pos: p.pos })), charge: round.plant ? round.charge : null };
          }
        }
      }
    }
    if (e.type === 'team-won-round' && round.snap) {
      const s = round.snap, won = e.actor.id === s.team;
      const all = s.at.flatMap(u => [u.pos, players[u.id].pos]).concat(s.charge ? [s.charge] : []);
      const xs = all.map(p => p.x), ys = all.map(p => p.y), [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      const k = Math.min(84 / (x1 - x0 || 1), 56 / (y1 - y0 || 1));
      const pt = p => [+(50 + (p.x - (x0 + x1) / 2) * k).toFixed(1), +(35 - (p.y - (y0 + y1) / 2) * k).toFixed(1)];
      found.push({ game: game.id, round: {
        real: true,
        hero: s.side[0], planted: s.planted, left: s.left,
        kills: s.feed.map(f => [s.at.findIndex(u => u.id === f.k), s.at.findIndex(u => u.id === f.v), +((f.t - s.t0) / (e.t - s.t0 || 1)).toFixed(2)]).filter(f => f[1] >= 0),
        units: s.at.map(u => [u.side[0], ...pt(u.pos), ...pt(players[u.id].pos), s.deaths.has(u.id) ? 1 : 0]),
        charge: s.charge ? pt(s.charge) : null,
        answer: won ? 0 : 1,
        why: `They knocked out ${s.kills} of ${s.enemies}. ${round.how || ''}`.trim()
      } });
      round = null;
    }
  }
  out.push(...found.map(f => f.round));
}
fs.mkdirSync(destination,{recursive:true});
const realDestination = fs.realpathSync(destination), output = path.join(realDestination,'real-rounds.json');
if (isInside(projectRoot,realDestination) || fs.existsSync(output) && fs.lstatSync(output).isSymbolicLink() && isInside(projectRoot,fs.realpathSync(output))) throw new Error('Private rounds must be written outside the project');
fs.writeFileSync(output,JSON.stringify(out));
const tally = [0, 1].map(a => out.filter(r => r.answer === a).length);
console.log(`${out.length} rounds from ${files.length} files. Answers win/lose: ${tally}. Wrote external private-round data.`);
