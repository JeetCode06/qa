import type { RoomManager } from "./rooms";
import type { GameServer, GameSocket } from "./types";

/** Socket.IO room for clients on the home screen (not in a game room). Room codes are upper-case, so no clash. */
const LOBBY_CHANNEL = "lobby";
const PUBLISH_DELAY_MS = 500;

let publish: (() => void) | null = null;
let listFor: (() => ReturnType<RoomManager["listPublic"]>) | null = null;

/**
 * Sets up pushing the public room list to home-screen clients. Updates are
 * batched: many changes within PUBLISH_DELAY_MS produce one message, and
 * nothing is sent if the list did not actually change.
 */
export function initLobby(io: GameServer, rooms: RoomManager): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastSent = "";
  listFor = () => rooms.listPublic();
  publish = () => {
    timer ??= setTimeout(() => {
      timer = null;
      const list = rooms.listPublic();
      const serialized = JSON.stringify(list);
      if (serialized === lastSent) return;
      lastSent = serialized;
      io.to(LOBBY_CHANNEL).emit("rooms:public", list);
    }, PUBLISH_DELAY_MS);
  };
}

/** Call after anything that may change the public room list. */
export function roomListChanged(): void {
  publish?.();
}

/** Puts a socket on the home screen channel and sends it the current list. */
export function enterLobby(socket: GameSocket): void {
  socket.join(LOBBY_CHANNEL);
  if (listFor) socket.emit("rooms:public", listFor());
}

export function exitLobby(socket: GameSocket): void {
  socket.leave(LOBBY_CHANNEL);
}
