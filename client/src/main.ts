import "@fontsource-variable/fredoka";
import "@fontsource-variable/nunito";
import "./style.css";
import {
  ACK_TIMEOUT_MS,
  NICKNAME_NOT_ALLOWED,
  NICKNAME_RULES,
  ROOM_CODE_RULES,
  containsProfanity,
  normalizeNickname,
  normalizeRoomCode,
  type HostView,
  type JoinedRoomAck,
  type PlayerView,
  type RemovedReason,
  type RoomState,
} from "@quiz/shared";
import { socket } from "./socket";
import { clearSeat, loadNickname, loadSeat, saveNickname, saveSeat, type SavedSeat } from "./storage";
import { setConnectionState } from "./views/connection";
import { createEditor } from "./views/editor";
import { bindLeaderboard, loadLeaderboard } from "./views/leaderboard";
import {
  askForPassword,
  bindLobby,
  hideLobby,
  prefillLobby,
  renderPublicRooms,
  setLobbyBusy,
  setLobbyError,
  setLobbyOnline,
  showLobby,
} from "./views/lobby";
import { bindRoom, hideRoom, renderRoom, setReconnecting, showRoom } from "./views/room";
import { bindStage, renderStage, resetStage } from "./views/stage";
import { showToast } from "./views/toasts";

interface Session {
  playerId: string;
  token: string;
  state: RoomState;
  /** Private to this player: their own answer and result. */
  you: PlayerView | null;
  /** Private to the host: the answer and live counts. */
  host: HostView | null;
}

let session: Session | null = null;
const NO_REPLY = "The server did not respond. Please try again.";

function setRoomInUrl(code: string | null): void {
  const url = new URL(window.location.href);
  if (code) url.searchParams.set("room", code);
  else url.searchParams.delete("room");
  history.replaceState(null, "", url);
}

/** Re-renders everything that depends on room or game state. */
function render(): void {
  if (!session) return;
  const { state, playerId, you, host } = session;
  renderRoom(state, playerId);
  renderStage({ state, selfId: playerId, you, host });
}

function enterRoom(playerId: string, token: string, state: RoomState): void {
  const sameRoom = session?.state.code === state.code;
  session = { playerId, token, state, you: sameRoom ? session!.you : null, host: sameRoom ? session!.host : null };
  saveSeat({ code: state.code, token });
  setRoomInUrl(state.code);
  setReconnecting(false);
  hideLobby();
  if (!sameRoom) resetStage();
  showRoom(state, playerId);
  render();
}

function exitRoom(message?: string): void {
  session = null;
  clearSeat();
  setRoomInUrl(null);
  resetStage();
  hideRoom();
  showLobby(message);
  void loadLeaderboard();
}

function handleJoinAck(err: Error | null, result: JoinedRoomAck | undefined): void {
  setLobbyBusy(false);
  if (err || !result) return setLobbyError(NO_REPLY);
  if (!result.ok) {
    if (result.needsPassword) askForPassword();
    return setLobbyError(result.error);
  }
  enterRoom(result.playerId, result.token, result.state);
}

/** Reclaims a held seat after a refresh or a dropped connection. */
function rejoin(seat: SavedSeat): void {
  setLobbyBusy(true);
  socket.timeout(ACK_TIMEOUT_MS).emit("room:rejoin", seat, (err, result) => {
    setLobbyBusy(false);
    if (err) {
      // No reply: retry while connected; otherwise the next "connect" retries.
      if (socket.connected) rejoin(seat);
      return;
    }
    if (result.ok) enterRoom(result.playerId, result.token, result.state);
    else exitRoom(result.error);
  });
}

function validNickname(raw: string): string | null {
  const nickname = normalizeNickname(raw);
  if (!nickname) return setLobbyError(NICKNAME_RULES), null;
  if (containsProfanity(nickname)) return setLobbyError(NICKNAME_NOT_ALLOWED), null;
  return nickname;
}

bindLobby({
  onCreate(rawNickname, password) {
    const nickname = validNickname(rawNickname);
    if (!nickname) return;
    saveNickname(nickname);
    setLobbyError(null);
    setLobbyBusy(true);
    socket.timeout(ACK_TIMEOUT_MS).emit("room:create", { nickname, password }, handleJoinAck);
  },
  onJoin(rawNickname, rawCode, spectate, password) {
    const nickname = validNickname(rawNickname);
    if (!nickname) return;
    const code = normalizeRoomCode(rawCode);
    if (!code) return setLobbyError(ROOM_CODE_RULES);
    saveNickname(nickname);
    setLobbyError(null);
    setLobbyBusy(true);
    socket.timeout(ACK_TIMEOUT_MS).emit("room:join", { nickname, code, spectate, password }, handleJoinAck);
  },
});

