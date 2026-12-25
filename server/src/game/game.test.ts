import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import type { HostView, PlayerView, Quiz } from "@quiz/shared";
import type { Player } from "../rooms";
import { QuizGame, parseChoices } from "./game";

const QUIZ: Quiz = {
  title: "Test",
  questions: [
    { kind: "single", text: "2+2?", options: ["3", "4", "5"], correct: [1], timeLimitSec: 20 },
    { kind: "multiple", text: "Primes?", options: ["2", "3", "4", "9"], correct: [0, 1], timeLimitSec: 10 },
    { kind: "truefalse", text: "Sky is blue", options: ["True", "False"], correct: [0], timeLimitSec: 10 },
  ],
};

function player(id: string, extra: Partial<Player> = {}): Player {
  return { id, socketId: `s-${id}`, nickname: id, role: "player", score: 0, streak: 0, joinedAt: 0, token: `t-${id}`, connected: true, graceTimer: null, ...extra };
}

/** A game with a host and two players, Ann and Ben, plus a log of what the hooks were told. */
function setup(quiz: Quiz = QUIZ) {
  const players = new Map([["host", player("host")], ["ann", player("ann")], ["ben", player("ben")]]);
  const log = { states: 0, views: [] as [string, PlayerView][], host: [] as HostView[], over: 0 };
  const game = new QuizGame(players, {
    onStateChanged: () => void log.states++,
    onPlayerView: (id, view) => void log.views.push([id, view]),
    onHostView: (view) => void log.host.push(view),
    onGameOver: () => void log.over++,
  }, () => "host", { revealTimeSec: 5, leaderboardTimeSec: 5 });
  game.setQuiz(quiz);
  return { game, players, log };
}

/** Starts the game and skips the 3-second "get ready" countdown. */
function startAtFirstQuestion(game: QuizGame) {
  assert.equal(game.start(), null);
  mock.timers.tick(3000);
  assert.equal(game.currentPhase, "question");
}

