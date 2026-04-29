import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { networkInterfaces } from "os";
import { randomUUID } from "node:crypto";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

/** Short optional flavor line after morning / vote text (no external API). */
const FLAVOR_MORNING = [
  "The streetlights don’t believe in alibis.",
  "Someone’s lying—probably everyone.",
  "The city pretends it slept through it.",
];
const FLAVOR_LYNCH = [
  "The vote lands like a door slam.",
  "Democracy: loud, messy, final.",
  "That’s one fewer seat at the table.",
];

function randomFlavor(kind) {
  const pool = kind === "lynch" ? FLAVOR_LYNCH : FLAVOR_MORNING;
  return pool[Math.floor(Math.random() * pool.length)];
}

const ROLES = {
  MAFIA: "mafia",
  SHERIFF: "sheriff",
  DOCTOR: "doctor",
  TOWN: "town",
};

const PORT = Number(process.env.PORT) || 3000;

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function randomRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function assignRoles(playerSlots, mafiaCount) {
  const shuffled = shuffle(playerSlots.map((p) => ({ ...p })));
  let idx = 0;
  for (let m = 0; m < mafiaCount; m++) {
    shuffled[idx++].role = ROLES.MAFIA;
  }
  shuffled[idx++].role = ROLES.SHERIFF;
  shuffled[idx++].role = ROLES.DOCTOR;
  return shuffle(shuffled);
}

/** Mafia + Sheriff + Doctor (vanilla town optional — games can be as small as 3 with 1 mafia). */
function minPlayers(mafiaCount) {
  return mafiaCount + 2;
}

function living(room) {
  return room.players.filter((p) => p.alive);
}

function livingMafia(room) {
  return living(room).filter((p) => p.role === ROLES.MAFIA);
}

function checkWin(room) {
  const a = living(room);
  const mafiaLeft = a.filter((p) => p.role === ROLES.MAFIA).length;
  const townLeft = a.filter((p) => p.role !== ROLES.MAFIA).length;
  if (mafiaLeft === 0) return { winner: "town", mafiaLeft, townLeft };
  if (mafiaLeft >= townLeft) return { winner: "mafia", mafiaLeft, townLeft };
  return null;
}

function publicPlayers(room) {
  return room.players.map((p) => ({
    id: p.id,
    name: p.name,
    alive: p.alive,
  }));
}

function emitRoom(io, room) {
  const payload = {
    phase: room.phase,
    nightIndex: room.nightIndex,
    players: publicPlayers(room),
    roomOwnerId: room.roomOwnerId,
    mafiaCount: room.mafiaCount,
    daySummary: room.daySummary ?? null,
    voteStatus: room.voteStatus ?? null,
    winner: room.winner ?? null,
  };
  if (room.phase === "ended") {
    payload.rolesReveal = room.players.map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role,
      alive: p.alive,
    }));
  }
  if (room.phase === "night_mafia") {
    const m = livingMafia(room);
    let cast = 0;
    for (const mm of m) {
      if (room.mafiaVotes[mm.id] !== undefined) cast++;
    }
    payload.mafiaProgress = { cast, total: m.length };
  }
  io.to(room.code).emit("roomState", payload);
}

/** @type {Map<string, object>} */
const rooms = new Map();

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: true },
});

app.use(express.static(ROOT));

function getLanUrls(port) {
  const nets = networkInterfaces();
  const out = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === "IPv4" && !net.internal) {
        out.push(`http://${net.address}:${port}`);
      }
    }
  }
  return out;
}

const BIND_HOST = process.env.HOST ?? "0.0.0.0";
httpServer.listen(PORT, BIND_HOST, () => {
  console.log(`Mafia server listening on ${BIND_HOST}:${PORT}`);
  console.log(`  Local:   http://127.0.0.1:${PORT}`);
  const lan = getLanUrls(PORT);
  if (lan.length) {
    console.log(`  LAN:     ${lan[0]}`);
  }
  if (process.env.PUBLIC_URL) {
    console.log(`  Public:  ${process.env.PUBLIC_URL}`);
  }
});

function roomBySocket(socket) {
  const code = socket.data.roomCode;
  if (!code) return null;
  return rooms.get(code) || null;
}

