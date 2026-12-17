const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");

// On hosts with a persistent disk, point CACHE_DB_PATH at it (e.g. /data/cache.sqlite).
const DB_PATH = process.env.CACHE_DB_PATH || path.join(__dirname, "..", "cache.sqlite");
const DEMO_DIR = path.join(__dirname, "..", "demo");
const PINNED = "demo"; // commit_sha value that marks a permanent row

// Repo names are matched case-insensitively (FOLIO and folio are the same repo)
const key = name => String(name).trim().toLowerCase();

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

  stmts = {
    get: db.prepare("SELECT commit_sha, analysis_json, cached_at FROM analysis_cache WHERE repo_name = ?"),
    touch: db.prepare("UPDATE analysis_cache SET last_accessed = ? WHERE repo_name = ?"),
    // A normal save can never overwrite a pinned (demo) row
    save: db.prepare(`
      INSERT INTO analysis_cache (repo_name, commit_sha, analysis_json, cached_at, last_accessed)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(repo_name) DO UPDATE SET
        commit_sha = excluded.commit_sha,
        analysis_json = excluded.analysis_json,
        cached_at = excluded.cached_at,
        last_accessed = excluded.last_accessed
      WHERE analysis_cache.commit_sha != '${PINNED}'
    `),
    // The demo file always wins, so editing it takes effect on the next start
    seed: db.prepare(`
      INSERT OR REPLACE INTO analysis_cache (repo_name, commit_sha, analysis_json, cached_at, last_accessed)
      VALUES (?, '${PINNED}', ?, ?, ?)
    `),
    prune: db.prepare(`DELETE FROM analysis_cache WHERE last_accessed < ? AND commit_sha != '${PINNED}'`)
  };
} catch (err) {
  // The cache is an optimization — if SQLite can't start, the app still works without it
  console.error("Cache disabled — could not open SQLite database:", err.message);
  db = null;
}

/**
 * Database-first lookup. Returns the stored analysis if it exists and is
 * younger than maxAgeDays (0 = never expires). Pinned demo rows never expire.
 */
function getStored(repoName, maxAgeDays = 14) {
  if (!db) return null;
  try {
    const k = key(repoName);
    const row = stmts.get.get(k);
    if (!row) return null;

    const pinned = row.commit_sha === PINNED;
    if (!pinned && maxAgeDays > 0 && Date.now() - row.cached_at > maxAgeDays * 24 * 60 * 60 * 1000) {
      return null;
    }

    stmts.touch.run(Date.now(), k);
    return JSON.parse(row.analysis_json);
  } catch (err) {
    console.error("Cache read failed:", err.message);
    return null;
  }
}

/** True if the repo is a permanent demo entry. */
function isPinned(repoName) {
  if (!db) return false;
  try {
    const row = stmts.get.get(key(repoName));
    return !!row && row.commit_sha === PINNED;
  } catch (err) {
    return false;
  }
}

/**
 * Latest stored analysis regardless of age. Used by the error explainer,
 * which only reads what Handoff already analyzed.
 */
function getLatest(repoName) {
  return getStored(repoName, 0);
}

function saveToCache(repoName, currentSha, analysis) {
  if (!db) return;
  try {
    const now = Date.now();
    stmts.save.run(key(repoName), currentSha, JSON.stringify(analysis), now, now);
  } catch (err) {
    console.error("Cache write failed:", err.message);
  }
}

/**
 * Loads backend/demo/<owner>__<repo>.json files into the database as pinned
 * rows at every startup, so they survive Render wiping its disk.
 */
function seedFromDemo(dir = DEMO_DIR) {
  if (!db || !fs.existsSync(dir)) return;
  const now = Date.now();
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".json")) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8"));
      if (typeof data.summary !== "string" || !Array.isArray(data.nodes) || data.nodes.length === 0) {
        console.error("Demo skipped (unusable):", file);
        continue;
      }
      const repoName = key(file.slice(0, -5).replace("__", "/"));
      stmts.seed.run(repoName, JSON.stringify(data), now, now);
      console.log("Demo pinned:", repoName);
    } catch (err) {
      console.error("Demo seed failed for", file, err.message);
    }
  }
}

/** Housekeeping: removes unpinned rows nobody has looked up in 90+ days. */
function pruneOldEntries(maxAgeDays = 90) {
  if (!db) return;
  try {
    stmts.prune.run(Date.now() - maxAgeDays * 24 * 60 * 60 * 1000);
  } catch (err) {
    console.error("Cache prune failed:", err.message);
  }
}

seedFromDemo();
pruneOldEntries();

module.exports = { getStored, getLatest, isPinned, saveToCache, seedFromDemo, pruneOldEntries };