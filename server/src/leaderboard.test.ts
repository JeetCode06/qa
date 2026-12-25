import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { SAMPLE_QUIZ, type Standing } from "@quiz/shared";
import { Leaderboard } from "./leaderboard";
import { MemoryStore } from "./store/memory";

const standing = (nickname: string, score: number, rank: number, correctCount = 1): Standing => ({
  playerId: nickname, nickname, score, rank, correctCount,
});

describe("Leaderboard", () => {
  test("records completed games only", async () => {
    const board = new Leaderboard(new MemoryStore());
    assert.equal(await board.recordGame("A", SAMPLE_QUIZ, [standing("a", 5, 1)], "endedByHost"), false);
    assert.equal(await board.recordGame("A", SAMPLE_QUIZ, [standing("a", 5, 1)], "noPlayers"), false);
    assert.equal(await board.recordGame("A", SAMPLE_QUIZ, [standing("a", 5, 1), standing("b", 0, 2)], "completed"), true);
    assert.equal((await board.top(10)).length, 2);
    assert.equal((await board.recent(5))[0]?.quizTitle, SAMPLE_QUIZ.title);
  });

  test("assigns shared ranks to equal totals", async () => {
    const board = new Leaderboard(new MemoryStore());
    await board.recordGame("A", SAMPLE_QUIZ, [standing("a", 500, 1), standing("b", 500, 1), standing("c", 100, 3)], "completed");
    assert.deepEqual((await board.top(10)).map((e) => e.rank), [1, 1, 3]);
  });

  test("a newly recorded game replaces cached results", async () => {
    const board = new Leaderboard(new MemoryStore());
    await board.recordGame("A", SAMPLE_QUIZ, [standing("a", 100, 1)], "completed");
    assert.equal((await board.top(10))[0]?.totalScore, 100);
    assert.equal((await board.recent(5)).length, 1);
    await board.recordGame("A", SAMPLE_QUIZ, [standing("a", 300, 1)], "completed");
    assert.equal((await board.top(10))[0]?.totalScore, 400);
    assert.equal((await board.recent(5)).length, 2);
  });
});