function ensureRoomOwner(socket, room) {
  const p = room.players.find((x) => x.socketId === socket.id);
  return p && p.id === room.roomOwnerId;
}

function resetNight(room) {
  room.mafiaVotes = {};
  room.pendingKillId = null;
  room.doctorSaveId = null;
  room.sheriffTargetId = null;
}

io.on("connection", (socket) => {
  socket.on("createRoom", ({ name, mafiaCount }) => {
    const displayName = String(name || "").trim().slice(0, 32);
    if (!displayName) {
      socket.emit("errorMsg", "Enter a name.");
      return;
    }
    let code = randomRoomCode();
    while (rooms.has(code)) code = randomRoomCode();

    const ownerId = randomUUID();
    const room = {
      code,
      roomOwnerId: ownerId,
      mafiaCount: Math.max(1, Math.min(6, Number(mafiaCount) || 1)),
      players: [
        {
          id: ownerId,
          name: displayName,
          socketId: socket.id,
          role: ROLES.TOWN,
          alive: true,
        },
      ],
      phase: "lobby",
      nightIndex: 0,
      winner: null,
      daySummary: null,
      voteStatus: null,
      victimRoleToRevealNextDay: null,
    };
    rooms.set(code, room);
    socket.data.roomCode = code;
    socket.join(code);
    socket.emit("joined", { roomCode: code, playerId: ownerId, isRoomOwner: true });
    emitRoom(io, room);
  });

  socket.on("joinRoom", ({ code, name }) => {
    const displayName = String(name || "").trim().slice(0, 32);
    const roomCode = String(code || "")
      .trim()
      .toUpperCase();
    if (!displayName) {
      socket.emit("errorMsg", "Enter a name.");
      return;
    }
    const room = rooms.get(roomCode);
    if (!room) {
      socket.emit("errorMsg", "Room not found.");
      return;
    }
    if (room.phase !== "lobby") {
      socket.emit("errorMsg", "Game already started.");
      return;
    }
    if (room.players.some((p) => p.name.toLowerCase() === displayName.toLowerCase())) {
      socket.emit("errorMsg", "That name is taken in this room.");
      return;
    }
    const pid = randomUUID();
    room.players.push({
      id: pid,
      name: displayName,
      socketId: socket.id,
      role: ROLES.TOWN,
      alive: true,
    });
    socket.data.roomCode = roomCode;
    socket.join(roomCode);
    socket.emit("joined", { roomCode: roomCode, playerId: pid, isRoomOwner: false });
    emitRoom(io, room);
  });

  socket.on("setMafiaCount", ({ count }) => {
    const room = roomBySocket(socket);
    if (!room || !ensureRoomOwner(socket, room) || room.phase !== "lobby") return;
    room.mafiaCount = Math.max(1, Math.min(6, Number(count) || 1));
    emitRoom(io, room);
  });

  socket.on("startGame", () => {
    const room = roomBySocket(socket);
    if (!room || !ensureRoomOwner(socket, room) || room.phase !== "lobby") return;

    const m = room.mafiaCount;
    if (room.players.length < minPlayers(m)) {
      socket.emit("errorMsg", `Need at least ${minPlayers(m)} players.`);
      return;
    }
    if (m > room.players.length - 2) {
      socket.emit("errorMsg", "Too many mafia for this player count.");
      return;
    }

    const slots = room.players.map((p) => ({
      id: p.id,
      name: p.name,
      socketId: p.socketId,
      role: ROLES.TOWN,
      alive: true,
    }));
    const dealt = assignRoles(slots, m);
    room.players = dealt;
    room.phase = "reveal";
    room.nightIndex = 0;
    room.victimRoleToRevealNextDay = null;
    resetNight(room);

    for (const p of room.players) {
      const s = io.sockets.sockets.get(p.socketId);
      if (s) {
        s.emit("yourRole", { role: p.role, playerId: p.id });
      }
    }
    emitRoom(io, room);
  });

  socket.on("startNight", () => {
    const room = roomBySocket(socket);
    if (!room || !ensureRoomOwner(socket, room)) return;
    if (room.phase !== "reveal") return;

    room.phase = "night_mafia";
    resetNight(room);
    emitRoom(io, room);
  });

  socket.on("mafiaKill", ({ targetId }) => {
    const room = roomBySocket(socket);
    if (!room || room.phase !== "night_mafia") return;
    const me = room.players.find((p) => p.socketId === socket.id);
    if (!me || !me.alive || me.role !== ROLES.MAFIA) return;

    const tid = String(targetId || "");
    const target = living(room).find((p) => p.id === tid);
    if (!target) return;

    room.mafiaVotes[me.id] = tid;

    const mafia = livingMafia(room);
    let allIn = true;
    for (const mm of mafia) {
      if (room.mafiaVotes[mm.id] === undefined) {
        allIn = false;
        break;
      }
    }
    if (!allIn) {
      emitRoom(io, room);
      return;
    }

    const tally = {};
    for (const mm of mafia) {
      const v = room.mafiaVotes[mm.id];
      tally[v] = (tally[v] || 0) + 1;
    }
    let best = null;
    let bestN = -1;
    for (const [id, n] of Object.entries(tally)) {
      if (n > bestN) {
        bestN = n;
        best = id;
      }
    }
    room.pendingKillId = best;
    enterPostMafia(io, room);
  });

  socket.on("doctorSave", ({ targetId }) => {
    const room = roomBySocket(socket);
    if (!room || room.phase !== "night_doctor") return;
    const me = room.players.find((p) => p.socketId === socket.id);
    if (!me || !me.alive || me.role !== ROLES.DOCTOR) return;

    const tid = String(targetId || "");
    const target = living(room).find((p) => p.id === tid);
    if (!target) return;

    room.doctorSaveId = tid;
    enterPostDoctor(io, room);
  });

  socket.on("sheriffInvestigate", ({ targetId }) => {
    const room = roomBySocket(socket);
    if (!room || room.phase !== "night_sheriff") return;
    const me = room.players.find((p) => p.socketId === socket.id);
    if (!me || !me.alive || me.role !== ROLES.SHERIFF) return;

    const tid = String(targetId || "");
    const target = living(room).find((p) => p.id === tid);
    if (!target) return;

    room.sheriffTargetId = tid;
    const isMafia = target.role === ROLES.MAFIA;
    socket.emit("sheriffResult", { yes: isMafia });
    emitRoom(io, room);
  });

  socket.on("sheriffContinue", () => {
    const room = roomBySocket(socket);
    if (!room || room.phase !== "night_sheriff") return;
    const me = room.players.find((p) => p.socketId === socket.id);
    if (!me || me.role !== ROLES.SHERIFF) return;
    if (!room.sheriffTargetId) return;

    finishNight(io, room);
  });

  socket.on("dayVote", ({ targetId }) => {
    const room = roomBySocket(socket);
    if (!room || room.phase !== "day_vote") return;
    const me = room.players.find((p) => p.socketId === socket.id);
    if (!me || !me.alive) return;
    if (room.votes[me.id] !== undefined) return;

    const raw = targetId === null || targetId === "" ? null : String(targetId);
    if (raw) {
      const t = living(room).find((p) => p.id === raw);
      if (!t) return;
    }

    room.votes[me.id] = raw;
    const aliveN = living(room).length;
    const cast = Object.keys(room.votes).length;
    room.voteStatus = { needed: aliveN, cast };

    if (cast >= aliveN) {
      resolveDayVote(io, room);
    } else {
      emitRoom(io, room);
    }
  });

  socket.on("closeVoting", () => {
    const room = roomBySocket(socket);
    if (!room || !ensureRoomOwner(socket, room) || room.phase !== "day_vote") return;
    resolveDayVote(io, room);
  });

  socket.on("disconnect", () => {
    const room = roomBySocket(socket);
    if (!room) return;
    const idx = room.players.findIndex((p) => p.socketId === socket.id);
    if (idx === -1) return;

    if (room.phase === "lobby") {
      room.players.splice(idx, 1);
      if (room.players.length === 0) {
        rooms.delete(room.code);
        return;
      }
      if (room.roomOwnerId && !room.players.some((p) => p.id === room.roomOwnerId)) {
        room.roomOwnerId = room.players[0].id;
      }
      emitRoom(io, room);
    }
  });
});

