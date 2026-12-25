import type { HostView, PlayerView, PublicQuestion, RoomState, Standing } from "@quiz/shared";
import { byId, createEl } from "../dom";
import { createAvatar } from "./avatar";
import { Countdown } from "./countdown";
import type { Editor } from "./editor";

export interface StageHandlers {
  onAnswer(questionIndex: number, choices: number[]): Promise<string | null>;
  onStart(): void;
  onReturnToLobby(): void;
  onPause(): void;
  onResume(): void;
  onSkip(): void;
  onEnd(): void;
}

export interface StageInput {
  state: RoomState;
  selfId: string;
  you: PlayerView | null;
  host: HostView | null;
}

const label = byId<HTMLSpanElement>("stage-label");
const answeredLabel = byId<HTMLSpanElement>("answered-label");
const body = byId<HTMLDivElement>("stage-body");
const stage = byId<HTMLElement>("stage");
const hostControls = byId<HTMLDivElement>("host-controls");
const pauseButton = byId<HTMLButtonElement>("pause-button");
const skipButton = byId<HTMLButtonElement>("skip-button");
const endButton = byId<HTMLButtonElement>("end-button");
const countdown = new Countdown(byId("timer"), byId("timer-label"), byId("timer-track"), byId("timer-bar"));

const SHAPES = ["▲", "◆", "●", "■"];
const KIND_HINTS = { single: "Pick one", multiple: "Pick every correct answer", truefalse: "True or false?" } as const;

let handlers: StageHandlers | null = null;
let editor: Editor | null = null;
let last: StageInput | null = null;
/** Multiple-choice picks before submitting, for the question they belong to. */
let picks = { questionIndex: -1, choices: new Set<number>() };
/** Set while an answer is on its way, so double clicks send one answer. */
let sending = -1;
let answerError: string | null = null;

