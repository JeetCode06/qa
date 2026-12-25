import type { EditableSettings, HostView, PlayerView, PublicRoomSummary } from "./game";
import type { AckResult, Notice, PlayerRole, RoomState } from "./types";

/**
 * Socket event contract. Server and Socket are both parameterised with these
 * interfaces, so a wrong event name or payload is a compile error on either side.
 * Payloads are still validated at runtime on the server: the client can't be trusted.
 *
 * Naming: "<domain>:<action>".
 */

/**
 * Reply to create, join and rejoin. `token` is a secret that lets this player
 * reclaim their seat after a refresh or dropped connection; it is never sent
 * to anyone else. `needsPassword` tells the client to ask for the room password.
 */
export type JoinedRoomAck =
  | { ok: true; playerId: string; token: string; state: RoomState }
  | { ok: false; error: string; needsPassword?: boolean };

export type RemovedReason = "kicked" | "replaced";

export interface ServerToClientEvents {
  /** Full room snapshot, sent whenever members, host, scores or the game change. */
  "room:state": (state: RoomState) => void;
  /** This client is no longer in the room: kicked by the host, or the seat was reclaimed from another tab. */
  "room:removed": (reason: RemovedReason) => void;
  "room:notice": (notice: Notice) => void;
  /** Public rooms, pushed to clients on the home screen whenever the list changes. */
  "rooms:public": (rooms: PublicRoomSummary[]) => void;
  /** This player's own answer and result. */
  "game:you": (view: PlayerView) => void;
  /** Host only: the correct answer and live answer counts during a question. */
  "game:host": (view: HostView) => void;
}

export interface ClientToServerEvents {
  "room:create": (payload: { nickname: string; password?: string }, ack: (result: JoinedRoomAck) => void) => void;
  "room:join": (
    payload: { nickname: string; code: string; spectate?: boolean; password?: string },
    ack: (result: JoinedRoomAck) => void,
  ) => void;
  "room:leave": () => void;
  /** Reclaims a held seat after a refresh or reconnect. */
  "room:rejoin": (payload: { code: string; token: string }, ack: (result: JoinedRoomAck) => void) => void;
  /** Host only. */
  "room:kick": (playerId: string) => void;
  /** Host only. */
  "room:transferHost": (playerId: string) => void;
  "room:setRole": (role: PlayerRole, ack: (result: AckResult) => void) => void;
  /** Host only. Empty string removes the password. */
  "room:setPassword": (password: string, ack: (result: AckResult) => void) => void;

  /** Host only, in the lobby. The server validates every question. */
  "quiz:set": (quiz: unknown, ack: (result: AckResult<{ questionCount: number }>) => void) => void;

  /** Host only. */
  "game:start": (ack: (result: AckResult) => void) => void;
  /** Players only, once per question, before time runs out. */
  "game:answer": (payload: { questionIndex: number; choices: number[] }, ack: (result: AckResult) => void) => void;
  /** Host controls. */
  "game:pause": () => void;
  "game:resume": () => void;
  /** Ends the current phase now: closes a question early, or moves on from the answer or standings. */
  "game:skip": () => void;
  /** Ends the game early and shows the final standings. */
  "game:end": () => void;
  "game:returnToLobby": () => void;
  "game:updateSettings": (settings: Partial<EditableSettings>) => void;
}

/** Per-socket data stored on the server (socket.data). */
export interface SocketData {
  playerId?: string;
  roomCode?: string;
}