function capRole(role) {
  const labels = {
    [ROLES.MAFIA]: "Mafia",
    [ROLES.SHERIFF]: "Sheriff",
    [ROLES.DOCTOR]: "Doctor",
    [ROLES.TOWN]: "Town",
  };
  return labels[role] || role;
}

function enterPostMafia(io, room) {
  if (living(room).some((p) => p.role === ROLES.DOCTOR && p.alive)) {
    room.phase = "night_doctor";
    emitRoom(io, room);
    return;
  }
  room.doctorSaveId = null;
  enterPostDoctor(io, room);
}

function enterPostDoctor(io, room) {
  if (living(room).some((p) => p.role === ROLES.SHERIFF && p.alive)) {
    room.phase = "night_sheriff";
    emitRoom(io, room);
    return;
  }
  finishNight(io, room);
}

function finishNight(io, room) {
  const parts = [];

  if (room.victimRoleToRevealNextDay) {
    const v = room.victimRoleToRevealNextDay;
    parts.push(`The town finally learns: ${v.name} was ${capRole(v.role)}.`);
    room.victimRoleToRevealNextDay = null;
  }

  const kill = room.pendingKillId ? room.players.find((p) => p.id === room.pendingKillId) : null;
  const saveId = room.doctorSaveId;
  let killed = null;

  if (kill && kill.alive) {
    if (saveId && saveId === kill.id) {
      killed = null;
    } else {
      kill.alive = false;
      killed = kill;
    }
  }

  if (killed) {
    parts.push(`${killed.name} was found overnight—their role stays secret until next sunrise.`);
    room.victimRoleToRevealNextDay = { name: killed.name, role: killed.role };
  } else if (parts.length === 0) {
    parts.push("No one died last night.");
  } else {
    parts.push("Otherwise last night: no new bodies.");
  }

  let summary = parts.join("\n\n");
  summary += `\n\n───\n\n${randomFlavor("morning")}`;

  room.daySummary = summary;
  room.votes = {};
  room.voteStatus = { needed: living(room).length, cast: 0 };

  const w = checkWin(room);
  if (w) {
    room.phase = "ended";
    room.winner = w.winner;
    room.victimRoleToRevealNextDay = null;
    emitRoom(io, room);
    return;
  }

  room.phase = "day_vote";
  emitRoom(io, room);
}