export function bindStage(stageHandlers: StageHandlers, quizEditor: Editor): void {
  handlers = stageHandlers;
  editor = quizEditor;
  pauseButton.addEventListener("click", () => (last?.state.game.paused ? stageHandlers.onResume() : stageHandlers.onPause()));
  skipButton.addEventListener("click", () => stageHandlers.onSkip());
  endButton.addEventListener("click", () => {
    // Two clicks, so a slip doesn't end everyone's game.
    if (endButton.dataset.armed === "true") {
      delete endButton.dataset.armed;
      endButton.textContent = "End game";
      stageHandlers.onEnd();
      return;
    }
    endButton.dataset.armed = "true";
    endButton.textContent = "Click again to end";
    setTimeout(() => {
      delete endButton.dataset.armed;
      endButton.textContent = "End game";
    }, 3000);
  });
  // Number keys answer: 1–4 pick an option (and submit, except for "pick several").
  document.addEventListener("keydown", (event) => {
    if (!last || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = Number(event.key) - 1;
    const question = last.state.game.question;
    if (!question || !Number.isInteger(index) || index < 0 || index >= question.options.length) return;
    if (canAnswer(last)) choose(index, question);
  });
}

export function resetStage(): void {
  last = null;
  picks = { questionIndex: -1, choices: new Set() };
  sending = -1;
  answerError = null;
  countdown.stop();
  body.replaceChildren();
  editor?.reset();
}

function role(input: StageInput): "host" | "player" | "spectator" {
  if (input.state.hostId === input.selfId) return "host";
  return input.state.players.find((p) => p.id === input.selfId)?.role === "spectator" ? "spectator" : "player";
}

function canAnswer(input: StageInput): boolean {
  const { game } = input.state;
  return (
    role(input) === "player" &&
    game.phase === "question" &&
    !game.paused &&
    sending !== game.questionIndex &&
    !(input.you?.questionIndex === game.questionIndex && input.you.answer)
  );
}

function choose(index: number, question: PublicQuestion): void {
  if (!last) return;
  const questionIndex = last.state.game.questionIndex;
  if (question.kind === "multiple") {
    if (picks.questionIndex !== questionIndex) picks = { questionIndex, choices: new Set() };
    if (picks.choices.has(index)) picks.choices.delete(index);
    else picks.choices.add(index);
    renderStage(last);
    return;
  }
  void submit(questionIndex, [index]);
}

async function submit(questionIndex: number, choices: number[]): Promise<void> {
  if (!handlers || !last) return;
  sending = questionIndex;
  answerError = null;
  picks = { questionIndex, choices: new Set(choices) };
  renderStage(last);
  const error = await handlers.onAnswer(questionIndex, choices);
  sending = -1;
  answerError = error;
  if (last) renderStage(last);
}

export function renderStage(input: StageInput): void {
  last = input;
  const { game } = input.state;
  const me = role(input);
  stage.dataset.phase = game.phase;

  // Timer: the server sends the time left; the countdown only displays it.
  if (game.phaseEndsIn !== null && game.phaseDuration !== null && game.phase !== "lobby" && game.phase !== "gameOver") {
    if (game.paused) countdown.freeze(game.phaseEndsIn, game.phaseDuration);
    else countdown.start(game.phaseEndsIn, game.phaseDuration);
  } else {
    countdown.stop();
  }

  renderHostControls(input, me);
  const n = game.questionIndex + 1;
  answeredLabel.textContent = game.phase === "question" ? `${game.answeredIds.length} / ${game.answerableCount} answered` : "";
  switch (game.phase) {
    case "lobby":
      label.textContent = "Lobby";
      return renderLobby(input, me);
    case "starting":
      label.textContent = "Get ready";
      return renderStarting(input);
    case "question":
      label.textContent = `Question ${n} of ${game.questionCount}`;
      return renderQuestion(input, me);
    case "reveal":
      label.textContent = `Answer · Question ${n} of ${game.questionCount}`;
      return renderQuestion(input, me);
    case "leaderboard":
      label.textContent = `Standings after question ${n}`;
      return renderStandings(input);
    case "gameOver":
      label.textContent = "Final results";
      return renderGameOver(input, me);
  }
}

function renderHostControls(input: StageInput, me: string): void {
  const { game } = input.state;
  const running = game.phase !== "lobby" && game.phase !== "gameOver";
  hostControls.hidden = !(me === "host" && running);
  pauseButton.textContent = game.paused ? "▶ Resume" : "❚❚ Pause";
  const skipLabels: Partial<Record<typeof game.phase, string>> = {
    starting: "Start now",
    question: "Close question",
    reveal: game.questionIndex + 1 >= game.questionCount ? "Final results" : "Show standings",
    leaderboard: "Next question",
  };
  skipButton.textContent = skipLabels[game.phase] ?? "Next";
}

function renderLobby(input: StageInput, me: string): void {
  if (me === "host" && editor) {
    editor.update(input.state);
    if (body.firstElementChild !== editor.root) {
      body.replaceChildren(editor.root);
      void editor.autoLoad();
    }
    return;
  }
  const { game } = input.state;
  const players = input.state.players.filter((p) => p.role === "player" && !p.isHost).length;
  const box = createEl("div", { className: "waiting" });
  box.append(
    createEl("div", { className: "waiting-icon", text: "⏳" }),
    createEl("h2", { text: game.quizTitle ? `“${game.quizTitle}”` : "The host is preparing a quiz…" }),
    createEl("p", {
      className: "muted",
      text: game.quizTitle
        ? `${game.questionCount} question${game.questionCount === 1 ? "" : "s"} · ${players} player${players === 1 ? "" : "s"} in the room. The host will start soon.`
        : "You'll see the title here once it's loaded.",
    }),
  );
  if (me === "spectator") box.append(createEl("p", { className: "muted small", text: "You're watching. Press Play above to join in." }));
  else box.append(createEl("p", { className: "muted small", text: "Tip: you can answer with the number keys 1–4." }));
  body.replaceChildren(box);
}

function renderStarting(input: StageInput): void {
  const { game } = input.state;
  const box = createEl("div", { className: "waiting starting" });
  box.append(
    createEl("p", { className: "eyebrow", text: "Get ready" }),
    createEl("h2", { text: game.quizTitle ?? "Quiz" }),
    createEl("p", { className: "muted", text: `${game.questionCount} questions. Faster correct answers score more.` }),
  );
  body.replaceChildren(box);
}

function renderQuestion(input: StageInput, me: string): void {
  const { game } = input.state;
  const question = game.question;
  if (!question) return;
  const revealing = game.phase === "reveal";
  const index = game.questionIndex;
  const mine = input.you?.questionIndex === index ? input.you : null;
  const answered = mine?.answer ?? (sending === index ? [...picks.choices] : null);
  const selected = answered ? new Set(answered) : picks.questionIndex === index ? picks.choices : new Set<number>();
  const hostView = me === "host" && input.host?.questionIndex === index ? input.host : null;
  const correct = revealing ? new Set(game.correct ?? []) : hostView ? new Set(hostView.correct) : null;
  const counts = revealing ? game.answerCounts : hostView?.liveCounts ?? null;
  const totalVotes = counts ? Math.max(1, ...counts) : 1;
  const clickable = canAnswer(input);

  const wrap = createEl("div", { className: "question" });
  wrap.append(createEl("p", { className: "kind-hint", text: KIND_HINTS[question.kind] }));
  wrap.append(createEl("h2", { className: "question-title", text: question.text }));
  if (question.imageUrl) {
    const img = createEl("img", { className: "question-image" });
    img.src = question.imageUrl;
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => img.remove());
    wrap.append(img);
  }

  const grid = createEl("div", { className: `options count-${question.options.length}` });
  question.options.forEach((text, i) => {
    const option = createEl("button", { className: `option shape-${i}` });
    option.type = "button";
    option.disabled = !clickable;
    if (selected.has(i)) option.classList.add("picked");
    if (correct) option.classList.add(correct.has(i) ? "correct" : "wrong");
    option.append(createEl("span", { className: "option-shape", text: SHAPES[i] ?? "" }));
    option.append(createEl("span", { className: "option-text", text }));
    if (correct?.has(i)) option.append(createEl("span", { className: "option-mark", text: "✓" }));
    if (counts) {
      const count = counts[i] ?? 0;
      const bar = createEl("span", { className: "option-count" });
      bar.append(createEl("span", { className: "count-bar" }), createEl("span", { className: "count-num", text: String(count) }));
      (bar.firstElementChild as HTMLElement).style.transform = `scaleX(${count / totalVotes})`;
      option.append(bar);
    }
    option.setAttribute("aria-pressed", String(selected.has(i)));
    option.title = clickable ? `Answer ${i + 1} (key ${i + 1})` : "";
    option.addEventListener("click", () => clickable && choose(i, question));
    grid.append(option);
  });
  wrap.append(grid);

  const footer = createEl("div", { className: "question-footer" });
  if (game.paused) footer.append(createEl("p", { className: "banner paused", text: "❚❚ Paused by the host" }));
  if (!revealing && me === "player") {
    if (answered) footer.append(createEl("p", { className: "locked", text: "🔒 Locked in! Waiting for the others…" }));
    else if (question.kind === "multiple") {
      const submitButton = createEl("button", { className: "button primary", text: `Submit ${picks.questionIndex === index ? picks.choices.size : 0} answer${picks.choices.size === 1 ? "" : "s"}` });
      submitButton.type = "button";
      submitButton.disabled = !clickable || picks.questionIndex !== index || picks.choices.size === 0;
      submitButton.addEventListener("click", () => void submit(index, [...picks.choices].sort((a, b) => a - b)));
      footer.append(submitButton);
    }
    if (answerError) footer.append(createEl("p", { className: "error", text: answerError }));
  }
  if (!revealing && me === "host") footer.append(createEl("p", { className: "muted", text: "Only you can see the answer and the live counts." }));
  if (!revealing && me === "spectator") footer.append(createEl("p", { className: "muted", text: "You're watching this one." }));
  if (revealing) footer.append(resultBanner(input, me));
  wrap.append(footer);
  body.replaceChildren(wrap);
}

