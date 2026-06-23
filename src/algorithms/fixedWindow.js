/**
 * Fixed Window algorithm
 *
 * How it works:
 *   - Divides time into fixed slots (e.g. every 60s).
 *   - Keeps a single counter per key per slot.
 *   - Counter resets when the slot expires.
 *
 * Pros:  Simple, very low memory (one key per client).
 * Cons:  Burst problem — a client can fire 2× limit requests
 *        across a window boundary (e.g. 100 at 00:59 + 100 at 01:00).
 *
 * Redis commands: INCR, EXPIRE
 */

import redis from "../config/redis.js";

/**
 * @param {string} key        - Redis key identifying the client + route
 * @param {number} limit      - Max requests allowed per window
 * @param {number} windowSecs - Window size in seconds
 * @returns {{ count: number, allowed: boolean, ttl: number }}
 */
export async function fixedWindow(key, limit, windowSecs) {
  // INCR is atomic — safe under concurrent requests
  const count = await redis.incr(key);

  // Only set TTL when creating the key for the first time.
  // Setting it on every request would push the window forward on each hit.
  if (count === 1) {
    await redis.expire(key, windowSecs);
  }

  // Fetch remaining TTL so we can tell the client when the window resets
  const ttl = await redis.ttl(key);

  return {
    count,
    allowed: count <= limit,
    ttl: ttl > 0 ? ttl : windowSecs,
  };
}
