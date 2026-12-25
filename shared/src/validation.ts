import { NICKNAME_MAX_LENGTH, ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from "./constants";

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const ROOM_CODE_PATTERN = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

export const NICKNAME_RULES = `Nickname must be 1–${NICKNAME_MAX_LENGTH} characters.`;
export const ROOM_CODE_RULES = `Room code must be ${ROOM_CODE_LENGTH} letters or digits.`;
export const NICKNAME_NOT_ALLOWED = "Please choose a different nickname.";

/** Returns the cleaned nickname, or null if the input is not a valid nickname. */
export function normalizeNickname(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const nickname = input.trim().replace(/\s+/g, " ");
  if (nickname.length === 0 || nickname.length > NICKNAME_MAX_LENGTH) return null;
  if (CONTROL_CHARS.test(nickname)) return null;
  return nickname;
}

/** Returns the upper-cased room code, or null if the input is not a valid code. */
export function normalizeRoomCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const code = input.trim().toUpperCase();
  return ROOM_CODE_PATTERN.test(code) ? code : null;
}

export const PASSWORD_RULES = "Room passwords can be up to 50 characters.";

/** Empty string or missing means "no password". Returns null when the input is not acceptable. */
export function normalizePassword(input: unknown): string | null {
  if (input === undefined || input === null) return "";
  if (typeof input !== "string" || input.length > 50 || CONTROL_CHARS.test(input)) return null;
  return input;
}
