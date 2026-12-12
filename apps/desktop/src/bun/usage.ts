import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { balanceIntervalMs } from "../shared/usage.ts";
import type {
  BalanceHistory,
  BalanceQuery,
  BalanceReading,
  BalanceStatus,
} from "../shared/usage.ts";
import { createBalanceSource } from "./balanceSource.ts";

function withDatabase<T>(path: string, run: (db: Database) => T) {
  try {
    mkdirSync(dirname(path), { recursive: true });
    using db = new Database(path, { create: true });
    db.run(`CREATE TABLE IF NOT EXISTS balance_history (
    account_id TEXT NOT NULL, observed_at INTEGER NOT NULL, source TEXT NOT NULL,
    balance TEXT NOT NULL, PRIMARY KEY (account_id, observed_at, source)
  ) WITHOUT ROWID`);
    return run(db);
  } catch {
    throw new Error("Balance history unavailable");
  }
}

export function createUsage(path: string, host: Parameters<typeof createBalanceSource>[0]) {
  const source = createBalanceSource(host);
  const current = new Map<string, number>();

  const pending = new Map<string, symbol>();

  function setBalanceSourceEnabled(enabled: boolean) {
    const status = source.requests.setBalanceSourceEnabled(enabled);
    pending.clear();
    current.clear();
    return status;
  }

  async function collect(accountId: string, signal?: AbortSignal) {
    const attempt = Symbol();
    pending.set(accountId, attempt);
    const sample = await source.collect(accountId, signal);
    if (pending.get(accountId) !== attempt) {
      return;
    }
    pending.delete(accountId);
    if (!sample || signal?.aborted) {
      current.delete(accountId);
      return;
    }
    withDatabase(path, (db) => {
      // The verified source supplies one observation per account, source and millisecond.
      const { changes } = db.run(
        `INSERT INTO balance_history (account_id, observed_at, source, balance)
      VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        [sample.accountId, sample.observedAt, sample.source, sample.balance],
      );
      if (changes && sample.observedAt > (current.get(accountId) ?? -1)) {
        current.set(accountId, sample.observedAt);
      }
    });
  }

  function balanceStatus(db: Database, accountId: string): BalanceStatus {
    const last = db
      .query<BalanceReading, [string]>(`SELECT observed_at AS observedAt, source, balance
      FROM balance_history WHERE account_id = ? ORDER BY observed_at DESC LIMIT 1`)
      .get(accountId);
    if (!last) {
      return { state: "unobserved", last: null };
    }
    const age = Date.now() - last.observedAt;
    const fresh =
      current.get(accountId) === last.observedAt &&
      age >= 0 &&
      age < balanceIntervalMs &&
      source.requests.getBalanceSource() === "ready" &&
      host.authorization(accountId)?.isCurrent();
    return { state: fresh ? "current" : "stale", last };
  }

  function getBalanceHistory({
    accountId,
    before = Number.MAX_SAFE_INTEGER,
  }: BalanceQuery): BalanceHistory {
    if (typeof accountId !== "string" || !accountId || !Number.isSafeInteger(before)) {
      throw new TypeError("Invalid balance history query");
    }
    return withDatabase(path, (db) => {
      const size = 50;
      const history = db
        .query<
          BalanceReading,
          [string, number, number]
        >(`SELECT observed_at AS observedAt, source, balance
      FROM balance_history WHERE account_id = ? AND observed_at < ? ORDER BY observed_at DESC LIMIT ?`)
        .all(accountId, before, size + 1);
      const status = balanceStatus(db, accountId);
      if (history.length > size) {
        history.pop();
        return { ...status, history, nextBefore: history[size - 1].observedAt };
      }
      return { ...status, history };
    });
  }

  return { collect, requests: { ...source.requests, setBalanceSourceEnabled, getBalanceHistory } };
}
