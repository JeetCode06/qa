import { randomBytes, randomInt, randomUUID } from "node:crypto";
import {
  MAX_PLAYERS_PER_ROOM,
  MAX_SPECTATORS_PER_ROOM,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type PlayerRole,
  type PublicRoomSummary,
  type RoomState,
} from "@quiz/shared";
import { QuizGame, type GameHooks } from "./game/game";
import { hashPassword, verifyPassword, type PasswordHash } from "./security/password";

export interface Player {
  id: string;
  /** Empty while the player is disconnected. */
  socketId: string;
  nickname: string;
  role: PlayerRole;
  score: number;
  streak: number;
  joinedAt: number;
  /** Secret used to reclaim this seat after a reconnect. Never broadcast. */
  token: string;
  connected: boolean;
  /** Removes the player if they do not reconnect in time. */
  graceTimer: ReturnType<typeof setTimeout> | null;
}

export interface Room {
  code: string;
  hostId: string;
  /** Keyed by player id. Map preserves insertion order, which is join order. */
  players: Map<string, Player>;
  game: QuizGame;
  password: PasswordHash | null;
  createdAt: number;
}

export type JoinResult =
  | { ok: true; room: Room; player: Player }
  | { ok: false; error: string; needsPassword?: boolean };

export type ReconnectResult =
  | { ok: true; room: Room; player: Player; previousSocketId: string }
  | { ok: false; error: string };

/** Creates the hooks a room's game uses to reach the network layer. */
export type GameHooksFactory = (roomCode: string) => GameHooks;

/** In-memory registry of all active rooms. Single source of truth for room membership. */
export class RoomManager {
  private readonly rooms = new Map<string, Room>();

  constructor(private readonly createHooks: GameHooksFactory) {}

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  get size(): number {
    return this.rooms.size;
  }

  /** The creator becomes the host. The host runs the quiz and does not answer. */
  create(socketId: string, nickname: string, password = ""): { room: Room; player: Player } {
    const player = this.createPlayer(socketId, nickname);
    const code = this.generateCode();
    const players = new Map([[player.id, player]]);
    const room = {
      code,
      hostId: player.id,
      players,
      password: password ? hashPassword(password) : null,
      createdAt: Date.now(),
    } as Room;
    room.game = new QuizGame(players, this.createHooks(code), () => room.hostId);
    this.rooms.set(code, room);
    return { room, player };
  }

  join(code: string, socketId: string, nickname: string, role: PlayerRole = "player", password = ""): JoinResult {
    const room = this.rooms.get(code);
    if (!room) return { ok: false, error: "Room not found. Check the code and try again." };
    if (room.password) {
      if (!password) return { ok: false, error: "This room needs a password.", needsPassword: true };
      if (!verifyPassword(password, room.password)) {
        return { ok: false, error: "Wrong password.", needsPassword: true };
      }
    }
    const full = roomFullError(room, role);
    if (full) return { ok: false, error: full };

    const taken = [...room.players.values()].some((p) => p.nickname.toLowerCase() === nickname.toLowerCase());
    if (taken) return { ok: false, error: "That nickname is already taken in this room." };

    const player = this.createPlayer(socketId, nickname, role);
    room.players.set(player.id, player);
    return { ok: true, room, player };
  }

  setPassword(room: Room, password: string): void {
    room.password = password ? hashPassword(password) : null;
  }

  /** Switches a member between playing and watching. Returns an error message, or null on success. */
  setRole(room: Room, playerId: string, role: PlayerRole): string | null {
    const player = room.players.get(playerId);
    if (!player) return "You are not in this room.";
    if (player.role === role) return null;
    const full = roomFullError(room, role);
    if (full) return full;
    player.role = role;
    if (role === "spectator") room.game.playerLeft();
    return null;
  }

  /**
   * Removes a player. Transfers host if needed, and deletes the room when it
   * becomes empty. Returns the room if it still exists, otherwise undefined.
   */
  leave(code: string, playerId: string): Room | undefined {
    const room = this.rooms.get(code);
    if (!room) return undefined;

    const player = room.players.get(playerId);
    if (player?.graceTimer) clearTimeout(player.graceTimer);
    room.players.delete(playerId);

    if (room.players.size === 0) {
      room.game.dispose();
      this.rooms.delete(code);
      return undefined;
    }

    if (room.hostId === playerId) this.reassignHost(room, playerId);
    room.game.playerLeft();
    return room;
  }

