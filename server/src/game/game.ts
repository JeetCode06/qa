import {
  DEFAULT_GAME_SETTINGS,
  MIN_PLAYERS_TO_START,
  STARTING_TIME_SEC,
  publicQuestion,
  type GameOverReason,
  type GamePhase,
  type GameSettings,
  type GameState,
  type HostView,
  type PlayerView,
  type Question,
  type Quiz,
  type GameReport,
  type QuestionReport,
  type Standing,
} from "@quiz/shared";
import type { Player } from "../rooms";
import { buildReport, summariseQuestion, type AnswerRecord } from "./report";
import { answerPoints, isCorrect, streakBonus } from "./scoring";

/** Side effects the game needs from the networking layer. */
export interface GameHooks {
  /** State changed because of a timer; it must be broadcast to the room. */
  onStateChanged(): void;
  /** Send a player their own answer or result. */
  onPlayerView(playerId: string, view: PlayerView): void;
  /** Send the host the answer and live counts. */
  onHostView(view: HostView): void;
  /** The game ended; used to save results. */
  onGameOver?(standings: readonly Standing[], reason: GameOverReason, quiz: Quiz): void;
}

interface Answer {
  choices: number[];
  /** Milliseconds left on the clock when the answer arrived. */
  timeLeftMs: number;
}

interface Result {
  correct: boolean;
  points: number;
  streak: number;
}

/**
 * Server-side state machine for one room's quiz.
 *
 *   lobby → starting → question → reveal → leaderboard → question → … → reveal → gameOver → lobby
 *
 * The server is the single source of truth for the phase, the current
 * question, every answer, the scores and the timers. The correct answer is
 * never in the public state until the reveal. Methods called because of a
 * client request don't broadcast; the caller broadcasts once afterwards.
 * Timer-driven transitions broadcast through `hooks.onStateChanged`.
 */
export class QuizGame {
  private currentSettings: GameSettings;
  private quiz: Quiz | null = null;

  private phase: GamePhase = "lobby";
  private questionIndex = -1;
  /** Answers to the current question, by player id. */
  private readonly answers = new Map<string, Answer>();
  /** Results of the current question, filled in when it closes. */
  private readonly results = new Map<string, Result>();
  private answerCounts: number[] | null = null;
  private standings: Standing[] | null = null;
  private gameOverReason: GameOverReason | null = null;
  /** Correct answers per player in this game, for the final standings and history. */
  private readonly correctCounts = new Map<string, number>();
  /** One summary per closed question, for the post-game report. */
  private readonly questionReports: QuestionReport[] = [];
  private report: GameReport | null = null;

  private deadline: number | null = null;
  private phaseDuration: number | null = null;
  private onTimeout: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** While paused: milliseconds that were left when the host paused. */
  private pausedRemaining: number | null = null;

  constructor(
    private readonly players: Map<string, Player>,
    private readonly hooks: GameHooks,
    private readonly hostId: () => string,
    settings: Partial<GameSettings> = {},
  ) {
    this.currentSettings = { ...DEFAULT_GAME_SETTINGS, ...settings };
  }

  // Queries

  get settings(): Readonly<GameSettings> {
    return this.currentSettings;
  }

  get currentPhase(): GamePhase {
    return this.phase;
  }

  get quizTitle(): string | null {
    return this.quiz?.title ?? null;
  }

  get isRunning(): boolean {
    return this.phase !== "lobby" && this.phase !== "gameOver";
  }

  get isPaused(): boolean {
    return this.pausedRemaining !== null;
  }

  /** Members who answer and score: playing (not spectating) and not the host. */
  private participants(): Player[] {
    const host = this.hostId();
    return [...this.players.values()].filter((p) => p.role === "player" && p.id !== host);
  }

  private currentQuestion(): Question | null {
    return this.quiz?.questions[this.questionIndex] ?? null;
  }

