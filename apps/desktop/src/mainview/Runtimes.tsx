import { useState } from "react";

import type { AccountSummary } from "../shared/overview.ts";
import type { Locale } from "../shared/preferences.ts";
import type { RuntimeObservation } from "../shared/runtimes.ts";
import { getElectrobunClient } from "./lib/electrobun.ts";
import { Timestamp } from "./Timestamp.tsx";

const copy = {
  en: {
    refresh: "Refresh runtimes",
    idle: "Not checked yet",
    partial: "Partial results only",
    pending: "End pending confirmation",
    lastSeen: "Last seen:",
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
    alertsPending: "Some alerts could not be saved. Open Alerts to retry before quitting.",
    observedAt: "Last successful observation:",
  },
  "zh-CN": {
    refresh: "刷新运行时",
    idle: "尚未查询",
    partial: "仅显示部分结果",
    pending: "结束待确认",
    lastSeen: "最后出现：",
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
    alertsPending: "部分告警未保存。请在退出前打开告警页重试。",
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

export type RuntimeViewState = {
  result?: Result;
  status?: "idle" | "loading" | "failed" | "unauthorized";
  lastSuccess?: string;
};

export function nextRuntimeViewState(
  previous: RuntimeViewState,
  accountId: string,
  response?: RuntimeObservation,
): RuntimeViewState {
  if (response?.state === "unauthorized") {
    return { ...previous, status: "unauthorized" };
  }
  if (response && "runtimes" in response && response.accountId === accountId) {
    return {
      result: response,
      status: undefined,
      lastSuccess:
        response.state === "complete" || response.runtimes.some((row) => !row.lastSeenAt)
          ? response.observedAt
          : previous.lastSuccess,
    };
  }
  return { ...previous, status: "failed" };
}

export function Runtimes({
  account,
  locale,
  view,
  onRefresh,
}: {
  account: AccountSummary;
  locale: Locale;
  view?: RuntimeViewState;
  onRefresh?: () => void;
}) {
  const text = copy[locale];
  const [localView, setLocalView] = useState<RuntimeViewState>({ status: "idle" });
  const { result, status, lastSuccess } = view ?? localView;

  async function refresh() {
    if (onRefresh) {
      onRefresh();
      return;
    }
    setLocalView((previous) => ({ ...previous, status: "loading" }));
    try {
      const client = await getElectrobunClient();
      const response = await client?.request.refreshRuntimes(account.id, {
        maxRequestTime: 10_000,
      });
      setLocalView((previous) => nextRuntimeViewState(previous, account.id, response));
    } catch {
      setLocalView((previous) => ({ ...previous, status: "failed" }));
    }
  }
  if (account.authorization !== "connected" || status === "unauthorized") {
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
        disabled={status === "loading"}
        onClick={refresh}
        className="bg-action hover:bg-accent-hover cursor-pointer rounded-lg px-3 py-2 font-medium text-white disabled:opacity-60"
      >
        {text.refresh}
      </button>
      {result?.alertsPending && <p role="alert">{text.alertsPending}</p>}
      <div role="status" className="space-y-2">
        {status && <p>{text[status]}</p>}
        {result && (
          <>
            {!status && result.state === "partial" && <p>{text.partial}</p>}
            {result.runtimes.map((runtime) => (
              <div key={runtime.id} className="border-line border-t pt-3">
                <h3 className="font-semibold">
                  {text.runtime} {runtime.id.slice(0, 8)}
                </h3>
                {runtime.pendingConfirmation && <p className="font-medium">{text.pending}</p>}
                {runtime.lastSeenAt && (
                  <p className="text-muted">
                    {text.lastSeen} <Timestamp value={runtime.lastSeenAt} />
                  </p>
                )}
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
            {!status && result.state === "complete" && !result.runtimes.length && (
              <p>{text.empty}</p>
            )}
          </>
        )}
        {lastSuccess && (
          <p className="text-muted">
            {text.observedAt} <Timestamp value={lastSuccess} />
          </p>
        )}
      </div>
    </div>
  );
}
