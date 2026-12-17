require("dotenv").config();
const express = require("express");
const cors = require("cors");

const analyzeRoute = require("./routes/analyze");
const summaryRoute = require("./routes/summary");
const explainRoute = require("./routes/explain");

const { createRateLimiter } = require("./middleware/rateLimiter");

const app = express();
const PORT = process.env.PORT || 3001;

// Needed on Render so the rate limiter sees the real user IP
app.set("trust proxy", 1);

// Allow only your frontend (set FRONTEND_URL on Render)
const allowedOrigins = [
  process.env.FRONTEND_URL,
  "http://localhost:5173",
  "http://localhost:3000",
].filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      // allow requests with no origin (curl, health checks) and listed origins
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      return callback(new Error("Not allowed by CORS"));
    },
  })
);

app.use(express.json({ limit: "1mb" }));

// Health check first, so pingers don't touch the rate limiters
app.get("/health", (req, res) => res.json({ status: "ok" }));

// 20 explanations per IP per hour — protects your AI API quota
app.use("/api/explain", createRateLimiter({ windowMs: 60 * 60 * 1000, max: 20 }), explainRoute);

// 10 analyses per IP per hour (the main AI cost)
app.use("/api/analyze", createRateLimiter({ windowMs: 60 * 60 * 1000, max: 10 }));
app.use("/api", analyzeRoute);

// 30 summary rewrites per IP per hour (small, cheap requests)
app.use("/api/summary", createRateLimiter({ windowMs: 60 * 60 * 1000, max: 30 }));
app.use("/api", summaryRoute);

app.listen(PORT, () => {
  console.log(`Handoff backend running on port ${PORT}`);
});