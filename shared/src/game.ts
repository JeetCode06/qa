import type { PublicQuestion } from "./quiz";

/**
 * lobby → starting → question → reveal → leaderboard → question → … → reveal → gameOver → lobby
 * The server owns the phase and its timer; clients only display it.
 */
export type GamePhase = "lobby" | "starting" | "question" | "reveal" | "leaderboard" | "gameOver";

export type GameOverReason = "completed" | "endedByHost" | "noPlayers";

export interface GameSettings {
  /** Public rooms are listed on the home screen; private rooms can only be joined by code. */
  isPublic: boolean;
  /** Seconds the correct answer stays on screen after each question. */
  revealTimeSec: number;
  /** Seconds the standings are shown between questions. */
  leaderboardTimeSec: number;
  /** On: faster correct answers score more (500–1000). Off: every correct answer scores 1000. */
  speedScoring: boolean;
}

export type EditableSettings = GameSettings;

export const DEFAULT_GAME_SETTINGS: Readonly<GameSettings> = {
  isPublic: false,
  revealTimeSec: 5,
  leaderboardTimeSec: 5,
  speedScoring: true,
};

export const REVEAL_TIME_OPTIONS = [3, 5, 8, 10] as const;
export const LEADERBOARD_TIME_OPTIONS = [3, 5, 8, 10] as const;
/** The "get ready" countdown before the first question. */
export const STARTING_TIME_SEC = 3;
/** Players needed to start. The host runs the game and does not answer. */
export const MIN_PLAYERS_TO_START = 1;

export interface Standing {
  playerId: string;
  nickname: string;
  score: number;
  /** Competition rank: tied scores share a rank (1, 1, 3). */
  rank: number;
  correctCount: number;
}

export interface GameState {
  phase: GamePhase;
  paused: boolean;
  /** Title of the quiz the host has loaded, or null if none yet. */
  quizTitle: string | null;
  questionCount: number;
  /** 0-based index of the current (or last) question; -1 before the first. */
  questionIndex: number;
  /** The current question without its answer, during question and reveal. */
  question: PublicQuestion | null;
  /** Players who have answered the current question (who, never what). */
  answeredIds: string[];
  /** Players expected to answer: connected, playing, not the host. */
  answerableCount: number;
  /** Revealed with the answer, never before. */
  correct: number[] | null;
  /** How many players picked each option, shown at the reveal. */
  answerCounts: number[] | null;
  /** Shown between questions and at the end. */
  standings: Standing[] | null;
  gameOverReason: GameOverReason | null;
  settings: GameSettings;
  /** Milliseconds left in the current phase, as measured on the server when this state was sent. */
  phaseEndsIn: number | null;
  phaseDuration: number | null;
  /** How the game went, question by question. Only at game over. */
  report: GameReport | null;
}

/** One closed question in the post-game report. */
export interface QuestionReport {
  prompt: string;
  /** Players who could answer when it closed. */
  seated: number;
  answered: number;
  correct: number;
  /** Average time taken by the players who answered, in ms. */
  avgTimeMs: number | null;
  /** The quickest correct answer. */
  fastest: { nickname: string; timeMs: number } | null;
}

export interface GameReport {
  questions: QuestionReport[];
  /** Correct answers out of every chance to answer, as a whole percent. */
  accuracy: number | null;
  /** Index of the question the fewest players got right; null with fewer than two questions. */
  hardest: number | null;
  /** Index of the question the most players got right; null with fewer than two questions. */
  easiest: number | null;
  /** The fastest correct answer of the whole game. */
  quickest: { nickname: string; questionIndex: number; timeMs: number } | null;
}

/** Private to one player: their own answer and result. Sent only to that player. */
export interface PlayerView {
  questionIndex: number;
  answer: number[] | null;
  result: { correct: boolean; points: number; streak: number } | null;
}

/** Private to the host: the answer and live counts while players are still answering. */
export interface HostView {
  questionIndex: number;
  correct: number[];
  liveCounts: number[];
}

/** A public room as listed on the home screen. */
export interface PublicRoomSummary {
  code: string;
  hostName: string;
  quizTitle: string | null;
  playerCount: number;
  maxPlayers: number;
  spectatorCount: number;
  maxSpectators: number;
  phase: GamePhase;
  questionIndex: number;
  questionCount: number;
  hasPassword: boolean;
}
