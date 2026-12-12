import { useState } from "react";

import type { AccountSummary } from "../shared/overview.ts";
import type { Locale } from "../shared/preferences.ts";
import type { RuntimeObservation } from "../shared/runtimes.ts";
import { getElectrobunClient } from "./lib/electrobun.ts";

const copy = {
  en: {
    refresh: "Refresh runtimes",
    idle: "Not checked yet",
    partial: "Partial results only",
    runtime: "Runtime",
    accelerator: "Accelerator: ",
    variant: "Type: ",
    shape: "Shape: ",
    standard: "Standard",
    highRam: "High RAM",
    unknown: "Unknown",
    observed: "Observed duration: ",
    loading: "Reading runtimes…",
    unauthorized: "Read-only authorization required. Check Accounts.",
    failed: "Could not read runtimes. Try again.",
    empty: "No active runtimes",
    observedAt: "Last successful observation:",
  },
  "zh-CN": {
    refresh: "刷新运行时",
    idle: "尚未查询",
    partial: "仅显示部分结果",
    runtime: "运行时",
    accelerator: "加速器：",
    variant: "类型：",
    shape: "规格：",
    standard: "标准",
    highRam: "高内存",
    unknown: "未知",
    observed: "已观测时长：",
    loading: "正在读取运行时…",
    unauthorized: "需要只读授权，请前往账号页查看。",
    failed: "无法读取运行时，请重试。",
    empty: "没有活跃运行时",
    observedAt: "上次成功观测：",
  },
};

function duration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((value) => String(value).padStart(2, "0"))
    .join(":");
}

type Result = Extract<RuntimeObservation, { observedAt: string }>;

export function Runtimes({ account, locale }: { account: AccountSummary; locale: Locale }) {
  const text = copy[locale];
  const [result, setResult] = useState<Result | "idle" | "loading" | "failed" | "unauthorized">(
    "idle",
  );
  const [lastSuccess, setLastSuccess] = useState<string>();

  async function refresh() {
    setResult("loading");
    try {
      const client = await getElectrobunClient();
      const response = await client?.request.refreshRuntimes(account.id, {
        maxRequestTime: 10_000,
      });
      if (response?.state === "unauthorized") {
        setResult("unauthorized");
      } else if (response && "runtimes" in response && response.accountId === account.id) {
        setResult(response);
        if (response.state === "complete" || response.runtimes.length) {
          setLastSuccess(response.observedAt);
        }
      } else {
        setResult("failed");
      }
    } catch {
      setResult("failed");
    }
  }
  if (account.authorization !== "connected" || result === "unauthorized") {
    return (
      <p role="status" className="text-muted mt-3 text-sm">
        {text.unauthorized}
      </p>
    );
  }
  return (
    <div className="mt-3 space-y-3 text-sm">
      <button
        type="button"
        disabled={result === "loading"}
        onClick={refresh}
        className="bg-action hover:bg-accent-hover cursor-pointer rounded-lg px-3 py-2 font-medium text-white disabled:opacity-60"
      >
        {text.refresh}
      </button>
      <div role="status" className="space-y-2">
        {typeof result === "string" ? (
          text[result]
        ) : (
          <>
            {result.state === "partial" && <p>{text.partial}</p>}
            {result.runtimes.map((runtime) => (
              <div key={runtime.id} className="border-line border-t pt-3">
                <h3 className="font-semibold">
                  {text.runtime} {runtime.id.slice(0, 8)}
                </h3>
                <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
                  <p>
                    {text.accelerator}
                    {runtime.accelerator ?? text.unknown}
                  </p>
                  <p>
                    {text.variant}
                    {runtime.variant ?? text.unknown}
                  </p>
                  <p>
                    {text.shape}
                    {runtime.shape === "STANDARD"
                      ? text.standard
                      : runtime.shape === "HIGH_RAM"
                        ? text.highRam
                        : text.unknown}
                  </p>
                  <p className="tabular-nums">
                    {text.observed}
                    {duration(runtime.observedMs)}
                  </p>
                </div>
              </div>
            ))}
            {result.state === "complete" && !result.runtimes.length && <p>{text.empty}</p>}
          </>
        )}
        {lastSuccess && (
          <p className="text-muted">
            {text.observedAt}{" "}
            <time dateTime={lastSuccess}>{lastSuccess.slice(0, 19).replace("T", " ")} UTC</time>
          </p>
        )}
      </div>
    </div>
  );
}
