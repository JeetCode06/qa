/**
 * Quizzes and questions. Validation lives here so the editor in the browser
 * and the server apply exactly the same rules; the server always re-checks.
 */

/** "single": one correct option. "multiple": pick every correct option. "truefalse": True or False. */
export type QuestionKind = "single" | "multiple" | "truefalse";
export const QUESTION_KINDS: readonly QuestionKind[] = ["single", "multiple", "truefalse"];

export interface Question {
  kind: QuestionKind;
  text: string;
  options: string[];
  /** Indices into options. Exactly one for single and truefalse, at least one for multiple. */
  correct: number[];
  timeLimitSec: number;
  /** Optional https image shown with the question. */
  imageUrl?: string;
}

export interface Quiz {
  title: string;
  questions: Question[];
}

/** A question as players see it while answering: everything except the answer. */
export type PublicQuestion = Omit<Question, "correct">;

export const QUIZ_TITLE_MAX = 60;
export const QUESTION_TEXT_MAX = 200;
export const OPTION_TEXT_MAX = 80;
export const IMAGE_URL_MAX = 500;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 4;
export const MAX_QUESTIONS = 50;
export const TIME_LIMIT_OPTIONS = [5, 10, 15, 20, 30, 45, 60, 90] as const;
export const DEFAULT_TIME_LIMIT = 20;
export const TRUE_FALSE_OPTIONS = ["True", "False"] as const;

const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f]/;

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

function cleanText(input: unknown, max: number): string | null {
  if (typeof input !== "string") return null;
  const text = input.trim().replace(/[ \t]+/g, " ");
  if (text.length === 0 || text.length > max || CONTROL_CHARS.test(text)) return null;
  return text;
}

/** Only https URLs: http images would be blocked as mixed content, and other schemes (javascript:, data:) are refused. */
export function cleanImageUrl(input: unknown): string | null | undefined {
  if (input === undefined || input === null || input === "") return undefined;
  if (typeof input !== "string" || input.length > IMAGE_URL_MAX) return null;
  try {
    const url = new URL(input.trim());
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function publicQuestion(question: Question): PublicQuestion {
  const { correct: _answer, ...rest } = question;
  return rest;
}

/** Checks and cleans one question. `n` is its 1-based number, for error messages. */
export function parseQuestion(input: unknown, n: number): ParseResult<Question> {
  const fail = (why: string): ParseResult<Question> => ({ ok: false, error: `Question ${n}: ${why}` });
  if (typeof input !== "object" || input === null) return fail("is not a question.");
  const raw = input as Record<string, unknown>;

  const kind = raw.kind as QuestionKind;
  if (!QUESTION_KINDS.includes(kind)) return fail("unknown question type.");

  const text = cleanText(raw.text, QUESTION_TEXT_MAX);
  if (!text) return fail(`write the question (1–${QUESTION_TEXT_MAX} characters).`);

  let options: string[];
  if (kind === "truefalse") {
    options = [...TRUE_FALSE_OPTIONS];
  } else {
    if (!Array.isArray(raw.options)) return fail("needs answer options.");
    const cleaned = raw.options.map((o) => cleanText(o, OPTION_TEXT_MAX));
    if (cleaned.some((o) => o === null)) return fail(`every option needs 1–${OPTION_TEXT_MAX} characters.`);
    options = cleaned as string[];
    if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) {
      return fail(`use ${MIN_OPTIONS}–${MAX_OPTIONS} options.`);
    }
    if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) return fail("options must be different.");
  }

  if (!Array.isArray(raw.correct)) return fail("mark the correct answer.");
  const correct = [...new Set(raw.correct)].sort((a, b) => Number(a) - Number(b));
  if (!correct.every((i) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < options.length)) {
    return fail("the correct answer must be one of the options.");
  }
  if (kind === "multiple" ? correct.length < 1 : correct.length !== 1) {
    return fail(kind === "multiple" ? "mark at least one correct option." : "mark exactly one correct option.");
  }

  const timeLimitSec = raw.timeLimitSec;
  if (!TIME_LIMIT_OPTIONS.includes(timeLimitSec as (typeof TIME_LIMIT_OPTIONS)[number])) {
    return fail("choose a time limit from the list.");
  }

  const imageUrl = cleanImageUrl(raw.imageUrl);
  if (imageUrl === null) return fail("the image link must be a full https:// address.");

  return {
    ok: true,
    value: { kind, text, options, correct: correct as number[], timeLimitSec: timeLimitSec as number, ...(imageUrl ? { imageUrl } : {}) },
  };
}

/** Checks and cleans a whole quiz sent by a host (or imported from a file). */
export function parseQuiz(input: unknown): ParseResult<Quiz> {
  if (typeof input !== "object" || input === null) return { ok: false, error: "That is not a quiz." };
  const raw = input as Record<string, unknown>;
  const title = cleanText(raw.title, QUIZ_TITLE_MAX);
  if (!title) return { ok: false, error: `Give the quiz a title (1–${QUIZ_TITLE_MAX} characters).` };
  if (!Array.isArray(raw.questions) || raw.questions.length === 0) return { ok: false, error: "Add at least one question." };
  if (raw.questions.length > MAX_QUESTIONS) return { ok: false, error: `Use at most ${MAX_QUESTIONS} questions.` };

  const questions: Question[] = [];
  for (const [i, q] of raw.questions.entries()) {
    const parsed = parseQuestion(q, i + 1);
    if (!parsed.ok) return parsed;
    questions.push(parsed.value);
  }
  return { ok: true, value: { title, questions } };
}

/** Ready-made quiz so a host can start playing (and testing) in one click. */
export const SAMPLE_QUIZ: Quiz = {
  title: "Web Dev Warm-up",
  questions: [
    {
      kind: "single",
      text: "Which HTTP status code means “Not Found”?",
      options: ["200", "301", "404", "500"],
      correct: [2],
      timeLimitSec: 15,
    },
    {
      kind: "truefalse",
      text: "WebSockets keep one connection open so the server can push messages at any time.",
      options: ["True", "False"],
      correct: [0],
      timeLimitSec: 10,
    },
    {
      kind: "multiple",
      text: "Which of these run in the browser? Pick all that apply.",
      options: ["JavaScript", "PostgreSQL", "CSS", "HTML"],
      correct: [0, 2, 3],
      timeLimitSec: 20,
    },
    {
      kind: "single",
      text: "What does the “S” in HTTPS stand for?",
      options: ["Speed", "Secure", "Server", "Socket"],
      correct: [1],
      timeLimitSec: 15,
    },
    {
      kind: "single",
      text: "Which array method returns a new array with every element transformed?",
      options: ["forEach", "filter", "map", "reduce"],
      correct: [2],
      timeLimitSec: 20,
    },
    {
      kind: "truefalse",
      text: "In JavaScript, typeof null is \"object\".",
      options: ["True", "False"],
      correct: [0],
      timeLimitSec: 10,
    },
  ],
};
