/**
 * Rate limiter middleware factory
 *
 * Returns an Express middleware function configured with the chosen
 * algorithm, limit, window, and key strategy.
 *
 * Usage:
 *   app.use(rateLimiter())                          // global: 100/min by IP
 *   router.post('/login', rateLimiter({ limit: 5, windowMs: 15 * 60_000 }))
 *   router.get('/data',   rateLimiter({ algorithm: 'token', capacity: 50 }))
 */

import { fixedWindow } from "../algorithms/fixedWindow.js";
import { slidingWindow } from "../algorithms/slidingWindow.js";
import { tokenBucket } from "../algorithms/tokenBucket.js";

/**
 * @typedef {Object} RateLimiterOptions
 * @property {'fixed'|'sliding'|'token'} [algorithm='sliding'] - Which algorithm to use
 * @property {number}   [limit=100]       - Max requests per window (fixed/sliding)
 * @property {number}   [windowMs=60000]  - Window size in ms (fixed/sliding)
 * @property {number}   [capacity=100]    - Bucket size (token bucket only)
 * @property {number}   [refillRate=10]   - Tokens/second refill (token bucket only)
 * @property {Function} [keyFn]           - (req) => string — custom key extractor
 * @property {string}   [keyPrefix='rl']  - Prefix for all Redis keys
 * @property {Function} [onLimitReached]  - Hook called when a request is blocked
 */

/**
 * @param {RateLimiterOptions} options
 * @returns {import('express').RequestHandler}
 */
export function rateLimiter(options = {}) {
  const {
    algorithm   = "sliding",
    limit       = 100,
    windowMs    = 60_000,
    capacity    = 100,
    refillRate  = 10,
    keyFn       = null,
    keyPrefix   = "rl",
    onLimitReached = null,
  } = options;

  return async function rateLimiterMiddleware(req, res, next) {
    // ── 1. Build the Redis key ────────────────────────────────────────────
    // Default: per-IP. Supply keyFn to key off user ID, API key, etc.
    const identifier = keyFn ? keyFn(req) : (req.ip || "unknown");
    const redisKey   = `${keyPrefix}:${identifier}`;

    try {
      let result;

      // ── 2. Run the chosen algorithm ─────────────────────────────────────
      if (algorithm === "fixed") {
        const windowSecs = Math.ceil(windowMs / 1000);
        result = await fixedWindow(redisKey, limit, windowSecs);

        res.set({
          "X-RateLimit-Limit":     limit,
          "X-RateLimit-Remaining": Math.max(0, limit - result.count),
          "X-RateLimit-Reset":     Math.ceil(Date.now() / 1000) + result.ttl,
          "X-RateLimit-Policy":    `${limit};w=${windowSecs};fixed-window`,
        });

      } else if (algorithm === "sliding") {
        result = await slidingWindow(redisKey, limit, windowMs);

        res.set({
          "X-RateLimit-Limit":     limit,
          "X-RateLimit-Remaining": Math.max(0, limit - result.count),
          "X-RateLimit-Reset":     Math.ceil(Date.now() / 1000) + result.ttl,
          "X-RateLimit-Policy":    `${limit};w=${Math.ceil(windowMs / 1000)};sliding-window`,
        });

      } else if (algorithm === "token") {
        result = await tokenBucket(redisKey, capacity, refillRate);

        res.set({
          "X-RateLimit-Limit":     capacity,
          "X-RateLimit-Remaining": result.tokens,
          "X-RateLimit-Reset":     Math.ceil(Date.now() / 1000) + result.ttl,
          "X-RateLimit-Policy":    `${capacity};r=${refillRate};token-bucket`,
        });

      } else {
        throw new Error(`Unknown rate limiter algorithm: "${algorithm}"`);
      }

      // ── 3. Block or pass ────────────────────────────────────────────────
      if (!result.allowed) {
        // Call optional user-supplied hook (e.g. for logging / alerting)
        if (onLimitReached) {
          onLimitReached(req, res, identifier);
        }

        res.set("Retry-After", result.ttl);

        return res.status(429).json({
          error:      "Too Many Requests",
          message:    `Rate limit exceeded. Try again in ${result.ttl} second(s).`,
          retryAfter: result.ttl,
        });
      }

      next();

    } catch (err) {
      // If Redis is down, fail open (let the request through) and log the error.
      // For stricter security, change `next()` to a 503 response.
      console.error("[RateLimiter] Redis error, failing open:", err.message);
      next();
    }
  };
}
