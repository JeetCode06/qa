import { byId } from "../dom";

export type ConnectionState = "connecting" | "connected" | "disconnected";

const LABELS: Record<ConnectionState, string> = {
  connecting: "Connecting…",
  connected: "Online",
  disconnected: "Offline",
};

const statusEl = byId<HTMLSpanElement>("connection-status");

export function setConnectionState(state: ConnectionState): void {
  statusEl.dataset.state = state;
  statusEl.textContent = LABELS[state];
}
