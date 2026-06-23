/**
 * Example API routes demonstrating different rate limiter configurations.
 *
 * A real application would split these into separate route files,
 * but they're grouped here for learning purposes.
 */

import { Router } from "express";
import { rateLimiter } from "../middleware/rateLimiter.js";

const router = Router();

// ── Public routes (no auth required) ──────────────────────────────────────────

/**
 * GET /api/status
 * Very generous limit — just proves the server is up.
 * Uses fixed window (lowest overhead for a health-check endpoint).
 */
router.get(
  "/status",
  rateLimiter({ algorithm: "fixed", limit: 300, windowMs: 60_000 }),
  (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  }
);

/**
 * POST /api/login
 * Strict limit to slow down brute-force attacks.
 * 5 attempts per 15 minutes per IP — if exceeded, keep waiting.
 *
 * Uses sliding window so bursts at window boundaries are also caught.
 */
router.post(
  "/login",
  rateLimiter({
    algorithm: "sliding",
    limit:     5,
    windowMs:  15 * 60_000,   // 15 minutes
    onLimitReached: (req, _res, id) => {
      console.warn(`[SECURITY] Login rate limit hit for ${id} — possible brute force`);
    },
  }),
  (req, res) => {
    const { username, password } = req.body;
    // Stub — replace with real auth logic
    if (username === "admin" && password === "secret") {
      return res.json({ token: "eyJhbGciOiJIUzI1NiJ9.stub" });
    }
    res.status(401).json({ error: "Invalid credentials" });
  }
);

/**
 * POST /api/register
 * Prevent mass account creation: 3 registrations per hour per IP.
 */
router.post(
  "/register",
  rateLimiter({ algorithm: "sliding", limit: 3, windowMs: 60 * 60_000 }),
  (req, res) => {
    res.status(201).json({ message: "Account created", user: req.body.username });
  }
);

// ── Authenticated routes ───────────────────────────────────────────────────────

/**
 * GET /api/data
 * Per-API-key rate limit instead of per-IP.
 * This lets each customer have their own quota regardless of shared IPs
 * (e.g. multiple employees behind the same corporate NAT).
 *
 * Uses token bucket: allows short bursts up to 20 requests,
 * then throttles to a steady 2 req/s.
 */
router.get(
  "/data",
  rateLimiter({
    algorithm:  "token",
    capacity:   20,           // burst: up to 20 at once
    refillRate: 2,            // sustained: 2 per second
    keyFn: (req) => {
      const apiKey = req.headers["x-api-key"];
      if (!apiKey) return req.ip;   // fall back to IP if no key provided
      return `apikey:${apiKey}`;
    },
  }),
  (_req, res) => {
    res.json({
      data: [
        { id: 1, name: "Widget A", price: 9.99 },
        { id: 2, name: "Widget B", price: 19.99 },
      ],
    });
  }
);

/**
 * GET /api/search
 * Search is expensive — limit to 30 req/min per user ID from the JWT header.
 * Falls back to IP if no user header is present.
 */
router.get(
  "/search",
  rateLimiter({
    algorithm: "sliding",
    limit:     30,
    windowMs:  60_000,
    keyFn: (req) => {
      // In a real app: decode req.headers.authorization JWT and extract sub
      const userId = req.headers["x-user-id"];
      return userId ? `user:${userId}` : req.ip;
    },
  }),
  (req, res) => {
    const q = req.query.q || "";
    res.json({ query: q, results: [], total: 0 });
  }
);

/**
 * POST /api/send-email
 * Per-user email throttle: 10 emails per hour.
 * Prevents spam even if the attacker has a valid account.
 */
router.post(
  "/send-email",
  rateLimiter({
    algorithm:  "sliding",
    limit:      10,
    windowMs:   60 * 60_000,   // 1 hour
    keyPrefix:  "rl:email",
    keyFn:      (req) => req.headers["x-user-id"] || req.ip,
    onLimitReached: (_req, _res, id) => {
      console.warn(`[EMAIL] Limit hit for user ${id}`);
    },
  }),
  (req, res) => {
    res.json({ message: `Email sent to ${req.body.to}` });
  }
);

export default router;
