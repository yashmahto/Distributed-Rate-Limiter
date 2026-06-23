import "dotenv/config";
import express from "express";
import apiRouter from "./routes/api.js";
import { rateLimiter } from "./middleware/rateLimiter.js";

const app  = express();
const PORT = process.env.PORT || 3000;

// ── Parse JSON bodies ────────────────────────────────────────────────────────
app.use(express.json());

// ── Trust proxy headers (X-Forwarded-For) when behind nginx / load balancer ─
// Set to 1 if you have exactly one reverse proxy in front of this app.
// Without this, req.ip returns the proxy's IP instead of the real client IP.
app.set("trust proxy", 1);

// ── Global rate limit ────────────────────────────────────────────────────────
// Applies to every route: 200 req/min per IP.
// Individual routes below can add a tighter second layer.
app.use(
  rateLimiter({
    algorithm: "sliding",
    limit:     200,
    windowMs:  60_000,
    keyPrefix: "rl:global",
  })
);

// ── Routes ───────────────────────────────────────────────────────────────────
app.use("/api", apiRouter);

// 404 handler
app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Global error handler
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
});

export default app;
