import { LEADERBOARD_TIME_OPTIONS, REVEAL_TIME_OPTIONS, parseQuiz, type AckResult, type GameSettings } from "@quiz/shared";
import type { Room, RoomManager } from "../rooms";
import type { GameServer, GameSocket } from "../types";
import { getField } from "../validation/payload";
import { broadcastRoom, currentRoom, notice } from "./context";
import { safe } from "./safe";

export function registerGameHandlers(io: GameServer, socket: GameSocket, rooms: RoomManager): void {
  /** The room, if this socket's player is its host. */
  function hostRoom(): Room | null {
    const ctx = currentRoom(socket, rooms);
    return ctx && ctx.room.hostId === ctx.playerId ? ctx.room : null;
  }

  /** Registers a host control that takes no arguments and broadcasts when it changed something. */
  function hostControl(event: "game:pause" | "game:resume" | "game:skip" | "game:end" | "game:returnToLobby", run: (room: Room) => boolean, text?: string) {
    socket.on(
      event,
      safe(event, () => {
        const room = hostRoom();
        if (!room || !run(room)) return;
        if (text) io.to(room.code).emit("room:notice", notice(text));
        broadcastRoom(io, rooms, room);
      }),
    );
  }

  socket.on(
    "quiz:set",
    safe("quiz:set", (payload: unknown, ack: unknown) => {
      if (typeof ack !== "function") return;
      const reply = ack as (result: AckResult<{ questionCount: number }>) => void;
      const room = hostRoom();
      if (!room) return reply({ ok: false, error: "Only the host can load a quiz." });
      const parsed = parseQuiz(payload);
      if (!parsed.ok) return reply({ ok: false, error: parsed.error });
      if (!room.game.setQuiz(parsed.value)) return reply({ ok: false, error: "The quiz can't change during a game." });
      reply({ ok: true, questionCount: parsed.value.questions.length });
      broadcastRoom(io, rooms, room);
    }),
  );

  socket.on(
    "game:start",
    safe("game:start", (ack: unknown) => {
      const reply = typeof ack === "function" ? (ack as (result: AckResult) => void) : () => {};
      const ctx = currentRoom(socket, rooms);
      if (!ctx) return reply({ ok: false, error: "You are not in a room." });
      if (ctx.room.hostId !== ctx.playerId) return reply({ ok: false, error: "Only the host can start the game." });
      const error = ctx.room.game.start();
      if (error) return reply({ ok: false, error });
      reply({ ok: true });
      broadcastRoom(io, rooms, ctx.room);
    }),
  );

  socket.on(
    "game:answer",
    safe("game:answer", (payload: unknown, ack: unknown) => {
      const reply = typeof ack === "function" ? (ack as (result: AckResult) => void) : () => {};
      const ctx = currentRoom(socket, rooms);
      if (!ctx) return reply({ ok: false, error: "You are not in a room." });
      const questionIndex = getField(payload, "questionIndex");
      if (typeof questionIndex !== "number") return reply({ ok: false, error: "That answer is not valid." });

      const error = ctx.room.game.submitAnswer(ctx.playerId, questionIndex, getField(payload, "choices"));
      if (error) return reply({ ok: false, error });
      reply({ ok: true });
      // Everyone sees who has answered (not what), and the question may have just closed.
      broadcastRoom(io, rooms, ctx.room);
    }),
  );

  hostControl("game:pause", (room) => room.game.pause(), "The host paused the game.");
  hostControl("game:resume", (room) => room.game.resume(), "The game continues.");
  hostControl("game:skip", (room) => room.game.skip());
  hostControl("game:end", (room) => room.game.end(), "The host ended the game.");
  hostControl("game:returnToLobby", (room) => room.game.returnToLobby());

  socket.on(
    "game:updateSettings",
    safe("game:updateSettings", (payload: unknown) => {
      const room = hostRoom();
      if (!room) return;
      const changes = parseSettings(payload);
      if (changes && room.game.updateSettings(changes)) broadcastRoom(io, rooms, room);
    }),
  );
}

/** Keeps only known settings with allowed values. Returns null if nothing valid was sent. */
export function parseSettings(payload: unknown): Partial<GameSettings> | null {
  if (typeof payload !== "object" || payload === null) return null;
  const raw = payload as Record<string, unknown>;
  const changes: Partial<GameSettings> = {};
  if (typeof raw.isPublic === "boolean") changes.isPublic = raw.isPublic;
  if (typeof raw.speedScoring === "boolean") changes.speedScoring = raw.speedScoring;
  if (REVEAL_TIME_OPTIONS.includes(raw.revealTimeSec as never)) changes.revealTimeSec = raw.revealTimeSec as number;
  if (LEADERBOARD_TIME_OPTIONS.includes(raw.leaderboardTimeSec as never)) {
    changes.leaderboardTimeSec = raw.leaderboardTimeSec as number;
  }
  return Object.keys(changes).length > 0 ? changes : null;
}
