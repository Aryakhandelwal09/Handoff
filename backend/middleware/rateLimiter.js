/**
 * Very simple in-memory rate limiter: N requests per IP per window.
 * Good enough for a solo/portfolio deployment. Resets if the server restarts —
 * fine for this scale, would need a shared store (e.g. Redis) for multi-instance deployments.
 *
 * Relies on app.set("trust proxy", 1) in server.js so req.ip is the real client IP.
 */
function createRateLimiter({ windowMs = 60 * 60 * 1000, max = 5 } = {}) {
  const hits = new Map(); // ip -> array of timestamps

  // Periodically remove stale entries so the Map doesn't grow forever
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [ip, timestamps] of hits) {
      const fresh = timestamps.filter((t) => now - t < windowMs);
      if (fresh.length === 0) hits.delete(ip);
      else hits.set(ip, fresh);
    }
  }, 10 * 60 * 1000);
  cleanup.unref(); // don't keep the process alive just for this timer

  return function rateLimiter(req, res, next) {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();

    const timestamps = (hits.get(ip) || []).filter((t) => now - t < windowMs);
    if (timestamps.length >= max) {
      const retryAfterMs = windowMs - (now - timestamps[0]);
      res.set("Retry-After", String(Math.ceil(retryAfterMs / 1000)));
      return res.status(429).json({
        error: `Too many requests — please try again in about ${Math.ceil(retryAfterMs / 60000)} minute(s).`,
      });
    }

    timestamps.push(now);
    hits.set(ip, timestamps);
    next();
  };
}

module.exports = { createRateLimiter };