export const NICKNAME_MAX_LENGTH = 20;

export const ROOM_CODE_LENGTH = 6;
/** Excludes visually ambiguous characters (0/O, 1/I/L). */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export const MAX_PLAYERS_PER_ROOM = 30;
/** Spectators watch without answering and do not count towards MAX_PLAYERS_PER_ROOM. */
export const MAX_SPECTATORS_PER_ROOM = 30;

/** How long a disconnected player's seat and score are kept for them to reconnect. */
export const DEFAULT_RECONNECT_GRACE_MS = 30_000;

/** Milliseconds a client waits for a server acknowledgement. */
export const ACK_TIMEOUT_MS = 5000;

export const ROOM_PASSWORD_MAX_LENGTH = 50;
