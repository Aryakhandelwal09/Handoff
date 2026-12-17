const { analyzeWithOpenRouter } = require("./openRouterClient");

/**
 * Tries OpenRouter (which itself tries several free models). If that fails,
 * degrades to a minimal result built from the README, so the user still sees something.
 */
async function analyzeWithFallback(repoName, tree, files) {
  try {
    const result = await analyzeWithOpenRouter(repoName, tree, files);
    return { ...result, degraded: false, provider: "OpenRouter" };
  } catch (err) {
    // Details stay in the server logs, never in the client response
    console.error("OpenRouter analysis failed:", err.message);
  }

  const readmeFile = files.find(f => /(^|\/)readme(\.[a-z]+)?$/i.test(f.path));
  if (!readmeFile) {
    throw new Error("The AI analysis failed and no README was found to fall back to.");
  }

  return {
    summary: readmeFile.content.slice(0, 600).trim(),
    nodes: [],
    checklist: [],
    degraded: true,
    provider: "readme-fallback",
    degradedReason: "AI analysis is unavailable right now. Showing the repo's README instead."
  };
}

module.exports = { analyzeWithFallback };