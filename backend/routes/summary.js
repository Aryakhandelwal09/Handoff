const express = require("express");
const { personalizeSummary } = require("../services/openRouterClient");

const router = express.Router();

const MAX_NODES = 60;
const MAX_TEXT_LENGTH = 5000;

router.post("/summary", async (req, res) => {
  const { repoName, baseSummary, nodes, length, technicalLevel } = req.body || {};

  if (
    typeof repoName !== "string" ||
    typeof baseSummary !== "string" ||
    !repoName ||
    !baseSummary ||
    !Array.isArray(nodes)
  ) {
    return res.status(400).json({ error: "Missing repoName, baseSummary, or nodes." });
  }
  if (repoName.length > 200 || baseSummary.length > MAX_TEXT_LENGTH || nodes.length > MAX_NODES) {
    return res.status(413).json({ error: "Request is too large." });
  }
  if (!["brief", "detailed"].includes(length)) {
    return res.status(400).json({ error: "length must be 'brief' or 'detailed'." });
  }
  if (!["simple", "technical"].includes(technicalLevel)) {
    return res.status(400).json({ error: "technicalLevel must be 'simple' or 'technical'." });
  }

  try {
    const summary = await personalizeSummary(repoName, baseSummary, nodes, length, technicalLevel);
    return res.json({ summary });
  } catch (err) {
    console.error("Summary error:", err);
    // Don't leak internal error details to the client
    return res.status(500).json({ error: "Could not personalize summary. Please try again." });
  }
});

module.exports = router;