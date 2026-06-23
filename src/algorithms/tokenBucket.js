/**
 * Token Bucket algorithm (Lua script for atomicity)
 *
 * How it works:
 *   - Each client has a "bucket" that holds up to `capacity` tokens.
 *   - Tokens refill continuously at a rate of `refillRate` tokens/second.
 *   - Each request consumes 1 token. If the bucket is empty → reject.
 *
 * Pros:  Allows controlled bursting (up to `capacity` at once),
 *        then smooths out to `refillRate` req/s sustained.
 * Cons:  Slightly more complex logic; requires storing last-refill timestamp.
 *
 * Why Lua?
 *   The read-compute-write sequence (read tokens → calculate refill → write back)
 *   must be atomic. A Lua script runs entirely on the Redis server as a single
 *   atomic unit — no other command can interleave during execution.
 *
 * Redis commands (inside Lua): GET, SET with EX
 */

import redis from "../config/redis.js";

/**
 * Lua script that runs atomically on the Redis server.
 *
 * KEYS[1]  = the rate-limit key for this client
 * ARGV[1]  = capacity      (max tokens)
 * ARGV[2]  = refillRate    (tokens added per second)
 * ARGV[3]  = now           (current unix time in ms, passed from app)
 * ARGV[4]  = windowSecs    (key TTL — same as time to refill from 0 to capacity)
 *
 * Returns: { tokens_left, allowed (1/0) }
 */
const TOKEN_BUCKET_SCRIPT = `
local key          = KEYS[1]
local capacity     = tonumber(ARGV[1])
local refill_rate  = tonumber(ARGV[2])
local now          = tonumber(ARGV[3])
local ttl          = tonumber(ARGV[4])

-- Load existing bucket state (tokens and last refill timestamp)
local data = redis.call("GET", key)
local tokens, last_refill

if data then
  local t, l = data:match("([^:]+):([^:]+)")
  tokens      = tonumber(t)
  last_refill = tonumber(l)
else
  -- First request: start with a full bucket
  tokens      = capacity
  last_refill = now
end

-- Calculate how many tokens have refilled since the last request
local elapsed       = math.max(0, now - last_refill)
local refilled      = math.floor(elapsed / 1000 * refill_rate)
tokens              = math.min(capacity, tokens + refilled)

local allowed = 0
if tokens >= 1 then
  tokens  = tokens - 1
  allowed = 1
end

-- Persist updated bucket state
redis.call("SET", key, tokens .. ":" .. now, "EX", ttl)

return { tokens, allowed }
`;

/**
 * @param {string} key          - Redis key identifying the client + route
 * @param {number} capacity     - Max tokens (burst size)
 * @param {number} refillRate   - Tokens refilled per second (sustained rate)
 * @returns {{ tokens: number, allowed: boolean, ttl: number }}
 */
export async function tokenBucket(key, capacity, refillRate) {
  const now = Date.now();
  // TTL = time to fully refill an empty bucket
  const ttlSecs = Math.ceil(capacity / refillRate);

  // redis.eval(script, numkeys, ...keys, ...args)
  const [tokens, allowed] = await redis.eval(
    TOKEN_BUCKET_SCRIPT,
    1,        // number of KEYS
    key,      // KEYS[1]
    capacity, // ARGV[1]
    refillRate, // ARGV[2]
    now,      // ARGV[3]
    ttlSecs   // ARGV[4]
  );

  return {
    tokens: Number(tokens),
    allowed: allowed === 1,
    ttl: ttlSecs,
  };
}
