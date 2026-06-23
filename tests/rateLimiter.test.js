/**
 * Integration-style tests for the rateLimiter middleware factory.
 *
 * These mock the individual algorithm modules and test that the middleware:
 *   - Sets the correct response headers
 *   - Returns 429 when blocked
 *   - Calls next() when allowed
 *   - Falls back gracefully when Redis throws
 */

import { jest } from "@jest/globals";

// ── Mock all three algorithm modules ──────────────────────────────────────
const mockSlidingWindow = jest.fn();
const mockFixedWindow   = jest.fn();
const mockTokenBucket   = jest.fn();

jest.unstable_mockModule("../src/algorithms/slidingWindow.js", () => ({
  slidingWindow: mockSlidingWindow,
}));
jest.unstable_mockModule("../src/algorithms/fixedWindow.js", () => ({
  fixedWindow: mockFixedWindow,
}));
jest.unstable_mockModule("../src/algorithms/tokenBucket.js", () => ({
  tokenBucket: mockTokenBucket,
}));

const { rateLimiter } = await import("../src/middleware/rateLimiter.js");

// ── Helpers ────────────────────────────────────────────────────────────────
function mockReq(overrides = {}) {
  return { ip: "1.2.3.4", headers: {}, ...overrides };
}

function mockRes() {
  const headers = {};
  return {
    _headers: headers,
    _status:  null,
    _body:    null,
    set: jest.fn((h) => Object.assign(headers, h)),
    status: jest.fn(function (code) { this._status = code; return this; }),
    json:   jest.fn(function (body)  { this._body  = body; return this; }),
  };
}

// ── Tests ──────────────────────────────────────────────────────────────────
describe("rateLimiter middleware", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  // ── Sliding window (default) ─────────────────────────────────────────────
  describe("algorithm: sliding (default)", () => {
    test("calls next() when request is allowed", async () => {
      mockSlidingWindow.mockResolvedValue({ count: 5, allowed: true, ttl: 60 });
      const next = jest.fn();
      await rateLimiter()(mockReq(), mockRes(), next);
      expect(next).toHaveBeenCalledTimes(1);
    });

    test("returns 429 when request is blocked", async () => {
      mockSlidingWindow.mockResolvedValue({ count: 101, allowed: false, ttl: 30 });
      const next = jest.fn();
      const res  = mockRes();
      await rateLimiter({ limit: 100 })(mockReq(), res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res._status).toBe(429);
      expect(res._body.retryAfter).toBe(30);
    });

    test("sets X-RateLimit headers", async () => {
      mockSlidingWindow.mockResolvedValue({ count: 40, allowed: true, ttl: 60 });
      const res = mockRes();
      await rateLimiter({ limit: 100 })(mockReq(), res, jest.fn());
      expect(res._headers["X-RateLimit-Limit"]).toBe(100);
      expect(res._headers["X-RateLimit-Remaining"]).toBe(60);
    });
  });

  // ── Fixed window ─────────────────────────────────────────────────────────
  describe("algorithm: fixed", () => {
    test("calls fixedWindow with correct args", async () => {
      mockFixedWindow.mockResolvedValue({ count: 1, allowed: true, ttl: 60 });
      await rateLimiter({ algorithm: "fixed", limit: 50, windowMs: 60_000 })(
        mockReq(), mockRes(), jest.fn()
      );
      expect(mockFixedWindow).toHaveBeenCalledWith("rl:1.2.3.4", 50, 60);
    });
  });

  // ── Token bucket ─────────────────────────────────────────────────────────
  describe("algorithm: token", () => {
    test("calls tokenBucket with correct args", async () => {
      mockTokenBucket.mockResolvedValue({ tokens: 9, allowed: true, ttl: 10 });
      await rateLimiter({ algorithm: "token", capacity: 20, refillRate: 2 })(
        mockReq(), mockRes(), jest.fn()
      );
      expect(mockTokenBucket).toHaveBeenCalledWith("rl:1.2.3.4", 20, 2);
    });

    test("sets X-RateLimit-Remaining to token count", async () => {
      mockTokenBucket.mockResolvedValue({ tokens: 7, allowed: true, ttl: 10 });
      const res = mockRes();
      await rateLimiter({ algorithm: "token", capacity: 20, refillRate: 2 })(
        mockReq(), res, jest.fn()
      );
      expect(res._headers["X-RateLimit-Remaining"]).toBe(7);
    });
  });

  // ── Custom key function ───────────────────────────────────────────────────
  describe("custom keyFn", () => {
    test("uses the return value of keyFn as the Redis key", async () => {
      mockSlidingWindow.mockResolvedValue({ count: 1, allowed: true, ttl: 60 });
      const keyFn = jest.fn(() => "user:99");
      const req   = mockReq({ headers: { "x-user-id": "99" } });
      await rateLimiter({ keyFn })(req, mockRes(), jest.fn());
      expect(keyFn).toHaveBeenCalledWith(req);
      expect(mockSlidingWindow).toHaveBeenCalledWith(
        expect.stringContaining("user:99"),
        expect.any(Number),
        expect.any(Number)
      );
    });
  });

  // ── onLimitReached hook ───────────────────────────────────────────────────
  describe("onLimitReached hook", () => {
    test("calls onLimitReached when request is blocked", async () => {
      mockSlidingWindow.mockResolvedValue({ count: 6, allowed: false, ttl: 60 });
      const hook = jest.fn();
      await rateLimiter({ limit: 5, onLimitReached: hook })(
        mockReq(), mockRes(), jest.fn()
      );
      expect(hook).toHaveBeenCalledTimes(1);
    });

    test("does not call onLimitReached when request is allowed", async () => {
      mockSlidingWindow.mockResolvedValue({ count: 3, allowed: true, ttl: 60 });
      const hook = jest.fn();
      await rateLimiter({ limit: 5, onLimitReached: hook })(
        mockReq(), mockRes(), jest.fn()
      );
      expect(hook).not.toHaveBeenCalled();
    });
  });

  // ── Redis failure (fail open) ────────────────────────────────────────────
  describe("Redis failure handling", () => {
    test("calls next() and does not crash when Redis throws", async () => {
      mockSlidingWindow.mockRejectedValue(new Error("ECONNREFUSED"));
      const next = jest.fn();
      const consoleSpy = jest.spyOn(console, "error").mockImplementation(() => {});
      await rateLimiter()(mockReq(), mockRes(), next);
      expect(next).toHaveBeenCalledTimes(1);
      consoleSpy.mockRestore();
    });
  });
});
