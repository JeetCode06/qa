import { createServer } from "node:http";
import { Server } from "socket.io";
import { config } from "./config";
import { createHttpHandler } from "./http";
import { Leaderboard } from "./leaderboard";
import { openStore } from "./store";
import { broadcastRoom } from "./handlers/context";
import { registerGameHandlers } from "./handlers/game";
import { registerRoomHandlers } from "./handlers/room";
import { enterLobby, initLobby } from "./lobby";
import { applyRateLimits } from "./security/rateLimit";
import { RoomManager } from "./rooms";
import type { GameServer } from "./types";

const store = await openStore({ databaseUrl: config.databaseUrl, sqlitePath: config.sqlitePath });
const leaderboard = new Leaderboard(store);
console.log(`game history storage: ${store.kind}`);

const httpServer = createServer(
  createHttpHandler({
    clientOrigins: config.clientOrigins,
    leaderboard,
    clientDir: config.clientDir,
    stats: () => ({ rooms: rooms.size, storage: store.kind }),
  }),
);

const io: GameServer = new Server(httpServer, {
  cors: config.clientOrigins.length > 0 ? { origin: config.clientOrigins } : undefined,
  // A full quiz (50 questions with images) fits comfortably; anything bigger is refused.
  maxHttpBufferSize: 256 * 1024,
});

// Each room's game reaches the network only through these hooks.
const rooms: RoomManager = new RoomManager((code) => ({
  onStateChanged() {
    const room = rooms.get(code);
    if (!room) return;
    broadcastRoom(io, rooms, room);
    // A new phase may change what the host should see (the next question's answer).
    const host = room.game.hostView();
    const hostSocket = room.players.get(room.hostId)?.socketId;
    if (host && hostSocket) io.to(hostSocket).emit("game:host", host);
  },
  onPlayerView(playerId, view) {
    const socketId = rooms.get(code)?.players.get(playerId)?.socketId;
    if (socketId) io.to(socketId).emit("game:you", view);
  },
  onHostView(view) {
    const room = rooms.get(code);
    const socketId = room?.players.get(room.hostId)?.socketId;
    if (socketId) io.to(socketId).emit("game:host", view);
  },
  onGameOver(standings, reason, quiz) {
    leaderboard.recordGame(code, quiz, standings, reason).catch((err: unknown) => console.error("[db] could not save game:", err));
  },
}));

initLobby(io, rooms);

io.on("connection", (socket) => {
  applyRateLimits(socket, config.rateLimitScale);
  enterLobby(socket);
  registerRoomHandlers(io, socket, rooms);
  registerGameHandlers(io, socket, rooms);
});

httpServer.listen(config.port, () => {
  console.log(`quiz server listening on http://localhost:${config.port}`);
});

// Hosts stop the process with SIGTERM on redeploy: close connections and the database cleanly.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, () => {
    console.log(`${signal} received, shutting down`);
    void io.close();
    void store.close().finally(() => process.exit(0));
  });
}
