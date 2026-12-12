import { useEffect, useState } from "react";

import type { AccountSummary } from "../shared/overview.ts";
import type { Locale } from "../shared/preferences.ts";
import { balanceDecimalPattern, balanceIntervalMs } from "../shared/usage.ts";
import type { BalanceHistory, BalanceSummary } from "../shared/usage.ts";
import { BalanceSource } from "./BalanceSource.tsx";
import { getElectrobunClient } from "./lib/electrobun.ts";

const copy = {
  en: {
    summary: "Combined balance",
    comparison: "Balance comparison",
    coverage: "Accounts included",
    notice: "Balances cannot be shared across accounts.",
    summaryLoading: "Loading combined balance…",
    summaryFailed: "Could not read the combined balance.",
    status: "Inclusion",
    reasons: {
      current: "Included",
      stale: "Excluded: stale",
      unobserved: "Excluded: never observed",
      duplicate: "Excluded: duplicate account",
    },
    older: "Older",
    newer: "Newer",
    account: "Account",
    loading: "Loading balance history…",
    failed: "Could not read balance history.",
    current: "Current balance",
    previous: "Last verified balance",
    unavailable: "Unavailable",
    never: "Never observed",
    stale: "Stale",
    history: "Balance history",
    time: "Observation time",
    balance: "Balance",
  },
  "zh-CN": {
    summary: "汇总余额",
    comparison: "余额比较",
    coverage: "计入账号数",
    notice: "账号之间不能共享额度。",
    summaryLoading: "正在加载汇总余额…",
    summaryFailed: "无法读取汇总余额。",
    status: "计入情况",
    reasons: {
      current: "已计入",
      stale: "未计入：已过期",
      unobserved: "未计入：从未观测",
      duplicate: "未计入：重复账号",
    },
    older: "更早",
    newer: "更新",
    account: "账号",
    loading: "正在加载余额历史…",
    failed: "无法读取余额历史。",
    current: "当前余额",
    previous: "上次有效余额",
    unavailable: "不可用",
    never: "从未观测",
    stale: "已过期",
    history: "余额历史",
    time: "观测时间",
    balance: "余额",
  },
};

function ObservationTime({ at }: { at: number }) {
  const iso = new Date(at).toISOString();
  return <time dateTime={iso}>{iso.replace("T", " ").replace("Z", " UTC")}</time>;
}

type UsageProps = { accounts: Array<AccountSummary>; locale: Locale };

const expiredRetryDelaysMs = [0] as const;

function sumBalance(accounts: BalanceSummary["accounts"]) {
  let included = 0;
  let hundredths = 0n;
  let expiresAt: number | null = null;
  for (const account of accounts) {
    if (account.state === "current") {
      included++;
      expiresAt = Math.min(expiresAt ?? Infinity, account.last.observedAt + balanceIntervalMs);
      if (balanceDecimalPattern.test(account.last.balance)) {
        hundredths += BigInt(account.last.balance.replace(".", ""));
      }
    }
  }
  const digits = hundredths.toString().padStart(3, "0");
  const balance = included ? `${digits.slice(0, -2)}.${digits.slice(-2)}` : null;
  return { balance, expiresAt, included };
}

function expireSummary(summary: BalanceSummary, now: number): BalanceSummary {
  const accounts = summary.accounts.map((account) =>
    account.state === "current" && account.last.observedAt + balanceIntervalMs <= now
      ? { ...account, state: "stale" as const }
      : account,
  );
  return { ...summary, ...sumBalance(accounts), accounts };
}

function isSummaryExpired(summary: BalanceSummary, now: number) {
  return (
    (summary.expiresAt !== null && summary.expiresAt <= now) ||
    summary.accounts.some(
      (account) =>
        account.state === "current" && account.last.observedAt + balanceIntervalMs <= now,
    )
  );
}

