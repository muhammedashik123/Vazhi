/**
 * VAZHI — online rooms for the wall-and-pawn race (rules in ./vazhi.js).
 * Rooms with a share code, an open-room list, computer players, chat,
 * reconnect-to-seat, host controls. Run: npm install && npm start
 */
const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");
const createVazhi = require("./vazhi");

const app = express();
app.use(express.static(path.join(__dirname, "public"), {
  setHeaders: (res, fp) => {
    if (fp.endsWith(".html") || fp.endsWith("manifest.json")) res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    else res.setHeader("Cache-Control", "public, max-age=86400");
  },
}));
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });
const PORT = process.env.PORT || 3000;

const RECONNECT_GRACE_MS = 90000;
const MAX_PLAYERS = 4;
const rooms = new Map();

const genId = () => Math.random().toString(36).slice(2, 8).toUpperCase();
const genCode = () => { let c; do { c = Array.from({ length: 5 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 32)]).join(""); } while (rooms.has(c)); return c; };
const clean = (s, n) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
const M = (k, p = {}) => ({ k, p });

function pushState(room, msg) {
  if (room.game && msg) { room.game.log.push(typeof msg === "string" ? M("raw", { text: msg }) : msg); if (room.game.log.length > 30) room.game.log.shift(); }
  for (const p of room.players) if (!p.isAI && p.connected) io.to(p.id).emit("state", stateFor(room, p.id));
}
const vazhi = createVazhi({ io, pushState });

function publicRoomList() {
  return [...rooms.values()].filter(r => !r.started && r.players.length < r.maxPlayers)
    .map(r => ({ id: r.id, name: r.name, players: r.players.length, maxPlayers: r.maxPlayers }));
}
function broadcastLobby() { io.to("lobby").emit("lobby", publicRoomList()); }
const idxOf = (room, sid) => room.players.findIndex(p => p.id === sid);

function stateFor(room, sid) {
  const me = idxOf(room, sid), g = room.game;
  return {
    roomId: room.id, roomName: room.name, started: room.started, hostId: room.hostId, maxPlayers: room.maxPlayers, me,
    token: me >= 0 ? room.players[me].token || null : null,
    players: room.players.map((p, i) => ({ index: i, name: p.name, isAI: p.isAI, connected: p.connected })),
    chat: room.chat.slice(-40),
    game: g ? vazhi.stateFor(room, me) : null,
  };
}

function addAI(room) {
  const n = room.players.filter(p => p.isAI).length + 1;
  room.players.push({ id: "AI_" + genId(), name: "CPU " + n, isAI: true, connected: true, hand: [] });
}

function removeFromRoom(socket, room, sid, why) {
  if (socket) { socket.data.roomId = null; socket.leave(room.id); socket.join("lobby"); socket.emit("lobby", publicRoomList()); }
  const idx = idxOf(room, sid); if (idx < 0) return;
  const p = room.players[idx];
  if (p.graceTimer) { clearTimeout(p.graceTimer); p.graceTimer = null; }
  if (room.hostId === sid) { const nh = room.players.find(x => !x.isAI && x.connected && x.id !== sid); room.hostId = nh ? nh.id : null; }
  const inRound = room.started && room.game && !room.game.over;
  if (inRound) {
    p.connected = false; p.isAI = true; p.id = "AI_" + genId();
    p.name += why === "removed" ? " (removed)" : " (left)";
    pushState(room, M(why === "removed" ? "removed" : "leftGame", { name: p.name.replace(/ \((left|removed)\)$/, "") }));
    if (room.game.cur === idx) vazhi.onTurn(room);
  } else {
    room.players.splice(idx, 1);
    pushState(room, M(why === "removed" ? "removed" : "left", { name: p.name }));
  }
  if (room.players.filter(x => !x.isAI).length === 0) { if (room.game) { vazhi.stop(room.game); room.game.over = true; } rooms.delete(room.id); }
  broadcastLobby();
}

