import type { GameReport, QuestionReport } from "@quiz/shared";

/** One player's outcome on one question, recorded when the question closes. */
export interface AnswerRecord {
  nickname: string;
  answered: boolean;
  correct: boolean;
  /** Time from the question opening to the answer arriving, in ms. */
  timeMs: number | null;
}

/** Summarises one closed question. */
export function summariseQuestion(prompt: string, records: readonly AnswerRecord[]): QuestionReport {
  const answered = records.filter((r) => r.answered);
  const times = answered.map((r) => r.timeMs).filter((t): t is number => t !== null);
  let fastest: QuestionReport["fastest"] = null;
  for (const r of records) {
    if (r.correct && r.timeMs !== null && (!fastest || r.timeMs < fastest.timeMs)) {
      fastest = { nickname: r.nickname, timeMs: r.timeMs };
    }
  }
  return {
    prompt,
    seated: records.length,
    answered: answered.length,
    correct: records.filter((r) => r.correct).length,
    avgTimeMs: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null,
    fastest,
  };
}

/** Builds the post-game report from the questions that were played. */
export function buildReport(questions: readonly QuestionReport[]): GameReport {
  const chances = questions.reduce((sum, q) => sum + q.seated, 0);
  const correct = questions.reduce((sum, q) => sum + q.correct, 0);

  // Hardest and easiest only mean something when there are at least two to compare.
  let hardest: number | null = null;
  let easiest: number | null = null;
  const scored = questions.map((q, i) => ({ i, rate: q.seated ? q.correct / q.seated : 0 }));
  if (scored.length >= 2) {
    hardest = scored.reduce((a, b) => (b.rate < a.rate ? b : a)).i;
    easiest = scored.reduce((a, b) => (b.rate > a.rate ? b : a)).i;
    if (hardest === easiest) hardest = easiest = null; // every question went the same way
  }

  let quickest: GameReport["quickest"] = null;
  questions.forEach((q, questionIndex) => {
    if (q.fastest && (!quickest || q.fastest.timeMs < quickest.timeMs)) {
      quickest = { nickname: q.fastest.nickname, questionIndex, timeMs: q.fastest.timeMs };
    }
  });

  return {
    questions: [...questions],
    accuracy: chances ? Math.round((correct / chances) * 100) : null,
    hardest,
    easiest,
    quickest,
  };
}
