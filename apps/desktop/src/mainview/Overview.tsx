import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { AccountSummary, Observation, SummaryItem } from "../shared/overview.ts";
import type { Locale } from "../shared/preferences.ts";
import { getElectrobunClient, hasDesktopHost } from "./lib/electrobun.ts";

const copy = {
  en: {
    back: "Back to overview",
    missing: "is no longer listed in the latest overview.",
    loadingOverview: "Loading overview…",
    unavailableOverview: "Overview unavailable",
    loading: "Loading…",
    disconnected: "Not connected",
    unavailable: "Unavailable",
    stale: "Stale · Last successful update:",
    limited: "Partial results only",
    partial: "Partial coverage",
    balance: "Compute unit balance",
    runtimes: "Active runtimes",
    alerts: "Alerts",
    noRuntimes: "No active runtimes",
    noAlerts: "No alerts",
  },
  "zh-CN": {
    back: "返回总览",
    missing: "已不在最新总览中。",
    loadingOverview: "正在加载总览…",
    unavailableOverview: "总览暂不可用",
    loading: "加载中…",
    disconnected: "未接入",
    unavailable: "不可用",
    stale: "已过期 · 上次成功更新：",
    limited: "仅显示部分结果",
    partial: "部分覆盖",
    balance: "计算单元余额",
    runtimes: "活跃运行时",
    alerts: "告警",
    noRuntimes: "没有活跃运行时",
    noAlerts: "暂无告警",
  },
};

