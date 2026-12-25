import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { SAMPLE_QUIZ, parseQuiz } from "@quiz/shared";

const q = (overrides: Record<string, unknown> = {}) => ({
  kind: "single", text: "Question?", options: ["A", "B"], correct: [0], timeLimitSec: 20, ...overrides,
});
const quiz = (...questions: unknown[]) => ({ title: "Quiz", questions });
const error = (input: unknown) => {
  const result = parseQuiz(input);
  return result.ok ? null : result.error;
};

describe("parseQuiz", () => {
  test("the sample quiz is valid", () => assert.ok(parseQuiz(SAMPLE_QUIZ).ok));

  test("trims text and sorts the correct answers", () => {
    const result = parseQuiz({ title: "  My   quiz ", questions: [q({ kind: "multiple", text: " Pick ", options: ["a", "b", "c"], correct: [2, 0] })] });
    assert.ok(result.ok);
    assert.equal(result.value.title, "My quiz");
    assert.deepEqual(result.value.questions[0]!.correct, [0, 2]);
  });

  test("true/false questions always get the options True and False", () => {
    const result = parseQuiz(quiz(q({ kind: "truefalse", options: ["Yes", "No", "Maybe"], correct: [1] })));
    assert.ok(result.ok);
    assert.deepEqual(result.value.questions[0]!.options, ["True", "False"]);
  });

  test("rejects broken questions with a message naming the question", () => {
    assert.match(error(quiz(q(), q({ text: "" })))!, /^Question 2:/);
    assert.match(error(quiz(q({ options: ["A"] })))!, /2–4 options/);
    assert.match(error(quiz(q({ options: ["A", "a"] })))!, /different/);
    assert.match(error(quiz(q({ correct: [5] })))!, /one of the options/);
    assert.match(error(quiz(q({ correct: [0, 1] })))!, /exactly one/);
    assert.match(error(quiz(q({ kind: "multiple", correct: [] })))!, /at least one/);
    assert.match(error(quiz(q({ timeLimitSec: 7 })))!, /time limit/);
    assert.match(error(quiz(q({ kind: "essay" })))!, /type/);
  });

  test("image links must be https; javascript: and data: are refused", () => {
    assert.ok(parseQuiz(quiz(q({ imageUrl: "https://example.com/cat.png" }))).ok);
    for (const bad of ["http://example.com/a.png", "javascript:alert(1)", "data:image/png;base64,AAAA", "not a url"]) {
      assert.match(error(quiz(q({ imageUrl: bad })))!, /https/, bad);
    }
  });

  test("rejects empty quizzes, missing titles and too many questions", () => {
    assert.match(error(quiz())!, /at least one/);
    assert.match(error({ questions: [q()] })!, /title/);
    assert.match(error(quiz(...Array.from({ length: 51 }, () => q())))!, /at most 50/);
    assert.match(error("nope")!, /not a quiz/);
  });
});
