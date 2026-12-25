import type { GameReport, HostView, PlayerView, PublicQuestion, RoomState, Standing } from "@quiz/shared";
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

const LETTERS = ["A", "B", "C", "D"];
const SVG_NS = "http://www.w3.org/2000/svg";
/** Hand-drawn red pen strokes, in a 64×64 box around a bubble. */
const PEN = {
  circle: "M51 13C41 4 19 4 9 19c-9 14-1 32 16 36 17 4 33-5 35-21 1-9-4-16-12-21",
  strike: "M8 53C21 41 37 25 56 10",
};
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
      label.textContent = `Question ${n} of ${game.questionCount}: the answer`;
      return renderQuestion(input, me);
    case "leaderboard":
      label.textContent = `Standings after question ${n}`;
      return renderStandings(input);
    case "gameOver":
      label.textContent = game.quizTitle ?? "";
      return renderGameOver(input, me);
  }
}

function renderHostControls(input: StageInput, me: string): void {
  const { game } = input.state;
  const running = game.phase !== "lobby" && game.phase !== "gameOver";
  hostControls.hidden = !(me === "host" && running);
  pauseButton.textContent = game.paused ? "Resume" : "Pause";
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
    createEl("h2", { text: game.quizTitle ?? "The host is writing the quiz" }),
    createEl("p", {
      className: "muted",
      text: game.quizTitle
        ? `${game.questionCount} question${game.questionCount === 1 ? "" : "s"}, ${players} player${players === 1 ? "" : "s"} in the room. The host will start soon.`
        : "The title shows up here once the host loads it.",
    }),
  );
  box.append(
    createEl("p", {
      className: "muted small",
      text: me === "spectator" ? "You're watching. Press Play above to join in." : "On a keyboard, keys 1 to 4 pick answers A to D.",
    }),
  );
  body.replaceChildren(box);
}

function renderStarting(input: StageInput): void {
  const { game } = input.state;
  const box = createEl("div", { className: "waiting starting" });
  box.append(
    createEl("h2", { text: game.quizTitle ?? "Quiz" }),
    createEl("p", { className: "muted", text: `${game.questionCount} questions. Pencils ready: right answers score more the faster they come in.` }),
  );
  body.replaceChildren(box);
}

