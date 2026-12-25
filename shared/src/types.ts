import type { GameState } from "./game";

/** Players answer and score. Spectators only watch. */
export type PlayerRole = "player" | "spectator";

export const PLAYER_ROLES: readonly PlayerRole[] = ["player", "spectator"];

/** Player data that is safe to send to every client in the room. */
export interface PlayerPublic {
  id: string;
  nickname: string;
  score: number;
  /** Correct answers in a row. */
  streak: number;
  isHost: boolean;
  role: PlayerRole;
  /** False while the player is disconnected but their seat is being held for them. */
  connected: boolean;
}

/** Snapshot of a room as seen by its members. */
export interface RoomState {
  code: string;
  hostId: string;
  hasPassword: boolean;
  players: PlayerPublic[];
  game: GameState;
}

/** Standard acknowledgement shape for request/response events. */
export type AckResult<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string };

/** A short message shown to everyone in a room, like "Sam joined". */
export interface Notice {
  text: string;
  tone: "info" | "success" | "warning";
}
