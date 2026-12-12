import { useRef, useState } from "react";
import type { ReactNode } from "react";

import type { AccountSummary, Observation, SummaryItem } from "../shared/overview.ts";
import type { Locale } from "../shared/preferences.ts";
import { AccountActions } from "./Accounts.tsx";
import { Alerts } from "./Alerts.tsx";
import { getElectrobunClient, hasDesktopHost } from "./lib/electrobun.ts";
import { nextRuntimeViewState, Runtimes } from "./Runtimes.tsx";
import type { RuntimeViewState } from "./Runtimes.tsx";
import { Usage } from "./Usage.tsx";
import { sourceId } from "./useNavigation.ts";
import type { Detail, Navigation } from "./useNavigation.ts";
import { useOverview } from "./useOverview.ts";

const copy = {
  en: {
    back: "Back to overview",
    missing: "is no longer listed in the latest overview.",
    unconfirmed: "cannot be confirmed from the available results.",
    loadingOverview: "Loading overview…",
    unavailableOverview: "Overview unavailable",
    loading: "Loading…",
    disconnected: "Not connected",
    unavailable: "Unavailable",
    stale: "Stale · Last successful update:",
    limited: "Partial results only",
    partial: "Partial coverage",
    plan: "Last verified plan",
    authorized: "Read-only access connected",
    unverified: "Authorization not verified",
    balance: "Compute unit balance",
    runtimes: "Active runtimes",
    basic: "Basic monitoring: ",
    enhanced: "Enhanced monitoring: ",
    connected: "Connected",
    interrupted: "Interrupted",
    disabled: "Not enabled",
    unknown: "Unknown",
    alerts: "Alerts",
    noRuntimes: "No active runtimes",
    noAlerts: "No alerts",
  },
  "zh-CN": {
    back: "返回总览",
    missing: "已不在最新总览中。",
    unconfirmed: "暂时无法确认，请等待完整的最新结果。",
    loadingOverview: "正在加载总览…",
    unavailableOverview: "总览暂不可用",
    loading: "加载中…",
    disconnected: "未接入",
    unavailable: "不可用",
    stale: "已过期 · 上次成功更新：",
    limited: "仅显示部分结果",
    partial: "部分覆盖",
    plan: "上次核实的套餐",
    authorized: "只读授权已连接",
    unverified: "授权状态未核实",
    balance: "计算单元余额",
    runtimes: "活跃运行时",
    basic: "基础监控：",
    enhanced: "增强监控：",
    connected: "正常",
    interrupted: "中断",
    disabled: "未启用",
    unknown: "未知",
    alerts: "告警",
    noRuntimes: "没有活跃运行时",
    noAlerts: "暂无告警",
  },
};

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

type OverviewProps = {
  locale: Locale;
  navigation: Navigation;
  children: ReactNode;
};

const linkStyle = "text-accent cursor-pointer rounded-sm text-left underline underline-offset-4";

function AccountCard({
  account,
  locale,
  navigation,
  runtimeView,
  onRefreshRuntimes,
}: Omit<OverviewProps, "children"> & {
  account: AccountSummary;
  runtimeView?: RuntimeViewState;
  onRefreshRuntimes?: () => void;
}) {
  const text = copy[locale];
  const { page, detail, navigate } = navigation;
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

  function entries<T extends SummaryItem>(
    section: "Runtimes" | "Alerts",
    observation: Observation<Array<T>>,
    title: string,
    empty: string,
    connections?: (item: T) => ReactNode,
  ) {
    if (page !== "Overview" && page !== section) {
      return null;
    }
    const target = detail && "item" in detail ? detail.item : null;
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
          const visible = target ? items.filter((item) => item.id === target.id) : items;
          if (!visible.length && target) {
            const confirmed = observation.state === "current" && !observation.partial;
            return (
              <p role="status">
                {target.label} {confirmed ? text.missing : text.unconfirmed}
              </p>
            );
          }
          if (!visible.length && !("partial" in observation && observation.partial)) {
            return empty;
          }
          return visible.map((item) => (
            <div key={item.id}>
              <p>{link({ ...context, page: section, item }, item.label)}</p>
              {connections?.(item)}
            </div>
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
      {page === "Runtimes" && !detail && account.authorization !== undefined ? (
        <Runtimes
          key={account.authorization}
          account={account}
          locale={locale}
          view={runtimeView}
          onRefresh={onRefreshRuntimes}
        />
      ) : (
        <dl className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(10rem,1fr))] gap-4">
          {page === "Accounts" && account.tier && (
            <div>
              <dt className="text-muted text-sm">{text.plan}</dt>
              <dd className="mt-1 font-medium">{account.tier}</dd>
              <dd className="text-muted text-sm">
                {account.authorization === "connected" ? text.authorized : text.unverified}
              </dd>
            </div>
          )}
          {(page === "Overview" || page === "Accounts") && (
            <Metric locale={locale} title={text.balance} observation={account.balance}>
              {(value) => <p>{value} CU</p>}
            </Metric>
          )}
          {entries("Runtimes", account.runtimes, text.runtimes, text.noRuntimes, (runtime) => (
            <div className="text-muted text-sm">
              <p>
                {text.basic}
                {text[runtime.basic ?? "unknown"]}
              </p>
              <p>
                {text.enhanced}
                {text[runtime.enhanced ?? "unknown"]}
              </p>
            </div>
          ))}
          {entries("Alerts", account.alerts, text.alerts, text.noAlerts)}
        </dl>
      )}
    </section>
  );
}

