import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { buildReport, summariseQuestion, type AnswerRecord } from "./report";

const r = (nickname: string, correct: boolean, timeMs: number | null): AnswerRecord => ({
  nickname,
  answered: timeMs !== null,
  correct,
  timeMs,
});

describe("post-game report", () => {
  test("summarises one question: counts, average time, fastest correct answer", () => {
    const q = summariseQuestion("2+2?", [r("Ann", true, 4000), r("Ben", true, 2000), r("Cat", false, 1000), r("Dev", false, null)]);
    assert.deepEqual(q, {
      prompt: "2+2?",
      seated: 4,
      answered: 3,
      correct: 2,
      avgTimeMs: 2333,
      fastest: { nickname: "Ben", timeMs: 2000 }, // Cat was faster, but wrong
    });
  });

  test("a question nobody answered has no average and no fastest", () => {
    const q = summariseQuestion("?", [r("Ann", false, null)]);
    assert.equal(q.avgTimeMs, null);
    assert.equal(q.fastest, null);
  });

  test("finds the hardest and easiest questions, overall accuracy and the quickest answer", () => {
    const report = buildReport([
      summariseQuestion("easy", [r("Ann", true, 3000), r("Ben", true, 5000)]),
      summariseQuestion("hard", [r("Ann", false, 2000), r("Ben", false, null)]),
      summariseQuestion("medium", [r("Ann", true, 1500), r("Ben", false, 900)]),
    ]);
    assert.equal(report.easiest, 0);
    assert.equal(report.hardest, 1);
    assert.equal(report.accuracy, 50); // 3 right out of 6 chances
    assert.deepEqual(report.quickest, { nickname: "Ann", questionIndex: 2, timeMs: 1500 });
  });

  test("no hardest or easiest when there is nothing to compare", () => {
    assert.equal(buildReport([summariseQuestion("only", [r("Ann", true, 1000)])]).hardest, null);
    const same = buildReport([summariseQuestion("a", [r("Ann", true, 1)]), summariseQuestion("b", [r("Ann", true, 2)])]);
    assert.equal(same.hardest, null);
    assert.equal(same.easiest, null);
    assert.equal(buildReport([]).accuracy, null);
  });
});
