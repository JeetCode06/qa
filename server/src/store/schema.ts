/**
 * Two tables: one row per finished game, and one row per player in that game.
 * The leaderboard and history are computed from these with GROUP BY and JOIN,
 * so they never go out of step with the results they come from.
 */
export function schemaSql(idColumn: string, timeColumn: string): string {
  return `
    CREATE TABLE IF NOT EXISTS games (
      id ${idColumn},
      room_code TEXT NOT NULL,
      quiz_title TEXT NOT NULL,
      question_count INTEGER NOT NULL,
      finished_at ${timeColumn} NOT NULL
    );
    CREATE TABLE IF NOT EXISTS game_players (
      game_id INTEGER NOT NULL REFERENCES games(id) ON DELETE CASCADE,
      nickname TEXT NOT NULL,
      nickname_key TEXT NOT NULL,
      score INTEGER NOT NULL,
      rank INTEGER NOT NULL,
      correct_count INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS game_players_nickname_key ON game_players (nickname_key);
    CREATE INDEX IF NOT EXISTS game_players_game_id ON game_players (game_id);
    CREATE INDEX IF NOT EXISTS games_finished_at ON games (finished_at);
  `;
}

/**
 * Totals per player. The display name is the spelling used in their most
 * recent game. Accuracy is correct answers over questions faced, as a whole
 * percentage. Placeholder syntax and integer casts differ between drivers, so
 * the caller supplies them.
 */
export function topPlayersSql(limitPlaceholder: string, int: (expr: string) => string): string {
  return `
    SELECT
      (SELECT latest.nickname FROM game_players latest
        WHERE latest.nickname_key = p.nickname_key
        ORDER BY latest.game_id DESC LIMIT 1) AS nickname,
      ${int("COUNT(*)")} AS games_played,
      ${int("SUM(CASE WHEN p.rank = 1 THEN 1 ELSE 0 END)")} AS wins,
      ${int("SUM(p.score)")} AS total_score,
      ${int("MAX(p.score)")} AS best_score,
      ${int("ROUND(100.0 * SUM(p.correct_count) / SUM(g.question_count))")} AS accuracy
    FROM game_players p
    JOIN games g ON g.id = p.game_id
    GROUP BY p.nickname_key
    ORDER BY total_score DESC, wins DESC, games_played ASC, p.nickname_key ASC
    LIMIT ${limitPlaceholder}
  `;
}

/** Latest games with their winner (rank 1; the first one if several tied) and player count. */
export function recentGamesSql(limitPlaceholder: string, int: (expr: string) => string): string {
  return `
    SELECT
      g.quiz_title,
      g.question_count,
      g.finished_at,
      ${int("(SELECT COUNT(*) FROM game_players c WHERE c.game_id = g.id)")} AS player_count,
      (SELECT w.nickname FROM game_players w WHERE w.game_id = g.id ORDER BY w.rank, w.score DESC LIMIT 1) AS winner,
      ${int("(SELECT MAX(w.score) FROM game_players w WHERE w.game_id = g.id)")} AS winner_score
    FROM games g
    ORDER BY g.finished_at DESC, g.id DESC
    LIMIT ${limitPlaceholder}
  `;
}

export interface TopPlayerRow {
  nickname: string;
  games_played: number;
  wins: number;
  total_score: number;
  best_score: number;
  accuracy: number;
}

export interface RecentGameRow {
  quiz_title: string;
  question_count: number;
  finished_at: string | Date;
  player_count: number;
  winner: string;
  winner_score: number;
}

export function toLeaderboardRow(row: TopPlayerRow) {
  return {
    nickname: row.nickname,
    gamesPlayed: Number(row.games_played),
    wins: Number(row.wins),
    totalScore: Number(row.total_score),
    bestScore: Number(row.best_score),
    accuracy: Number(row.accuracy),
  };
}

export function toRecentGame(row: RecentGameRow) {
  return {
    quizTitle: row.quiz_title,
    questionCount: Number(row.question_count),
    playerCount: Number(row.player_count),
    winner: row.winner,
    winnerScore: Number(row.winner_score),
    finishedAt: new Date(row.finished_at).toISOString(),
  };
}