function startExpiringLoad<T>({
  loadValue,
  apply,
  isExpired,
  onExpiredRetry,
  onExpiredExhausted,
  onFail,
  scheduleMs,
  onStart,
}: {
  loadValue: () => Promise<T | undefined>;
  apply: (value: T) => void;
  isExpired: (value: T) => boolean;
  onExpiredRetry: () => void;
  onExpiredExhausted: (value: T) => T;
  onFail: () => void;
  scheduleMs: (value: T) => number | null;
  onStart?: () => void;
}) {
  let active = true;
  let latest = 0;
  let expiredRetries = 0;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  async function load() {
    const token = ++latest;
    clearTimeout(expiry);
    if (token === 1) {
      onStart?.();
    }
    try {
      const value = await loadValue();
      if (!active || token !== latest) {
        return;
      }
      if (value === undefined) {
        onFail();
        return;
      }
      if (isExpired(value)) {
        if (expiredRetries < expiredRetryDelaysMs.length) {
          const retryDelay = expiredRetryDelaysMs[expiredRetries++];
          onExpiredRetry();
          expiry = setTimeout(() => void load(), retryDelay);
          return;
        }
        expiredRetries = 0;
        const exhausted = onExpiredExhausted(value);
        apply(exhausted);
        const delay = scheduleMs(exhausted);
        if (delay !== null) {
          expiry = setTimeout(() => void load(), delay);
        }
        return;
      }
      expiredRetries = 0;
      apply(value);
      const delay = scheduleMs(value);
      if (delay !== null) {
        expiry = setTimeout(() => void load(), delay);
      }
    } catch {
      if (active && token === latest) {
        onFail();
      }
    }
  }
  void load();
  return () => {
    active = false;
    clearTimeout(expiry);
  };
}

