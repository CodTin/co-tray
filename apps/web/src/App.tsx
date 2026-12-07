import { createAppSummary, formatCounterLabel } from "@co-tray/utils";
import { useState } from "react";

const summary = createAppSummary("web");

export function App() {
  const [count, setCount] = useState(0);

  return (
    <main className="page">
      <section className="card">
        <span className="badge">{summary.target}</span>
        <h1>{summary.headline}</h1>
        <p className="subtitle">
          Built with Vite+, React 19, TypeScript, Oxlint + Oxfmt, and orchestrated by Turborepo.
        </p>

        <div className="actions">
          <button
            className="primary-button"
            onClick={() => {
              setCount((current) => current + 1);
            }}
            type="button"
          >
            Increment counter
          </button>
          <span className="counter-label">{formatCounterLabel(count)}</span>
        </div>
      </section>
    </main>
  );
}
