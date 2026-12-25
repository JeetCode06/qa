import type { GameOverReason, LeaderboardEntry, Quiz, RecentGame, Standing } from "@quiz/shared";
import type { GameRecord, GameStore } from "./store";

/** Games with fewer players than this are not recorded. */
const MIN_PLAYERS_TO_RECORD = 1;

/**
 * Records finished games and serves the all-time leaderboard and recent games.
 * Results are cached until the next game is recorded, so frequent home-screen
 * loads do not each run an aggregate query.
 */
export class Leaderboard {
  private topCache = new Map<number, LeaderboardEntry[]>();
  private recentCache = new Map<number, RecentGame[]>();

  constructor(private readonly store: GameStore) {}

  /** Only completed games count: a game the host ended early, or that everyone left, is not a result. */
  async recordGame(
    roomCode: string,
    quiz: Quiz,
    standings: readonly Standing[],
    reason: GameOverReason,
    finishedAt = new Date(),
  ): Promise<boolean> {
    if (reason !== "completed" || standings.length < MIN_PLAYERS_TO_RECORD) return false;
    const record: GameRecord = {
      roomCode,
      quizTitle: quiz.title,
      questionCount: quiz.questions.length,
      finishedAt,
      results: standings.map((s) => ({ nickname: s.nickname, score: s.score, rank: s.rank, correctCount: s.correctCount })),
    };
    await this.store.recordGame(record);
    this.topCache.clear();
    this.recentCache.clear();
    return true;
  }

  async top(limit: number): Promise<LeaderboardEntry[]> {
    const cached = this.topCache.get(limit);
    if (cached) return cached;
    const rows = await this.store.topPlayers(limit);
    // Competition ranking on total score, as in a game's final standings.
    let rank = 0;
    const entries = rows.map((row, index) => {
      if (index === 0 || row.totalScore !== rows[index - 1]!.totalScore) rank = index + 1;
      return { rank, ...row };
    });
    this.topCache.set(limit, entries);
    return entries;
  }

  async recent(limit: number): Promise<RecentGame[]> {
    const cached = this.recentCache.get(limit);
    if (cached) return cached;
    const games = await this.store.recentGames(limit);
    this.recentCache.set(limit, games);
    return games;
  }
}
