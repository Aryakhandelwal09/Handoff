const { SYSTEM_PROMPT, buildUserMessage } = require("./geminiClient");

// Free models change often. Override with OPENROUTER_MODELS (comma-separated) in the environment.
const DEFAULT_MODELS = [
  "google/gemma-4-26b-a4b-it:free",
  "nvidia/nemotron-3.5-lightning:free",
  "google/gemma-4-31b-it:free",
  "z-ai/glm-5.3:free"
];
const REQUEST_TIMEOUT_MS = Number(process.env.OPENROUTER_TIMEOUT_MS) || 40000; // per model attempt
const TOTAL_BUDGET_MS = Number(process.env.OPENROUTER_BUDGET_MS) || 110000;    // all models together
const sleep = ms => new Promise(r => setTimeout(r, ms));

function getModels() {
  const raw = process.env.OPENROUTER_MODELS || process.env.OPENROUTER_MODEL || "";
  const list = raw.split(",").map(s => s.trim()).filter(Boolean);
  return list.length ? list : DEFAULT_MODELS;
}

/** Pulls the JSON object out of the reply, even with reasoning text, code fences or trailing commas. */
function extractJSON(text) {
  const cleaned = text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?/gi, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("No JSON found in the model response.");
  const candidate = cleaned.slice(start, end + 1).replace(/,\s*([}\]])/g, "$1");
  return JSON.parse(candidate);
}

/**
 * Sends one prompt, trying each free model in order until one answers.
 * A 429 (temporary rate limit) is retried once on the same model.
 * If `parse` is given, the reply must also parse, otherwise the next model is tried.
 * The whole prompt goes in a single user message because some free models reject system messages.
 */
async function callOpenRouter(prompt, { maxTokens = 1500, temperature = 0.3, parse = null } = {}) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error("Server is missing OPENROUTER_API_KEY — set it in the environment.");
  }

  const startedAt = Date.now();
  let lastError = "no model tried";

  for (const model of getModels()) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const remaining = TOTAL_BUDGET_MS - (Date.now() - startedAt);
      if (remaining < 10000) {
        throw new Error(`Time budget used up. Last: ${lastError}`);
      }

      try {
        const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`
          },
          body: JSON.stringify({
            model,
            temperature,
            max_tokens: maxTokens,
            messages: [{ role: "user", content: prompt }]
          }),
          signal: AbortSignal.timeout(Math.min(REQUEST_TIMEOUT_MS, remaining))
        });

        if (!response.ok) {
          const errText = await response.text();
          lastError = `${model} → ${response.status}: ${errText.slice(0, 200)}`;
          console.error("OpenRouter model failed:", lastError);
          if (response.status === 429 && attempt === 1) {
            await sleep(4000); // temporary rate limit: retry the same model once
            continue;
          }
          break; // next model
        }

        const data = await response.json();
        const choice = data.choices?.[0];
        const text = (typeof choice?.message?.content === "string" ? choice.message.content : "").trim();
        if (!text) {
          lastError = `${model} → empty content (finish: ${choice?.finish_reason})`;
          console.error("OpenRouter model failed:", lastError);
          break;
        }

        if (!parse) return text;

        try {
          return parse(text);
        } catch (err) {
          lastError = `${model} → unusable reply (${err.message}; finish: ${choice?.finish_reason})`;
          console.error("OpenRouter model failed:", lastError);
          console.error("  reply start:", JSON.stringify(text.slice(0, 200)));
          console.error("  reply end:", JSON.stringify(text.slice(-200)));
          break;
        }
      } catch (err) {
        lastError = `${model} → ${err.message}`;
        console.error("OpenRouter model failed:", lastError);
        break;
      }
    }
  }

  throw new Error(`All OpenRouter models failed. Last: ${lastError}`);
}

/** Cleans model output so a malformed reply can't crash the graph in the frontend. */
function sanitizeAnalysis(a) {
  const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
  const arr = v => (Array.isArray(v) ? v : []);
  const CATEGORIES = ["entry", "core", "data", "config"];
  const ROLES = ["fullstack", "frontend", "backend", "pm"];

  const nodes = arr(a.nodes).slice(0, 15).map((n, i) => {
    const roles = arr(n?.role).filter(r => ROLES.includes(r));
    const step = n?.readingOrderStep;
    return {
      id: str(n?.id, 60) || `node-${i}`,
      name: str(n?.name, 100),
      path: str(n?.path, 300),
      category: CATEGORIES.includes(n?.category) ? n.category : "core",
      role: roles.length ? roles : ROLES,
      readingOrderStep: Number.isInteger(step) && step >= 1 && step <= 8 ? step : null,
      connections: arr(n?.connections).filter(c => typeof c === "string"),
      explanation: str(n?.explanation, 800),
      flags: arr(n?.flags).filter(f => typeof f === "string").map(f => f.slice(0, 120))
    };
  }).filter(n => n.name && n.path);

  // Keep only links that point to a real node
  const ids = new Set(nodes.map(n => n.id));
  nodes.forEach(n => {
    n.connections = n.connections.filter(c => ids.has(c) && c !== n.id);
  });

  const checklist = arr(a.checklist).slice(0, 6).map(c => {
    const item = { text: str(c?.text, 300) };
    const warning = str(c?.warning, 200);
    if (warning) item.warning = warning;
    return item;
  }).filter(c => c.text);

  return { summary: str(a.summary, 1500), nodes, checklist };
}

/** Full repo analysis. A reply only counts if it has a summary and at least one usable node. */
async function analyzeWithOpenRouter(repoName, tree, files) {
  const prompt = `${SYSTEM_PROMPT}

Keep it compact: at most 10 nodes, and each explanation 1-2 sentences.

${buildUserMessage(repoName, tree, files)}`;

  return callOpenRouter(prompt, {
    maxTokens: 3500,
    temperature: 0.3,
    parse: text => {
      const clean = sanitizeAnalysis(extractJSON(text));
      if (!clean.summary || clean.nodes.length === 0) {
        throw new Error("JSON has no summary or no usable nodes");
      }
      return clean;
    }
  });
}

/** Used by the error explainer. */
async function askOpenRouterJSON(prompt) {
  return callOpenRouter(prompt, {
    maxTokens: 2000,
    temperature: 0.2,
    parse: extractJSON
  });
}

/** Rewrites the summary at a different length / technical level. */
async function personalizeSummary(repoName, baseSummary, nodes, length, technicalLevel) {
  const nodesContext = nodes
    .map(n => `- ${String(n?.name ?? "").slice(0, 100)}: ${String(n?.explanation ?? "").slice(0, 500)}`)
    .join("\n");

  const lengthInstruction = length === "detailed"
    ? "Write a full paragraph (4-6 sentences)."
    : "Write 1-2 sentences only — the gist, nothing more.";
  const levelInstruction = technicalLevel === "technical"
    ? "Use precise technical terminology (frameworks, patterns, architecture terms) — assume the reader is an experienced developer."
    : "Use plain, jargon-free English — assume the reader is new to this kind of project.";

  const prompt = `Repository: ${repoName}

Existing summary: ${baseSummary}

Key files and what they do:
${nodesContext}

Rewrite the summary above to match these requirements:
${lengthInstruction}
${levelInstruction}

Respond with ONLY the rewritten summary text — no preamble, no quotes, no JSON, just the plain text.`;

  const text = await callOpenRouter(prompt, { maxTokens: 800, temperature: 0.4 });
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

module.exports = { analyzeWithOpenRouter, askOpenRouterJSON, personalizeSummary };