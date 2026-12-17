import { useEffect, useState } from "react";
import "./LoadingScreen.css";

const STEPS = ["Fetching repo structure", "Reading key files", "Generating explanations"];
// Roughly how long each stage tends to take — purely for pacing the UI,
// the real signal is just "the request is still in flight."
const STEP_DURATIONS = [3000, 5000, 12000];

// Seconds of waiting before each extra message appears
const WAKE_AFTER_S = 8;
const LONG_AFTER_S = 30;

export default function LoadingScreen({ repoUrl }) {
  const [activeStep, setActiveStep] = useState(0);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const timers = [];
    function advance(i) {
      if (cancelled || i >= STEPS.length - 1) return;
      const t = setTimeout(() => {
        if (!cancelled) {
          setActiveStep(i + 1);
          advance(i + 1);
        }
      }, STEP_DURATIONS[i]);
      timers.push(t);
    }
    advance(0);
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
  }, []);

  // Counts the seconds the request has been in flight
  useEffect(() => {
    const id = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <section className="loading-screen">
      <div className="loading-inner">
        <div className="loading-repo">
          Analyzing <strong>{repoUrl}</strong>
        </div>
        <div className="loading-steps">
          {STEPS.map((label, i) => (
            <div
              key={label}
              className={`loading-step ${i < activeStep ? "done" : i === activeStep ? "active" : "pending"}`}
            >
              <div className="step-indicator" />
              <div className="step-label">{label}</div>
            </div>
          ))}
        </div>

        <div className="loading-note">
          Saved repos load instantly. New repos are analyzed by a free AI model
          and can take up to a minute or two.
        </div>

        {elapsed >= WAKE_AFTER_S && elapsed < LONG_AFTER_S && (
          <div className="loading-wake">
            Waking up the server… the free host sleeps when idle, so the first
            request can be slow.
          </div>
        )}

        {elapsed >= LONG_AFTER_S && (
          <div className="loading-wake">
            Still working… free AI models can be busy. Please keep this tab
            open for another minute.
          </div>
        )}

        {/* Honest placeholder — we don't know real filenames until the
            request finishes, so these are skeleton shapes, not fake data. */}
        <div className="skeleton-row">
          {[0, 1, 2, 3, 4].map(i => (
            <div key={i} className="skeleton-pill" style={{ animationDelay: `${i * 0.15}s` }} />
          ))}
        </div>
      </div>
    </section>
  );
}