  /** Connected players, for deciding whether a game can start. */
  private connectedParticipants(): Player[] {
    return this.participants().filter((p) => p.connected);
  }

  toState(now = Date.now()): GameState {
    const question = this.currentQuestion();
    const showQuestion = question && (this.phase === "question" || this.phase === "reveal");
    const revealing = this.phase === "reveal";
    return {
      phase: this.phase,
      paused: this.isPaused,
      quizTitle: this.quizTitle,
      questionCount: this.quiz?.questions.length ?? 0,
      questionIndex: this.questionIndex,
      question: showQuestion ? publicQuestion(question) : null,
      answeredIds: this.phase === "question" || revealing ? [...this.answers.keys()] : [],
      answerableCount: this.participants().length,
      correct: revealing && question ? [...question.correct] : null,
      answerCounts: revealing ? this.answerCounts : null,
      standings: this.phase === "leaderboard" || this.phase === "gameOver" ? this.standings : null,
      gameOverReason: this.phase === "gameOver" ? this.gameOverReason : null,
      settings: { ...this.currentSettings },
      phaseEndsIn: this.remaining(now),
      phaseDuration: this.phaseDuration,
      report: this.phase === "gameOver" ? this.report : null,
    };
  }

  /** A player's own view: their answer, and their result once the question has closed. */
  viewFor(playerId: string): PlayerView {
    return {
      questionIndex: this.questionIndex,
      answer: this.answers.get(playerId)?.choices ?? null,
      result: this.phase === "reveal" || this.phase === "leaderboard" ? (this.results.get(playerId) ?? null) : null,
    };
  }

  /** The host's view during a question, or null when there is nothing secret to show. */
  hostView(): HostView | null {
    const question = this.currentQuestion();
    if (!question || (this.phase !== "question" && this.phase !== "reveal")) return null;
    return { questionIndex: this.questionIndex, correct: [...question.correct], liveCounts: this.countAnswers(question) };
  }

  // Commands from the host

  /** Loads the quiz for the next game. Not allowed while a game is running. */
  setQuiz(quiz: Quiz): boolean {
    if (this.isRunning) return false;
    this.quiz = quiz;
    return true;
  }

  updateSettings(changes: Partial<GameSettings>): boolean {
    if (this.isRunning) return false;
    this.currentSettings = { ...this.currentSettings, ...changes };
    return true;
  }

  /** Starts a game. Returns an error message, or null on success. */
  start(): string | null {
    if (this.isRunning) return "A game is already running.";
    if (!this.quiz) return "Load a quiz first.";
    if (this.connectedParticipants().length < MIN_PLAYERS_TO_START) return "Wait for at least one player to join.";

    for (const player of this.players.values()) {
      player.score = 0;
      player.streak = 0;
    }
    this.correctCounts.clear();
    this.questionReports.length = 0;
    this.report = null;
    this.standings = null;
    this.gameOverReason = null;
    this.questionIndex = -1;
    this.setPhase("starting", STARTING_TIME_SEC, () => this.openQuestion(0));
    return null;
  }

  pause(): boolean {
    if (!this.isRunning || this.isPaused || this.deadline === null) return false;
    this.pausedRemaining = Math.max(0, this.deadline - Date.now());
    this.stopTimer();
    this.deadline = null;
    return true;
  }

  /** Continues with exactly the time that was left, so pausing never costs anyone points. */
  resume(): boolean {
    if (this.pausedRemaining === null || !this.onTimeout) return false;
    const remaining = this.pausedRemaining;
    this.pausedRemaining = null;
    this.startTimer(remaining, this.onTimeout);
    return true;
  }

  /** Ends the current phase now. */
  skip(): boolean {
    if (!this.isRunning || !this.onTimeout) return false;
    const next = this.onTimeout;
    this.pausedRemaining = null;
    this.stopTimer();
    next();
    return true;
  }

