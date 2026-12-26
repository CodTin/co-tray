import { Database } from "bun:sqlite"
import { closeSync, mkdirSync, openSync, statSync } from "node:fs"
import { dirname } from "node:path"

import { normalizeHistoryRetentionDays, type HistoryRetentionDays } from "../device-settings"
import type { HistoryCleanupScope, Session, SessionStatus } from "../rpc"
import { hardwareDistribution } from "../session-hardware"
import { clearAlertEvents } from "./alerts"

type Sessions = Session[]

function safeRuntimeText(value: string | undefined) {
  return value && value.length <= 128 && !/[\s?#'"`]|:\/\//.test(value) ? value : undefined
}

function safeRuntimeSpec(value: Session["runtimeSpec"]) {
  if (!value) return undefined
  const fields = [value.variant, value.accelerator, value.shape]
  return fields.every((field) => safeRuntimeText(field)) ? value : undefined
}

export type HistoryRange = { start?: string; end?: string }

const DAY_MS = 86400000

export function createHistory(path: string) {
  let db: Database | undefined
  let insert: ReturnType<Database["prepare"]> | undefined
  let saveSession: ReturnType<Database["prepare"]> | undefined
  let saveObservation: ReturnType<Database["prepare"]> | undefined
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
      "CREATE TABLE IF NOT EXISTS history_retention (account_id TEXT PRIMARY KEY NOT NULL, days INTEGER NOT NULL)",
    )
    db.run(
      "CREATE TABLE IF NOT EXISTS balance_history (collected_at TEXT NOT NULL, balance REAL NOT NULL)",
    )
    const balanceColumns = db.query("PRAGMA table_info(balance_history)").all() as {
      name: string
    }[]
    if (!balanceColumns.some((column) => column.name === "account_id"))
      db.run("ALTER TABLE balance_history ADD COLUMN account_id TEXT")
    db.run(
      "CREATE INDEX IF NOT EXISTS balance_history_account_time ON balance_history(account_id, collected_at)",
    )
    insert = db.prepare(
      "INSERT INTO balance_history (collected_at, balance, account_id) VALUES (?, ?, ?)",
    )
    db.run(`CREATE TABLE IF NOT EXISTS session_history (
    endpoint TEXT PRIMARY KEY, name TEXT NOT NULL, hardware TEXT NOT NULL,
    created_at TEXT, created_at_source TEXT, first_observed_at TEXT NOT NULL,
    last_observed_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Last seen',
    runtime_id TEXT, runtime_spec TEXT, runtime_version TEXT
  )`)
    const columns = db.query("PRAGMA table_info(session_history)").all() as { name: string }[]
    if (!columns.some((column) => column.name === "active"))
      db.run("ALTER TABLE session_history ADD COLUMN active INTEGER NOT NULL DEFAULT -1")
    if (!columns.some((column) => column.name === "ended_at"))
      db.run("ALTER TABLE session_history ADD COLUMN ended_at TEXT")
    if (!columns.some((column) => column.name === "status")) {
      db.run("ALTER TABLE session_history ADD COLUMN status TEXT NOT NULL DEFAULT 'Last seen'")
      db.run(
        `UPDATE session_history SET status = CASE
          WHEN active = 1 THEN 'Active'
          ELSE 'Last seen' END`,
      )
    }
    if (!columns.some((column) => column.name === "account_id")) {
      db.run("ALTER TABLE session_history RENAME TO session_history_legacy")
      db.run(`CREATE TABLE session_history (
        account_id TEXT, endpoint TEXT NOT NULL, name TEXT NOT NULL, hardware TEXT NOT NULL,
        created_at TEXT, created_at_source TEXT, first_observed_at TEXT NOT NULL,
        last_observed_at TEXT NOT NULL, active INTEGER NOT NULL DEFAULT -1, ended_at TEXT,
        status TEXT NOT NULL DEFAULT 'Last seen', runtime_id TEXT, runtime_spec TEXT,
        runtime_version TEXT,
        PRIMARY KEY (account_id, endpoint)
      )`)
      db.run(`INSERT INTO session_history (account_id, endpoint, name, hardware, created_at,
        created_at_source, first_observed_at, last_observed_at, active, ended_at)
        SELECT NULL, endpoint, name, hardware, created_at, created_at_source,
        first_observed_at, last_observed_at, active, ended_at FROM session_history_legacy`)
      db.run("DROP TABLE session_history_legacy")
    }
    const currentColumns = db.query("PRAGMA table_info(session_history)").all() as {
      name: string
    }[]
    if (!currentColumns.some((column) => column.name === "runtime_id"))
      db.run("ALTER TABLE session_history ADD COLUMN runtime_id TEXT")
    if (!currentColumns.some((column) => column.name === "runtime_spec"))
      db.run("ALTER TABLE session_history ADD COLUMN runtime_spec TEXT")
    if (!currentColumns.some((column) => column.name === "runtime_version"))
      db.run("ALTER TABLE session_history ADD COLUMN runtime_version TEXT")
    db.run(`CREATE TABLE IF NOT EXISTS session_observations (
      account_id TEXT NOT NULL, endpoint TEXT NOT NULL, observed_at TEXT NOT NULL,
      name TEXT NOT NULL, hardware TEXT NOT NULL,
      PRIMARY KEY (account_id, endpoint, observed_at)
    )`)
    db.run(
      "CREATE INDEX IF NOT EXISTS session_observations_account_time ON session_observations(account_id, observed_at)",
    )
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
    (account_id, endpoint, name, hardware, created_at, created_at_source, first_observed_at, last_observed_at, active, ended_at, status, runtime_id, runtime_spec, runtime_version)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    active = CASE WHEN excluded.status = 'Ended' THEN 0
      WHEN excluded.status = 'Active' THEN 1 ELSE session_history.active END,
    ended_at = excluded.ended_at,
    status = excluded.status,
    runtime_id = CASE WHEN excluded.runtime_id IS NOT NULL THEN excluded.runtime_id ELSE session_history.runtime_id END,
    runtime_spec = CASE WHEN excluded.runtime_spec IS NOT NULL THEN excluded.runtime_spec ELSE session_history.runtime_spec END,
    runtime_version = CASE WHEN excluded.runtime_version IS NOT NULL THEN excluded.runtime_version ELSE session_history.runtime_version END`)
    saveObservation = db.prepare(`INSERT OR IGNORE INTO session_observations
      (account_id, endpoint, observed_at, name, hardware) VALUES (?, ?, ?, ?, ?)`)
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
    saveObservation = undefined
    console.error("Unable to initialize history storage.")
  }
  function retentionDays(accountId: string) {
    if (!accountId || !db) throw new Error("History unavailable")
    const row = db
      .query("SELECT days FROM history_retention WHERE account_id = ?")
      .get(accountId) as {
      days: number
    } | null
    return normalizeHistoryRetentionDays(row?.days)
  }
  function cleanupExpired(accountId: string, days = retentionDays(accountId), now = Date.now()) {
    if (!accountId || days <= 0) return
    if (!db) throw new Error("History unavailable")
    const cutoff = new Date(now - days * DAY_MS).toISOString()
    const historyDb = db
    historyDb.transaction(() => {
      historyDb.run("DELETE FROM balance_history WHERE account_id = ? AND collected_at < ?", [
        accountId,
        cutoff,
      ])
      historyDb.run("DELETE FROM metric_samples WHERE account_id = ? AND collected_at < ?", [
        accountId,
        cutoff,
      ])
      historyDb.run("DELETE FROM session_observations WHERE account_id = ? AND observed_at < ?", [
        accountId,
        cutoff,
      ])
      historyDb.run("DELETE FROM session_history WHERE account_id = ? AND last_observed_at < ?", [
        accountId,
        cutoff,
      ])
    })()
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
      if (!accountId) return sessions
      try {
        const observed = new Date(updatedAt).toISOString()
        if (!db || !saveSession) throw new Error("History unavailable")
        const historyDb = db
        const save = saveSession
        const observe = saveObservation
        historyDb.transaction(() => {
          if (complete)
            historyDb.run(
              "UPDATE session_history SET status = 'Last seen' WHERE account_id = ? AND status <> 'Ended'",
              [accountId],
            )
          for (const session of sessions) {
            const created =
              !session.estimated &&
              session.createdAt &&
              Number.isFinite(Date.parse(session.createdAt))
                ? new Date(session.createdAt).toISOString()
                : null
            const ended =
              session.endedAt && Number.isFinite(Date.parse(session.endedAt))
                ? new Date(session.endedAt).toISOString()
                : null
            const status: SessionStatus = session.status === "Ended" || ended ? "Ended" : "Active"
            const verifiedRuntime = session.runtimeMapping === "verified"
            const runtimeId =
              verifiedRuntime &&
              session.runtimeId &&
              /^runtimes\/[A-Za-z0-9._-]+$/.test(session.runtimeId)
                ? session.runtimeId
                : null
            const safeSpec = verifiedRuntime ? safeRuntimeSpec(session.runtimeSpec) : undefined
            const runtimeSpec = safeSpec ? JSON.stringify(safeSpec) : null
            const runtimeVersion = verifiedRuntime
              ? (safeRuntimeText(session.runtimeVersion) ?? null)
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
              status === "Ended" ? 0 : complete ? 1 : -1,
              ended,
              status,
              runtimeId,
              runtimeSpec,
              runtimeVersion,
            )
            observe?.run(accountId, session.endpoint, observed, session.name, session.hardware)
          }
        })()
        return sessions.map((session) => {
          const row = historyDb
            .query(
              "SELECT first_observed_at, last_observed_at FROM session_history WHERE account_id = ? AND endpoint = ?",
            )
            .get(accountId, session.endpoint) as {
            first_observed_at: string
            last_observed_at: string
          } | null
          return row
            ? {
                ...session,
                firstObservedAt: row.first_observed_at,
                lastObservedAt: row.last_observed_at,
              }
            : session
        })
      } catch {
        console.error("Unable to save session history.")
        return sessions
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
    retentionDays,
    setRetentionDays(accountId: string, days: HistoryRetentionDays) {
      if (!accountId || !db) throw new Error("History unavailable")
      if (normalizeHistoryRetentionDays(days) !== days) throw new Error("Invalid retention period")
      const historyDb = db
      historyDb.transaction(() => {
        historyDb.run(
          "INSERT INTO history_retention (account_id, days) VALUES (?, ?) ON CONFLICT(account_id) DO UPDATE SET days = excluded.days",
          [accountId, days],
        )
        cleanupExpired(accountId, days)
      })()
      return days
    },
    cleanupExpired,
    databaseSize() {
      return statSync(path).size
    },
    clear(accountId: string, scope: HistoryCleanupScope) {
      if (!accountId) throw new Error("Account is required")
      if (!db) throw new Error("History unavailable")
      let removed = 0
      const historyDb = db
      historyDb.transaction(() => {
        if (scope === "balanceRate" || scope === "all") {
          removed += Number(
            (
              historyDb
                .query("SELECT COUNT(*) AS count FROM balance_history WHERE account_id = ?")
                .get(accountId) as { count: number }
            ).count,
          )
          removed += Number(
            (
              historyDb
                .query("SELECT COUNT(*) AS count FROM metric_samples WHERE account_id = ?")
                .get(accountId) as { count: number }
            ).count,
          )
          historyDb.run("DELETE FROM balance_history WHERE account_id = ?", [accountId])
          historyDb.run("DELETE FROM metric_samples WHERE account_id = ?", [accountId])
        }
        if (scope === "sessions" || scope === "all") {
          removed += Number(
            (
              historyDb
                .query("SELECT COUNT(*) AS count FROM session_history WHERE account_id = ?")
                .get(accountId) as { count: number }
            ).count,
          )
          removed += Number(
            (
              historyDb
                .query("SELECT COUNT(*) AS count FROM session_observations WHERE account_id = ?")
                .get(accountId) as { count: number }
            ).count,
          )
          historyDb.run("DELETE FROM session_history WHERE account_id = ?", [accountId])
          historyDb.run("DELETE FROM session_observations WHERE account_id = ?", [accountId])
        }
        if (scope === "alerts" || scope === "all") {
          removed += clearAlertEvents(historyDb, accountId)
        }
        if (!["balanceRate", "sessions", "alerts", "all"].includes(scope)) {
          throw new Error("Unknown history cleanup scope")
        }
      })()
      return removed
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
      const sessions = (() => {
        const conditions = [
          start ? "o.observed_at >= ?" : "",
          end ? "o.observed_at <= ?" : "",
        ].filter(Boolean)
        const rangeSql = conditions.length
          ? ` AND (EXISTS (
              SELECT 1 FROM session_observations o
              WHERE o.account_id = h.account_id AND o.endpoint = h.endpoint
                AND ${conditions.join(" AND ")}
            ) OR (NOT EXISTS (
              SELECT 1 FROM session_observations old_o
              WHERE old_o.account_id = h.account_id AND old_o.endpoint = h.endpoint
            ) AND (? IS NULL OR h.last_observed_at >= ?) AND (? IS NULL OR h.first_observed_at <= ?)) )`
          : ""
        const params = conditions.length
          ? [
              accountId,
              ...(start ? [start] : []),
              ...(end ? [end] : []),
              start ?? null,
              start ?? null,
              end ?? null,
              end ?? null,
            ]
          : [accountId]
        return db
          .query(
            `SELECT h.endpoint, h.name, h.hardware,
            CASE WHEN h.created_at_source = 'actual' THEN h.created_at ELSE NULL END AS created_at,
            CASE WHEN h.created_at_source = 'actual' THEN h.created_at_source ELSE NULL END AS created_at_source,
            h.first_observed_at, h.last_observed_at, h.active, h.ended_at, h.status,
            h.runtime_id, h.runtime_spec, h.runtime_version
           FROM session_history h WHERE h.account_id = ?${rangeSql} ORDER BY h.endpoint`,
          )
          .all(...params) as {
          endpoint: string
          name: string
          hardware: string
          created_at: string | null
          created_at_source: string | null
          first_observed_at: string
          last_observed_at: string
          active: number
          ended_at: string | null
          status: SessionStatus | null
          runtime_id: string | null
          runtime_spec: string | null
          runtime_version: string | null
        }[]
      })().map((row) => ({
        ...row,
        runtime_spec: (() => {
          if (!row.runtime_spec) return null
          try {
            const parsed = JSON.parse(row.runtime_spec)
            return parsed && typeof parsed === "object" ? parsed : null
          } catch {
            return null
          }
        })(),
        active: row.active === 0 && row.status !== "Ended" ? -1 : row.active,
        ended_at: row.active === 0 && row.status !== "Ended" ? null : row.ended_at,
        status:
          row.active === 0 && row.status !== "Ended"
            ? "Last seen"
            : row.status === "Active" || row.status === "Ended" || row.status === "Last seen"
              ? row.status
              : row.active === 1
                ? "Active"
                : "Last seen",
      }))
      const observedHardware = db
        .query(
          `SELECT endpoint, hardware FROM (
            SELECT endpoint, hardware,
              ROW_NUMBER() OVER (PARTITION BY endpoint ORDER BY observed_at DESC, rowid DESC) AS rank
            FROM session_observations
            WHERE account_id = ?
              AND (? IS NULL OR observed_at >= ?)
              AND (? IS NULL OR observed_at <= ?)
          ) WHERE rank = 1`,
        )
        .all(accountId, start ?? null, start ?? null, end ?? null, end ?? null) as {
        endpoint: string
        hardware: string
      }[]
      const distributionRows = observedHardware.length ? observedHardware : sessions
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
        sessions,
        ...(sessions.length || start || end
          ? {
              hardwareDistribution: (() => {
                const distribution = hardwareDistribution(distributionRows)
                return {
                  scope: {
                    ...(start ? { start } : {}),
                    ...(end ? { end } : {}),
                  },
                  totalEndpoints: distribution.totalEndpoints,
                  byType: distribution.byType,
                  byModel: distribution.byModel,
                  endpoints: distribution.endpoints,
                }
              })(),
            }
          : {}),
      }
    },
    close() {
      db?.close()
    },
  }
}
