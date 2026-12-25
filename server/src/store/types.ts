import type { LeaderboardEntry, RecentGame } from "@quiz/shared";

/** A finished game as it is saved. */
export interface GameRecord {
  roomCode: string;
  quizTitle: string;
  questionCount: number;
  finishedAt: Date;
  results: { nickname: string; score: number; rank: number; correctCount: number }[];
}

/** Leaderboard rows before ranks are assigned. */
export type LeaderboardRow = Omit<LeaderboardEntry, "rank">;

/**
 * Persistent storage for finished games. Implementations: PostgreSQL
 * (production), SQLite (local development) and in-memory (tests and fallback).
 */
export interface GameStore {
  readonly kind: "postgres" | "sqlite" | "memory";
  /** Creates tables if needed. */
  init(): Promise<void>;
  recordGame(game: GameRecord): Promise<void>;
  /** Highest total score first. */
  topPlayers(limit: number): Promise<LeaderboardRow[]>;
  /** Most recent first. */
  recentGames(limit: number): Promise<RecentGame[]>;
  close(): Promise<void>;
}

/** Nicknames are grouped case-insensitively, so "Sam" and "sam" share a row. */
export function nicknameKey(nickname: string): string {
  return nickname.toLowerCase();
}