  /** Ends the game early with the scores so far. */
  end(): boolean {
    if (!this.isRunning) return false;
    this.finish("endedByHost");
    return true;
  }

  returnToLobby(): boolean {
    if (this.phase !== "gameOver") return false;
    this.clearPhase();
    this.phase = "lobby";
    this.questionIndex = -1;
    this.standings = null;
    this.gameOverReason = null;
    this.report = null;
    this.answers.clear();
    this.results.clear();
    for (const player of this.players.values()) {
      player.score = 0;
      player.streak = 0;
    }
    return true;
  }

  // Commands from players

  /**
   * Records a player's answer. Returns an error message, or null when accepted.
   * Everything is checked here, on the server: the question, the player, the
   * time, and that it is their first answer.
   */
  submitAnswer(playerId: string, questionIndex: number, choices: unknown, now = Date.now()): string | null {
    const question = this.currentQuestion();
    if (this.phase !== "question" || !question) return "There is no question open right now.";
    if (questionIndex !== this.questionIndex) return "That question has already closed.";
    if (this.isPaused) return "The game is paused.";
    if (this.deadline !== null && now > this.deadline) return "Time's up.";

    const player = this.players.get(playerId);
    if (!player || player.role !== "player" || playerId === this.hostId()) return "Only players can answer.";
    if (this.answers.has(playerId)) return "You have already answered this question.";

    const picked = parseChoices(choices, question);
    if (!picked) return "That answer is not valid for this question.";

    this.answers.set(playerId, { choices: picked, timeLeftMs: Math.max(0, (this.deadline ?? now) - now) });
    this.hooks.onPlayerView(playerId, this.viewFor(playerId));
    const host = this.hostView();
    if (host) this.hooks.onHostView(host);
    if (this.everyoneAnswered()) this.closeQuestion();
    return null;
  }

  // Membership changes

  /**
   * A player lost their connection but keeps their seat. Nothing changes: a
   * brief network blip must not close the question on them. Their seat still
   * counts as someone who may answer; the timer guarantees the game moves on.
   */
  playerDisconnected(): void {}

  /** Must be called after the player has been removed or their role changed. */
  playerLeft(): void {
    if (!this.isRunning) return;
    if (this.participants().length === 0) {
      this.finish("noPlayers");
      return;
    }
    // The player who left may have been the last one we were waiting for.
    if (this.phase === "question" && !this.isPaused && this.everyoneAnswered()) this.closeQuestion();
  }

  /** Stops the timer. Call when the room is deleted. */
  dispose(): void {
    this.clearPhase();
  }

  // Transitions

  private openQuestion(index: number): void {
    const question = this.quiz?.questions[index];
    if (!question) {
      this.finish("completed");
      return;
    }
    this.questionIndex = index;
    this.answers.clear();
    this.results.clear();
    this.answerCounts = null;
    this.setPhase("question", question.timeLimitSec, () => this.closeQuestion());
    const host = this.hostView();
    if (host) this.hooks.onHostView(host);
  }

  /** Scores everyone, then shows the answer. */
  private closeQuestion(): void {
    const question = this.currentQuestion();
    if (this.phase !== "question" || !question) return;

    const limitMs = question.timeLimitSec * 1000;
    const records: AnswerRecord[] = [];
    for (const player of this.participants()) {
      const answer = this.answers.get(player.id);
      const correct = answer ? isCorrect(answer.choices, question.correct) : false;
      records.push({
        nickname: player.nickname,
        answered: Boolean(answer),
        correct,
        timeMs: answer ? Math.max(0, limitMs - answer.timeLeftMs) : null,
      });
      let points = 0;
      if (correct && answer) {
        player.streak += 1;
        points = answerPoints(answer.timeLeftMs, limitMs, this.currentSettings.speedScoring) + streakBonus(player.streak);
        player.score += points;
        this.correctCounts.set(player.id, (this.correctCounts.get(player.id) ?? 0) + 1);
      } else {
        player.streak = 0;
      }
      this.results.set(player.id, { correct, points, streak: player.streak });
    }
    this.answerCounts = this.countAnswers(question);
    this.questionReports.push(summariseQuestion(question.text, records));

    const last = this.questionIndex >= (this.quiz?.questions.length ?? 0) - 1;
    this.setPhase("reveal", this.currentSettings.revealTimeSec, () =>
      last ? this.finish("completed") : this.showStandings(),
    );
    for (const player of this.participants()) this.hooks.onPlayerView(player.id, this.viewFor(player.id));
  }

