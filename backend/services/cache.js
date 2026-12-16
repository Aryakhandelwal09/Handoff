const Database = require("better-sqlite3");
const path = require("path");

// On hosts with a persistent disk, point CACHE_DB_PATH at it (e.g. /data/cache.sqlite).
// Otherwise it defaults to a file next to the backend code (resets on free-tier restarts).
const DB_PATH = process.env.CACHE_DB_PATH || path.join(__dirname, "..", "cache.sqlite");

let db = null;
let stmts = null;

try {
  db = new Database(DB_PATH);
  db.pragma("journal_mode = WAL");

  db.exec(`
    CREATE TABLE IF NOT EXISTS analysis_cache (
      repo_name TEXT PRIMARY KEY,
      commit_sha TEXT NOT NULL,
      analysis_json TEXT NOT NULL,
      cached_at INTEGER NOT NULL,
      last_accessed INTEGER NOT NULL
    )
  `);

  // Prepared once and reused
  stmts = {
    get: db.prepare("SELECT commit_sha, analysis_json FROM analysis_cache WHERE repo_name = ?"),
    getLatest: db.prepare("SELECT analysis_json FROM analysis_cache WHERE repo_name = ?"),
    touch: db.prepare("UPDATE analysis_cache SET last_accessed = ? WHERE repo_name = ?"),
    save: db.prepare(`
      INSERT INTO analysis_cache (repo_name, commit_sha, analysis_json, cached_at, last_accessed)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(repo_name) DO UPDATE SET
        commit_sha = excluded.commit_sha,
        analysis_json = excluded.analysis_json,
        cached_at = excluded.cached_at,
        last_accessed = excluded.last_accessed
    `),
    prune: db.prepare("DELETE FROM analysis_cache WHERE last_accessed < ?")
  };
} catch (err) {
  // The cache is an optimization — if SQLite can't start, the app still works without it
  console.error("Cache disabled — could not open SQLite database:", err.message);
  db = null;
}

/**
 * Returns the cached analysis for a repo ONLY if its stored commit SHA
 * matches the current one — not based on how much time has passed.
 */
function getCached(repoName, currentSha) {
  if (!db) return null;
  try {
    const row = stmts.get.get(repoName);
    if (!row || row.commit_sha !== currentSha) return null;

    stmts.touch.run(Date.now(), repoName);
    return JSON.parse(row.analysis_json);
  } catch (err) {
    console.error("Cache read failed:", err.message);
    return null;
  }
}

/**
 * Returns the most recent cached analysis for a repo WITHOUT a commit SHA check.
 * Used by the error explainer, which only reads what Handoff already analyzed.
 */
function getLatest(repoName) {
  if (!db) return null;
  try {
    const row = stmts.getLatest.get(repoName);
    if (!row) return null;

    stmts.touch.run(Date.now(), repoName);
    return JSON.parse(row.analysis_json);
  } catch (err) {
    console.error("Cache read failed:", err.message);
    return null;
  }
}

function saveToCache(repoName, currentSha, analysis) {
  if (!db) return;
  try {
    const now = Date.now();
    stmts.save.run(repoName, currentSha, JSON.stringify(analysis), now, now);
  } catch (err) {
    console.error("Cache write failed:", err.message);
  }
}

/**
 * Housekeeping only — not a correctness rule. Removes cache rows nobody
 * has looked up in 90+ days, purely to keep the database file from
 * growing forever. The SHA check above is what actually decides validity.
 */
function pruneOldEntries(maxAgeDays = 90) {
  if (!db) return;
  try {
    const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
    stmts.prune.run(cutoff);
  } catch (err) {
    console.error("Cache prune failed:", err.message);
  }
}

// Run housekeeping once at startup
pruneOldEntries();

module.exports = { getCached, getLatest, saveToCache, pruneOldEntries };