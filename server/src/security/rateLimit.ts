import type { GameSocket } from "../types";

/**
 * Token bucket: holds up to `capacity` tokens and refills at `perSecond`.
 * Each action takes one token; with none left the action is refused. This
 * allows short bursts (up to `capacity`) while capping the sustained rate.
 */
export class TokenBucket {
  private tokens: number;
  private updatedAt: number;

  constructor(
    private readonly capacity: number,
    private readonly perSecond: number,
    now = Date.now(),
  ) {
    this.tokens = capacity;
    this.updatedAt = now;
  }

  take(now = Date.now()): boolean {
    const elapsed = Math.max(0, now - this.updatedAt) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.perSecond);
    this.updatedAt = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

type Category = "answer" | "control" | "quiz" | "room";

/**
 * Limits per socket. Generous enough that normal play never hits them: a
 * player answers at most once per question, and a host clicks controls by hand.
 */
export const RATE_LIMITS: Record<Category | "any", { capacity: number; perSecond: number }> = {
  answer: { capacity: 5, perSecond: 1 },
  control: { capacity: 10, perSecond: 2 },
  /** Loading a quiz sends up to 50 questions; nobody needs to do it often. */
  quiz: { capacity: 5, perSecond: 0.2 },
  /** Also limits password guesses: about one every two seconds after a short burst. */
  room: { capacity: 6, perSecond: 0.5 },
  /** Every event counts here too, including unknown ones. */
  any: { capacity: 60, perSecond: 20 },
};

/** A socket refused this many times within one window is disconnected. */
export const ABUSE_THRESHOLD = 150;
const ABUSE_WINDOW_MS = 10_000;

export function categoryOf(event: string): Category | null {
  if (event === "game:answer") return "answer";
  if (event.startsWith("game:")) return "control";
  if (event.startsWith("quiz:")) return "quiz";
  if (event.startsWith("room:")) return "room";
  return null;
}

/** Decides, per socket, whether each incoming event is allowed. Separate from Socket.IO so it can be unit tested. */
export class SocketRateLimiter {
  private readonly buckets = new Map<string, TokenBucket>();
  private violations = 0;
  private windowStart: number;

  /** `scale` multiplies every limit (1 = the real limits). */
  constructor(
    now = Date.now(),
    private readonly scale = 1,
  ) {
    this.windowStart = now;
  }

  private bucket(name: Category | "any", now: number): TokenBucket {
    let bucket = this.buckets.get(name);
    if (!bucket) {
      const { capacity, perSecond } = RATE_LIMITS[name];
      bucket = new TokenBucket(capacity * this.scale, perSecond * this.scale, now);
      this.buckets.set(name, bucket);
    }
    return bucket;
  }

  /** "ok", "limited" (drop this event), or "abusive" (disconnect the socket). */
  check(event: string, now = Date.now()): "ok" | "limited" | "abusive" {
    const category = categoryOf(event);
    const allowed = this.bucket("any", now).take(now) && (category === null || this.bucket(category, now).take(now));
    if (allowed) return "ok";

    if (now - this.windowStart > ABUSE_WINDOW_MS) {
      this.windowStart = now;
      this.violations = 0;
    }
    this.violations += 1;
    return this.violations > ABUSE_THRESHOLD ? "abusive" : "limited";
  }
}

const SLOW_DOWN = "You're doing that too quickly. Please slow down.";

/**
 * Socket.IO middleware that runs before every event handler. Refused events
 * never reach a handler. If the event expects a reply (an ack), the client is
 * told why instead of waiting for a timeout.
 */
export function applyRateLimits(socket: GameSocket, scale = 1): void {
  const limiter = new SocketRateLimiter(Date.now(), scale);

  socket.use((packet, next) => {
    const [event] = packet;
    const verdict = limiter.check(String(event));
    if (verdict === "ok") return next();

    if (verdict === "abusive") {
      console.warn(`[rate-limit] disconnecting ${socket.id}: too many refused events`);
      socket.disconnect(true);
      return;
    }

    const ack = packet[packet.length - 1];
    if (typeof ack === "function") (ack as (result: { ok: false; error: string }) => void)({ ok: false, error: SLOW_DOWN });
  });
}
