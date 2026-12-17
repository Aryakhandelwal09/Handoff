require("dotenv").config();

async function testGemini() {
  const model = process.env.GEMINI_MODEL || "gemini-3.6-flash";
  console.log("GEMINI model:", model, "| key set:", !!process.env.GEMINI_API_KEY);
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": process.env.GEMINI_API_KEY || ""
      },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: "Say hi" }] }] })
    }
  );
  console.log("GEMINI status:", res.status);
  console.log((await res.text()).slice(0, 400));
}

async function testOpenRouter() {
  const model = process.env.OPENROUTER_MODEL || "meta-llama/llama-3.3-70b-instruct:free";
  console.log("\nOPENROUTER model:", model, "| key set:", !!process.env.OPENROUTER_API_KEY);
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY || ""}`
    },
    body: JSON.stringify({ model, messages: [{ role: "user", content: "Say hi" }] })
  });
  console.log("OPENROUTER status:", res.status);
  console.log((await res.text()).slice(0, 400));
}

(async () => {
  await testGemini().catch(e => console.log("Gemini error:", e.message));
  await testOpenRouter().catch(e => console.log("OpenRouter error:", e.message));
})();