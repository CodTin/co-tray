import { useEffect, useState } from "react";

import type { AlertEvent } from "../shared/alerts.ts";
import type { Locale } from "../shared/preferences.ts";
import { getElectrobunClient } from "./lib/electrobun.ts";
import { Timestamp } from "./Timestamp.tsx";

const copy = {
  en: {
    "runtime-ended": "Runtime ended",
    warning: "Warning",
    runtime: "Runtime",
    observed: "Observed at:",
    detail:
      "The runtime was absent from two consecutive complete lists. The time shown is when its end was confirmed.",
    loading: "Loading alerts…",
    failed: "Could not access local alerts. Retry before quitting to save any pending alerts.",
    retry: "Retry",
    empty: "No alerts recorded",
  },
  "zh-CN": {
    "runtime-ended": "运行时已结束",
    warning: "提醒",
    runtime: "运行时",
    observed: "观测时间：",
    detail: "连续两次完整列表均未发现该运行时。观测时间为确认结束的时间。",
    loading: "正在读取告警…",
    failed: "无法访问本地告警。请在退出前重试，以保存待写入的告警。",
    retry: "重试",
    empty: "暂无告警记录",
  },
};

export function Alerts({ locale }: { locale: Locale }) {
  const text = copy[locale];
  const [events, setEvents] = useState<Array<AlertEvent> | "loading" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    async function load() {
      const client = await getElectrobunClient();
      const result = await client?.request.getAlerts();
      if (active) {
        setEvents(result ?? "failed");
      }
    }
    void load().catch(() => {
      if (active) {
        setEvents("failed");
      }
    });
    return () => {
      active = false;
    };
  }, [attempt]);
  if (events === "failed") {
    return (
      <div className="space-y-3 p-7">
        <p role="alert">{text.failed}</p>
        <button
          type="button"
          className="text-accent cursor-pointer underline"
          onClick={() => {
            setEvents("loading");
            setAttempt(attempt + 1);
          }}
        >
          {text.retry}
        </button>
      </div>
    );
  }
  if (events === "loading" || !events.length) {
    return (
      <p role="status" className="text-muted m-auto p-6">
        {events === "loading" ? text.loading : text.empty}
      </p>
    );
  }
  return (
    <div className="space-y-4 p-7 wrap-anywhere">
      {events.map((event) => (
        <details key={event.id} className="border-line rounded-xl border p-5 text-sm">
          <summary className="cursor-pointer">
            <span className="text-base font-semibold">{text[event.type]}</span>
            <span className="bg-accent-soft text-accent ml-3 rounded-full px-2 py-1 text-xs font-medium">
              {text[event.severity]}
            </span>
            <span className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
              <span>Colab {event.accountId.slice(0, 8)}</span>
              <span>
                {text.runtime} {event.runtimeId.slice(0, 8)}
              </span>
              <span className="text-muted">
                {text.observed} <Timestamp value={event.observedAt} />
              </span>
            </span>
          </summary>
          <p className="border-line mt-3 border-t pt-3">{text.detail}</p>
        </details>
      ))}
    </div>
  );
}
