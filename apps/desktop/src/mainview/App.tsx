import { Badge, Button, SurfaceCard } from "@co-tray/ui";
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
    <main className="grid min-h-screen place-items-center p-6">
      <SurfaceCard className="max-w-[600px]">
        <Badge tone="emerald">{summary.target}</Badge>
        <h1 className="mt-3.5 mb-2 text-[28px] leading-tight font-bold text-slate-50">
          {summary.headline}
        </h1>
        <p className="mb-6 text-[#a9b8dc]">
          Built with Electrobun 2, Bun, React 19, Tailwind CSS v4, Vite+, TypeScript, and Oxlint +
          Oxfmt.
        </p>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            onClick={() => {
              setCount((current) => current + 1);
            }}
            variant="emerald"
          >
            Increment counter
          </Button>
          <Button disabled={isLoading} onClick={handleLoadRuntimeInfo} variant="secondary">
            {isLoading ? "Checking host..." : "Query Bun Runtime"}
          </Button>
          <span className="text-sm text-[#cbd5f5]">{formatCounterLabel(count)}</span>
        </div>

        {errorMessage !== null && (
          <p className="mt-4 rounded-[10px] border border-red-400/35 bg-red-500/15 px-3.5 py-3 text-[13px] text-red-200">
            {errorMessage}
          </p>
        )}

        {runtimeInfo !== null && (
          <dl className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-3 rounded-xl border border-[#1e2b4d] bg-surface-850 p-4">
            <div>
              <dt className="text-xs text-slate-400">App</dt>
              <dd className="mt-1 text-sm font-semibold text-slate-50">{runtimeInfo.appName}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">Runtime</dt>
              <dd className="mt-1 text-sm font-semibold text-slate-50">{runtimeInfo.runtime}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">Platform</dt>
              <dd className="mt-1 text-sm font-semibold text-slate-50">
                {runtimeInfo.platform} ({runtimeInfo.arch})
              </dd>
            </div>
          </dl>
        )}
      </SurfaceCard>
    </main>
  );
}
