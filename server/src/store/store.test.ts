import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { MemoryStore } from "./memory";
import { PostgresStore, strictSsl } from "./postgres";
import { SqliteStore } from "./sqlite";
import type { GameRecord, GameStore } from "./types";

let clock = Date.parse("2026-12-01T10:00:00Z");

/** A 4-question game; results are [nickname, score, rank, correct answers]. */
function game(results: [string, number, number, number][], quizTitle = "Capitals"): GameRecord {
  clock += 60_000;
  return {
    roomCode: "ABCDEF",
    quizTitle,
    questionCount: 4,
    finishedAt: new Date(clock),
    results: results.map(([nickname, score, rank, correctCount]) => ({ nickname, score, rank, correctCount })),
  };
}

/** The same behaviour is required of every backend. */
function storeContract(name: string, open: () => Promise<GameStore>, options: { skip?: string | false } = {}) {
  describe(`${name} store`, { skip: options.skip }, () => {
    let store: GameStore;
    after(async () => store?.close());

    test("starts empty", async () => {
      store = await open();
      await store.init();
      assert.deepEqual(await store.topPlayers(10), []);
    });

    test("totals scores, wins, games, best score and accuracy per player", async () => {
      await store.recordGame(game([["Alice", 900, 1, 3], ["Bob", 600, 2, 2]]));
      await store.recordGame(game([["Bob", 1200, 1, 4], ["alice", 300, 2, 1], ["Cara", 100, 3, 0]], "Rivers"));
      const rows = await store.topPlayers(10);
      assert.deepEqual(rows, [
        { nickname: "Bob", gamesPlayed: 2, wins: 1, totalScore: 1800, bestScore: 1200, accuracy: 75 },
        { nickname: "alice", gamesPlayed: 2, wins: 1, totalScore: 1200, bestScore: 900, accuracy: 50 },
        { nickname: "Cara", gamesPlayed: 1, wins: 0, totalScore: 100, bestScore: 100, accuracy: 0 },
      ]);
    });

    test("lists recent games newest first, with winner and player count", async () => {
      const recent = await store.recentGames(10);
      assert.deepEqual(
        recent.map(({ finishedAt: _f, ...g }) => g),
        [
          { quizTitle: "Rivers", questionCount: 4, playerCount: 3, winner: "Bob", winnerScore: 1200 },
          { quizTitle: "Capitals", questionCount: 4, playerCount: 2, winner: "Alice", winnerScore: 900 },
        ],
      );
      assert.ok(Date.parse(recent[0]!.finishedAt) > Date.parse(recent[1]!.finishedAt));
    });

    test("respects the limit", async () => {
      assert.equal((await store.topPlayers(2)).length, 2);
    });

    test("nicknames are stored as data, not SQL", async () => {
      await store.recordGame(game([["x'); DROP TABLE games;--", 50, 1, 0], ["Dan", 10, 2, 0]], "'; DELETE FROM games;--"));
      const rows = await store.topPlayers(10);
      assert.ok(rows.some((r) => r.nickname === "x'); DROP TABLE games;--"));
      assert.equal(rows.length, 5);
    });

    test("init is safe to run again on an existing database", async () => {
      await store.init();
      assert.equal((await store.topPlayers(10)).length, 5);
    });
  });
}

storeContract("memory", async () => new MemoryStore());
storeContract("sqlite", () => SqliteStore.open(":memory:"));

const pgUrl = process.env.TEST_DATABASE_URL;
storeContract(
  "postgres",
  async () => {
    const store = new PostgresStore(pgUrl!);
    // Start from empty tables so the run is repeatable.
    const { default: pg } = await import("pg");
    const client = new pg.Client(pgUrl);
    await client.connect();
    await client.query("DROP TABLE IF EXISTS game_players; DROP TABLE IF EXISTS games;");
    await client.end();
    return store;
  },
  { skip: pgUrl ? false : "set TEST_DATABASE_URL to run against PostgreSQL" },
);

describe("strictSsl", () => {
  test("upgrades weaker sslmode values to verify-full and keeps other parameters", () => {
    const url = strictSsl("postgresql://u:p@db.example.com/neondb?sslmode=require&channel_binding=require");
    assert.equal(new URL(url).searchParams.get("sslmode"), "verify-full");
    assert.equal(new URL(url).searchParams.get("channel_binding"), "require");
  });

  test("leaves URLs without sslmode, or with disable, unchanged", () => {
    assert.equal(strictSsl("postgres://postgres@localhost:5433/quiz"), "postgres://postgres@localhost:5433/quiz");
    assert.match(strictSsl("postgres://h/db?sslmode=disable"), /sslmode=disable/);
  });
});
