import { MemoryStore } from "./memory";
import { PostgresStore } from "./postgres";
import { SqliteStore } from "./sqlite";
import type { GameStore } from "./types";

export type { GameRecord, GameStore } from "./types";

/**
 * Picks the storage backend:
 * - DATABASE_URL set → PostgreSQL;
 * - otherwise → a local SQLite file;
 * - if SQLite is unavailable (Node older than 22.13) → memory, with a warning.
 * A misconfigured DATABASE_URL is an error: silently losing history in
 * production would be worse than failing to start.
 */
export async function openStore(options: { databaseUrl?: string; sqlitePath: string }): Promise<GameStore> {
  if (options.databaseUrl) {
    const store = new PostgresStore(options.databaseUrl);
    await store.init();
    return store;
  }
  try {
    const store = await SqliteStore.open(options.sqlitePath);
    await store.init();
    return store;
  } catch (err) {
    console.warn(
      `[db] SQLite unavailable (${(err as Error).message}). Leaderboard will be kept in memory only; use Node 22.13 or newer to save it.`,
    );
    const store = new MemoryStore();
    await store.init();
    return store;
  }
}
