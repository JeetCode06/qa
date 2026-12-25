/**
 * End-to-end: starts the real server and plays a game with real Socket.IO
 * clients (a host, two players and a spectator), including cheating attempts,
 * a mid-question disconnect, and the leaderboard afterwards.
 */
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { after, before, describe, test } from "node:test";
import { io as connect, type Socket } from "socket.io-client";
import type { ClientToServerEvents, HostView, JoinedRoomAck, PlayerView, Quiz, RoomState, ServerToClientEvents } from "@quiz/shared";

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;
const PORT = 4100 + Math.floor(Math.random() * 800);
const URL = `http://localhost:${PORT}`;

const QUIZ: Quiz = {
  title: "Integration",
  questions: [
    { kind: "single", text: "Capital of France?", options: ["Paris", "Rome", "Oslo"], correct: [0], timeLimitSec: 10 },
    { kind: "truefalse", text: "Water is wet", options: ["True", "False"], correct: [0], timeLimitSec: 10 },
  ],
};

let server: ChildProcess;
const clients: Client[] = [];

function client(): Promise<Client> {
  const socket: Client = connect(URL, { transports: ["websocket"], forceNew: true, reconnection: false });
  clients.push(socket);
  return new Promise((resolve, reject) => {
    socket.once("connect", () => resolve(socket));
    socket.once("connect_error", reject);
  });
}

/** Resolves with the next event payload that matches, or fails after a timeout. */
function next<E extends keyof ServerToClientEvents>(
  socket: Client,
  event: E,
  match: (payload: Parameters<ServerToClientEvents[E]>[0]) => boolean = () => true,
  ms = 8000,
): Promise<Parameters<ServerToClientEvents[E]>[0]> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), ms);
    const handler = (payload: Parameters<ServerToClientEvents[E]>[0]) => {
      if (!match(payload)) return;
      clearTimeout(timer);
      (socket.off as (e: string, h: unknown) => void)(event, handler);
      resolve(payload);
    };
    (socket.on as (e: string, h: unknown) => void)(event, handler);
  });
}

const phase = (p: RoomState["game"]["phase"]) => (s: RoomState) => s.game.phase === p;
const emitAck = <T>(fn: (cb: (r: T) => void) => void) => new Promise<T>((resolve) => fn(resolve));