function resultBanner(input: StageInput, me: string): HTMLElement {
  const { game } = input.state;
  if (me !== "player") {
    const right = (game.correct ?? []).length > 0 ? countCorrect(input) : 0;
    return createEl("p", { className: "result neutral", text: `${right} of ${game.answerableCount} got it right.` });
  }
  const result = input.you?.questionIndex === game.questionIndex ? input.you.result : null;
  if (!result) return createEl("p", { className: "result neutral", text: "Calculating…" });
  if (result.correct) {
    const streak = result.streak >= 2 ? ` · 🔥 ${result.streak} in a row` : "";
    return createEl("p", { className: "result good", text: `Correct! +${result.points.toLocaleString()}${streak}` });
  }
  return createEl("p", { className: "result bad", text: input.you?.answer ? "Not this time." : "No answer this time." });
}

/** Players whose streak went up are the ones who got this question right. */
function countCorrect(input: StageInput): number {
  return input.state.players.filter((p) => p.role === "player" && !p.isHost && p.streak > 0).length;
}

function standingRow(standing: Standing, selfId: string, gameOver = false): HTMLLIElement {
  const li = createEl("li", { className: `standing${standing.playerId === selfId ? " is-self" : ""}` });
  li.append(
    createEl("span", { className: "standing-rank", text: String(standing.rank) }),
    createAvatar(standing.nickname),
    createEl("span", { className: "standing-name", text: standing.nickname }),
    createEl("span", { className: "standing-extra", text: gameOver ? `${standing.correctCount} correct` : "" }),
    createEl("span", { className: "standing-score", text: standing.score.toLocaleString() }),
  );
  return li;
}

