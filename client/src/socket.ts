import { io, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@quiz/shared";

export type GameClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

/**
 * Same origin as the page: in production the game server serves this client,
 * and in development Vite proxies /socket.io to it. WebSocket first, with
 * long-polling as Socket.IO's fallback when a network blocks WebSockets.
 */
export const socket: GameClientSocket = io();

if (import.meta.env.DEV) {
  // Exposed for manual testing from the browser console.
  (window as unknown as { socket: GameClientSocket }).socket = socket;
}
