import { Badge, Button, SurfaceCard } from "@co-tray/ui";
import { createAppSummary, formatCounterLabel } from "@co-tray/utils";
import { useState } from "react";

const summary = createAppSummary("web");

export function App() {
  const [count, setCount] = useState(0);

  return (
    <main className="grid min-h-screen place-items-center p-6">
      <SurfaceCard className="max-w-[560px]">
        <Badge tone="blue">{summary.target}</Badge>
        <h1 className="mt-3.5 mb-2 text-[28px] leading-tight font-bold text-slate-50">
          {summary.headline}
        </h1>
        <p className="mb-6 text-[#a9b8dc]">
          Built with Vite+, React 19, Tailwind CSS v4, TypeScript, Oxlint + Oxfmt, and orchestrated
          by Turborepo.
        </p>

        <div className="flex flex-wrap items-center gap-4">
          <Button
            onClick={() => {
              setCount((current) => current + 1);
            }}
            variant="primary"
          >
            Increment counter
          </Button>
          <span className="text-sm text-[#cbd5f5]">{formatCounterLabel(count)}</span>
        </div>
      </SurfaceCard>
    </main>
  );
}
