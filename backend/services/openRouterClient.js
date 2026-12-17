const { SYSTEM_PROMPT, buildUserMessage } = require("./geminiClient");

// Free models change often. Override with OPENROUTER_MODELS (comma-separated) in the environment.
const DEFAULT_MODELS = [
  "google/gemma-4-31b-it:free",
  "z-ai/glm-5.3:free",
  "nvidia/nemotron-3-ultra-550b-a55b:free"
];
const REQUEST_TIMEOUT_MS = 90000;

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
 * If `parse` is given, the reply must also parse and pass it, otherwise the next model is tried.
 * The whole prompt goes in a single user message because some free models reject system messages.
 */
async function callOpenRouter(prompt, { maxTokens = 1500, temperature = 0.3, parse = null } = {}) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error("Server is missing OPENROUTER_API_KEY — set it in the environment.");
  }

  let lastError = "no model tried";
  for (const model of getModels()) {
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
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });

      if (!response.ok) {
        const errText = await response.text();
        lastError = `${model} → ${response.status}: ${errText.slice(0, 200)}`;
        console.error("OpenRouter model failed:", lastError);
        continue;
      }

      const data = await response.json();
      const choice = data.choices?.[0];
      const text = (typeof choice?.message?.content === "string" ? choice.message.content : "").trim();
      if (!text) {
        lastError = `${model} → empty content (finish: ${choice?.finish_reason})`;
        console.error("OpenRouter model failed:", lastError);
        continue;
      }

      if (!parse) return text;

      try {
        return parse(text);
      } catch (err) {
        lastError = `${model} → unusable reply (${err.message}; finish: ${choice?.finish_reason})`;
        console.error("OpenRouter model failed:", lastError);
        console.error("  reply start:", JSON.stringify(text.slice(0, 200)));
        console.error("  reply end:", JSON.stringify(text.slice(-200)));
      }
    } catch (err) {
      lastError = `${model} → ${err.message}`;
      console.error("OpenRouter model failed:", lastError);
    }
  }

  throw new Error(`All OpenRouter models failed. Last: ${lastError}`);
}

/** Full repo analysis. A reply only counts if it has a summary and a nodes array. */
async function analyzeWithOpenRouter(repoName, tree, files) {
  const prompt = `${SYSTEM_PROMPT}\n\n${buildUserMessage(repoName, tree, files)}`;
  return callOpenRouter(prompt, {
    maxTokens: 6000,
    temperature: 0.3,
    parse: text => {
      const obj = extractJSON(text);
      if (typeof obj.summary !== "string" || !Array.isArray(obj.nodes)) {
        throw new Error("JSON is missing summary or nodes");
      }
      if (!Array.isArray(obj.checklist)) obj.checklist = [];
      return obj;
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