describe("QuizGame", () => {
  beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"] }));
  afterEach(() => mock.timers.reset());

  test("needs a quiz and at least one player besides the host to start", () => {
    const players = new Map([["host", player("host")]]);
    const game = new QuizGame(players, { onStateChanged() {}, onPlayerView() {}, onHostView() {} }, () => "host");
    assert.equal(game.start(), "Load a quiz first.");
    game.setQuiz(QUIZ);
    assert.equal(game.start(), "Wait for at least one player to join.");
  });

  test("the public state never contains the answer while the question is open", () => {
    const { game } = setup();
    startAtFirstQuestion(game);
    const state = game.toState();
    assert.equal(state.question?.text, "2+2?");
    assert.equal(state.correct, null);
    assert.equal(state.answerCounts, null);
    assert.ok(!("correct" in (state.question ?? {})));
  });

  test("the host gets the answer and live counts privately", () => {
    const { game, log } = setup();
    startAtFirstQuestion(game);
    assert.deepEqual(log.host.at(-1), { questionIndex: 0, correct: [1], liveCounts: [0, 0, 0] });
    game.submitAnswer("ann", 0, [1]);
    assert.deepEqual(log.host.at(-1)?.liveCounts, [0, 1, 0]);
  });

  test("each player can answer only once", () => {
    const { game } = setup();
    startAtFirstQuestion(game);
    assert.equal(game.submitAnswer("ann", 0, [1]), null);
    assert.equal(game.submitAnswer("ann", 0, [0]), "You have already answered this question.");
  });

  test("the host and spectators cannot answer", () => {
    const { game, players } = setup();
    players.set("sam", player("sam", { role: "spectator" }));
    startAtFirstQuestion(game);
    assert.equal(game.submitAnswer("host", 0, [1]), "Only players can answer.");
    assert.equal(game.submitAnswer("sam", 0, [1]), "Only players can answer.");
  });

  test("answers for a closed question, or after time is up, are refused", () => {
    const { game } = setup();
    startAtFirstQuestion(game);
    assert.equal(game.submitAnswer("ann", 1, [0]), "That question has already closed.");
    assert.equal(game.submitAnswer("ann", 0, [1], Date.now() + 20_001), "Time's up.");
  });

  test("malformed answers are refused", () => {
    const q = QUIZ.questions[0]!;
    for (const bad of [[], [7], [-1], [1.5], ["1"], [0, 1], null, "1"]) assert.equal(parseChoices(bad, q), null, JSON.stringify(bad));
    assert.deepEqual(parseChoices([2, 0], QUIZ.questions[1]!), [0, 2], "multiple: sorted");
    assert.equal(parseChoices([0, 0], QUIZ.questions[1]!), null, "no repeats");
  });

  test("the question closes as soon as every connected player has answered", () => {
    const { game } = setup();
    startAtFirstQuestion(game);
    game.submitAnswer("ann", 0, [1]);
    assert.equal(game.currentPhase, "question");
    game.submitAnswer("ben", 0, [0]);
    assert.equal(game.currentPhase, "reveal");
    assert.deepEqual(game.toState().correct, [1]);
    assert.deepEqual(game.toState().answerCounts, [1, 1, 0]);
  });

  test("faster correct answers score more; wrong answers score nothing", () => {
    const { game, players } = setup();
    startAtFirstQuestion(game);
    mock.timers.tick(5000); // 15 of 20 seconds left
    game.submitAnswer("ann", 0, [1]);
    mock.timers.tick(5000); // 10 left
    game.submitAnswer("ben", 0, [2]);
    assert.equal(players.get("ann")!.score, 875); // 500 + 500 × 15/20
    assert.equal(players.get("ben")!.score, 0);
  });

  test("players are told their own result at the reveal, never anyone else's", () => {
    const { game, log } = setup();
    startAtFirstQuestion(game);
    game.submitAnswer("ann", 0, [1]);
    game.submitAnswer("ben", 0, [0]);
    const last = (id: string) => log.views.filter(([who]) => who === id).at(-1)![1];
    assert.equal(last("ann").result?.correct, true);
    assert.equal(last("ben").result?.correct, false);
    assert.ok(!log.views.some(([id]) => id === "host"), "the host never gets a player result");
  });

  test("time running out closes the question; nobody who stayed silent scores", () => {
    const { game, players } = setup();
    startAtFirstQuestion(game);
    game.submitAnswer("ann", 0, [1]);
    mock.timers.tick(20_000);
    assert.equal(game.currentPhase, "reveal");
    assert.equal(players.get("ben")!.score, 0);
  });

  test("a full game runs through reveal and standings to the end, and is recorded once", () => {
    const { game, log } = setup();
    startAtFirstQuestion(game);
    for (let q = 0; q < 3; q++) {
      game.submitAnswer("ann", q, QUIZ.questions[q]!.correct);
      game.submitAnswer("ben", q, [1]);
      assert.equal(game.currentPhase, "reveal");
      mock.timers.tick(5000);
      if (q < 2) {
        assert.equal(game.currentPhase, "leaderboard");
        mock.timers.tick(5000);
      }
    }
    assert.equal(game.currentPhase, "gameOver");
    const standings = game.toState().standings!;
    assert.equal(standings[0]!.nickname, "ann");
    assert.equal(standings[0]!.correctCount, 3);
    assert.equal(log.over, 1);
  });

  test("a streak adds a bonus and a wrong answer resets it", () => {
    const { game, players } = setup();
    startAtFirstQuestion(game);
    game.submitAnswer("ann", 0, [1]);
    game.submitAnswer("ben", 0, [1]);
    mock.timers.tick(5000); // reveal → standings
    mock.timers.tick(5000); // standings → question 2
    assert.equal(game.currentPhase, "question");
    game.submitAnswer("ann", 1, [0, 1]); // second in a row: +100
    game.submitAnswer("ben", 1, [0]); // partial: wrong
    assert.equal(players.get("ann")!.streak, 2);
    assert.equal(players.get("ann")!.score, 1000 + 1000 + 100);
    assert.equal(players.get("ben")!.streak, 0);
  });

  test("pausing stops the clock and refuses answers; resuming gives back exactly the time left", () => {
    const { game } = setup();
    startAtFirstQuestion(game);
    mock.timers.tick(5000);
    assert.ok(game.pause());
    mock.timers.tick(60_000);
    assert.equal(game.currentPhase, "question", "the timer did not run while paused");
    assert.equal(game.toState().phaseEndsIn, 15_000);
    assert.equal(game.submitAnswer("ann", 0, [1]), "The game is paused.");
    assert.ok(game.resume());
    mock.timers.tick(14_999);
    assert.equal(game.currentPhase, "question");
    mock.timers.tick(1);
    assert.equal(game.currentPhase, "reveal");
  });

  test("the host can skip ahead and end the game early", () => {
    const { game, log } = setup();
    startAtFirstQuestion(game);
    assert.ok(game.skip());
    assert.equal(game.currentPhase, "reveal");
    assert.ok(game.skip());
    assert.equal(game.currentPhase, "leaderboard");
    assert.ok(game.end());
    assert.equal(game.currentPhase, "gameOver");
    assert.equal(game.toState().gameOverReason, "endedByHost");
    assert.equal(log.over, 1);
  });

  test("a dropped connection doesn't close the question: the held seat may still answer", () => {
    const { game, players } = setup();
    startAtFirstQuestion(game);
    game.submitAnswer("ann", 0, [1]);
    players.get("ben")!.connected = false;
    game.playerDisconnected();
    assert.equal(game.currentPhase, "question", "Ben may be back in a second");
    players.get("ben")!.connected = true;
    assert.equal(game.submitAnswer("ben", 0, [1]), null);
    assert.equal(game.currentPhase, "reveal", "now everyone seated has answered");
  });

  test("if a player leaves for good, the question closes when everyone remaining has answered", () => {
    const { game, players } = setup();
    startAtFirstQuestion(game);
    game.submitAnswer("ann", 0, [1]);
    players.delete("ben");
    game.playerLeft();
    assert.equal(game.currentPhase, "reveal");
  });

  test("the game ends if every player leaves", () => {
    const { game, players } = setup();
    startAtFirstQuestion(game);
    players.delete("ann");
    players.delete("ben");
    game.playerLeft();
    assert.equal(game.currentPhase, "gameOver");
    assert.equal(game.toState().gameOverReason, "noPlayers");
  });

  test("the quiz can't be swapped during a game", () => {
    const { game } = setup();
    startAtFirstQuestion(game);
    assert.equal(game.setQuiz({ ...QUIZ, title: "Other" }), false);
  });
});

describe("QuizGame report", () => {
  beforeEach(() => mock.timers.enable({ apis: ["setTimeout", "Date"] }));
  afterEach(() => mock.timers.reset());

  test("is built from the questions played and only shown at game over", () => {
    const { game } = setup();
    startAtFirstQuestion(game);
    mock.timers.tick(2000);
    game.submitAnswer("ann", 0, [1]); // right after 2 s
    mock.timers.tick(1000);
    game.submitAnswer("ben", 0, [0]); // wrong after 3 s; everyone answered, so it closes
    assert.equal(game.toState().report, null);
    mock.timers.tick(5000 + 5000); // reveal, standings
    game.submitAnswer("ann", 1, [0, 1]);
    game.end();

    const report = game.toState().report;
    assert.ok(report);
    assert.equal(report.questions.length, 1, "the unfinished second question is left out");
    assert.deepEqual(report.questions[0], {
      prompt: "2+2?",
      seated: 2,
      answered: 2,
      correct: 1,
      avgTimeMs: 2500,
      fastest: { nickname: "ann", timeMs: 2000 },
    });
    assert.equal(report.accuracy, 50);

    game.returnToLobby();
    assert.equal(game.toState().report, null);
  });
});
