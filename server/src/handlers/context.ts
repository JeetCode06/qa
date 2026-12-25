import type { Notice } from "@quiz/shared";
import { roomListChanged } from "../lobby";
import type { Room, RoomManager } from "../rooms";
import type { GameServer, GameSocket } from "../types";

/** The room and player id of the socket's current membership, if any. */
export function currentRoom(socket: GameSocket, rooms: RoomManager): { room: Room; playerId: string } | null {
  const { roomCode, playerId } = socket.data;
  if (!roomCode || !playerId) return null;
  const room = rooms.get(roomCode);
  if (!room || !room.players.has(playerId)) return null;
  return { room, playerId };
}

/** Sends the latest room state to every member of the room. */
export function broadcastRoom(io: GameServer, rooms: RoomManager, room: Room): void {
  io.to(room.code).emit("room:state", rooms.toState(room));
  roomListChanged();
}

export function notice(text: string, tone: Notice["tone"] = "info"): Notice {
  return { text, tone };
}

/** Sends a member their private views: their own answer and result, and the answers if they are the host. */
export function sendPrivateViews(io: GameServer, room: Room, playerId: string): void {
  const socketId = room.players.get(playerId)?.socketId;
  if (!socketId) return;
  if (room.game.isRunning || room.game.currentPhase === "gameOver") {
    io.to(socketId).emit("game:you", room.game.viewFor(playerId));
  }
  const host = room.hostId === playerId ? room.game.hostView() : null;
  if (host) io.to(socketId).emit("game:host", host);
}
