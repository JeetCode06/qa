import type { RecentGame } from "@quiz/shared";
import { nicknameKey, type GameRecord, type GameStore, type LeaderboardRow } from "./types";

/** Keeps games in memory only. Used in tests, and when no database is available. */
export class MemoryStore implements GameStore {
  readonly kind = "memory";
  private readonly games: GameRecord[] = [];

  async init(): Promise<void> {}

  async recordGame(game: GameRecord): Promise<void> {
    this.games.push(structuredClone(game));
  }

  async topPlayers(limit: number): Promise<LeaderboardRow[]> {
    const totals = new Map<string, LeaderboardRow & { correct: number; asked: number }>();
    for (const game of this.games) {
      for (const r of game.results) {
        const key = nicknameKey(r.nickname);
        const row = totals.get(key) ?? {
          nickname: r.nickname, gamesPlayed: 0, wins: 0, totalScore: 0, bestScore: 0, accuracy: 0, correct: 0, asked: 0,
        };
        row.nickname = r.nickname; // latest spelling
        row.gamesPlayed += 1;
        row.wins += r.rank === 1 ? 1 : 0;
        row.totalScore += r.score;
        row.bestScore = Math.max(row.bestScore, r.score);
        row.correct += r.correctCount;
        row.asked += game.questionCount;
        row.accuracy = Math.round((100 * row.correct) / row.asked);
        totals.set(key, row);
      }
    }
    return [...totals.entries()]
      .sort(([ka, a], [kb, b]) => b.totalScore - a.totalScore || b.wins - a.wins || a.gamesPlayed - b.gamesPlayed || ka.localeCompare(kb))
      .slice(0, limit)
      .map(([, { correct: _c, asked: _a, ...row }]) => row);
  }

  async recentGames(limit: number): Promise<RecentGame[]> {
    return [...this.games]
      .reverse()
      .slice(0, limit)
      .map((g) => {
        const winner = [...g.results].sort((a, b) => a.rank - b.rank || b.score - a.score)[0];
        return {
          quizTitle: g.quizTitle,
          questionCount: g.questionCount,
          playerCount: g.results.length,
          winner: winner?.nickname ?? "",
          winnerScore: winner?.score ?? 0,
          finishedAt: g.finishedAt.toISOString(),
        };
      });
  }

  async close(): Promise<void> {}
}
