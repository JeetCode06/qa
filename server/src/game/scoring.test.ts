import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { answerPoints, isCorrect, streakBonus } from "./scoring";

describe("scoring", () => {
  test("an instant correct answer scores 1000, one on the buzzer 500, halfway 750", () => {
    assert.equal(answerPoints(20_000, 20_000, true), 1000);
    assert.equal(answerPoints(0, 20_000, true), 500);
    assert.equal(answerPoints(10_000, 20_000, true), 750);
  });

  test("time left outside the limit is clamped", () => {
    assert.equal(answerPoints(25_000, 20_000, true), 1000);
    assert.equal(answerPoints(-5, 20_000, true), 500);
  });

  test("with speed scoring off every correct answer scores 1000", () => {
    assert.equal(answerPoints(1, 20_000, false), 1000);
  });

  test("streak bonus: nothing for the first, +100 per answer after, capped at +500", () => {
    assert.deepEqual([1, 2, 3, 6, 10].map(streakBonus), [0, 100, 200, 500, 500]);
  });

  test("multiple choice needs exactly the correct set, in any order", () => {
    assert.equal(isCorrect([2, 0], [0, 2]), true);
    assert.equal(isCorrect([0], [0, 2]), false, "missing one");
    assert.equal(isCorrect([0, 1, 2], [0, 2]), false, "one extra");
  });
});
