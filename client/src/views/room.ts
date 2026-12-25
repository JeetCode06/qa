import { MAX_PLAYERS_PER_ROOM, type PlayerPublic, type PlayerRole, type RoomState } from "@quiz/shared";
import { byId, createEl } from "../dom";
import { createAvatar } from "./avatar";

export interface RoomHandlers {
  onLeave(): void;
  onKick(playerId: string): void;
  onMakeHost(playerId: string): void;
  onSetRole(role: PlayerRole): void;
}

const view = byId<HTMLElement>("room-view");
const codeEl = byId<HTMLHeadingElement>("room-title");
const subtitle = byId<HTMLParagraphElement>("room-subtitle");
const hostLine = byId<HTMLParagraphElement>("host-line");
const playerList = byId<HTMLUListElement>("player-list");
const playersEmpty = byId<HTMLParagraphElement>("players-empty");
const playerCount = byId<HTMLSpanElement>("player-count");
const spectatorSection = byId<HTMLDivElement>("spectators");
const spectatorList = byId<HTMLUListElement>("spectator-list");
const spectatorCount = byId<HTMLSpanElement>("spectator-count");
const roleButton = byId<HTMLButtonElement>("role-button");
const copyButton = byId<HTMLButtonElement>("copy-link-button");
const leaveButton = byId<HTMLButtonElement>("leave-button");
const inviteFallback = byId<HTMLInputElement>("invite-fallback");
const reconnectBanner = byId<HTMLParagraphElement>("reconnect-banner");

let currentCode = "";
let handlers: RoomHandlers | null = null;
let lastRender: { state: RoomState; selfId: string } | null = null;
/** Previous scores, so only real changes animate (rows are rebuilt on every update). */
let previousScores = new Map<string, number>();
let previousAnswered = new Set<string>();
/** Kicking takes two clicks; the first arms the button for a few seconds. */
let armedKick: { playerId: string; timer: ReturnType<typeof setTimeout> } | null = null;

function inviteLink(code: string): string {
  const url = new URL(window.location.href);
  url.search = new URLSearchParams({ room: code }).toString();
  url.hash = "";
  return url.toString();
}

async function copyInviteLink(): Promise<void> {
  const link = inviteLink(currentCode);
  try {
    await navigator.clipboard.writeText(link);
    copyButton.classList.add("copied");
    setTimeout(() => copyButton.classList.remove("copied"), 1500);
  } catch {
    // The Clipboard API needs a secure context (HTTPS or localhost) and permission.
    inviteFallback.value = link;
    inviteFallback.hidden = false;
    inviteFallback.select();
  }
}

export function bindRoom(roomHandlers: RoomHandlers): void {
  handlers = roomHandlers;
  copyButton.addEventListener("click", () => void copyInviteLink());
  leaveButton.addEventListener("click", () => roomHandlers.onLeave());
  roleButton.addEventListener("click", () => {
    const role = roleButton.dataset.target as PlayerRole | undefined;
    if (role) roomHandlers.onSetRole(role);
  });
}

export function setReconnecting(reconnecting: boolean): void {
  reconnectBanner.hidden = !reconnecting;
}

function rerender(): void {
  if (lastRender) renderRoom(lastRender.state, lastRender.selfId);
}

function disarmKick(): void {
  if (armedKick) clearTimeout(armedKick.timer);
  armedKick = null;
}

function requestKick(playerId: string): void {
  if (armedKick?.playerId === playerId) {
    disarmKick();
    handlers?.onKick(playerId);
    return;
  }
  disarmKick();
  armedKick = { playerId, timer: setTimeout(() => (disarmKick(), rerender()), 3000) };
  rerender();
}

function hostActions(player: PlayerPublic, canMakeHost: boolean): HTMLElement {
  const actions = createEl("span", { className: "player-actions" });
  if (canMakeHost) {
    const makeHost = createEl("button", { className: "link-button", text: "Make host" });
    makeHost.type = "button";
    makeHost.disabled = !player.connected;
    makeHost.addEventListener("click", () => handlers?.onMakeHost(player.id));
    actions.append(makeHost);
  }
  const armed = armedKick?.playerId === player.id;
  const kick = createEl("button", { className: `link-button danger${armed ? " armed" : ""}`, text: armed ? "Confirm" : "Kick" });
  kick.type = "button";
  kick.addEventListener("click", () => requestKick(player.id));
  actions.append(kick);
  return actions;
}

export function showRoom(state: RoomState, selfId: string): void {
  view.hidden = false;
  inviteFallback.hidden = true;
  renderRoom(state, selfId);
}

export function hideRoom(): void {
  view.hidden = true;
  reconnectBanner.hidden = true;
  lastRender = null;
  previousScores = new Map();
  previousAnswered = new Set();
  disarmKick();
}