function Comparison({ accounts, locale }: UsageProps) {
  const text = copy[locale];
  const [result, setResult] = useState<BalanceSummary | "summaryLoading" | "summaryFailed">(
    "summaryLoading",
  );
  useEffect(
    () =>
      startExpiringLoad({
        loadValue: async () => (await getElectrobunClient())?.request.getBalanceSummary(),
        apply: setResult,
        isExpired: (summary) => isSummaryExpired(summary, Date.now()),
        onExpiredRetry: () => setResult("summaryLoading"),
        onExpiredExhausted: (summary) => expireSummary(summary, Date.now()),
        onFail: () => setResult("summaryFailed"),
        scheduleMs: (summary) => {
          if (summary.expiresAt === null) {
            return null;
          }
          const remaining = summary.expiresAt - Date.now();
          return remaining > 0 ? remaining : null;
        },
        onStart: () => setResult("summaryLoading"),
      }),
    [accounts],
  );
  if (typeof result === "string") {
    return <p>{text[result]}</p>;
  }
  const labels = new Map(accounts.map(({ id, label }) => [id, label]));
  return (
    <section aria-labelledby="combined-balance" className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h2 id="combined-balance" className="text-lg font-semibold">
          {text.summary}
        </h2>
        <strong className="text-xl wrap-anywhere tabular-nums">
          {result.balance === null ? text.unavailable : `${result.balance} CU`}
        </strong>
        <span className="text-sm tabular-nums">
          {text.coverage}: {result.included} / {result.total}
        </span>
      </div>
      <p className="text-muted text-sm">{text.notice}</p>
      <table
        aria-label={text.comparison}
        className="w-full table-fixed text-left text-sm wrap-anywhere tabular-nums"
      >
        <thead className="text-muted">
          <tr>
            <th scope="col">{text.account}</th>
            <th scope="col">{text.previous}</th>
            <th scope="col">{text.time}</th>
            <th scope="col">{text.status}</th>
          </tr>
        </thead>
        <tbody>
          {result.accounts.map(({ accountId, state, last }) => (
            <tr key={accountId} className="border-line border-t">
              <th scope="row" className="py-2 pr-2 font-medium">
                {labels.get(accountId) ?? accountId}
              </th>
              <td className="pr-2">{last ? `${last.balance} CU` : "—"}</td>
              <td className="pr-2">{last ? <ObservationTime at={last.observedAt} /> : "—"}</td>
              <td>{text.reasons[state]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function History({ accountId, locale }: { accountId: string; locale: Locale }) {
  const text = copy[locale];
  const [cursors, setCursors] = useState<Array<number>>([]);
  const before = cursors.at(-1);
  const [result, setResult] = useState<BalanceHistory | "loading" | "failed">("loading");
  useEffect(
    () =>
      startExpiringLoad({
        loadValue: async () =>
          (await getElectrobunClient())?.request.getBalanceHistory({ accountId, before }),
        apply: setResult,
        isExpired: (page) =>
          page.state === "current" && page.last.observedAt + balanceIntervalMs <= Date.now(),
        onExpiredRetry: () => setResult("loading"),
        onExpiredExhausted: (page) =>
          page.state === "current" ? { ...page, state: "stale" as const } : page,
        onFail: () => setResult("failed"),
        scheduleMs: (page) => {
          if (page.state !== "current") {
            return null;
          }
          const remaining = page.last.observedAt + balanceIntervalMs - Date.now();
          return remaining > 0 ? remaining : null;
        },
      }),
    [accountId, before],
  );

  if (typeof result === "string") {
    return <p>{text[result]}</p>;
  }
  function navigate(next: Array<number>) {
    setResult("loading");
    setCursors(next);
  }
  const { last, state, history, nextBefore } = result;
  return (
    <>
      <dl className="flex flex-wrap gap-x-10 gap-y-4 wrap-anywhere">
        <div>
          <dt id="current-balance" className="text-muted text-sm">
            {text.current}
          </dt>
          <dd aria-labelledby="current-balance" className="mt-1 font-semibold tabular-nums">
            {state === "current" ? `${last.balance} CU` : text.unavailable}
          </dd>
        </div>
        <div>
          <dt id="previous-balance" className="text-muted text-sm">
            {text.previous}
          </dt>
          <dd aria-labelledby="previous-balance" className="mt-1 tabular-nums">
            {last ? (
              <>
                {last.balance} CU · <ObservationTime at={last.observedAt} />
              </>
            ) : (
              text.never
            )}
            {state === "stale" && (
              <span className="bg-accent-soft text-accent ml-2 rounded px-2 py-1 text-xs">
                {text.stale}
              </span>
            )}
          </dd>
        </div>
      </dl>
      {history.length > 0 && (
        <table className="w-full table-fixed text-left text-sm tabular-nums">
          <caption className="mb-3 text-left text-lg font-semibold">{text.history}</caption>
          <thead className="text-muted">
            <tr>
              <th scope="col">{text.time}</th>
              <th scope="col" className="text-right">
                {text.balance}
              </th>
            </tr>
          </thead>
          <tbody>
            {history.map(({ balance, observedAt }) => (
              <tr key={observedAt} className="border-line border-t">
                <td className="py-2">
                  <ObservationTime at={observedAt} />
                </td>
                <td className="text-right wrap-anywhere">{balance} CU</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="text-accent flex gap-6 text-sm font-medium">
        {before !== undefined && (
          <button type="button" onClick={() => navigate(cursors.slice(0, -1))}>
            {text.newer}
          </button>
        )}
        {nextBefore !== undefined && (
          <button type="button" onClick={() => navigate([...cursors, nextBefore])}>
            {text.older}
          </button>
        )}
      </div>
    </>
  );
}

export function Usage({ accounts, locale }: UsageProps) {
  const [selected, setSelected] = useState(accounts[0].id);
  const [revision, setRevision] = useState(0);
  const account = accounts.find(({ id }) => id === selected) ?? accounts[0];
  return (
    <div className="space-y-6 p-7">
      <Comparison key={revision} accounts={accounts} locale={locale} />
      <label className="flex items-center gap-3 font-medium">
        {copy[locale].account}
        <select
          value={account.id}
          onChange={(event) => setSelected(event.currentTarget.value)}
          className="border-line bg-panel max-w-full rounded-lg border px-3 py-2"
        >
          {accounts.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <BalanceSource locale={locale} onChange={() => setRevision((value) => value + 1)} />
      <History
        key={`${account.id}:${account.authorization}:${revision}`}
        accountId={account.id}
        locale={locale}
      />
    </div>
  );
}
