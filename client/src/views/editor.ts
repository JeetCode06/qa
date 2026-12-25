import {
  DEFAULT_TIME_LIMIT,
  LEADERBOARD_TIME_OPTIONS,
  MAX_OPTIONS,
  MAX_QUESTIONS,
  MIN_OPTIONS,
  OPTION_TEXT_MAX,
  QUESTION_TEXT_MAX,
  QUIZ_TITLE_MAX,
  REVEAL_TIME_OPTIONS,
  SAMPLE_QUIZ,
  TIME_LIMIT_OPTIONS,
  TRUE_FALSE_OPTIONS,
  parseQuiz,
  type AckResult,
  type GameSettings,
  type QuestionKind,
  type Quiz,
  type RoomState,
} from "@quiz/shared";
import { createEl } from "../dom";
import { loadDraft, saveDraft } from "../storage";

/** The editor works on plain strings; the shared parseQuiz turns them into a valid Quiz (or explains what's wrong). */
interface DraftQuestion {
  kind: QuestionKind;
  text: string;
  options: string[];
  correct: number[];
  timeLimitSec: number;
  imageUrl: string;
}

interface Draft {
  title: string;
  questions: DraftQuestion[];
}

export interface EditorHandlers {
  onLoadQuiz(quiz: Quiz): Promise<AckResult<{ questionCount: number }>>;
  onSettings(changes: Partial<GameSettings>): void;
  onSetPassword(password: string): Promise<AckResult>;
  onStart(): void;
}

const KIND_LABELS: Record<QuestionKind, string> = {
  single: "Multiple choice",
  multiple: "Pick several",
  truefalse: "True or false",
};

function blankQuestion(kind: QuestionKind): DraftQuestion {
  return {
    kind,
    text: "",
    options: kind === "truefalse" ? [...TRUE_FALSE_OPTIONS] : ["", "", "", ""],
    correct: [0],
    timeLimitSec: DEFAULT_TIME_LIMIT,
    imageUrl: "",
  };
}

function fromQuiz(quiz: Quiz): Draft {
  return {
    title: quiz.title,
    questions: quiz.questions.map((q) => ({ ...q, options: [...q.options], correct: [...q.correct], imageUrl: q.imageUrl ?? "" })),
  };
}

/** Turns the draft into what the server expects: empty option boxes are dropped, an empty image link means no image. */
function toQuizInput(draft: Draft): unknown {
  return {
    title: draft.title,
    questions: draft.questions.map((q) => {
      const kept = q.options.map((text, index) => ({ text, index })).filter((o) => q.kind === "truefalse" || o.text.trim() !== "");
      return {
        kind: q.kind,
        text: q.text,
        options: kept.map((o) => o.text),
        correct: q.correct.map((i) => kept.findIndex((o) => o.index === i)).filter((i) => i >= 0),
        timeLimitSec: q.timeLimitSec,
        ...(q.imageUrl.trim() ? { imageUrl: q.imageUrl.trim() } : {}),
      };
    }),
  };
}

/** A saved draft from an older version, or edited by hand, may be malformed: keep only what makes sense. */
function restoreDraft(raw: unknown): Draft | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Partial<Draft>;
  if (typeof r.title !== "string" || !Array.isArray(r.questions)) return null;
  const questions = r.questions.filter((q): q is DraftQuestion =>
    typeof q === "object" && q !== null && ["single", "multiple", "truefalse"].includes(q.kind) && Array.isArray(q.options) && Array.isArray(q.correct),
  );
  return { title: r.title, questions: questions.map((q) => ({ ...blankQuestion(q.kind), ...q, imageUrl: q.imageUrl ?? "" })) };
}

function select<T extends string | number>(options: readonly T[], value: T, label: (v: T) => string, onChange: (v: T) => void, aria: string) {
  const el = createEl("select");
  el.setAttribute("aria-label", aria);
  for (const option of options) {
    const o = createEl("option", { text: label(option) });
    o.value = String(option);
    o.selected = option === value;
    el.append(o);
  }
  el.addEventListener("change", () => {
    const picked = options.find((o) => String(o) === el.value);
    if (picked !== undefined) onChange(picked);
  });
  return el;
}

function button(text: string, className: string, onClick: () => void, title?: string): HTMLButtonElement {
  const b = createEl("button", { className, text });
  b.type = "button";
  if (title) {
    b.title = title;
    b.setAttribute("aria-label", title);
  }
  b.addEventListener("click", onClick);
  return b;
}

