import { useState } from "react";
import LandingScreen from "./screens/LandingScreen";
import LoadingScreen from "./screens/LoadingScreen";
import ResultsScreen from "./screens/ResultsScreen";

const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:3001";

// A new analysis can take up to ~2 minutes on the free tier (server wake-up + free AI models)
const REQUEST_TIMEOUT_MS = 170000;

export default function App() {
  const [screen, setScreen] = useState("landing"); // landing | loading | results
  const [repoUrl, setRepoUrl] = useState("");
  const [analysis, setAnalysis] = useState(null);
  const [error, setError] = useState(null);

  async function handleAnalyze(url) {
    setRepoUrl(url);
    setError(null);
    setScreen("loading");

    try {
      const res = await fetch(`${API_BASE}/api/analyze`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoUrl: url }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });

      // The server may answer with non-JSON (e.g. a proxy error page while it wakes up)
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (!res.ok || !data) {
        if (res.status === 429) {
          setError(data?.error || "Too many requests — please try again in a few minutes.");
        } else {
          setError(data?.error || "Something went wrong analyzing that repo. Please try again.");
        }
        setScreen("landing");
        return;
      }

      setAnalysis(data);
      setScreen("results");
    } catch (err) {
      if (err?.name === "TimeoutError" || err?.name === "AbortError") {
        setError("This is taking too long — the free server or AI may be busy. Please try again in a minute, or try an instant demo.");
      } else {
        setError("Couldn't reach the server. It may be waking up — please try again in a minute.");
      }
      setScreen("landing");
    }
  }

  function handleReset() {
    setScreen("landing");
    setAnalysis(null);
    setError(null);
  }

  if (screen === "loading") {
    return <LoadingScreen repoUrl={repoUrl} />;
  }

  if (screen === "results" && analysis) {
    return <ResultsScreen analysis={analysis} onNewRepo={handleReset} />;
  }

  return (
    <LandingScreen
      onAnalyze={handleAnalyze}
      error={error}
      onDismissError={() => setError(null)}
    />
  );
}