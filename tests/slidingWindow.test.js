/**
 * Tests for the sliding window rate limiter algorithm.
 *
 * The sliding window uses a Redis pipeline, so we mock the pipeline's
 * exec() return value to simulate different counter states.
 */

import { jest } from "@jest/globals";

// ── Build a mock pipeline that exec() resolves to controllable results ─────
let mockCardValue = 1;

const mockPipeline = {
  zremrangebyscore: jest.fn().mockReturnThis(),
  zadd:             jest.fn().mockReturnThis(),
  zcard:            jest.fn().mockReturnThis(),
  pexpire:          jest.fn().mockReturnThis(),
  exec: jest.fn(async () => [
    [null, 0],            // zremrangebyscore result
    [null, 1],            // zadd result
    [null, mockCardValue],// zcard result  ← this is what we vary
    [null, 1],            // pexpire result
  ]),
};

const mockRedis = {
  pipeline: jest.fn(() => mockPipeline),
  on:       jest.fn(),
};

jest.unstable_mockModule("ioredis", () => ({
  default: jest.fn(() => mockRedis),
}));

const { slidingWindow } = await import("../src/algorithms/slidingWindow.js");

function resetMocks() {
  mockCardValue = 1;
  mockPipeline.zremrangebyscore.mockClear();
  mockPipeline.zadd.mockClear();
  mockPipeline.zcard.mockClear();
  mockPipeline.pexpire.mockClear();
  mockPipeline.exec.mockClear();
  // Re-set exec to return updated mockCardValue
  mockPipeline.exec.mockImplementation(async () => [
    [null, 0],
    [null, 1],
    [null, mockCardValue],
    [null, 1],
  ]);
}

// ── Tests ──────────────────────────────────────────────────────────────────
describe("slidingWindow", () => {
  beforeEach(resetMocks);

  test("allows the first request", async () => {
    const result = await slidingWindow("test:key", 10, 60_000);
    expect(result.allowed).toBe(true);
    expect(result.count).toBe(1);
  });

  test("allows requests right at the limit", async () => {
    mockCardValue = 10;
    const result = await slidingWindow("test:key", 10, 60_000);
    expect(result.allowed).toBe(true);
    expect(result.count).toBe(10);
  });

  test("blocks requests that exceed the limit", async () => {
    mockCardValue = 11;
    const result = await slidingWindow("test:key", 10, 60_000);
    expect(result.allowed).toBe(false);
    expect(result.count).toBe(11);
  });

  test("runs all four pipeline commands", async () => {
    await slidingWindow("test:key", 10, 60_000);
    expect(mockPipeline.zremrangebyscore).toHaveBeenCalledTimes(1);
    expect(mockPipeline.zadd).toHaveBeenCalledTimes(1);
    expect(mockPipeline.zcard).toHaveBeenCalledTimes(1);
    expect(mockPipeline.pexpire).toHaveBeenCalledTimes(1);
    expect(mockPipeline.exec).toHaveBeenCalledTimes(1);
  });

  test("returns ttl equal to windowMs in seconds", async () => {
    const result = await slidingWindow("test:key", 10, 90_000);
    expect(result.ttl).toBe(90);
  });

  test("removes entries older than the window start", async () => {
    const before = Date.now();
    await slidingWindow("test:key", 10, 60_000);
    const after = Date.now();

    const [_key, minScore, maxScore] =
      mockPipeline.zremrangebyscore.mock.calls[0];

    expect(minScore).toBe("-inf");
    // maxScore should be a timestamp roughly 60 000 ms before now
    expect(Number(maxScore)).toBeGreaterThanOrEqual(before - 60_000 - 20);
    expect(Number(maxScore)).toBeLessThanOrEqual(after  - 60_000 + 20);
  });
});
