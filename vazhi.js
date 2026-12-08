/**
 * VAZHI (വഴി, "the path") — a wall-and-pawn race on a 9×9 board.
 *
 *  - 2 to 4 players. Each pawn starts in the middle of its own edge and must reach any
 *    square on the opposite edge.
 *  - On your turn: move one square (no diagonals, no walking through walls), or place a wall.
 *  - A pawn next to another pawn may jump straight over it; if the square behind is blocked
 *    (wall, edge or a third pawn) it may jump diagonally to either side instead.
 *  - Walls span two squares, never overlap or cross, and are permanent. You may never seal
 *    a player off completely: everyone must always have a route to their goal.
 *  - Walls per player: 10 with 2 players, 7 with 3, 5 with 4. Out of walls → you must move.
 *
 * Coordinates: squares (r,c) 0..8. A wall has an anchor (r,c) 0..7 and an orientation:
 *   "h" blocks movement between rows r and r+1 at columns c and c+1
 *   "v" blocks movement between columns c and c+1 at rows r and r+1
 */
const N = 9;
const MAX_PLAYERS = 4;
const AI_DELAY_MS = 900;

// starting squares and goals, by seat index, for 2/3/4 players
// side: 0 = bottom (row 8, goal row 0), 1 = top, 2 = left (col 0, goal col 8), 3 = right
const SIDES = {
  2: [0, 1],
  3: [0, 1, 2],
  4: [0, 1, 2, 3],
};
function startFor(side) {
  return side === 0 ? { r: 8, c: 4 } : side === 1 ? { r: 0, c: 4 } : side === 2 ? { r: 4, c: 0 } : { r: 4, c: 8 };
}
function atGoal(side, p) {
  return side === 0 ? p.r === 0 : side === 1 ? p.r === 8 : side === 2 ? p.c === 8 : p.c === 0;
}
function goalDist(side, p) { return side === 0 ? p.r : side === 1 ? 8 - p.r : side === 2 ? 8 - p.c : p.c; }