/** The room code in boxed cells, like the roll-number grid on an answer sheet. */
function renderCode(code: string): void {
  if (codeEl.dataset.code === code) return;
  codeEl.dataset.code = code;
  codeEl.setAttribute("aria-label", `Room code ${code.split("").join(" ")}`);
  codeEl.replaceChildren(...code.split("").map((ch) => createEl("span", { className: "code-cell", text: ch })));
}

export function renderRoom(state: RoomState, selfId: string): void {
  lastRender = { state, selfId };
  currentCode = state.code;
  const { game } = state;
  const selfIsHost = state.hostId === selfId;
  renderCode(state.code);
  subtitle.replaceChildren(createEl("span", { text: game.quizTitle ?? "No quiz loaded yet" }));
  if (state.hasPassword) subtitle.append(createEl("span", { className: "tag", text: "Password" }));

  const host = state.players.find((p) => p.isHost);
  hostLine.replaceChildren();
  if (host) {
    hostLine.append(createAvatar(host.nickname, "avatar small"), createEl("span", { text: `Hosted by ${host.nickname}${host.id === selfId ? " (you)" : ""}` }));
    if (!host.connected) hostLine.append(createEl("span", { className: "badge offline", text: "Offline" }));
  }

  const players = state.players.filter((p) => p.role === "player" && !p.isHost);
  const spectators = state.players.filter((p) => p.role === "spectator" && !p.isHost);
  playerCount.textContent = `${players.length}/${MAX_PLAYERS_PER_ROOM}`;
  playersEmpty.hidden = players.length > 0;

  const self = state.players.find((p) => p.id === selfId);
  const spectating = self?.role === "spectator";
  roleButton.hidden = selfIsHost;
  roleButton.textContent = spectating ? "Play" : "Watch";
  roleButton.dataset.target = spectating ? "player" : "spectator";
  roleButton.disabled = spectating && players.length >= MAX_PLAYERS_PER_ROOM;

  spectatorSection.hidden = spectators.length === 0;
  spectatorCount.textContent = String(spectators.length);
  spectatorList.replaceChildren(...spectators.map((s) => renderMember(s, state, selfId, false)));

  // Highest score first; sort is stable, so ties keep join order.
  const ranked = [...players].sort((a, b) => b.score - a.score);
  playerList.replaceChildren(...ranked.map((p, i) => renderMember(p, state, selfId, true, rankAt(ranked, i))));

  previousScores = new Map(state.players.map((p) => [p.id, p.score]));
  previousAnswered = new Set(game.answeredIds);
}

/** Competition rank: equal scores share the rank of the first of them. */
function rankAt(ranked: PlayerPublic[], index: number): number {
  let i = index;
  while (i > 0 && ranked[i - 1]!.score === ranked[index]!.score) i--;
  return i + 1;
}

function renderMember(member: PlayerPublic, state: RoomState, selfId: string, isPlayer: boolean, rank?: number): HTMLLIElement {
  const { game } = state;
  const li = createEl("li", { className: "player" });
  if (member.id === selfId) li.classList.add("is-self");
  if (!member.connected) li.classList.add("is-offline");
  const answered = game.phase === "question" && game.answeredIds.includes(member.id);
  if (answered) {
    li.classList.add("has-answered");
    if (!previousAnswered.has(member.id)) li.classList.add("just-answered");
  }

  if (isPlayer) li.append(createEl("span", { className: "player-rank", text: game.phase === "lobby" || !rank ? "" : String(rank) }));
  li.append(createAvatar(member.nickname, isPlayer ? "avatar" : "avatar small"));
  li.append(createEl("span", { className: "player-name", text: member.nickname }));

  const badges = createEl("span", { className: "badges" });
  if (answered) badges.append(createEl("span", { className: "badge answered", text: "Answered" }));
  if (isPlayer && member.streak >= 2) badges.append(createEl("span", { className: "badge streak", text: `${member.streak} in a row` }));
  if (member.id === selfId) badges.append(createEl("span", { className: "badge", text: "You" }));
  if (!member.connected) badges.append(createEl("span", { className: "badge offline", text: "Offline" }));
  li.append(badges);

  if (isPlayer) li.append(...renderScore(member.score, previousScores.get(member.id)));
  if (state.hostId === selfId && member.id !== selfId) li.append(hostActions(member, game.phase === "lobby" || game.phase === "gameOver"));
  return li;
}

/** A score that went up since the last render gets a bump and a floating "+N". */
function renderScore(score: number, previous: number | undefined): HTMLElement[] {
  const el = createEl("span", { className: "player-score", text: score.toLocaleString() });
  if (previous === undefined || score <= previous) return [el];
  el.classList.add("bumped");
  const gain = createEl("span", { className: "score-gain", text: `+${score - previous}` });
  gain.setAttribute("aria-hidden", "true");
  return [el, gain];
}
