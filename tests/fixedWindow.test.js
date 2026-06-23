/**
 * Tests for the fixed window rate limiter algorithm.
 *
 * These tests mock ioredis so they run without a real Redis instance.
 */

import { jest } from "@jest/globals";

// ── Mock ioredis before importing the algorithm ────────────────────────────
let incrValue = 0;
let ttlValue  = 10;

const mockRedis = {
  incr:   jest.fn(async () => ++incrValue),
  expire: jest.fn(async () => 1),
  ttl:    jest.fn(async () => ttlValue),
  on:     jest.fn(),
};

jest.unstable_mockModule("ioredis", () => ({
  default: jest.fn(() => mockRedis),
}));

// ── Now import the module under test ───────────────────────────────────────
const { fixedWindow } = await import("../src/algorithms/fixedWindow.js");

// ── Helpers ────────────────────────────────────────────────────────────────
function resetMocks() {
  incrValue = 0;
  mockRedis.incr.mockClear();
  mockRedis.expire.mockClear();
  mockRedis.ttl.mockClear();
}

// ── Tests ──────────────────────────────────────────────────────────────────
describe("fixedWindow", () => {
  beforeEach(resetMocks);

  test("allows requests within the limit", async () => {
    const result = await fixedWindow("test:key", 5, 60);
    expect(result.allowed).toBe(true);
    expect(result.count).toBe(1);
  });

  test("sets EXPIRE only on the first request (count === 1)", async () => {
    await fixedWindow("test:key", 5, 60);
    expect(mockRedis.expire).toHaveBeenCalledTimes(1);

    // Simulate a second request (incr returns 2)
    await fixedWindow("test:key", 5, 60);
    // expire should still only have been called once total
    expect(mockRedis.expire).toHaveBeenCalledTimes(1);
  });

  test("blocks requests that exceed the limit", async () => {
    // incrValue starts at 5, so incr() returns 6 — exceeds limit of 5
    incrValue = 5;
    const result = await fixedWindow("test:key", 5, 60);
    expect(result.allowed).toBe(false);
    expect(result.count).toBe(6);
  });

  test("returns the ttl from Redis", async () => {
    ttlValue = 42;
    const result = await fixedWindow("test:key", 5, 60);
    expect(result.ttl).toBe(42);
  });

  test("uses windowSecs as fallback ttl when Redis returns -1", async () => {
    ttlValue = -1;
    const result = await fixedWindow("test:key", 5, 60);
    expect(result.ttl).toBe(60);
  });

  test("calls INCR with the correct key", async () => {
    await fixedWindow("user:42", 10, 30);
    expect(mockRedis.incr).toHaveBeenCalledWith("user:42");
  });
});
