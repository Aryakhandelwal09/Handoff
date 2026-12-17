const { selectCandidateFiles, truncateFiles } = require("./fileSelector");

const GITHUB_API = "https://api.github.com";
const REQUEST_TIMEOUT_MS = 15000;
const NAME_PATTERN = /^[A-Za-z0-9._-]+$/;

function parseRepoUrl(url) {
  let cleaned = String(url).trim();

  // Only reject when the first segment is a real host (contains a dot) other than github.com
  const hostMatch = cleaned.match(/^(?:https?:\/\/)?(?:www\.)?([^/]+\.[^/]+)\//i);
  if (hostMatch && hostMatch[1].toLowerCase() !== "github.com") {
    throw new Error("Only github.com repo links are supported.");
  }

  cleaned = cleaned
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/^github\.com\//i, "")
    .split(/[?#]/)[0]
    .replace(/\/+$/, "");

  const parts = cleaned.split("/");
  if (parts.length < 2) throw new Error("Could not parse a repo owner/name from that URL.");

  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");

  if (!NAME_PATTERN.test(owner) || !NAME_PATTERN.test(repo)) {
    throw new Error("Could not parse a repo owner/name from that URL.");
  }

  return { owner, repo };
}

function authHeaders() {
  const headers = {
    "Accept": "application/vnd.github+json",
    "User-Agent": "handoff-app"
  };
  if (process.env.GITHUB_TOKEN) {
    headers["Authorization"] = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  return headers;
}

async function githubFetch(url) {
  try {
    return await fetch(url, {
      headers: authHeaders(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch (err) {
    throw new Error("Could not reach GitHub — please try again.");
  }
}

function checkRateLimit(res) {
  if (res.status === 429 || (res.status === 403 && res.headers.get("x-ratelimit-remaining") === "0")) {
    throw new Error("GitHub rate limit hit — try again in a bit.");
  }
}

async function fetchDefaultBranch(owner, repo) {
  const res = await githubFetch(`${GITHUB_API}/repos/${owner}/${repo}`);
  if (res.status === 404) throw new Error("Repo not found — check the URL is correct and the repo is public.");
  checkRateLimit(res);
  if (!res.ok) throw new Error(`GitHub API error (${res.status})`);
  const data = await res.json();
  return data.default_branch;
}

/**
 * Cheap, separate call used to record which commit was analyzed — fetching
 * just the branch's latest commit SHA is much lighter than pulling the
 * full file tree.
 */
async function getLatestCommitSha(owner, repo, branch) {
  const res = await githubFetch(
    `${GITHUB_API}/repos/${owner}/${repo}/branches/${encodeURIComponent(branch)}`
  );
  checkRateLimit(res);
  if (!res.ok) throw new Error(`Could not fetch latest commit (${res.status})`);
  const data = await res.json();
  return data.commit.sha;
}

/**
 * Combines parsing + branch + SHA lookup, without touching the file tree.
 */
async function getRepoMeta(repoUrl) {
  const { owner, repo } = parseRepoUrl(repoUrl);
  const branch = await fetchDefaultBranch(owner, repo);
  const sha = await getLatestCommitSha(owner, repo, branch);
  return { owner, repo, branch, sha, repoName: `${owner}/${repo}` };
}

async function fetchFileTree(owner, repo, branch) {
  const res = await githubFetch(
    `${GITHUB_API}/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`
  );
  checkRateLimit(res);
  if (!res.ok) throw new Error(`Could not fetch file tree (${res.status})`);
  const data = await res.json();
  return data.tree
    .filter(item => item.type === "blob")
    .map(item => item.path);
}

async function fetchFileContent(owner, repo, path, branch) {
  // Encode each path segment separately so the "/" separators stay intact
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  try {
    const res = await githubFetch(
      `${GITHUB_API}/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (data.encoding !== "base64" || !data.content) return null;
    return Buffer.from(data.content, "base64").toString("utf-8");
  } catch (err) {
    // One unreadable file shouldn't fail the whole analysis
    return null;
  }
}

/**
 * The expensive part: full file tree + selected file contents.
 * Takes an already-known branch (from getRepoMeta) so we don't fetch it twice.
 * Kept small (12 files, 20,000 characters) so free AI models answer faster.
 */
async function fetchRepoFilesAndTree(owner, repo, branch) {
  const tree = await fetchFileTree(owner, repo, branch);

  const candidatePaths = selectCandidateFiles(tree, 12);

  // Fetched in parallel — much faster than one-by-one, order is preserved
  const contents = await Promise.all(
    candidatePaths.map(path => fetchFileContent(owner, repo, path, branch))
  );

  const fetched = candidatePaths
    .map((path, i) => ({ path, content: contents[i] }))
    .filter(f => f.content !== null);

  const files = truncateFiles(fetched, 300, 20000);

  return { tree, files };
}

module.exports = { parseRepoUrl, getRepoMeta, fetchRepoFilesAndTree };