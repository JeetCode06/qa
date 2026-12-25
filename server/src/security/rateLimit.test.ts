import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ABUSE_THRESHOLD, RATE_LIMITS, SocketRateLimiter, TokenBucket, categoryOf } from "./rateLimit";

describe("TokenBucket", () => {
  test("allows a burst up to capacity, then refuses", () => {
    const bucket = new TokenBucket(3, 1, 0);
    assert.deepEqual([0, 0, 0, 0].map((t) => bucket.take(t)), [true, true, true, false]);
  });

  test("refills over time at the given rate, never above capacity", () => {
    const bucket = new TokenBucket(2, 1, 0);
    bucket.take(0);
    bucket.take(0);
    assert.equal(bucket.take(500), false, "half a token is not enough");
    assert.equal(bucket.take(1000), true, "one second later a token is back");
    assert.equal(bucket.take(60_000), true);
    assert.equal(bucket.take(60_000), true);
    assert.equal(bucket.take(60_000), false, "capped at capacity");
  });
});

describe("SocketRateLimiter", () => {
  test("events are grouped into categories", () => {
    assert.equal(categoryOf("game:answer"), "answer");
    assert.equal(categoryOf("game:skip"), "control");
    assert.equal(categoryOf("quiz:set"), "quiz");
    assert.equal(categoryOf("room:join"), "room");
    assert.equal(categoryOf("whatever"), null);
  });

  test("joining is limited after a short burst, which also slows down password guessing", () => {
    const limiter = new SocketRateLimiter(0);
    const burst = Array.from({ length: RATE_LIMITS.room.capacity + 1 }, () => limiter.check("room:join", 0));
    assert.deepEqual(burst.slice(0, -1), Array(RATE_LIMITS.room.capacity).fill("ok"));
    assert.equal(burst.at(-1), "limited");
    assert.equal(limiter.check("room:join", 2000), "ok", "one more every two seconds");
  });

  test("normal play (one answer per question, a few host clicks) is never limited", () => {
    const limiter = new SocketRateLimiter(0);
    for (let ms = 0; ms < 120_000; ms += 5000) {
      assert.equal(limiter.check("game:answer", ms), "ok");
      assert.equal(limiter.check("game:skip", ms + 100), "ok");
    }
  });

  test("categories are independent: spamming answers does not block joining", () => {
    const limiter = new SocketRateLimiter(0);
    for (let i = 0; i < 20; i++) limiter.check("game:answer", 0);
    assert.equal(limiter.check("room:join", 0), "ok");
  });

  test("a socket that keeps getting refused is marked abusive", () => {
    const limiter = new SocketRateLimiter(0);
    let verdict = "ok";
    for (let i = 0; i < ABUSE_THRESHOLD + 100 && verdict !== "abusive"; i++) verdict = limiter.check("game:answer", 0);
    assert.equal(verdict, "abusive");
  });

  test("scale multiplies limits for automated tests", () => {
    const limiter = new SocketRateLimiter(0, 10);
    for (let i = 0; i < RATE_LIMITS.answer.capacity * 10; i++) assert.equal(limiter.check("game:answer", 0), "ok");
  });
});