export function createEditor(handlers: EditorHandlers) {
  let draft: Draft = restoreDraft(loadDraft()) ?? fromQuiz(SAMPLE_QUIZ);
  /** JSON of what the room last accepted, to tell the host when their edits are not loaded yet. */
  let loadedJson: string | null = null;
  let lastState: RoomState | null = null;

  const root = createEl("div", { className: "editor" });

  // Header and file actions
  const head = createEl("div", { className: "editor-head" });
  const fileInput = createEl("input");
  fileInput.type = "file";
  fileInput.accept = "application/json,.json";
  fileInput.hidden = true;
  head.append(
    createEl("h2", { text: "Build your quiz" }),
    createEl("div", { className: "row wrap editor-tools" }),
  );
  const tools = head.lastElementChild as HTMLElement;
  tools.append(
    button("Sample quiz", "button small ghost", () => replaceDraft(fromQuiz(SAMPLE_QUIZ)), "Replace your draft with a ready-made quiz"),
    button("Import", "button small ghost", () => fileInput.click(), "Import a quiz from a JSON file"),
    button("Export", "button small ghost", exportDraft, "Download this quiz as a JSON file"),
    fileInput,
  );

  const titleInput = createEl("input", { className: "quiz-title-input" });
  titleInput.maxLength = QUIZ_TITLE_MAX;
  titleInput.placeholder = "Quiz title";
  titleInput.setAttribute("aria-label", "Quiz title");
  titleInput.addEventListener("input", () => {
    draft.title = titleInput.value;
    changed();
  });

  const list = createEl("ol", { className: "question-list" });
  const addBar = createEl("div", { className: "row wrap add-bar" });
  for (const kind of ["single", "multiple", "truefalse"] as const) {
    addBar.append(button(`+ ${KIND_LABELS[kind]}`, "button small", () => addQuestion(kind)));
  }

  const status = createEl("p", { className: "editor-status", text: "" });
  status.setAttribute("role", "status");
  const loadButton = button("Load quiz into room", "button primary", () => void loadIntoRoom());

  // Settings
  const settings = createEl("div", { className: "settings" });
  const publicToggle = toggle("List this room publicly", (on) => handlers.onSettings({ isPublic: on }));
  const speedToggle = toggle("Faster answers score more", (on) => handlers.onSettings({ speedScoring: on }));
  let revealSelect = createEl("select");
  let boardSelect = createEl("select");
  const passwordInput = createEl("input");
  passwordInput.type = "password";
  passwordInput.maxLength = 50;
  passwordInput.autocomplete = "new-password";
  passwordInput.placeholder = "New password";
  passwordInput.setAttribute("aria-label", "Room password");
  const passwordStatus = createEl("span", { className: "muted small" });
  const passwordRow = createEl("div", { className: "row wrap" });
  passwordRow.append(
    passwordInput,
    button("Set", "button small", () => void setPassword(passwordInput.value)),
    button("Remove", "button small ghost", () => void setPassword("")),
    passwordStatus,
  );

  const startButton = button("Start game", "button primary big", () => handlers.onStart());
  const startHint = createEl("p", { className: "muted small start-hint" });

  function toggle(label: string, onChange: (on: boolean) => void) {
    const wrap = createEl("label", { className: "toggle" });
    const input = createEl("input");
    input.type = "checkbox";
    input.addEventListener("change", () => onChange(input.checked));
    wrap.append(input, createEl("span", { text: label }));
    return { wrap, input };
  }

  function buildSettings(s: GameSettings): void {
    revealSelect = select(REVEAL_TIME_OPTIONS, s.revealTimeSec as (typeof REVEAL_TIME_OPTIONS)[number], (v) => `${v} s`, (v) => handlers.onSettings({ revealTimeSec: v }), "Seconds to show the answer");
    boardSelect = select(LEADERBOARD_TIME_OPTIONS, s.leaderboardTimeSec as (typeof LEADERBOARD_TIME_OPTIONS)[number], (v) => `${v} s`, (v) => handlers.onSettings({ leaderboardTimeSec: v }), "Seconds to show the standings");
    const timing = createEl("div", { className: "row wrap timing" });
    timing.append(createEl("span", { text: "Show answer for" }), revealSelect, createEl("span", { text: "standings for" }), boardSelect);
    settings.replaceChildren(
      createEl("h3", { className: "section-title small", text: "Room settings" }),
      publicToggle.wrap,
      speedToggle.wrap,
      timing,
      createEl("p", { className: "settings-label", text: "Room password" }),
      passwordRow,
    );
  }

  const footer = createEl("div", { className: "editor-footer" });
  footer.append(status, loadButton);
  const startBox = createEl("div", { className: "start-box" });
  startBox.append(startButton, startHint);
  root.append(head, titleInput, list, addBar, footer, settings, startBox);
  buildSettings({ isPublic: false, speedScoring: true, revealTimeSec: 5, leaderboardTimeSec: 5 });

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    if (!file) return;
    if (file.size > 300_000) return setStatus("That file is too big for a quiz.", "error");
    void file.text().then((text) => {
      try {
        const parsed = parseQuiz(JSON.parse(text));
        if (!parsed.ok) return setStatus(`Couldn't import: ${parsed.error}`, "error");
        replaceDraft(fromQuiz(parsed.value));
        setStatus(`Imported “${parsed.value.title}”. Load it into the room when ready.`);
      } catch {
        setStatus("Couldn't import: that file is not valid JSON.", "error");
      }
    });
  });

  function setStatus(text: string, tone: "ok" | "error" | "" = ""): void {
    status.textContent = text;
    status.dataset.tone = tone;
  }

  function changed(): void {
    saveDraft(draft);
    refreshStatus();
  }

  function refreshStatus(): void {
    const current = JSON.stringify(toQuizInput(draft));
    if (loadedJson === null) setStatus("Not loaded into the room yet.");
    else if (loadedJson === current) setStatus("✓ This quiz is loaded. Players can see its title.", "ok");
    else setStatus("You have changes that aren't loaded yet.", "error");
  }

  function replaceDraft(next: Draft): void {
    draft = next;
    renderAll();
    changed();
  }

  function addQuestion(kind: QuestionKind): void {
    if (draft.questions.length >= MAX_QUESTIONS) return setStatus(`Quizzes can have at most ${MAX_QUESTIONS} questions.`, "error");
    draft.questions.push(blankQuestion(kind));
    renderList();
    changed();
    (list.lastElementChild?.querySelector("textarea") as HTMLTextAreaElement | null)?.focus();
  }

  function exportDraft(): void {
    const blob = new Blob([JSON.stringify(toQuizInput(draft), null, 2)], { type: "application/json" });
    const a = createEl("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(draft.title || "quiz").replace(/[^\w -]+/g, "").trim() || "quiz"}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function loadIntoRoom(): Promise<void> {
    const input = toQuizInput(draft);
    const parsed = parseQuiz(input);
    if (!parsed.ok) return setStatus(parsed.error, "error");
    loadButton.disabled = true;
    const result = await handlers.onLoadQuiz(parsed.value);
    loadButton.disabled = false;
    if (!result.ok) return setStatus(result.error, "error");
    loadedJson = JSON.stringify(input);
    refreshStatus();
  }

  async function setPassword(password: string): Promise<void> {
    const result = await handlers.onSetPassword(password);
    passwordStatus.textContent = result.ok ? (password ? "Password set." : "Password removed.") : result.error;
    if (result.ok) passwordInput.value = "";
  }

  function renderAll(): void {
    titleInput.value = draft.title;
    renderList();
  }

  function renderList(): void {
    list.replaceChildren(...draft.questions.map((q, i) => questionCard(q, i)));
  }

  function move(index: number, by: number): void {
    const target = index + by;
    if (target < 0 || target >= draft.questions.length) return;
    const [q] = draft.questions.splice(index, 1);
    draft.questions.splice(target, 0, q!);
    renderList();
    changed();
  }

  function questionCard(q: DraftQuestion, index: number): HTMLLIElement {
    const card = createEl("li", { className: "question-card" });
    const top = createEl("div", { className: "question-top" });
    top.append(
      createEl("span", { className: "question-no", text: String(index + 1) }),
      select(["single", "multiple", "truefalse"] as const, q.kind, (k) => KIND_LABELS[k], (kind) => {
        const keep = q.kind !== "truefalse" && kind !== "truefalse";
        Object.assign(q, { kind, options: keep ? q.options : kind === "truefalse" ? [...TRUE_FALSE_OPTIONS] : ["", "", "", ""], correct: [q.correct[0] ?? 0] });
        renderList();
        changed();
      }, "Question type"),
      select(TIME_LIMIT_OPTIONS, q.timeLimitSec as (typeof TIME_LIMIT_OPTIONS)[number], (s) => `${s} s`, (s) => ((q.timeLimitSec = s), changed()), "Time limit"),
      createEl("span", { className: "spacer" }),
      button("↑", "icon-button", () => move(index, -1), "Move up"),
      button("↓", "icon-button", () => move(index, 1), "Move down"),
      button("✕", "icon-button danger", () => {
        draft.questions.splice(index, 1);
        renderList();
        changed();
      }, "Delete question"),
    );

    const text = createEl("textarea", { className: "question-text" });
    text.maxLength = QUESTION_TEXT_MAX;
    text.rows = 2;
    text.placeholder = "Type your question";
    text.value = q.text;
    text.setAttribute("aria-label", `Question ${index + 1}`);
    text.addEventListener("input", () => ((q.text = text.value), changed()));

    const image = createEl("input", { className: "image-input" });
    image.type = "url";
    image.placeholder = "Image link (optional, https://…)";
    image.value = q.imageUrl;
    image.setAttribute("aria-label", `Image link for question ${index + 1}`);
    image.addEventListener("input", () => ((q.imageUrl = image.value), changed()));

    const options = createEl("div", { className: "option-editor" });
    q.options.forEach((value, i) => {
      const row = createEl("div", { className: "option-row" });
      const isCorrect = q.correct.includes(i);
      const mark = button(String.fromCharCode(65 + i), `correct-toggle${isCorrect ? " on" : ""}`, () => {
        if (q.kind === "multiple") q.correct = isCorrect ? q.correct.filter((c) => c !== i) : [...q.correct, i].sort();
        else q.correct = [i];
        renderList();
        changed();
      }, isCorrect ? "Correct answer (click to unmark)" : "Mark as correct");
      mark.setAttribute("aria-pressed", String(isCorrect));
      const input = createEl("input");
      input.maxLength = OPTION_TEXT_MAX;
      input.value = value;
      input.placeholder = `Option ${i + 1}`;
      input.disabled = q.kind === "truefalse";
      input.setAttribute("aria-label", `Question ${index + 1}, option ${i + 1}`);
      input.addEventListener("input", () => ((q.options[i] = input.value), changed()));
      row.append(mark, input);
      if (q.kind !== "truefalse" && q.options.length > MIN_OPTIONS) {
        row.append(button("✕", "icon-button", () => {
          q.options.splice(i, 1);
          q.correct = q.correct.filter((c) => c !== i).map((c) => (c > i ? c - 1 : c));
          if (q.correct.length === 0) q.correct = [0];
          renderList();
          changed();
        }, "Remove option"));
      }
      options.append(row);
    });
    if (q.kind !== "truefalse" && q.options.length < MAX_OPTIONS) {
      options.append(button("+ Add option", "link-button", () => {
        q.options.push("");
        renderList();
        changed();
      }));
    }
    const hint = createEl("p", { className: "muted small", text: q.kind === "multiple" ? "Fill in the bubble of every correct option. Players must pick exactly those." : "Fill in the bubble of the correct option." });
    card.append(top, text, image, options, hint);
    return card;
  }

  renderAll();
  refreshStatus();

  return {
    root,
    /** Loads the saved draft into a new room straight away, so the host can just press Start. */
    async autoLoad(): Promise<void> {
      if (loadedJson === null && parseQuiz(toQuizInput(draft)).ok) await loadIntoRoom();
    },
    /** Called on every room update. Never rebuilds the question list, so typing is never interrupted. */
    update(state: RoomState): void {
      const { settings: s } = state.game;
      const previous = lastState?.game.settings;
      if (!previous || previous.revealTimeSec !== s.revealTimeSec || previous.leaderboardTimeSec !== s.leaderboardTimeSec) buildSettings(s);
      publicToggle.input.checked = s.isPublic;
      speedToggle.input.checked = s.speedScoring;
      if (!passwordStatus.textContent) passwordStatus.textContent = state.hasPassword ? "This room has a password." : "No password.";
      if (lastState && lastState.hasPassword !== state.hasPassword) passwordStatus.textContent = state.hasPassword ? "Password set." : "Password removed.";
      if (state.game.quizTitle === null) loadedJson = null;
      lastState = state;

      const players = state.players.filter((p) => p.role === "player" && !p.isHost && p.connected).length;
      const ready = state.game.quizTitle !== null && players > 0;
      startButton.disabled = !ready;
      startHint.textContent = state.game.quizTitle === null
        ? "Load a quiz to start."
        : players === 0
          ? "Waiting for players to join. Share the room code or invite link."
          : `${players} player${players === 1 ? "" : "s"} ready for “${state.game.quizTitle}”.`;
      refreshStatus();
    },
    /** The host can't change the quiz mid-game; this resets "loaded" when a new room starts empty. */
    reset(): void {
      loadedJson = null;
      lastState = null;
      passwordStatus.textContent = "";
      refreshStatus();
    },
  };
}

export type Editor = ReturnType<typeof createEditor>;