function resolveDayVote(io, room) {
  const tally = {};
  const voters = living(room);
  for (const v of voters) {
    if (room.votes[v.id] === undefined) {
      room.votes[v.id] = null;
    }
  }
  for (const v of voters) {
    const choice = room.votes[v.id];
    if (choice === undefined || choice === null) continue;
    tally[choice] = (tally[choice] || 0) + 1;
  }

  let top = null;
  let topN = -1;
  for (const [pid, n] of Object.entries(tally)) {
    if (n > topN) {
      topN = n;
      top = pid;
    }
  }

  const tied = Object.entries(tally).filter(([, n]) => n === topN).map(([pid]) => pid);
  if (tied.length > 1) {
    top = tied[Math.floor(Math.random() * tied.length)];
  }

  let eliminated = null;
  if (top && topN > 0) {
    const p = room.players.find((x) => x.id === top);
    if (p && p.alive) {
      p.alive = false;
      eliminated = p;
    }
  }

  let voteSummary;
  if (eliminated) {
    voteSummary =
      `VOTE — PLAYER ELIMINATED\n\n` +
      `${eliminated.name} was voted out by the town and is removed from the game.\n\n` +
      `Their role was: ${capRole(eliminated.role)}.`;
  } else {
    voteSummary =
      "VOTE — NO ELIMINATION\n\nNo one was voted out today. Everyone still in play.";
  }
  voteSummary += `\n\n───\n\n${randomFlavor("lynch")}`;
  room.daySummary = voteSummary;

  const w = checkWin(room);
  if (w) {
    room.phase = "ended";
    room.winner = w.winner;
    room.victimRoleToRevealNextDay = null;
    room.voteStatus = null;
    emitRoom(io, room);
    return;
  }

  room.nightIndex += 1;
  room.phase = "night_mafia";
  room.votes = {};
  room.voteStatus = null;
  resetNight(room);
  emitRoom(io, room);
}
