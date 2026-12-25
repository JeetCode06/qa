import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { RecentGame } from "@quiz/shared";
import { recentGamesSql, schemaSql, toLeaderboardRow, toRecentGame, topPlayersSql, type RecentGameRow, type TopPlayerRow } from "./schema";
import { nicknameKey, type GameRecord, type GameStore, type LeaderboardRow } from "./types";

/**
 * SQLite through Node's built-in node:sqlite module (Node 22.13+), so local
 * development needs no database server and no native packages. The database
 * is a single file, git-ignored under server/data/.
 */
export class SqliteStore implements GameStore {
  readonly kind = "sqlite";

  private constructor(private readonly db: DatabaseSync) {}

  /** Opens (or creates) the database file. Throws if node:sqlite is unavailable. */
  static async open(path: string): Promise<SqliteStore> {
    // Imported through a variable so the bundler leaves it alone: it would
    // otherwise rewrite "node:sqlite" to "sqlite", which only exists with the prefix.
    const moduleName = "node:sqlite";
    const { DatabaseSync } = (await import(moduleName)) as typeof import("node:sqlite");
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    const db = new DatabaseSync(path);
    db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
    return new SqliteStore(db);
  }

  async init(): Promise<void> {
    this.db.exec(schemaSql("INTEGER PRIMARY KEY AUTOINCREMENT", "TEXT"));
  }

  async recordGame(game: GameRecord): Promise<void> {
    const insertGame = this.db.prepare(
      "INSERT INTO games (room_code, quiz_title, question_count, finished_at) VALUES (?, ?, ?, ?)",
    );
    const insertPlayer = this.db.prepare(
      "INSERT INTO game_players (game_id, nickname, nickname_key, score, rank, correct_count) VALUES (?, ?, ?, ?, ?, ?)",
    );
    // One transaction: either the whole game is saved or none of it.
    this.db.exec("BEGIN");
    try {
      const { lastInsertRowid } = insertGame.run(game.roomCode, game.quizTitle, game.questionCount, game.finishedAt.toISOString());
      for (const r of game.results) {
        insertPlayer.run(lastInsertRowid, r.nickname, nicknameKey(r.nickname), r.score, r.rank, r.correctCount);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  async topPlayers(limit: number): Promise<LeaderboardRow[]> {
    const rows = this.db.prepare(topPlayersSql("?", (e) => e)).all(limit) as unknown as TopPlayerRow[];
    return rows.map(toLeaderboardRow);
  }

  async recentGames(limit: number): Promise<RecentGame[]> {
    const rows = this.db.prepare(recentGamesSql("?", (e) => e)).all(limit) as unknown as RecentGameRow[];
    return rows.map(toRecentGame);
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
