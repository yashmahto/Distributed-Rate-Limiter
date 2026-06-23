# Redis Rate Limiter

A production-ready rate limiter for Express, backed by Redis.
Three algorithms included: fixed window, sliding window, and token bucket.

---

## Quick start

```bash
# 1. Install dependencies
npm install

# 2. Start Redis (Docker)
docker-compose up -d

# 3. Start the server
npm run dev
```

The server runs on `http://localhost:3000`.

---

## Project structure

```
src/
  app.js                    ← Express entry point (global rate limit applied here)
  config/redis.js           ← ioredis client
  middleware/rateLimiter.js ← middleware factory
  algorithms/
    fixedWindow.js          ← INCR + EXPIRE
    slidingWindow.js        ← ZSET pipeline
    tokenBucket.js          ← Lua script (atomic)
  routes/api.js             ← Example routes with different limiter configs
tests/
  fixedWindow.test.js
  slidingWindow.test.js
  rateLimiter.test.js
```

---

## Algorithms

### Fixed window  (`algorithm: 'fixed'`)
Simple counter that resets every N seconds.
Best for: health-check endpoints, low-sensitivity global limits.
Watch out: clients can burst 2× limit across a window boundary.

### Sliding window  (`algorithm: 'sliding'`)  ← default
Stores each request in a sorted set; removes old entries on every check.
Best for: per-user API limits, login throttling.
Trade-off: slightly more memory (one ZSET entry per request in flight).

### Token bucket  (`algorithm: 'token'`)
Bucket fills at `refillRate` tokens/second up to `capacity`.
Best for: endpoints that should allow short bursts then smooth out.
Implemented as an atomic Lua script.

---

## Middleware options

```js
rateLimiter({
  algorithm:      'sliding',    // 'fixed' | 'sliding' | 'token'
  limit:          100,          // max requests per window (fixed/sliding)
  windowMs:       60_000,       // window in ms (fixed/sliding)
  capacity:       100,          // bucket size (token only)
  refillRate:     10,           // tokens/sec (token only)
  keyFn:          (req) => ..., // custom key extractor (default: req.ip)
  keyPrefix:      'rl',         // Redis key prefix
  onLimitReached: (req, res, id) => {}, // hook for logging/alerting
})
```

---

## Response headers

Every response (allowed or blocked) includes:

| Header | Meaning |
|---|---|
| `X-RateLimit-Limit` | Max requests allowed per window |
| `X-RateLimit-Remaining` | Requests left in current window |
| `X-RateLimit-Reset` | Unix timestamp when the window resets |
| `X-RateLimit-Policy` | Human-readable policy string |
| `Retry-After` | Seconds to wait (only on 429 responses) |

---

## Running tests

```bash
npm test
```

Tests use Jest with ESM support and mock ioredis — no Redis needed.

---

## Try it with curl

```bash
# Hit the status endpoint
curl -i http://localhost:3000/api/status

# Test login throttle (run 6 times — 6th gets 429)
for i in {1..6}; do
  curl -s -o /dev/null -w "%{http_code}\n" \
    -X POST http://localhost:3000/api/login \
    -H "Content-Type: application/json" \
    -d '{"username":"admin","password":"wrong"}'
done

# Use an API key
curl -H "x-api-key: my-key-123" http://localhost:3000/api/data
```
