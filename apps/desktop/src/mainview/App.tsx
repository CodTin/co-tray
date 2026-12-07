import { createAppSummary, formatCounterLabel } from "@co-tray/utils";
import { useState } from "react";

import type { DesktopRuntimeInfo } from "../shared/rpc.ts";
import { fetchDesktopRuntimeInfo } from "./lib/electrobun.ts";

const summary = createAppSummary("desktop");

export function App() {
  const [count, setCount] = useState(0);
  const [runtimeInfo, setRuntimeInfo] = useState<DesktopRuntimeInfo | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleLoadRuntimeInfo = async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const info = await fetchDesktopRuntimeInfo();
      setRuntimeInfo(info);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <main className="page">
      <section className="card">
        <span className="badge">{summary.target}</span>
        <h1>{summary.headline}</h1>
        <p className="subtitle">
          Built with Electrobun 2, Bun, React 19, Vite+, TypeScript, and Oxlint + Oxfmt.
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
          <button
            className="secondary-button"
            disabled={isLoading}
            onClick={handleLoadRuntimeInfo}
            type="button"
          >
            {isLoading ? "Checking host..." : "Query Bun Runtime"}
          </button>
          <span className="counter-label">{formatCounterLabel(count)}</span>
        </div>

        {errorMessage !== null && <p className="error-box">{errorMessage}</p>}

        {runtimeInfo !== null && (
          <dl className="runtime-grid">
            <div>
              <dt>App</dt>
              <dd>{runtimeInfo.appName}</dd>
            </div>
            <div>
              <dt>Runtime</dt>
              <dd>{runtimeInfo.runtime}</dd>
            </div>
            <div>
              <dt>Platform</dt>
              <dd>
                {runtimeInfo.platform} ({runtimeInfo.arch})
              </dd>
            </div>
          </dl>
        )}
      </section>
    </main>
  );
}