before(async () => {
  server = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    env: { ...process.env, PORT: String(PORT), SQLITE_PATH: ":memory:", DATABASE_URL: "", RATE_LIMIT_SCALE: "50", RECONNECT_GRACE_MS: "5000" },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${URL}/health`)).ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server did not start");
});

after(() => {
  for (const c of clients) c.disconnect();
  server?.kill();
});

describe("a full game over real sockets", () => {
  let host: Client, ann: Client, ben: Client, sam: Client;
  let code = "";
  let benToken = "";

  test("a host creates a room; players and a spectator join with the code", async () => {
    [host, ann, ben, sam] = await Promise.all([client(), client(), client(), client()]);
    const created = await emitAck<JoinedRoomAck>((cb) => host.emit("room:create", { nickname: "Host" }, cb));
    assert.ok(created.ok);
    code = created.state.code;
    assert.match(code, /^[A-Z2-9]{6}$/);

    const annJoin = await emitAck<JoinedRoomAck>((cb) => ann.emit("room:join", { nickname: "Ann", code }, cb));
    const benJoin = await emitAck<JoinedRoomAck>((cb) => ben.emit("room:join", { nickname: "Ben", code }, cb));
    const samJoin = await emitAck<JoinedRoomAck>((cb) => sam.emit("room:join", { nickname: "Sam", code, spectate: true }, cb));
    assert.ok(annJoin.ok && benJoin.ok && samJoin.ok);
    benToken = benJoin.token;
    assert.equal(samJoin.state.players.find((p) => p.nickname === "Sam")?.role, "spectator");

    const dupe = await emitAck<JoinedRoomAck>((cb) => sam.emit("room:join", { nickname: "ann", code }, cb));
    assert.ok(dupe.ok, "rejoining the room you are in returns your seat");
  });

  test("only the host can load a quiz or start, and broken quizzes are refused", async () => {
    const notHost = await emitAck<{ ok: boolean; error?: string }>((cb) => ann.emit("quiz:set", QUIZ, cb));
    assert.equal(notHost.ok, false);
    const broken = await emitAck<{ ok: boolean; error?: string }>((cb) =>
      host.emit("quiz:set", { title: "x", questions: [{ kind: "single", text: "?", options: ["a"], correct: [0], timeLimitSec: 10 }] }, cb),
    );
    assert.match(broken.error ?? "", /Question 1/);
    const loaded = await emitAck<{ ok: boolean; questionCount?: number }>((cb) => host.emit("quiz:set", QUIZ, cb));
    assert.equal(loaded.questionCount, 2);
    const early = await emitAck<{ ok: boolean; error?: string }>((cb) => ann.emit("game:start", cb));
    assert.match(early.error ?? "", /Only the host/);
  });

  test("everyone sees the question at the same time, without the answer; the host privately gets it", async () => {
    const annSees = next(ann, "room:state", phase("question"));
    const samSees = next(sam, "room:state", phase("question"));
    const hostKnows = next(host, "game:host", (v) => v.questionIndex === 0);
    const started = await emitAck<{ ok: boolean }>((cb) => host.emit("game:start", cb));
    assert.ok(started.ok);
    const [state, watcherState, hostView] = await Promise.all([annSees, samSees, hostKnows]);
    assert.equal(state.game.question?.text, "Capital of France?");
    assert.equal(state.game.correct, null);
    assert.ok(!JSON.stringify(state).includes('"correct":[0]'), "no answer anywhere in the public state");
    assert.equal(watcherState.game.questionIndex, 0);
    assert.deepEqual((hostView as HostView).correct, [0]);
    assert.ok((state.game.phaseEndsIn ?? 0) > 8000, "the client gets time left, not a clock time");
  });

  test("the server refuses cheating: spectator answers, bad shapes, and second answers", async () => {
    const watcher = await emitAck<{ ok: boolean; error?: string }>((cb) => sam.emit("game:answer", { questionIndex: 0, choices: [0] }, cb));
    assert.match(watcher.error ?? "", /Only players/);
    const hostTry = await emitAck<{ ok: boolean; error?: string }>((cb) => host.emit("game:answer", { questionIndex: 0, choices: [0] }, cb));
    assert.match(hostTry.error ?? "", /Only players/);
    const twoPicks = await emitAck<{ ok: boolean; error?: string }>((cb) => ann.emit("game:answer", { questionIndex: 0, choices: [0, 1] }, cb));
    assert.match(twoPicks.error ?? "", /not valid/);

    const liveCount = next(host, "game:host", (v) => v.liveCounts[0] === 1);
    const ownView = next(ann, "game:you", (v) => v.answer !== null);
    const first = await emitAck<{ ok: boolean }>((cb) => ann.emit("game:answer", { questionIndex: 0, choices: [0] }, cb));
    assert.ok(first.ok);
    assert.deepEqual(((await ownView) as PlayerView).answer, [0]);
    await liveCount;
    const second = await emitAck<{ ok: boolean; error?: string }>((cb) => ann.emit("game:answer", { questionIndex: 0, choices: [1] }, cb));
    assert.match(second.error ?? "", /already answered/);
  });

  test("a player who drops mid-question gets their seat back with the token and can still answer", async () => {
    ben.disconnect();
    await new Promise((r) => setTimeout(r, 200));
    const ben2 = await client();
    const rejoined = await emitAck<JoinedRoomAck>((cb) => ben2.emit("room:rejoin", { code, token: benToken }, cb));
    assert.ok(rejoined.ok);
    assert.equal(rejoined.state.game.phase, "question");
    ben = ben2;

    const reveal = next(ann, "room:state", phase("reveal"));
    const annResult = next(ann, "game:you", (v) => v.result !== null);
    await emitAck((cb) => ben.emit("game:answer", { questionIndex: 0, choices: [1] }, cb));
    const state = await reveal; // everyone answered: closes without waiting for the timer
    assert.deepEqual(state.game.correct, [0]);
    assert.deepEqual(state.game.answerCounts, [1, 1, 0]);
    const result = ((await annResult) as PlayerView).result!;
    assert.equal(result.correct, true);
    assert.ok(result.points >= 900, "answered within a second or two: close to 1000");
    assert.equal(state.players.find((p) => p.nickname === "Ben")?.score, 0);
  });

  test("host controls: pause freezes the clock, skip moves on", async () => {
    const standings = next(ann, "room:state", phase("leaderboard"));
    host.emit("game:skip");
    const board = await standings;
    assert.equal(board.game.standings?.[0]?.nickname, "Ann");

    const q2 = next(ann, "room:state", phase("question"));
    host.emit("game:skip");
    await q2;
    const paused = next(ann, "room:state", (s) => s.game.paused);
    host.emit("game:pause");
    const frozen = await paused;
    await new Promise((r) => setTimeout(r, 600));
    const pausedAnswer = await emitAck<{ ok: boolean; error?: string }>((cb) => ann.emit("game:answer", { questionIndex: 1, choices: [0] }, cb));
    assert.match(pausedAnswer.error ?? "", /paused/);
    const resumed = next(ann, "room:state", (s) => !s.game.paused && s.game.phase === "question");
    host.emit("game:resume");
    const after = await resumed;
    assert.ok(Math.abs((after.game.phaseEndsIn ?? 0) - (frozen.game.phaseEndsIn ?? 0)) < 300, "no time was lost while paused");
  });

  test("the game finishes, and the result reaches the all-time leaderboard and history", async () => {
    await emitAck((cb) => ann.emit("game:answer", { questionIndex: 1, choices: [0] }, cb));
    const reveal = next(ann, "room:state", phase("reveal"));
    await emitAck((cb) => ben.emit("game:answer", { questionIndex: 1, choices: [0] }, cb));
    await reveal;
    const over = next(ann, "room:state", phase("gameOver"));
    host.emit("game:skip");
    const final = await over;
    assert.equal(final.game.gameOverReason, "completed");
    assert.deepEqual(final.game.standings?.map((s) => s.nickname), ["Ann", "Ben"]);
    assert.equal(final.game.standings?.[0]?.correctCount, 2);

    await new Promise((r) => setTimeout(r, 200));
    const board = (await (await fetch(`${URL}/api/leaderboard`)).json()) as { entries: { nickname: string; accuracy: number }[] };
    assert.equal(board.entries[0]?.nickname, "Ann");
    assert.equal(board.entries[0]?.accuracy, 100);
    const recent = (await (await fetch(`${URL}/api/games/recent`)).json()) as { games: { quizTitle: string; winner: string }[] };
    assert.deepEqual(recent.games[0], { ...recent.games[0], quizTitle: "Integration", winner: "Ann" });
  });
});

describe("password rooms over real sockets", () => {
  test("joining needs the right password", async () => {
    const [owner, guest] = await Promise.all([client(), client()]);
    const created = await emitAck<JoinedRoomAck>((cb) => owner.emit("room:create", { nickname: "Owner", password: "hunter2" }, cb));
    assert.ok(created.ok && created.state.hasPassword);
    const code = created.state.code;
    const none = await emitAck<JoinedRoomAck>((cb) => guest.emit("room:join", { nickname: "Guest", code }, cb));
    assert.ok(!none.ok && none.needsPassword);
    const wrong = await emitAck<JoinedRoomAck>((cb) => guest.emit("room:join", { nickname: "Guest", code, password: "hunter3" }, cb));
    assert.ok(!wrong.ok && /Wrong/.test(wrong.error));
    const right = await emitAck<JoinedRoomAck>((cb) => guest.emit("room:join", { nickname: "Guest", code, password: "hunter2" }, cb));
    assert.ok(right.ok);
  });
});
