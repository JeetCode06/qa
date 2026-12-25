/** One row of the all-time leaderboard. Players are grouped by nickname, ignoring case. */
export interface LeaderboardEntry {
  rank: number;
  nickname: string;
  gamesPlayed: number;
  wins: number;
  totalScore: number;
  bestScore: number;
  /** Share of questions answered correctly, 0–100. */
  accuracy: number;
}

/** A recently finished game, for the history list on the home screen. */
export interface RecentGame {
  quizTitle: string;
  questionCount: number;
  playerCount: number;
  winner: string;
  winnerScore: number;
  finishedAt: string;
}

export interface LeaderboardResponse {
  entries: LeaderboardEntry[];
}

export interface RecentGamesResponse {
  games: RecentGame[];
}

export const LEADERBOARD_DEFAULT_LIMIT = 10;
export const LEADERBOARD_MAX_LIMIT = 50;
export const RECENT_GAMES_LIMIT = 8;
