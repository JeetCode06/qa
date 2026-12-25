/**
 * A player's mark: their initials in a small circle, like a filled-in bubble.
 * The same name always gets the same tint, so a player keeps their look after
 * reconnecting. Built with DOM APIs, never innerHTML.
 */

const TINTS = 5;

/** FNV-1a: a small, fast string hash. Only needs to spread names evenly, not be secure. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** "Ann Lee" → "AL", "ben" → "BE", "x" → "X". */
export function initials(nickname: string): string {
  const words = nickname.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return [...words[0]!].slice(0, 2).join("").toUpperCase();
  return ([...words[0]!][0]! + [...words[words.length - 1]!][0]!).toUpperCase();
}

export function createAvatar(nickname: string, className = "avatar"): HTMLSpanElement {
  const el = document.createElement("span");
  el.className = className;
  el.dataset.tint = String(hash(nickname.trim().toLowerCase()) % TINTS);
  el.textContent = initials(nickname);
  el.setAttribute("aria-hidden", "true");
  return el;
}
