import { useEffect, useState } from "react";

import type { AccountSummary } from "../shared/overview.ts";
import type { Locale } from "../shared/preferences.ts";
import { balanceIntervalMs } from "../shared/usage.ts";
import type { BalanceHistory } from "../shared/usage.ts";
import { BalanceSource } from "./BalanceSource.tsx";
import { getElectrobunClient } from "./lib/electrobun.ts";

const copy = {
  en: {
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

function History({ accountId, locale }: { accountId: string; locale: Locale }) {
  const text = copy[locale];
  const [cursors, setCursors] = useState<Array<number>>([]);
  const before = cursors.at(-1);
  const [result, setResult] = useState<BalanceHistory | "loading" | "failed">("loading");
  useEffect(() => {
    let active = true;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      const client = await getElectrobunClient();
      const page = await client?.request.getBalanceHistory({ accountId, before });
      if (!active) {
        return;
      }
      setResult(page ?? "failed");
      if (page?.state === "current") {
        const remaining = page.last.observedAt + balanceIntervalMs - Date.now();
        expiry = setTimeout(() => setResult({ ...page, state: "stale" }), remaining);
      }
    }
    void load().catch(() => {
      if (active) {
        setResult("failed");
      }
    });
    return () => {
      active = false;
      clearTimeout(expiry);
    };
  }, [accountId, before]);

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

export function Usage({ accounts, locale }: { accounts: Array<AccountSummary>; locale: Locale }) {
  const [selected, setSelected] = useState(accounts[0].id);
  const [revision, setRevision] = useState(0);
  const account = accounts.find(({ id }) => id === selected) ?? accounts[0];
  return (
    <div className="space-y-6 p-7">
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
