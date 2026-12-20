import { Database } from "bun:sqlite"
import { closeSync, mkdirSync, openSync } from "node:fs"
import { dirname } from "node:path"

import type { createColabData } from "./colab-data"

type Sessions = NonNullable<
  Awaited<ReturnType<ReturnType<typeof createColabData>["sessions"]>>["sessions"]
>

export type HistoryRange = { start?: string; end?: string }

export function createHistory(path: string) {
  let db: Database | undefined
  let insert: ReturnType<Database["prepare"]> | undefined
  let saveSession: ReturnType<Database["prepare"]> | undefined
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    try {
      closeSync(openSync(path, "wx", 0o600))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
    }
    db = new Database(path, { create: true })
    db.run("BEGIN")
    db.run(
      "CREATE TABLE IF NOT EXISTS balance_history (collected_at TEXT NOT NULL, balance REAL NOT NULL)",
    )
    const balanceColumns = db.query("PRAGMA table_info(balance_history)").all() as {
      name: string
    }[]
    if (!balanceColumns.some((column) => column.name === "account_id"))
      db.run("ALTER TABLE balance_history ADD COLUMN account_id TEXT")
    insert = db.prepare(
      "INSERT INTO balance_history (collected_at, balance, account_id) VALUES (?, ?, ?)",
    )
    db.run(`CREATE TABLE IF NOT EXISTS session_history (
    endpoint TEXT PRIMARY KEY, name TEXT NOT NULL, hardware TEXT NOT NULL,
    created_at TEXT, created_at_source TEXT, first_observed_at TEXT NOT NULL,
    last_observed_at TEXT NOT NULL
  )`)
    const columns = db.query("PRAGMA table_info(session_history)").all() as { name: string }[]
    if (!columns.some((column) => column.name === "active"))
      db.run("ALTER TABLE session_history ADD COLUMN active INTEGER NOT NULL DEFAULT -1")
    if (!columns.some((column) => column.name === "ended_at"))
      db.run("ALTER TABLE session_history ADD COLUMN ended_at TEXT")
    if (!columns.some((column) => column.name === "account_id")) {
      db.run("ALTER TABLE session_history RENAME TO session_history_legacy")
      db.run(`CREATE TABLE session_history (
        account_id TEXT, endpoint TEXT NOT NULL, name TEXT NOT NULL, hardware TEXT NOT NULL,
        created_at TEXT, created_at_source TEXT, first_observed_at TEXT NOT NULL,
        last_observed_at TEXT NOT NULL, active INTEGER NOT NULL DEFAULT -1, ended_at TEXT,
        PRIMARY KEY (account_id, endpoint)
      )`)
      db.run(`INSERT INTO session_history (account_id, endpoint, name, hardware, created_at,
        created_at_source, first_observed_at, last_observed_at, active, ended_at)
        SELECT NULL, endpoint, name, hardware, created_at, created_at_source,
        first_observed_at, last_observed_at, active, ended_at FROM session_history_legacy`)
      db.run("DROP TABLE session_history_legacy")
    }
    const hadSamples = !!db
      .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'metric_samples'")
      .get()
    db.run(`CREATE TABLE IF NOT EXISTS metric_samples (
      account_id TEXT NOT NULL, collected_at TEXT NOT NULL, balance REAL, rate REAL,
      balance_valid INTEGER NOT NULL, rate_valid INTEGER NOT NULL,
      balance_error TEXT, rate_error TEXT
    )`)
    if (!hadSamples)
      db.run(`INSERT INTO metric_samples
      (account_id, collected_at, balance, rate, balance_valid, rate_valid)
      SELECT account_id, collected_at, balance, NULL, 1, 0 FROM balance_history WHERE account_id IS NOT NULL`)
    db.run(
      "CREATE INDEX IF NOT EXISTS metric_samples_account_time ON metric_samples(account_id, collected_at)",
    )
    saveSession = db.prepare(`INSERT INTO session_history
    (account_id, endpoint, name, hardware, created_at, created_at_source, first_observed_at, last_observed_at, active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_id, endpoint) DO UPDATE SET
    name = CASE WHEN excluded.name = '?' OR excluded.name = '' THEN session_history.name ELSE excluded.name END,
    hardware = excluded.hardware,
    created_at = CASE WHEN excluded.created_at IS NOT NULL AND
      (session_history.created_at_source IS NOT 'actual' OR excluded.created_at_source = 'actual')
      THEN excluded.created_at ELSE session_history.created_at END,
    created_at_source = CASE WHEN excluded.created_at IS NOT NULL AND
      (session_history.created_at_source IS NOT 'actual' OR excluded.created_at_source = 'actual')
      THEN excluded.created_at_source ELSE session_history.created_at_source END,
    last_observed_at = excluded.last_observed_at,
    active = CASE WHEN excluded.active = 1 THEN 1 ELSE session_history.active END`)
    db.run("COMMIT")
  } catch {
    try {
      db?.run("ROLLBACK")
    } catch {}
    try {
      db?.close()
    } catch {}
    db = undefined
    insert = undefined
    saveSession = undefined
    console.error("Unable to initialize history storage.")
  }
  return {
    recordBalance(balance: number, updatedAt: string, accountId?: string) {
      if (!accountId) return
      try {
        insert?.run(updatedAt, balance, accountId)
      } catch {
        console.error("Unable to save balance history.")
      }
    },
    recordSample(
      balance: number | undefined,
      rate: number | undefined,
      updatedAt: string,
      accountId: string,
      error?: string,
    ) {
      try {
        db?.run(
          `INSERT INTO metric_samples
          (account_id, collected_at, balance, rate, balance_valid, rate_valid, balance_error, rate_error)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            accountId,
            updatedAt,
            balance ?? null,
            rate ?? null,
            Number(balance !== undefined),
            Number(rate !== undefined),
            balance === undefined ? (error ?? "Balance unavailable.") : null,
            rate === undefined ? (error ?? "CU rate unavailable.") : null,
          ],
        )
      } catch {
        console.error("Unable to save metric sample.")
      }
    },
    recordSessions(sessions: Sessions, complete: boolean, updatedAt: number, accountId?: string) {
      if (!accountId) return
      try {
        const observed = new Date(updatedAt).toISOString()
        if (!db || !saveSession) throw new Error("History unavailable")
        const historyDb = db
        const save = saveSession
        historyDb.transaction(() => {
          for (const session of sessions) {
            const created =
              !session.estimated &&
              session.createdAt &&
              Number.isFinite(Date.parse(session.createdAt))
                ? new Date(session.createdAt).toISOString()
                : null
            save.run(
              accountId,
              session.endpoint,
              session.name,
              session.hardware,
              created,
              created ? "actual" : null,
              observed,
              observed,
              complete ? 1 : -1,
            )
          }
        })()
      } catch {
        console.error("Unable to save session history.")
      }
    },
    latestMetrics(accountId: string) {
      if (!accountId || !db) return {}
      try {
        const balance = db
          .query(
            "SELECT balance, collected_at FROM metric_samples WHERE account_id = ? AND balance_valid = 1 AND balance IS NOT NULL ORDER BY collected_at DESC, rowid DESC LIMIT 1",
          )
          .get(accountId) as { balance: number; collected_at: string } | null
        const rate = db
          .query(
            "SELECT rate, collected_at FROM metric_samples WHERE account_id = ? AND rate_valid = 1 AND rate IS NOT NULL ORDER BY collected_at DESC, rowid DESC LIMIT 1",
          )
          .get(accountId) as { rate: number; collected_at: string } | null
        return {
          ...(balance ? { balance: balance.balance, updatedAt: balance.collected_at } : {}),
          ...(rate ? { rate: rate.rate, rateUpdatedAt: rate.collected_at } : {}),
        }
      } catch {
        return {}
      }
    },
    query(accountId: string, range: HistoryRange = {}) {
      const normalize = (value: string | undefined) => {
        if (value === undefined) return undefined
        if (
          typeof value !== "string" ||
          !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
          !Number.isFinite(Date.parse(value))
        )
          throw new Error("Invalid history range")
        return new Date(value).toISOString()
      }
      const start = normalize(range.start)
      const end = normalize(range.end)
      if (start && end && start > end) throw new Error("Invalid history range")
      if (!accountId || !db) return { balances: [], samples: [], sessions: [] }
      return {
        balances: db
          .query(
            "SELECT collected_at, balance FROM balance_history WHERE account_id = ? AND (? IS NULL OR collected_at >= ?) AND (? IS NULL OR collected_at <= ?) ORDER BY collected_at, rowid",
          )
          .all(accountId, start ?? null, start ?? null, end ?? null, end ?? null) as {
          collected_at: string
          balance: number
        }[],
        samples: db
          .query(`SELECT collected_at, balance, rate, balance_valid, rate_valid, balance_error, rate_error
          FROM metric_samples WHERE account_id = ? AND (? IS NULL OR collected_at >= ?) AND (? IS NULL OR collected_at <= ?)
          ORDER BY collected_at, rowid`)
          .all(accountId, start ?? null, start ?? null, end ?? null, end ?? null) as {
          collected_at: string
          balance: number | null
          rate: number | null
          balance_valid: number
          rate_valid: number
          balance_error: string | null
          rate_error: string | null
        }[],
        sessions: db
          .query(
            `SELECT endpoint, name, hardware,
              CASE WHEN created_at_source = 'actual' THEN created_at END AS created_at,
              CASE WHEN created_at_source = 'actual' THEN created_at_source END AS created_at_source,
              first_observed_at, last_observed_at,
              CASE WHEN active = 0 THEN -1 ELSE active END AS active,
              NULL AS ended_at
             FROM session_history WHERE account_id = ? ORDER BY endpoint`,
          )
          .all(accountId),
      }
    },
    close() {
      db?.close()
    },
  }
}
