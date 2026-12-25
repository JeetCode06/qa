/**
 * Scoring rules.
 *
 * Correct answer, speed scoring on:  500–1000, scaled by the share of time left.
 * Correct answer, speed scoring off: 1000.
 * Wrong or no answer: 0, and the streak resets.
 * Streak bonus: +100 for each correct answer in a row after the first, capped at +500.
 *
 * Time is measured on the server, from when the question opened to when the
 * answer arrived, so a player's clock or a modified client can't change it.
 */

export const BASE_POINTS = 500;
export const SPEED_POINTS = 500;
export const STREAK_STEP = 100;
export const STREAK_CAP = 500;

export function answerPoints(timeLeftMs: number, limitMs: number, speedScoring: boolean): number {
  if (!speedScoring) return BASE_POINTS + SPEED_POINTS;
  const fraction = Math.min(1, Math.max(0, timeLeftMs / limitMs));
  return Math.round(BASE_POINTS + SPEED_POINTS * fraction);
}

/** `streak` is the streak including this answer (1 for the first correct answer). */
export function streakBonus(streak: number): number {
  return Math.min(STREAK_CAP, Math.max(0, streak - 1) * STREAK_STEP);
}

/** A multiple-choice answer counts only if it picks exactly the correct options: no partial credit. */
export function isCorrect(choices: readonly number[], correct: readonly number[]): boolean {
  if (choices.length !== correct.length) return false;
  const picked = new Set(choices);
  return correct.every((i) => picked.has(i));
}