module.exports = function createVazhi({ io, pushState }) {
  const M = (k, p = {}) => ({ k, p });
  const emit = (room, kind, index, m) => { const p = room.players[index]; if (!p) return; io.to(room.id).emit("react", { kind, index, name: p.name, m }); };

  function wallKey(w) { return w.o + w.r + "," + w.c; }

  // Is movement from a to b (orthogonal neighbours) blocked by a wall?
  function blocked(g, a, b) {
    if (b.r < 0 || b.r >= N || b.c < 0 || b.c >= N) return true;
    const H = g.wallSet;
    if (b.r === a.r + 1) return H.has("h" + a.r + "," + a.c) || H.has("h" + a.r + "," + (a.c - 1));
    if (b.r === a.r - 1) return H.has("h" + b.r + "," + a.c) || H.has("h" + b.r + "," + (a.c - 1));
    if (b.c === a.c + 1) return H.has("v" + a.r + "," + a.c) || H.has("v" + (a.r - 1) + "," + a.c);
    if (b.c === a.c - 1) return H.has("v" + a.r + "," + b.c) || H.has("v" + (a.r - 1) + "," + b.c);
    return true;
  }
  const DIRS = [{ r: 1, c: 0 }, { r: -1, c: 0 }, { r: 0, c: 1 }, { r: 0, c: -1 }];

  // Legal destinations for the pawn at index i (jumps included)
  function legalMoves(room, i) {
    const g = room.game, me = g.pawns[i], out = [];
    const occupied = (q) => g.pawns.some((p, k) => k !== i && p && !g.done[k] && p.r === q.r && p.c === q.c);
    for (const d of DIRS) {
      const n = { r: me.r + d.r, c: me.c + d.c };
      if (blocked(g, me, n)) continue;
      if (!occupied(n)) { out.push(n); continue; }
      // jump straight over
      const j = { r: n.r + d.r, c: n.c + d.c };
      if (!blocked(g, n, j) && !occupied(j)) { out.push(j); continue; }
      // straight is blocked → diagonal to either side of the pawn
      const sides = d.r !== 0 ? [{ r: 0, c: 1 }, { r: 0, c: -1 }] : [{ r: 1, c: 0 }, { r: -1, c: 0 }];
      for (const s of sides) {
        const q = { r: n.r + s.r, c: n.c + s.c };
        if (!blocked(g, n, q) && !occupied(q)) out.push(q);
      }
    }
    return out;
  }

  // Shortest path length to goal ignoring pawns (−1 if none)
  function pathLen(g, side, from) {
    const seen = new Uint8Array(N * N); const q = [{ r: from.r, c: from.c, d: 0 }]; seen[from.r * N + from.c] = 1;
    for (let h = 0; h < q.length; h++) {
      const cur = q[h];
      if (atGoal(side, cur)) return cur.d;
      for (const d of DIRS) {
        const n = { r: cur.r + d.r, c: cur.c + d.c };
        if (blocked(g, cur, n) || seen[n.r * N + n.c]) continue;
        seen[n.r * N + n.c] = 1; q.push({ r: n.r, c: n.c, d: cur.d + 1 });
      }
    }
    return -1;
  }
  // Next step along a shortest path (BFS from goal side is overkill; just try each move)
  function bestStep(room, i) {
    const g = room.game, side = g.sides[i];
    let best = null, bd = Infinity;
    for (const m of legalMoves(room, i)) { const d = pathLen(g, side, m); if (d >= 0 && d < bd) { bd = d; best = m; } }
    return best;
  }

  function wallFits(g, w) {
    if (w.r < 0 || w.r > 7 || w.c < 0 || w.c > 7) return false;
    const S = g.wallSet;
    if (S.has(wallKey(w))) return false;
    if (w.o === "h") return !S.has("h" + w.r + "," + (w.c - 1)) && !S.has("h" + w.r + "," + (w.c + 1)) && !S.has("v" + w.r + "," + w.c);
    return !S.has("v" + (w.r - 1) + "," + w.c) && !S.has("v" + (w.r + 1) + "," + w.c) && !S.has("h" + w.r + "," + w.c);
  }
  // Would everyone still have a route after this wall?
  function wallLegal(room, w) {
    const g = room.game;
    if (!wallFits(g, w)) return false;
    g.wallSet.add(wallKey(w));
    let ok = true;
    for (let i = 0; i < g.pawns.length; i++) { if (g.done[i]) continue; if (pathLen(g, g.sides[i], g.pawns[i]) < 0) { ok = false; break; } }
    g.wallSet.delete(wallKey(w));
    return ok;
  }

  function start(room) {
    const n = room.players.length;
    const sides = SIDES[n] || SIDES[4];
    for (const p of room.players) { p.hand = []; p.saidUno = false; }
    room.game = {
      type: "vazhi", cur: Math.floor(Math.random() * n), dir: 1, over: false, log: [],
      sides, pawns: sides.map(startFor), walls: [], wallSet: new Set(),
      wallsLeft: sides.map(() => (n === 2 ? 10 : n === 3 ? 7 : 5)),
      done: sides.map(() => false), finished: [], winner: "", turnSeq: 0, timer: null, lastMove: null,
    };
    room.vzTally = room.vzTally || {};
    room.started = true;
    pushState(room, M("vz.start", { name: room.players[room.game.cur].name }));
    onTurn(room);
  }

  function nextTurn(room) {
    const g = room.game, n = room.players.length;
    for (let k = 1; k <= n; k++) { const i = (g.cur + k) % n; if (!g.done[i]) { g.cur = i; return; } }
  }

  function move(room, pIndex, to) {
    const g = room.game;
    if (!g || g.type !== "vazhi" || g.over) return { ok: false };
    if (g.cur !== pIndex) return { ok: false, msg: "Not your turn" };
    const ok = legalMoves(room, pIndex).some(m => m.r === to.r && m.c === to.c);
    if (!ok) return { ok: false, msg: "You can’t move there" };
    g.pawns[pIndex] = { r: to.r, c: to.c };
    g.lastMove = { kind: "move", i: pIndex, to };
    const p = room.players[pIndex];
    if (atGoal(g.sides[pIndex], to)) {
      g.done[pIndex] = true; g.finished.push(pIndex);
      const place = g.finished.length;
      if (place === 1) { g.winner = p.name; room.vzTally[p.name] = (room.vzTally[p.name] || 0) + 1; }
      pushState(room, M("vz.reached", { name: p.name, place }));
      emit(room, place === 1 ? "finish" : "escape", pIndex, M(place === 1 ? "r.vzWin" : "r.finish", { place }));
      const left = g.done.filter(d => !d).length;
      if (left <= 1 || room.players.length === 2) { end(room); return { ok: true }; }
    } else {
      pushState(room, M("vz.moved", { name: p.name }));
    }
    nextTurn(room); pushState(room, ""); onTurn(room);
    return { ok: true };
  }

  function wall(room, pIndex, w) {
    const g = room.game;
    if (!g || g.type !== "vazhi" || g.over) return { ok: false };
    if (g.cur !== pIndex) return { ok: false, msg: "Not your turn" };
    if (g.wallsLeft[pIndex] <= 0) return { ok: false, msg: "No walls left — you must move" };
    w = { r: +w.r, c: +w.c, o: w.o === "v" ? "v" : "h" };
    if (!wallFits(g, w)) return { ok: false, msg: "A wall can’t go there" };
    if (!wallLegal(room, w)) return { ok: false, msg: "That would seal someone in — every player needs a path" };
    g.walls.push(w); g.wallSet.add(wallKey(w)); g.wallsLeft[pIndex]--;
    g.lastMove = { kind: "wall", i: pIndex, w };
    pushState(room, M("vz.wall", { name: room.players[pIndex].name, n: g.wallsLeft[pIndex] }));
    nextTurn(room); pushState(room, ""); onTurn(room);
    return { ok: true };
  }

  function end(room) {
    const g = room.game; stop(g);
    g.over = true; g.cur = -1;
    const order = g.finished.slice();
    // whoever hasn't finished is ranked by distance to goal
    room.players.forEach((_, i) => { if (!g.done[i]) order.push(i); });
    g.scores = {
      order: order.map(i => ({ name: room.players[i].name, reached: g.done[i], dist: goalDist(g.sides[i], g.pawns[i]), walls: g.wallsLeft[i] })),
      tally: room.players.map(p => ({ name: p.name, wins: room.vzTally[p.name] || 0 })),
    };
    pushState(room, M("vz.won", { name: g.winner }));
  }
  function stop(g) { if (g && g.timer) { clearTimeout(g.timer); g.timer = null; } }

  function onTurn(room) {
    const g = room.game; if (!g || g.over || g.cur < 0) return;
    stop(g); g.turnSeq++;
    const seq = g.turnSeq, p = room.players[g.cur];
    if (p && p.isAI) g.timer = setTimeout(() => { if (g.turnSeq === seq && !g.over) aiMove(room); }, AI_DELAY_MS);
  }

  // Computer player: race if ahead, otherwise look for the wall that hurts the leader most.
  function aiMove(room) {
    const g = room.game, me = g.cur, side = g.sides[me];
    const myLen = pathLen(g, side, g.pawns[me]);
    let oppBest = Infinity, opp = -1;
    g.pawns.forEach((pw, i) => { if (i === me || g.done[i]) return; const d = pathLen(g, g.sides[i], pw); if (d < oppBest) { oppBest = d; opp = i; } });
    const step = bestStep(room, me);
    if (g.wallsLeft[me] > 0 && opp >= 0 && (oppBest <= myLen || oppBest <= 3) && Math.random() < 0.85) {
      let best = null, bestGain = 0;
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) for (const o of ["h", "v"]) {
        const w = { r, c, o };
        if (!wallFits(g, w)) continue;
        // only consider walls near the opponent's pawn — keeps it quick
        if (Math.abs(r - g.pawns[opp].r) > 2 || Math.abs(c - g.pawns[opp].c) > 2) continue;
        g.wallSet.add(wallKey(w));
        let legal = true, oppNew = 0;
        for (let i = 0; i < g.pawns.length; i++) { if (g.done[i]) continue; const d = pathLen(g, g.sides[i], g.pawns[i]); if (d < 0) { legal = false; break; } if (i === opp) oppNew = d; }
        const myNew = legal ? pathLen(g, side, g.pawns[me]) : 0;
        g.wallSet.delete(wallKey(w));
        if (!legal) continue;
        const gain = (oppNew - oppBest) - (myNew - myLen) * 0.8;
        if (gain > bestGain) { bestGain = gain; best = w; }
      }
      if (best && bestGain >= 2) { wall(room, me, best); return; }
    }
    if (step) move(room, me, step);
    else { // no useful move: place any legal wall, or pass turn by moving backwards
      const m = legalMoves(room, me)[0]; if (m) move(room, me, m); else { nextTurn(room); pushState(room, ""); onTurn(room); }
    }
  }

  function stateFor(room, me) {
    const g = room.game;
    return {
      type: "vazhi", cur: g.cur, dir: 1, over: g.over, winner: g.winner,
      sides: g.sides, pawns: g.pawns, walls: g.walls, wallsLeft: g.wallsLeft, done: g.done, finished: g.finished.slice(),
      moves: me >= 0 && g.cur === me && !g.over ? legalMoves(room, me) : [],
      lastMove: g.lastMove, log: g.log.slice(-4), scores: g.scores || null,
    };
  }

  return { start, move, wall, onTurn, stop, stateFor, wallLegal, MAX_PLAYERS };
};