  private showStandings(): void {
    this.standings = this.rank();
    this.setPhase("leaderboard", this.currentSettings.leaderboardTimeSec, () => this.openQuestion(this.questionIndex + 1));
  }

  private finish(reason: GameOverReason): void {
    this.clearPhase();
    this.phase = "gameOver";
    this.gameOverReason = reason;
    this.standings = this.rank();
    this.report = buildReport(this.questionReports);
    this.answers.clear();
    if (this.quiz) this.hooks.onGameOver?.(this.standings, reason, this.quiz);
  }

  private rank(): Standing[] {
    return rankPlayers(this.participants(), this.correctCounts);
  }

  private countAnswers(question: Question): number[] {
    const counts = question.options.map(() => 0);
    for (const { choices } of this.answers.values()) for (const i of choices) counts[i] = (counts[i] ?? 0) + 1;
    return counts;
  }

  /** True when every seated player has answered, including any whose seat is held after a disconnect. */
  private everyoneAnswered(): boolean {
    const seated = this.participants();
    return seated.length > 0 && seated.every((p) => this.answers.has(p.id));
  }

  // Timer

  private setPhase(phase: GamePhase, seconds: number, onTimeout: () => void): void {
    this.clearPhase();
    this.phase = phase;
    this.phaseDuration = seconds * 1000;
    this.startTimer(seconds * 1000, onTimeout);
  }

  private startTimer(ms: number, onTimeout: () => void): void {
    this.stopTimer();
    this.onTimeout = onTimeout;
    this.deadline = Date.now() + ms;
    this.timer = setTimeout(() => {
      this.timer = null;
      try {
        onTimeout();
        this.hooks.onStateChanged();
      } catch (err) {
        console.error("[game] timer error:", err);
      }
    }, ms);
  }

  private stopTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private clearPhase(): void {
    this.stopTimer();
    this.onTimeout = null;
    this.deadline = null;
    this.phaseDuration = null;
    this.pausedRemaining = null;
  }

  private remaining(now: number): number | null {
    if (this.pausedRemaining !== null) return this.pausedRemaining;
    return this.deadline === null ? null : Math.max(0, this.deadline - now);
  }
}

/** Checks a submitted answer against the question's shape: integers, in range, no repeats, right count. */
export function parseChoices(input: unknown, question: Question): number[] | null {
  if (!Array.isArray(input) || input.length === 0 || input.length > question.options.length) return null;
  if (!input.every((i) => Number.isInteger(i) && i >= 0 && i < question.options.length)) return null;
  const choices = [...new Set(input as number[])].sort((a, b) => a - b);
  if (choices.length !== input.length) return null;
  if (question.kind !== "multiple" && choices.length !== 1) return null;
  return choices;
}

/** Sorts players by score and assigns competition ranks: tied scores share a rank (1, 1, 3). */
export function rankPlayers(players: readonly Player[], correctCounts: ReadonlyMap<string, number>): Standing[] {
  const sorted = [...players].sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
  let rank = 0;
  return sorted.map((player, index) => {
    if (index === 0 || player.score !== sorted[index - 1]!.score) rank = index + 1;
    return {
      playerId: player.id,
      nickname: player.nickname,
      score: player.score,
      rank,
      correctCount: correctCounts.get(player.id) ?? 0,
    };
  });
}