bindRoom({
  onLeave() {
    socket.emit("room:leave");
    exitRoom();
  },
  onKick(playerId) {
    socket.emit("room:kick", playerId);
  },
  onMakeHost(playerId) {
    socket.emit("room:transferHost", playerId);
  },
  onSetRole(role) {
    socket.timeout(ACK_TIMEOUT_MS).emit("room:setRole", role, (err, result) => {
      const error = err ? NO_REPLY : result.ok ? null : result.error;
      if (error) showToast({ text: error, tone: "warning" });
    });
  },
});

const editor = createEditor({
  onLoadQuiz: (quiz) =>
    new Promise((resolve) => {
      socket.timeout(ACK_TIMEOUT_MS).emit("quiz:set", quiz, (err, result) => resolve(err ? { ok: false, error: NO_REPLY } : result));
    }),
  onSettings: (changes) => socket.emit("game:updateSettings", changes),
  onSetPassword: (password) =>
    new Promise((resolve) => {
      socket.timeout(ACK_TIMEOUT_MS).emit("room:setPassword", password, (err, result) => resolve(err ? { ok: false, error: NO_REPLY } : result));
    }),
  onStart: startGame,
});

function startGame(): void {
  socket.timeout(ACK_TIMEOUT_MS).emit("game:start", (err, result) => {
    const error = err ? NO_REPLY : result.ok ? null : result.error;
    if (error) showToast({ text: error, tone: "warning" });
  });
}

bindStage(
  {
    onAnswer: (questionIndex, choices) =>
      new Promise((resolve) => {
        socket.timeout(ACK_TIMEOUT_MS).emit("game:answer", { questionIndex, choices }, (err, result) =>
          resolve(err ? NO_REPLY : result.ok ? null : result.error),
        );
      }),
    onStart: startGame,
    onReturnToLobby: () => socket.emit("game:returnToLobby"),
    onPause: () => socket.emit("game:pause"),
    onResume: () => socket.emit("game:resume"),
    onSkip: () => socket.emit("game:skip"),
    onEnd: () => socket.emit("game:end"),
  },
  editor,
);

socket.on("rooms:public", (rooms) => renderPublicRooms(rooms));

socket.on("room:notice", (notice) => {
  if (session) showToast(notice);
});

/** False until the first successful connection, while the server may still be starting. */
let hasConnected = false;

socket.on("connect", () => {
  hasConnected = true;
  setConnectionState("connected");
  setLobbyOnline(true);
  if (!session) void loadLeaderboard();
  // Back online: reclaim the seat this tab was in (after a dropped connection or a refresh).
  const seat = session ? { code: session.state.code, token: session.token } : loadSeat();
  if (seat) rejoin(seat);
});

socket.on("disconnect", () => {
  setConnectionState("disconnected");
  setLobbyOnline(false);
  // Keep showing the room; Socket.IO reconnects automatically and the seat is held.
  if (session) setReconnecting(true);
});

socket.on("connect_error", () => {
  setConnectionState(hasConnected ? "disconnected" : "connecting");
  setLobbyOnline(false);
});

const REMOVED_MESSAGES: Record<RemovedReason, string> = {
  kicked: "You were removed from the room by the host.",
  replaced: "This room was opened in another tab.",
};

socket.on("room:removed", (reason) => {
  if (session) exitRoom(REMOVED_MESSAGES[reason]);
});

socket.on("room:state", (state) => {
  if (!session || state.code !== session.state.code) return;
  // Private views belong to one question; drop them when a new one opens.
  if (state.game.questionIndex !== session.state.game.questionIndex || state.game.phase === "lobby") {
    if (session.you?.questionIndex !== state.game.questionIndex) session.you = null;
    if (session.host?.questionIndex !== state.game.questionIndex) session.host = null;
  }
  session.state = state;
  render();
});

socket.on("game:you", (view) => {
  if (!session) return;
  session.you = view;
  render();
});

socket.on("game:host", (view) => {
  if (!session) return;
  session.host = view;
  render();
});

// Initial view: prefill from the saved nickname and a ?room= invite link.
const params = new URLSearchParams(window.location.search);
prefillLobby({ nickname: loadNickname(), code: normalizeRoomCode(params.get("room")) ?? undefined });
setLobbyOnline(socket.connected);
showLobby();
bindLeaderboard();
void loadLeaderboard();