function renderStandings(input: StageInput): void {
  const standings = input.state.game.standings ?? [];
  const top = standings.slice(0, 5);
  const self = standings.find((s) => s.playerId === input.selfId);
  const list = createEl("ol", { className: "standings" });
  list.append(...top.map((s) => standingRow(s, input.selfId)));
  if (self && !top.includes(self)) {
    list.append(createEl("li", { className: "standing-gap", text: "…" }), standingRow(self, input.selfId));
  }
  const wrap = createEl("div", { className: "standings-wrap" });
  wrap.append(createEl("h2", { text: "Leaderboard" }), list);
  body.replaceChildren(wrap);
}

function renderGameOver(input: StageInput, me: string): void {
  const { game } = input.state;
  const standings = game.standings ?? [];
  const wrap = createEl("div", { className: "game-over" });
  const heading = game.gameOverReason === "endedByHost" ? "The host ended the game" : game.gameOverReason === "noPlayers" ? "Everyone left" : "Final results";
  wrap.append(createEl("h2", { text: heading }));

  const podium = createEl("div", { className: "podium" });
  for (const place of [2, 1, 3]) {
    const s = standings[place - 1];
    if (!s) continue;
    const step = createEl("div", { className: `podium-step place-${place}${s.playerId === input.selfId ? " is-self" : ""}` });
    step.append(
      createAvatar(s.nickname, "avatar large"),
      createEl("span", { className: "podium-name", text: s.nickname }),
      createEl("span", { className: "podium-score", text: s.score.toLocaleString() }),
      createEl("span", { className: "podium-block", text: place === 1 ? "🏆" : String(place) }),
    );
    podium.append(step);
  }
  if (standings.length > 0) wrap.append(podium);
  const list = createEl("ol", { className: "standings final" });
  list.append(...standings.map((s) => standingRow(s, input.selfId, true)));
  wrap.append(list);

  if (me === "host" && handlers) {
    const actions = createEl("div", { className: "row wrap center" });
    const again = createEl("button", { className: "button go", text: "Play again" });
    again.type = "button";
    again.addEventListener("click", () => handlers?.onStart());
    const edit = createEl("button", { className: "button", text: "Edit quiz" });
    edit.type = "button";
    edit.addEventListener("click", () => handlers?.onReturnToLobby());
    actions.append(again, edit);
    wrap.append(actions);
  } else {
    wrap.append(createEl("p", { className: "muted center", text: "Waiting for the host to start another round…" }));
  }
  body.replaceChildren(wrap);
}
