import type { Notice } from "@quiz/shared";
import { byId, createEl } from "../dom";

const container = byId<HTMLDivElement>("toasts");
const MAX_TOASTS = 4;

/** Short messages from the server ("Sam joined"), shown for a few seconds. */
export function showToast(notice: Notice): void {
  const toast = createEl("div", { className: `toast ${notice.tone}`, text: notice.text });
  container.append(toast);
  while (container.children.length > MAX_TOASTS) container.firstElementChild?.remove();
  setTimeout(() => {
    toast.classList.add("leaving");
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}
