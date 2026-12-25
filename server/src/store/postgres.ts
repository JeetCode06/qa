import pg from "pg";
import type { RecentGame } from "@quiz/shared";
import { recentGamesSql, schemaSql, toLeaderboardRow, toRecentGame, topPlayersSql, type RecentGameRow, type TopPlayerRow } from "./schema";
import { nicknameKey, type GameRecord, type GameStore, type LeaderboardRow } from "./types";

/**
 * PostgreSQL, used in production where the server's disk is not permanent.
 * Every query uses $1-style parameters, never string concatenation, so player
 * input cannot change the SQL (no SQL injection).
 */
export class PostgresStore implements GameStore {
  readonly kind = "postgres";
  private readonly pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString: strictSsl(connectionString), max: 5, idleTimeoutMillis: 30_000 });
    // An idle connection dropped by the database must not crash the process.
    this.pool.on("error", (err) => console.error("[db] idle client error:", err.message));
  }

  async init(): Promise<void> {
    await this.pool.query(schemaSql("SERIAL PRIMARY KEY", "TIMESTAMPTZ"));
  }

  async recordGame(game: GameRecord): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query<{ id: number }>(
        "INSERT INTO games (room_code, quiz_title, question_count, finished_at) VALUES ($1, $2, $3, $4) RETURNING id",
        [game.roomCode, game.quizTitle, game.questionCount, game.finishedAt],
      );
      const gameId = rows[0]!.id;
      for (const r of game.results) {
        await client.query(
          "INSERT INTO game_players (game_id, nickname, nickname_key, score, rank, correct_count) VALUES ($1, $2, $3, $4, $5, $6)",
          [gameId, r.nickname, nicknameKey(r.nickname), r.score, r.rank, r.correctCount],
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async topPlayers(limit: number): Promise<LeaderboardRow[]> {
    // COUNT and SUM return 64-bit numbers, which pg gives back as strings; cast to int.
    const { rows } = await this.pool.query<TopPlayerRow>(topPlayersSql("$1", (e) => `(${e})::int`), [limit]);
    return rows.map(toLeaderboardRow);
  }

  async recentGames(limit: number): Promise<RecentGame[]> {
    const { rows } = await this.pool.query<RecentGameRow>(recentGamesSql("$1", (e) => `(${e})::int`), [limit]);
    return rows.map(toRecentGame);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/**
 * Hosted databases such as Neon give URLs with `sslmode=require`. The pg
 * driver currently treats that as `verify-full` (encrypt and check the
 * server's certificate) but will weaken it in its next major version, and
 * warns about it on every start. Asking for `verify-full` explicitly keeps the
 * stronger check and silences the warning.
 */
export function strictSsl(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    const mode = url.searchParams.get("sslmode");
    if (mode === "require" || mode === "prefer" || mode === "verify-ca") url.searchParams.set("sslmode", "verify-full");
    return url.toString();
  } catch {
    return connectionString;
  }
}
