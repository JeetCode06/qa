import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

/**
 * Room passwords are never stored as text. scrypt is a slow, memory-hard hash,
 * so a leaked hash is expensive to brute-force; the random salt makes two rooms
 * with the same password store different hashes.
 */
export interface PasswordHash {
  salt: Buffer;
  hash: Buffer;
}

const KEY_LENGTH = 32;

export function hashPassword(password: string): PasswordHash {
  const salt = randomBytes(16);
  return { salt, hash: scryptSync(password.normalize("NFC"), salt, KEY_LENGTH) };
}

/** Constant-time comparison, so response timing reveals nothing about how close a guess was. */
export function verifyPassword(password: string, stored: PasswordHash): boolean {
  const attempt = scryptSync(password.normalize("NFC"), stored.salt, KEY_LENGTH);
  return timingSafeEqual(attempt, stored.hash);
}
