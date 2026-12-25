import {
  LEADERBOARD_DEFAULT_LIMIT,
  type LeaderboardEntry,
  type LeaderboardResponse,
  type RecentGame,
  type RecentGamesResponse,
} from "@quiz/shared";
import { byId, createEl } from "../dom";

const table = byId<HTMLTableElement>("leaderboard-table");
const body = byId<HTMLTableSectionElement>("leaderboard-body");
const status = byId<HTMLParagraphElement>("leaderboard-status");
const recentList = byId<HTMLUListElement>("recent-list");
const recentStatus = byId<HTMLParagraphElement>("recent-status");
const nicknameInput = byId<HTMLInputElement>("nickname-input");

let inFlight: AbortController | null = null;
let entries: LeaderboardEntry[] = [];
let recent: RecentGame[] = [];

async function getJson<T>(path: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(path, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** Fetches the all-time leaderboard and recent games. A newer request cancels an older one. */
export async function loadLeaderboard(): Promise<void> {
  inFlight?.abort();
  const controller = new AbortController();
  inFlight = controller;
  if (entries.length === 0) setStatus("Loading…");

  try {
    const [board, games] = await Promise.all([
      getJson<LeaderboardResponse>(`/api/leaderboard?limit=${LEADERBOARD_DEFAULT_LIMIT}`, controller.signal),
      getJson<RecentGamesResponse>("/api/games/recent", controller.signal),
    ]);
    entries = board.entries;
    recent = games.games;
    render();
  } catch (err) {
    if (controller.signal.aborted) return;
    console.warn("[leaderboard]", err);
    if (entries.length === 0) setStatus("Couldn't load the leaderboard.");
  } finally {
    if (inFlight === controller) inFlight = null;
  }
}

/** Highlights rows that match the nickname being typed. */
export function bindLeaderboard(): void {
  nicknameInput.addEventListener("input", render);
}

function render(): void {
  renderRecent();
  if (entries.length === 0) {
    setStatus("No finished games yet. Play a full quiz to get on the board.");
    return;
  }
  const me = nicknameInput.value.trim().toLowerCase();
  body.replaceChildren(
    ...entries.map((entry) => {
      const row = createEl("tr");
      if (me && entry.nickname.toLowerCase() === me) row.classList.add("is-self");
      row.append(
        createEl("td", { className: "rank", text: String(entry.rank) }),
        createEl("td", { className: "name", text: entry.nickname }),
        createEl("td", { className: "num", text: String(entry.wins) }),
        createEl("td", { className: "num", text: `${entry.accuracy}%` }),
        createEl("td", { className: "num points", text: entry.totalScore.toLocaleString() }),
      );
      return row;
    }),
  );
  table.hidden = false;
  status.hidden = true;
}

function renderRecent(): void {
  recentStatus.hidden = recent.length > 0;
  recentStatus.textContent = "No games finished yet.";
  recentList.replaceChildren(
    ...recent.map((game) => {
      const li = createEl("li", { className: "recent-game" });
      li.append(
        createEl("span", { className: "recent-title", text: game.quizTitle }),
        createEl("span", {
          className: "recent-meta",
          text: `Won by ${game.winner} with ${game.winnerScore.toLocaleString()}. ${game.playerCount} player${game.playerCount === 1 ? "" : "s"}, ${timeAgo(game.finishedAt)}.`,
        }),
      );
      return li;
    }),
  );
}

function timeAgo(iso: string): string {
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

function setStatus(text: string): void {
  table.hidden = true;
  status.hidden = false;
  status.textContent = text;
}
