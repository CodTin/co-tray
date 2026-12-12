import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { balanceDecimalPattern, balanceIntervalMs } from "../shared/usage.ts";
import type {
  BalanceHistory,
  BalanceQuery,
  BalanceReading,
  BalanceStatus,
  BalanceSummary,
} from "../shared/usage.ts";
import { createBalanceSource, verifiedAuthorization } from "./balanceSource.ts";

function withDatabase<T>(path: string, run: (db: Database) => T) {
  try {
    mkdirSync(dirname(path), { recursive: true });
    using db = new Database(path, { create: true });
    db.run(`CREATE TABLE IF NOT EXISTS balance_history (
      account_id TEXT NOT NULL, observed_at INTEGER NOT NULL, source TEXT NOT NULL,
      balance TEXT NOT NULL, observed_order INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (account_id, observed_at, source)
    ) WITHOUT ROWID`);
    const columns = db.query<{ name: string }, []>("PRAGMA table_info(balance_history)").all();
    if (!columns.some(({ name }) => name === "observed_order")) {
      db.run("ALTER TABLE balance_history ADD COLUMN observed_order INTEGER NOT NULL DEFAULT 0");
    }
    return run(db);
  } catch {
    throw new Error("Balance history unavailable");
  }
}

type UsageHost = Parameters<typeof createBalanceSource>[0] & {
  accounts: () => Array<{ id: string }>;
};

export function createUsage(path: string, host: UsageHost) {
  const source = createBalanceSource(host);
  const current = new Map<string, { observedAt: number; subject: string }>();

  const pending = new Map<string, symbol>();
  const pendingBySubject = new Map<string, symbol>();

  function setBalanceSourceEnabled(enabled: boolean) {
    const status = source.requests.setBalanceSourceEnabled(enabled);
    pending.clear();
    pendingBySubject.clear();
    current.clear();
    return status;
  }

  async function collect(accountId: string, signal?: AbortSignal) {
    const attempt = Symbol();
    pending.set(accountId, attempt);
    const subject = currentSubject(accountId);
    if (subject) {
      pendingBySubject.set(subject, attempt);
    }
    const sample = await source.collect(accountId, signal);
    const superseded =
      pending.get(accountId) !== attempt ||
      (subject !== null && pendingBySubject.get(subject) !== attempt);
    if (pending.get(accountId) === attempt) {
      pending.delete(accountId);
    }
    if (subject && pendingBySubject.get(subject) === attempt) {
      pendingBySubject.delete(subject);
    }
    if (superseded) {
      return;
    }
    if (!sample || !subject || subject !== currentSubject(accountId) || signal?.aborted) {
      if (current.get(accountId)?.subject !== currentSubject(accountId)) {
        current.delete(accountId);
      }
      return;
    }
    withDatabase(path, (db) => {
      db.transaction(() => {
        const nextOrder =
          (db
            .query<{ maxOrder: number | null }, []>(
              "SELECT MAX(observed_order) AS maxOrder FROM balance_history",
            )
            .get()?.maxOrder ?? 0) + 1;
        // The verified source supplies one observation per account, source and millisecond.
        const { changes } = db.run(
          `INSERT INTO balance_history (account_id, observed_at, source, balance, observed_order)
        VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
          [sample.accountId, sample.observedAt, sample.source, sample.balance, nextOrder],
        );
        if (changes && sample.observedAt > (current.get(accountId)?.observedAt ?? -1)) {
          current.set(accountId, { observedAt: sample.observedAt, subject });
        }
      })();
    });
  }

  function currentSubject(accountId: string) {
    return verifiedAuthorization(host.authorization, accountId)?.subject ?? null;
  }

  function readStatus(db: Database, accountId: string, subject = currentSubject(accountId)) {
    const row = db
      .query<BalanceReading & { observedOrder: number }, [string]>(
        `SELECT observed_at AS observedAt, source, balance, observed_order AS observedOrder
        FROM balance_history WHERE account_id = ? ORDER BY observed_at DESC, observed_order DESC LIMIT 1`,
      )
      .get(accountId);
    if (!row) {
      return { status: { state: "unobserved" as const, last: null }, observedOrder: 0 };
    }
    const { observedOrder, ...last } = row;
    const age = Date.now() - last.observedAt;
    const verified = current.get(accountId);
    const fresh =
      verified?.observedAt === last.observedAt &&
      verified.subject === subject &&
      age >= 0 &&
      age < balanceIntervalMs &&
      source.requests.getBalanceSource() === "ready";
    const status: BalanceStatus = { state: fresh ? "current" : "stale", last };
    return { status, observedOrder };
  }

  function balanceStatus(
    db: Database,
    accountId: string,
    subject = currentSubject(accountId),
  ): BalanceStatus {
    return readStatus(db, accountId, subject).status;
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

  function getBalanceSummary(): BalanceSummary {
    const ids = new Set(host.accounts().map(({ id }) => id));
    return withDatabase(path, (db) => {
      const accounts: BalanceSummary["accounts"] = [];
      const latest = new Map<
        string,
        { entry: BalanceSummary["accounts"][number]; observedOrder: number }
      >();
      for (const accountId of ids) {
        const subject = currentSubject(accountId);
        const { status, observedOrder } = readStatus(db, accountId, subject);
        const entry = { accountId, ...status };
        // Unbound entries stay distinct, even if a local ID matches another account's subject.
        const key = subject === null ? `local:${accountId}` : `verified:${subject}`;
        const previous = latest.get(key);
        if (previous) {
          const isCurrent = entry.state === "current";
          const previousCurrent = previous.entry.state === "current";
          const time = entry.last?.observedAt ?? -1;
          const previousTime = previous.entry.last?.observedAt ?? -1;
          const keepPrevious =
            isCurrent !== previousCurrent
              ? !isCurrent
              : time !== previousTime
                ? time < previousTime
                : observedOrder <= previous.observedOrder;
          if (keepPrevious) {
            accounts.push({ ...entry, state: "duplicate" });
            continue;
          }
          previous.entry.state = "duplicate";
        }
        accounts.push(entry);
        latest.set(key, { entry, observedOrder });
      }
      let included = 0;
      let hundredths = 0n;
      let expiresAt: number | null = null;
      for (const { entry: account } of latest.values()) {
        if (account.state === "current") {
          included++;
          expiresAt = Math.min(expiresAt ?? Infinity, account.last.observedAt + balanceIntervalMs);
          if (!balanceDecimalPattern.test(account.last.balance)) {
            throw new Error("Invalid balance format");
          }
          hundredths += BigInt(account.last.balance.replace(".", ""));
        }
      }
      const digits = hundredths.toString().padStart(3, "0");
      const balance = included ? `${digits.slice(0, -2)}.${digits.slice(-2)}` : null;
      return { balance, expiresAt, included, total: latest.size, accounts };
    });
  }

  return {
    collect,
    requests: { ...source.requests, setBalanceSourceEnabled, getBalanceHistory, getBalanceSummary },
  };
}
