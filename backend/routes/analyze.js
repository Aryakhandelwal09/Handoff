const express = require("express");
const { getRepoMeta, fetchRepoFilesAndTree } = require("../services/github");
const { analyzeWithFallback } = require("../services/aiOrchestrator");
const { getCached, saveToCache } = require("../services/cache");

const router = express.Router();

router.post("/analyze", async (req, res) => {
  const repoUrl = typeof req.body?.repoUrl === "string" ? req.body.repoUrl.trim() : "";

  if (!repoUrl || repoUrl.length > 300) {
    return res.status(400).json({ error: "Please provide a valid repo URL." });
  }

  try {
    const { owner, repo, branch, sha, repoName } = await getRepoMeta(repoUrl);

    const cached = getCached(repoName, sha);
    if (cached) {
      return res.json({ repoName, ...cached, fromCache: true });
    }

    const { tree, files } = await fetchRepoFilesAndTree(owner, repo, branch);

    if (files.length === 0) {
      return res.status(422).json({
        error: "Couldn't read any files from that repo — is it public and non-empty?"
      });
    }

    const analysis = await analyzeWithFallback(repoName, tree, files);

    if (!analysis.degraded) {
      saveToCache(repoName, sha, analysis);
    }

    return res.json({ repoName, ...analysis, fromCache: false });
  } catch (err) {
    console.error("Analyze error:", err);

    const message = err.message || "";
    if (message.includes("not found")) {
      return res.status(404).json({ error: message });
    }
    if (message.includes("rate limit")) {
      return res.status(429).json({ error: message });
    }
    // Don't leak internal error details to the client
    return res.status(500).json({ error: "Something went wrong analyzing that repo. Please try again." });
  }
});

module.exports = router;