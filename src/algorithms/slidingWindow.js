/**
 * Sliding Window Log algorithm
 *
 * How it works:
 *   - Stores each request as a member in a Redis Sorted Set (ZSET),
 *     scored by its timestamp in milliseconds.
 *   - Before counting, removes all entries older than (now - windowMs).
 *   - The current count = number of members remaining in the set.
 *
 * Pros:  Perfectly accurate — no boundary burst problem.
 * Cons:  Memory grows with request volume (one ZSET entry per request).
 *        For high-traffic APIs, consider sliding window counter instead.
 *
 * Redis commands: ZREMRANGEBYSCORE, ZADD, ZCARD, PEXPIRE (all in a pipeline)
 */

import redis from "../config/redis.js";

/**
 * @param {string} key       - Redis key identifying the client + route
 * @param {number} limit     - Max requests allowed per window
 * @param {number} windowMs  - Window size in milliseconds
 * @returns {{ count: number, allowed: boolean, ttl: number }}
 */
export async function slidingWindow(key, limit, windowMs) {
  const now = Date.now();
  const windowStart = now - windowMs;

  // Use a pipeline to send all commands in one network round-trip.
  // These four commands are not individually atomic, but because they
  // run in a single pipeline on one connection they are effectively
  // ordered and not interleaved with other clients' writes.
  const pipeline = redis.pipeline();

  // 1. Evict requests that fall outside the current window
  pipeline.zremrangebyscore(key, "-inf", windowStart);

  // 2. Record this request. Score = timestamp, member = "timestamp-random"
  //    (random suffix avoids collisions when two requests arrive at the exact same ms)
  pipeline.zadd(key, now, `${now}-${Math.random().toString(36).slice(2)}`);

  // 3. Count how many requests remain in the window
  pipeline.zcard(key);

  // 4. Auto-expire the key after the window (cleanup for idle clients)
  pipeline.pexpire(key, windowMs);

  const results = await pipeline.exec();
  // results[i] = [error, value] — ioredis pipeline format
  const count = results[2][1];

  return {
    count,
    allowed: count <= limit,
    ttl: Math.ceil(windowMs / 1000),
  };
}