/** A red pen stroke that draws itself when it appears. */
function penMark(kind: keyof typeof PEN): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 64 64");
  svg.setAttribute("class", `pen pen-${kind}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", PEN[kind]);
  path.setAttribute("pathLength", "1");
  svg.append(path);
  return svg;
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
  const correct = revealing ? new Set(game.correct ?? []) : null;
  const key = !revealing && hostView ? new Set(hostView.correct) : null;
  const counts = revealing ? game.answerCounts : hostView?.liveCounts ?? null;
  const totalVotes = counts ? Math.max(1, counts.reduce((a, b) => a + b, 0)) : 1;
  const clickable = canAnswer(input);

  const wrap = createEl("div", { className: "question" });
  const head = createEl("div", { className: "question-head" });
  head.append(
    createEl("span", { className: "question-no", text: String(index + 1) }),
    createEl("h2", { className: "question-title", text: question.text }),
  );
  wrap.append(head, createEl("p", { className: "kind-hint", text: KIND_HINTS[question.kind] }));
  if (question.imageUrl) {
    const img = createEl("img", { className: "question-image" });
    img.src = question.imageUrl;
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => img.remove());
    wrap.append(img);
  }

  const grid = createEl("div", { className: `options kind-${question.kind}` });
  question.options.forEach((text, i) => {
    const option = createEl("button", { className: "option" });
    option.type = "button";
    option.disabled = !clickable;
    const picked = selected.has(i);
    if (picked) option.classList.add("picked");
    if (correct) option.classList.add(correct.has(i) ? "correct" : "wrong");
    if (key?.has(i)) option.classList.add("key");

    if (counts) {
      const count = counts[i] ?? 0;
      const bar = createEl("span", { className: "tally" });
      bar.style.transform = `scaleX(${count / totalVotes})`;
      option.append(bar);
    }
    const bubble = createEl("span", { className: "bubble" });
    bubble.append(createEl("span", { className: "bubble-letter", text: LETTERS[i] ?? String(i + 1) }));
    if (correct?.has(i)) bubble.append(penMark("circle"));
    else if (correct && picked) bubble.append(penMark("strike"));
    option.append(bubble, createEl("span", { className: "option-text", text }));
    if (key?.has(i)) option.append(createEl("span", { className: "tag key-tag", text: "Answer" }));
    if (counts) option.append(createEl("span", { className: "count-num", text: String(counts[i] ?? 0) }));

    const state = correct ? (correct.has(i) ? ", correct answer" : "") : "";
    option.setAttribute("aria-label", `${LETTERS[i]}: ${text}${state}${counts ? `, ${counts[i] ?? 0} picked` : ""}`);
    option.setAttribute("aria-pressed", String(picked));
    option.title = clickable ? `Key ${i + 1}` : "";
    option.addEventListener("click", () => clickable && choose(i, question));
    grid.append(option);
  });
  wrap.append(grid);

  const footer = createEl("div", { className: "question-footer" });
  if (game.paused) footer.append(createEl("p", { className: "banner paused", text: "Paused by the host" }));
  if (!revealing && me === "player") {
    if (answered) footer.append(createEl("p", { className: "locked", text: "Answer locked in. Waiting for the others." }));
    else if (question.kind === "multiple") {
      const count = picks.questionIndex === index ? picks.choices.size : 0;
      const submitButton = createEl("button", { className: "button primary", text: count ? `Hand in ${count} answer${count === 1 ? "" : "s"}` : "Pick at least one" });
      submitButton.type = "button";
      submitButton.disabled = !clickable || count === 0;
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
    return createEl("p", { className: "result neutral", text: `${countCorrect(input)} of ${game.answerableCount} got it right.` });
  }
  const result = input.you?.questionIndex === game.questionIndex ? input.you.result : null;
  if (!result) return createEl("p", { className: "result neutral", text: "Marking…" });
  if (result.correct) {
    const el = createEl("p", { className: "result good" });
    el.append(
      createEl("span", { className: "result-points", text: `+${result.points.toLocaleString()}` }),
      createEl("span", { text: result.streak >= 2 ? `Correct, ${result.streak} in a row` : "Correct" }),
    );
    return el;
  }
  return createEl("p", { className: "result bad", text: input.you?.answer ? "Not this time." : "No answer this time." });
}

/** Players whose streak went up are the ones who got this question right. */
function countCorrect(input: StageInput): number {
  return input.state.players.filter((p) => p.role === "player" && !p.isHost && p.streak > 0).length;
}

function marksheet(standings: readonly Standing[], selfId: string, final: boolean): HTMLTableElement {
  const table = createEl("table", { className: `marksheet standings${final ? " final" : ""}` });
  const head = createEl("thead");
  const headRow = createEl("tr");
  headRow.append(
    createEl("th", { className: "rank", text: "Rank" }),
    createEl("th", { text: "Player" }),
    ...(final ? [createEl("th", { className: "num", text: "Correct" })] : []),
    createEl("th", { className: "num", text: "Points" }),
  );
  for (const th of headRow.children) th.setAttribute("scope", "col");
  head.append(headRow);
  const rows = createEl("tbody");
  for (const s of standings) {
    const tr = createEl("tr");
    if (s.playerId === selfId) tr.classList.add("is-self");
    const name = createEl("td", { className: "name" });
    const cell = createEl("span", { className: "name-cell" });
    cell.append(createAvatar(s.nickname, "avatar small"), createEl("span", { className: "name-text", text: s.nickname }));
    name.append(cell);
    tr.append(
      createEl("td", { className: "rank", text: String(s.rank) }),
      name,
      ...(final ? [createEl("td", { className: "num", text: String(s.correctCount) })] : []),
      createEl("td", { className: "num points", text: s.score.toLocaleString() }),
    );
    rows.append(tr);
  }
  table.append(head, rows);
  return table;
}

function renderStandings(input: StageInput): void {
  const standings = input.state.game.standings ?? [];
  const top = standings.slice(0, 5);
  const self = standings.find((s) => s.playerId === input.selfId);
  const shown = self && !top.includes(self) ? [...top, self] : top;
  const wrap = createEl("div", { className: "standings-wrap" });
  wrap.append(createEl("h2", { text: "Standings so far" }), marksheet(shown, input.selfId, false));
  if (self && !top.includes(self)) wrap.append(createEl("p", { className: "muted small", text: `You're ${self.rank}th of ${standings.length}.` }));
  body.replaceChildren(wrap);
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

function renderReport(report: GameReport): HTMLElement {
  const section = createEl("section", { className: "report" });
  section.setAttribute("aria-label", "How each question went");
  section.append(createEl("h3", { text: "How each question went" }));

  const summary = createEl("dl", { className: "report-summary" });
  const fact = (term: string, value: string) => {
    const div = createEl("div");
    div.append(createEl("dt", { text: term }), createEl("dd", { text: value }));
    summary.append(div);
  };
  if (report.accuracy !== null) fact("Answered right", `${report.accuracy}%`);
  if (report.hardest !== null) fact("Hardest", `Question ${report.hardest + 1}`);
  if (report.quickest) fact("Quickest right answer", `${report.quickest.nickname}, ${seconds(report.quickest.timeMs)}`);
  if (summary.children.length) section.append(summary);

  const list = createEl("ol", { className: "report-list" });
  report.questions.forEach((q, i) => {
    const li = createEl("li", { className: "report-row" });
    const share = q.seated ? q.correct / q.seated : 0;
    const top = createEl("div", { className: "report-top" });
    top.append(createEl("span", { className: "question-no small", text: String(i + 1) }), createEl("span", { className: "report-prompt", text: q.prompt }));
    if (i === report.hardest) top.append(createEl("span", { className: "tag pen-tag", text: "Hardest" }));
    if (i === report.easiest) top.append(createEl("span", { className: "tag", text: "Easiest" }));

    const meter = createEl("span", { className: "meter" });
    meter.setAttribute("role", "img");
    meter.setAttribute("aria-label", `${Math.round(share * 100)}% right`);
    const fill = createEl("span");
    fill.style.transform = `scaleX(${share})`;
    meter.append(fill);

    const facts = [`${q.correct} of ${q.seated} right`];
    if (q.avgTimeMs !== null) facts.push(`${seconds(q.avgTimeMs)} on average`);
    if (q.fastest) facts.push(`fastest ${q.fastest.nickname}, ${seconds(q.fastest.timeMs)}`);
    li.append(top, meter, createEl("p", { className: "report-facts", text: facts.join(", ") }));
    list.append(li);
  });
  section.append(list);
  return section;
}

function renderGameOver(input: StageInput, me: string): void {
  const { game } = input.state;
  const standings = game.standings ?? [];
  const wrap = createEl("div", { className: "game-over" });
  const heading = game.gameOverReason === "endedByHost" ? "The host ended the game" : game.gameOverReason === "noPlayers" ? "Everyone left" : "Final results";
  wrap.append(createEl("h2", { text: heading }));

  const winner = standings[0];
  if (winner) {
    const tied = standings.filter((s) => s.rank === 1);
    const merit = createEl("div", { className: `merit${winner.playerId === input.selfId ? " is-self" : ""}` });
    const score = createEl("span", { className: "merit-score" });
    score.append(createEl("span", { text: winner.score.toLocaleString() }), penMark("circle"));
    merit.append(
      createEl("span", { className: "merit-label", text: tied.length > 1 ? "Tied for first" : "First place" }),
      createEl("span", { className: "merit-name", text: tied.map((s) => s.nickname).join(" and ") }),
      score,
    );
    wrap.append(merit);
  }
  if (standings.length) wrap.append(marksheet(standings, input.selfId, true));
  if (game.report && game.report.questions.length) wrap.append(renderReport(game.report));

  if (me === "host" && handlers) {
    const actions = createEl("div", { className: "row wrap actions" });
    const again = createEl("button", { className: "button primary", text: "Play again" });
    again.type = "button";
    again.addEventListener("click", () => handlers?.onStart());
    const edit = createEl("button", { className: "button", text: "Edit quiz" });
    edit.type = "button";
    edit.addEventListener("click", () => handlers?.onReturnToLobby());
    actions.append(again, edit);
    wrap.append(actions);
  } else {
    wrap.append(createEl("p", { className: "muted", text: "Waiting for the host to start another round." }));
  }
  body.replaceChildren(wrap);
}