function useOverview() {
  const [summary, setSummary] = useState<
    "loadingOverview" | "unavailableOverview" | Array<AccountSummary>
  >(hasDesktopHost() ? "loadingOverview" : []);
  useEffect(() => {
    let active = true;
    let updated = false;
    let unsubscribe: (() => void) | undefined;
    async function load() {
      const client = await getElectrobunClient();
      if (!client || !active) {
        return;
      }
      // Each push replaces the full snapshot, including any pending initial read.
      function update(accounts: Array<AccountSummary>) {
        updated = true;
        setSummary(accounts);
      }
      client.addMessageListener("overviewChanged", update);
      unsubscribe = () => client.removeMessageListener("overviewChanged", update);
      const accounts = await client.request.getOverview();
      if (active && !updated) {
        setSummary(accounts);
      }
    }
    void load().catch(() => {
      if (active && !updated) {
        setSummary("unavailableOverview");
      }
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);
  return summary;
}

function Metric<T>({
  locale,
  title,
  observation,
  children,
}: {
  locale: Locale;
  title: ReactNode;
  observation: Observation<T>;
  children: (value: T) => ReactNode;
}) {
  const text = copy[locale];
  const lastSuccess = observation.state === "stale" ? new Date(observation.lastSuccess) : null;
  return (
    <div className="min-w-0">
      <dt className="text-muted text-sm">{title}</dt>
      <dd className="mt-1 font-medium">
        {!("value" in observation) ? (
          text[observation.state]
        ) : lastSuccess && Number.isNaN(lastSuccess.getTime()) ? (
          text.unavailable
        ) : (
          <>
            {children(observation.value)}
            {observation.partial && <p className="text-muted text-sm">{text.limited}</p>}
            {lastSuccess && (
              <p className="text-muted text-sm">
                {text.stale}{" "}
                <time dateTime={lastSuccess.toISOString()}>
                  {lastSuccess.toISOString().slice(0, 19).replace("T", " ")} UTC
                </time>
              </p>
            )}
          </>
        )}
      </dd>
    </div>
  );
}

export type Detail = { accountId: string; accountLabel: string } & (
  | { page: "Accounts" }
  | { page: "Runtimes" | "Alerts"; item: SummaryItem }
);

function sourceId(detail: Detail) {
  return [detail.page, detail.accountId, detail.page === "Accounts" ? "" : detail.item.id]
    .map(encodeURIComponent)
    .join(":");
}

type OverviewProps = {
  locale: Locale;
  destination: string | Detail;
  navigate: (destination: "Overview" | Detail) => void;
  children: ReactNode;
};

const linkStyle = "text-accent cursor-pointer rounded-sm text-left underline underline-offset-4";

function AccountCard({
  account,
  locale,
  destination,
  navigate,
}: Omit<OverviewProps, "children"> & { account: AccountSummary }) {
  const text = copy[locale];
  const page = typeof destination === "string" ? destination : destination.page;
  const context = { accountId: account.id, accountLabel: account.label };
  function link(target: Detail, label: string) {
    return page === "Overview" ? (
      <button
        type="button"
        className={linkStyle}
        id={sourceId(target)}
        onClick={() => navigate(target)}
      >
        {label}
      </button>
    ) : (
      label
    );
  }

  function entries(section: "Runtimes" | "Alerts") {
    if (page !== "Overview" && page !== section) {
      return null;
    }
    const isRuntime = section === "Runtimes";
    const observation = isRuntime ? account.runtimes : account.alerts;
    const target =
      typeof destination !== "string" && "item" in destination ? destination.item : null;
    const title = isRuntime ? text.runtimes : text.alerts;
    return (
      <Metric
        locale={locale}
        title={
          target && !("value" in observation) ? (
            <>
              {title} · <span>{target.label}</span>
            </>
          ) : (
            title
          )
        }
        observation={observation}
      >
        {(items) => {
          if (target) {
            const selected = items.find((item) => item.id === target.id);
            return (
              selected?.label ?? (
                <p role="status">
                  {target.label} {text.missing}
                </p>
              )
            );
          }
          if (items.length === 0 && !("partial" in observation && observation.partial)) {
            return isRuntime ? text.noRuntimes : text.noAlerts;
          }
          return items.map((item) => (
            <p key={item.id}>{link({ ...context, page: section, item }, item.label)}</p>
          ));
        }}
      </Metric>
    );
  }

  return (
    <section className="border-line rounded-xl border p-5" aria-label={account.label}>
      <h2 className="text-lg font-semibold">
        {link({ ...context, page: "Accounts" }, account.label)}
      </h2>
      <dl className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-4">
        {(page === "Overview" || page === "Accounts") && (
          <Metric locale={locale} title={text.balance} observation={account.balance}>
            {(value) => <p>{value} CU</p>}
          </Metric>
        )}
        {entries("Runtimes")}
        {entries("Alerts")}
      </dl>
    </section>
  );
}

export function Overview({ locale, destination, navigate, children }: OverviewProps) {
  const summary = useOverview();
  const text = copy[locale];
  const detail = typeof destination === "string" ? null : destination;
  const page = typeof destination === "string" ? destination : destination.page;
  const back = useRef<HTMLButtonElement>(null);
  const previous = useRef<Detail | null>(null);
  useLayoutEffect(() => {
    if (detail) {
      back.current?.focus();
    } else if (page === "Overview" && previous.current) {
      const source = document.getElementById(sourceId(previous.current));
      const account = document.getElementById(sourceId({ ...previous.current, page: "Accounts" }));
      (
        source ??
        account ??
        document.querySelector<HTMLElement>('nav [aria-current="page"]')
      )?.focus();
    }
    previous.current = detail;
  }, [page, detail]);
  if (page === "Usage" || page === "Settings") {
    return children;
  }
  if (typeof summary === "string") {
    return (
      <p role="status" className="text-muted m-auto p-6">
        {text[summary]}
      </p>
    );
  }
  if (!summary.length && !detail) {
    return children;
  }

  const accounts = detail ? summary.filter((account) => account.id === detail.accountId) : summary;
  const partial = accounts.some(({ balance, runtimes, alerts }) =>
    [balance, runtimes, alerts].some((metric) => metric.state !== "current" || metric.partial),
  );
  return (
    <div className="space-y-4 p-7 wrap-anywhere">
      {detail && (
        <button type="button" className={linkStyle} ref={back} onClick={() => navigate("Overview")}>
          {text.back}
        </button>
      )}
      {detail && !accounts.length && (
        <p role="status">
          {detail.accountLabel} {text.missing}
        </p>
      )}
      {page === "Overview" && partial && (
        <p role="status" className="text-muted text-sm">
          {text.partial}
        </p>
      )}
      {accounts.map((account) => (
        <AccountCard
          key={account.id}
          account={account}
          locale={locale}
          destination={destination}
          navigate={navigate}
        />
      ))}
    </div>
  );
}
