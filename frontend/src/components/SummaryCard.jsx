import { useRef, useState } from "react";
import "./SummaryCard.css";

const API_BASE = import.meta.env.VITE_API_BASE || "http://localhost:3001";

// The server tries free models for up to ~110s, so wait a little longer than that
const REQUEST_TIMEOUT_MS = 130000;

export default function SummaryCard({ repoName, baseSummary, nodes }) {
  const [length, setLength] = useState("brief");
  const [technicalLevel, setTechnicalLevel] = useState("simple");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const [cache, setCache] = useState({ "brief|simple": baseSummary });
  // The variant the user picked last, so a slow older request can't overwrite the screen state
  const latestKey = useRef("brief|simple");

  const cacheKey = `${length}|${technicalLevel}`;
  const displayedSummary = cache[cacheKey] || baseSummary;

  async function fetchVariant(newLength, newTechnicalLevel) {
    const key = `${newLength}|${newTechnicalLevel}`;
    latestKey.current = key;

    // Already fetched: show it, clear any old error, no AI call
    if (cache[key]) {
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/summary`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          repoName,
          baseSummary,
          nodes: nodes.map(n => ({ name: n.name, explanation: n.explanation })),
          length: newLength,
          technicalLevel: newTechnicalLevel
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });

      // The server may answer with non-JSON (e.g. a proxy error page while it wakes up)
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (!res.ok || !data?.summary) {
        throw new Error(data?.error || "Could not rewrite the summary. Please try again.");
      }
      setCache(prev => ({ ...prev, [key]: data.summary }));
    } catch (err) {
      if (latestKey.current === key) {
        setError(
          err?.name === "TimeoutError" || err?.name === "AbortError"
            ? "This is taking too long — the free AI may be busy."
            : err.message
        );
      }
    } finally {
      if (latestKey.current === key) setLoading(false);
    }
  }

  function handleLengthChange(val) {
    setLength(val);
    fetchVariant(val, technicalLevel);
  }
  function handleLevelChange(val) {
    setTechnicalLevel(val);
    fetchVariant(length, val);
  }

  return (
    <div className="summary-card">
      <div className="summary-text">
        {loading ? <span className="summary-loading">Rewriting summary…</span> : displayedSummary}
      </div>
      {error && !loading && (
        <div className="summary-error">
          {error} Showing the original summary instead.
        </div>
      )}
      <div className="summary-controls">
        <div className="toggle-group">
          <button className={length === "brief" ? "active" : ""} onClick={() => handleLengthChange("brief")}>Brief</button>
          <button className={length === "detailed" ? "active" : ""} onClick={() => handleLengthChange("detailed")}>Detailed</button>
        </div>
        <div className="toggle-group">
          <button className={technicalLevel === "simple" ? "active" : ""} onClick={() => handleLevelChange("simple")}>Simple</button>
          <button className={technicalLevel === "technical" ? "active" : ""} onClick={() => handleLevelChange("technical")}>Technical</button>
        </div>
      </div>
    </div>
  );
}