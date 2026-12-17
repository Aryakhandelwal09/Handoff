const Database = require("better-sqlite3");
const fs = require("fs");
const path = require("path");

const db = new Database(path.join(__dirname, "..", "cache.sqlite"), { readonly: true });
const outDir = path.join(__dirname, "..", "demo");
fs.mkdirSync(outDir, { recursive: true });

// Optional filter: node scripts/export-demo.js folio handoff
const only = process.argv.slice(2).map(a => a.toLowerCase());

for (const row of db.prepare("SELECT repo_name, analysis_json FROM analysis_cache").all()) {
  const name = row.repo_name.toLowerCase();
  if (only.length && !only.some(o => name.includes(o))) continue;

  const data = JSON.parse(row.analysis_json);
  if (!data.summary || !Array.isArray(data.nodes) || data.nodes.length === 0) {
    console.log("Skipped (no usable analysis):", row.repo_name);
    continue;
  }

  const file = path.join(outDir, name.replace("/", "__") + ".json");
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  console.log("Saved", file);
}