export function Overview({ locale, navigation, children }: OverviewProps) {
  const summary = useOverview();
  const [runtimeViews, setRuntimeViews] = useState<Record<string, RuntimeViewState>>({});
  const runtimeRequestSeq = useRef<Record<string, number>>({});
  const text = copy[locale];
  const { page, detail, back, navigate } = navigation;

  async function refreshRuntime(account: AccountSummary) {
    const viewKey = `${account.id}:${account.authorization ?? ""}`;
    const seq = (runtimeRequestSeq.current[viewKey] ?? 0) + 1;
    runtimeRequestSeq.current[viewKey] = seq;
    setRuntimeViews((views) => ({
      ...views,
      [viewKey]: { ...(views[viewKey] ?? { status: "idle" }), status: "loading" },
    }));
    try {
      const client = await getElectrobunClient();
      const response = await client?.request.refreshRuntimes(account.id, {
        maxRequestTime: 10_000,
      });
      if (runtimeRequestSeq.current[viewKey] !== seq) {
        return;
      }
      setRuntimeViews((views) => ({
        ...views,
        [viewKey]: nextRuntimeViewState(views[viewKey] ?? { status: "idle" }, account.id, response),
      }));
    } catch {
      if (runtimeRequestSeq.current[viewKey] === seq) {
        setRuntimeViews((views) => ({
          ...views,
          [viewKey]: { ...(views[viewKey] ?? { status: "idle" }), status: "failed" },
        }));
      }
    }
  }
  if (page === "Usage" && Array.isArray(summary) && summary.length) {
    return <Usage accounts={summary} locale={locale} />;
  }
  if (page === "Usage" || page === "Settings") {
    return children;
  }
  if (page === "Alerts" && !detail && hasDesktopHost()) {
    return <Alerts locale={locale} />;
  }
  if (typeof summary === "string") {
    return (
      <p role="status" className="text-muted m-auto p-6">
        {text[summary]}
      </p>
    );
  }
  if (!summary.length && !detail && page !== "Accounts") {
    return children;
  }

  const accounts = detail ? summary.filter((account) => account.id === detail.accountId) : summary;
  const metrics = accounts.flatMap(({ balance, runtimes, alerts }) => [balance, runtimes, alerts]);
  const observed = metrics.filter((metric) => "value" in metric);
  const partial =
    observed.length > 0 &&
    (observed.length < metrics.length || observed.some((metric) => metric.partial));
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
      {page === "Accounts" && !detail && (
        <>
          {!accounts.length && children}
          <AccountActions locale={locale} />
        </>
      )}
      {accounts.map((account) => {
        const viewKey = `${account.id}:${account.authorization ?? ""}`;
        return (
          <AccountCard
            key={account.id}
            account={account}
            locale={locale}
            navigation={navigation}
            runtimeView={runtimeViews[viewKey] ?? { status: "idle" }}
            onRefreshRuntimes={() => void refreshRuntime(account)}
          />
        );
      })}
    </div>
  );
}
