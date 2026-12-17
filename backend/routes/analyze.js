const express = require("express");
const { parseRepoUrl, getRepoMeta, fetchRepoFilesAndTree } = require("../services/github");
const { analyzeWithFallback } = require("../services/aiOrchestrator");
const { getStored, isPinned, saveToCache } = require("../services/cache");

const router = express.Router();

// How long a stored analysis is trusted before it is redone (days)
const MAX_AGE_DAYS = Number(process.env.CACHE_MAX_AGE_DAYS) || 14;

router.post("/analyze", async (req, res) => {
  const repoUrl = typeof req.body?.repoUrl === "string" ? req.body.repoUrl.trim() : "";
  const refresh = req.body?.refresh === true;

  if (!repoUrl || repoUrl.length > 300) {
    return res.status(400).json({ error: "Please provide a valid repo URL." });
  }

  try {
    // 1. Database first: parsing the URL needs no network call
    const { owner, repo } = parseRepoUrl(repoUrl);
    const repoKey = `${owner}/${repo}`;

    // Pinned demo repos always come from the database, even when refresh is requested
    if (!refresh || isPinned(repoKey)) {
      const stored = getStored(repoKey, MAX_AGE_DAYS);
      if (stored) {
        console.log(`Served from database: ${repoKey}`);
        return res.json({ repoName: repoKey, ...stored, degraded: false, fromCache: true });
      }
    }

    // 2. Not stored (or expired): fetch the repo and run the AI
    const { branch, sha, repoName } = await getRepoMeta(repoUrl);
    const { tree, files } = await fetchRepoFilesAndTree(owner, repo, branch);

    if (files.length === 0) {
      return res.status(422).json({
        error: "Couldn't read any files from that repo — is it public and non-empty?"
      });
    }

    const analysis = await analyzeWithFallback(repoName, tree, files);

    // 3. Save only real AI results, never the README fallback
    if (!analysis.degraded) {
      saveToCache(repoName, sha, analysis);
    }

    return res.json({ repoName, ...analysis, fromCache: false });
  } catch (err) {
    console.error("Analyze error:", err);

    const message = err.message || "";
    if (message.includes("Only github.com") || message.includes("Could not parse")) {
      return res.status(400).json({ error: message });
    }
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