  /**
   * Marks a player as disconnected but keeps their seat and score for
   * `graceMs`. If they have not reconnected by then, `onExpire` runs (it should
   * remove them with leave()). A disconnected host keeps the role: the game
   * runs on timers, so it doesn't stall, and they get their controls back on
   * reconnect. Only if they never come back does the role move on (in leave).
   */
  disconnect(code: string, playerId: string, graceMs: number, onExpire: () => void): Room | undefined {
    const room = this.rooms.get(code);
    const player = room?.players.get(playerId);
    if (!room || !player) return undefined;

    player.connected = false;
    player.socketId = "";
    if (player.graceTimer) clearTimeout(player.graceTimer);
    player.graceTimer = setTimeout(() => {
      player.graceTimer = null;
      onExpire();
    }, graceMs);

    room.game.playerDisconnected();
    return room;
  }

  /** Gives a held seat back to a player who presents its token. */
  reconnect(code: string, token: string, socketId: string): ReconnectResult {
    const room = this.rooms.get(code);
    if (!room) return { ok: false, error: "That room no longer exists." };
    const player = [...room.players.values()].find((p) => p.token === token);
    if (!player) return { ok: false, error: "Your seat in that room has expired." };

    if (player.graceTimer) clearTimeout(player.graceTimer);
    player.graceTimer = null;
    const previousSocketId = player.socketId;
    player.socketId = socketId;
    player.connected = true;
    return { ok: true, room, player, previousSocketId };
  }

  /**
   * Makes another member host. Only between games: a new host would see the
   * answers, so handing over mid-game would let a player cheat.
   */
  transferHost(room: Room, playerId: string): boolean {
    const target = room.players.get(playerId);
    if (!target || !target.connected || room.hostId === playerId || room.game.isRunning) return false;
    room.hostId = playerId;
    return true;
  }

  /**
   * Picks a new host after the old one left for good: a connected spectator
   * first (they weren't playing, so nobody loses their game), then the
   * longest-standing connected player, then anyone.
   */
  private reassignHost(room: Room, previousHostId: string): void {
    const others = [...room.players.values()].filter((p) => p.id !== previousHostId);
    const next =
      others.find((p) => p.connected && p.role === "spectator") ?? others.find((p) => p.connected) ?? others[0];
    if (next) room.hostId = next.id;
  }

  /** Public rooms that someone can still join or watch, most players first. */
  listPublic(limit = 30): PublicRoomSummary[] {
    return [...this.rooms.values()]
      .filter(
        (room) =>
          room.game.settings.isPublic &&
          (countPlayers(room) < MAX_PLAYERS_PER_ROOM || countRole(room, "spectator") < MAX_SPECTATORS_PER_ROOM),
      )
      .sort((a, b) => countPlayers(b) - countPlayers(a) || a.createdAt - b.createdAt)
      .slice(0, limit)
      .map((room) => {
        const game = room.game.toState();
        return {
          code: room.code,
          hostName: room.players.get(room.hostId)?.nickname ?? "",
          quizTitle: game.quizTitle,
          playerCount: countPlayers(room),
          maxPlayers: MAX_PLAYERS_PER_ROOM,
          spectatorCount: countRole(room, "spectator"),
          maxSpectators: MAX_SPECTATORS_PER_ROOM,
          phase: game.phase,
          questionIndex: game.questionIndex,
          questionCount: game.questionCount,
          hasPassword: room.password !== null,
        };
      });
  }

  toState(room: Room): RoomState {
    return {
      code: room.code,
      hostId: room.hostId,
      hasPassword: room.password !== null,
      players: [...room.players.values()].map((p) => ({
        id: p.id,
        nickname: p.nickname,
        score: p.score,
        streak: p.streak,
        isHost: p.id === room.hostId,
        role: p.role,
        connected: p.connected,
      })),
      game: room.game.toState(),
    };
  }

  private createPlayer(socketId: string, nickname: string, role: PlayerRole = "player"): Player {
    return {
      id: randomUUID(),
      socketId,
      nickname,
      role,
      score: 0,
      streak: 0,
      joinedAt: Date.now(),
      token: randomBytes(18).toString("base64url"),
      connected: true,
      graceTimer: null,
    };
  }

  private generateCode(): string {
    // 31^6 ≈ 887M combinations, so collisions are rare; retry until unique.
    for (;;) {
      let code = "";
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
      if (!this.rooms.has(code)) return code;
    }
  }
}

function countRole(room: Room, role: PlayerRole): number {
  let count = 0;
  for (const player of room.players.values()) if (player.role === role) count += 1;
  return count;
}

/** Players who answer: role "player", not counting the host. */
function countPlayers(room: Room): number {
  let count = 0;
  for (const player of room.players.values()) if (player.role === "player" && player.id !== room.hostId) count += 1;
  return count;
}

function roomFullError(room: Room, role: PlayerRole): string | null {
  if (role === "player" && countPlayers(room) >= MAX_PLAYERS_PER_ROOM) return "This room is full. You can still watch.";
  if (role === "spectator" && countRole(room, "spectator") >= MAX_SPECTATORS_PER_ROOM) {
    return "This room has the maximum number of spectators.";
  }
  return null;
}