io.on("connection", (socket) => {
  socket.join("lobby");
  socket.emit("lobby", publicRoomList());
  socket.on("listRooms", () => socket.emit("lobby", publicRoomList()));

  socket.on("createRoom", ({ name, roomName, maxPlayers, aiSeats }, cb) => {
    const room = {
      id: genCode(), name: clean(roomName, 24) || "Vazhi room", hostId: socket.id,
      maxPlayers: Math.min(MAX_PLAYERS, Math.max(2, parseInt(maxPlayers, 10) || 2)),
      players: [], started: false, game: null, chat: [], tally: {},
    };
    room.players.push({ id: socket.id, name: clean(name, 14) || "Player", isAI: false, connected: true, token: genId() + genId(), hand: [] });
    const ai = Math.min(parseInt(aiSeats, 10) || 0, room.maxPlayers - 1);
    for (let i = 0; i < ai; i++) addAI(room);
    rooms.set(room.id, room);
    socket.leave("lobby"); socket.join(room.id); socket.data.roomId = room.id;
    cb && cb({ ok: true, roomId: room.id });
    pushState(room, M("joined", { name: room.players[0].name })); broadcastLobby();
  });

  socket.on("joinRoom", ({ roomId, name }, cb) => {
    const room = rooms.get(clean(roomId, 5).toUpperCase());
    if (!room) return cb && cb({ ok: false, msg: "No room with that code" });
    if (room.started) return cb && cb({ ok: false, msg: "That game has already started" });
    if (room.players.length >= room.maxPlayers) return cb && cb({ ok: false, msg: "That room is full" });
    room.players.push({ id: socket.id, name: clean(name, 14) || "Player", isAI: false, connected: true, token: genId() + genId(), hand: [] });
    socket.leave("lobby"); socket.join(room.id); socket.data.roomId = room.id;
    cb && cb({ ok: true, roomId: room.id });
    pushState(room, M("joined", { name: room.players[room.players.length - 1].name })); broadcastLobby();
  });

  socket.on("rejoin", ({ roomId, token }, cb) => {
    const room = rooms.get(clean(roomId, 5).toUpperCase());
    const p = room && room.players.find(x => x.token && x.token === token && !x.isAI);
    if (!room || !p) return cb && cb({ ok: false });
    if (p.graceTimer) { clearTimeout(p.graceTimer); p.graceTimer = null; }
    const old = p.id; p.id = socket.id; p.connected = true;
    if (room.hostId === old) room.hostId = socket.id;
    socket.leave("lobby"); socket.join(room.id); socket.data.roomId = room.id;
    cb && cb({ ok: true });
    pushState(room, old === socket.id ? "" : M("back", { name: p.name }));
  });

  socket.on("addAI", () => {
    const room = rooms.get(socket.data.roomId);
    if (!room || room.hostId !== socket.id || room.started || room.players.length >= room.maxPlayers) return;
    addAI(room); pushState(room, ""); broadcastLobby();
  });
  socket.on("kick", ({ target }) => {
    const room = rooms.get(socket.data.roomId);
    if (!room || room.hostId !== socket.id) return;
    const t = room.players[target]; if (!t || t.id === socket.id) return;
    const inRound = room.started && room.game && !room.game.over;
    if (t.isAI) { if (inRound) return socket.emit("err", "Computer players can be removed between games"); room.players.splice(target, 1); pushState(room, M("removed", { name: t.name })); broadcastLobby(); return; }
    const ts = io.sockets.sockets.get(t.id);
    if (ts) ts.emit("kicked", { by: room.players[idxOf(room, socket.id)].name });
    removeFromRoom(ts, room, t.id, "removed");
  });
  socket.on("startGame", () => {
    const room = rooms.get(socket.data.roomId);
    if (!room || room.hostId !== socket.id || room.players.length < 2) return;
    if (room.game && !room.game.over) return;
    if (room.game) vazhi.stop(room.game);
    vazhi.start(room); broadcastLobby();
  });
  socket.on("newRound", () => {
    const room = rooms.get(socket.data.roomId);
    if (!room || room.hostId !== socket.id || !room.game || !room.game.over) return;
    vazhi.stop(room.game); vazhi.start(room);
  });

  socket.on("vzMove", ({ r, c } = {}) => {
    const room = rooms.get(socket.data.roomId); if (!room || !room.game) return;
    const res = vazhi.move(room, idxOf(room, socket.id), { r: +r, c: +c });
    if (!res.ok && res.msg) socket.emit("err", res.msg);
  });
  socket.on("vzWall", (w) => {
    const room = rooms.get(socket.data.roomId); if (!room || !room.game) return;
    const res = vazhi.wall(room, idxOf(room, socket.id), w || {});
    if (!res.ok && res.msg) socket.emit("err", res.msg);
  });

  socket.on("chat", ({ text }) => {
    const room = rooms.get(socket.data.roomId); if (!room) return;
    const i = idxOf(room, socket.id); const t = clean(text, 300); if (i < 0 || !t) return;
    const m = { id: genId(), from: room.players[i].name, text: t, ts: Date.now() };
    room.chat.push(m); if (room.chat.length > 100) room.chat.shift();
    io.to(room.id).emit("chat", m);
  });

  socket.on("leaveRoom", () => { const room = rooms.get(socket.data.roomId); if (room) removeFromRoom(socket, room, socket.id, "left"); else socket.data.roomId = null; });
  socket.on("disconnect", () => {
    const room = rooms.get(socket.data.roomId); if (!room) return;
    const p = room.players.find(x => x.id === socket.id);
    const inRound = room.started && room.game && !room.game.over;
    if (!p || !inRound) { removeFromRoom(null, room, socket.id, "left"); return; }
    p.connected = false; const sid = socket.id;
    p.graceTimer = setTimeout(() => { p.graceTimer = null; if (!p.connected && p.id === sid) removeFromRoom(null, room, sid, "left"); }, RECONNECT_GRACE_MS);
    pushState(room, M("lostConn", { name: p.name }));
  });
});

server.listen(PORT, () => console.log(`Vazhi running: http://localhost:${PORT}`));
