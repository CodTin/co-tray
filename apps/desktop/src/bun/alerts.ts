import { Database } from "bun:sqlite"
import { closeSync, mkdirSync, openSync } from "node:fs"
import { dirname } from "node:path"

import type { AlertEvent, AlertRules, BalanceStatus } from "../rpc"

export type NewAlertEvent = Omit<AlertEvent, "id" | "read">

const RATE_KEY_PREFIX = "rate:"
function alertCutoff(at: Date) {
  return new Date(at.getTime() - 30 * 86_400_000).toISOString()
}

function rateKey(limit: number) {
  return `${RATE_KEY_PREFIX}${limit}`
}

export function clearAlertEvents(db: Database, accountId: string) {
  if (!accountId) throw new Error("Account is required")
  return db.run("DELETE FROM alert_events WHERE account_id = ?", [accountId]).changes
}

export function createAlerts(path: string, now = () => new Date()) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  try {
    closeSync(openSync(path, "wx", 0o600))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
  }
  const db = new Database(path, { create: true })
  db.run(
    `CREATE TABLE IF NOT EXISTS alert_rules (account_id TEXT PRIMARY KEY, rules TEXT NOT NULL)`,
  )
  db.run(
    `CREATE TABLE IF NOT EXISTS alert_states (account_id TEXT NOT NULL, rule_key TEXT NOT NULL, active INTEGER NOT NULL, PRIMARY KEY(account_id, rule_key))`,
  )
  db.run(
    `CREATE TABLE IF NOT EXISTS alert_events (id INTEGER PRIMARY KEY, account_id TEXT NOT NULL, type TEXT NOT NULL, value REAL, threshold REAL, occurred_at TEXT NOT NULL, read INTEGER NOT NULL DEFAULT 0)`,
  )
  db.run(
    `CREATE TABLE IF NOT EXISTS alert_failures (account_id TEXT PRIMARY KEY, count INTEGER NOT NULL)`,
  )
  db.run(
    "CREATE INDEX IF NOT EXISTS alert_events_account_time ON alert_events(account_id, occurred_at)",
  )
  db.transaction(() => {
    const legacy = db
      .query<{ account_id: string; rate_limit: number | null }, [string]>(
        `SELECT s.account_id, (SELECT threshold FROM alert_events
          WHERE account_id = s.account_id AND type = 'highRate' AND occurred_at > ?
          ORDER BY id DESC LIMIT 1) AS rate_limit
        FROM alert_states s
        WHERE s.rule_key = 'rate' AND s.active = 1`,
      )
      .all(alertCutoff(now()))
    for (const { account_id, rate_limit } of legacy) {
      if (rate_limit != null && Number.isFinite(rate_limit) && rate_limit >= 0)
        db.run(
          "UPDATE OR IGNORE alert_states SET rule_key = ? WHERE account_id = ? AND rule_key = 'rate'",
          [rateKey(rate_limit), account_id],
        )
    }
    db.run("DELETE FROM alert_states WHERE rule_key = 'rate'")
  })()
  function prune(accountId: string, at = now()) {
    if (!accountId) throw new Error("Account is required")
    db.run("DELETE FROM alert_events WHERE account_id = ? AND occurred_at <= ?", [
      accountId,
      alertCutoff(at),
    ])
  }
  const listeners = new Map<string, Set<(event: AlertEvent) => void>>()
  let pending: { accountId: string; event: AlertEvent }[] | undefined
  function deliver(accountId: string, event: AlertEvent) {
    for (const listener of listeners.get(accountId) ?? []) {
      try {
        listener(event)
      } catch {
        console.error("Unable to deliver alert event.")
      }
    }
  }
  function batch(action: () => void) {
    const events: { accountId: string; event: AlertEvent }[] = []
    pending = events
    try {
      db.transaction(action)()
    } finally {
      pending = undefined
    }
    for (const { accountId, event } of events) deliver(accountId, event)
  }
  function rules(accountId: string): AlertRules {
    const row = db.query("SELECT rules FROM alert_rules WHERE account_id = ?").get(accountId) as {
      rules: string
    } | null
    return {
      authEnabled: true,
      rateEnabled: false,
      rateLimit: null,
      failureEnabled: false,
      ...(row
        ? (JSON.parse(row.rules) as AlertRules)
        : {
            thresholds: [
              { value: 20, enabled: true },
              { value: 5, enabled: true },
            ],
            zeroEnabled: true,
          }),
    }
  }
  function transition(accountId: string, key: string, active: boolean, event: NewAlertEvent) {
    if (!accountId || !key) throw new Error("Account and rule are required")
    let created: AlertEvent | undefined
    const changed = db.transaction(() => {
      const previous = db
        .query("SELECT active FROM alert_states WHERE account_id = ? AND rule_key = ?")
        .get(accountId, key) as { active: number } | null
      if (active && !previous?.active) {
        const result = db.run(
          "INSERT INTO alert_events(account_id, type, value, threshold, occurred_at) VALUES (?, ?, ?, ?, ?)",
          [accountId, event.type, event.value, event.threshold, event.occurredAt],
        )
        created = { ...event, id: Number(result.lastInsertRowid), read: false }
      }
      db.run(
        "INSERT INTO alert_states(account_id, rule_key, active) VALUES (?, ?, ?) ON CONFLICT(account_id, rule_key) DO UPDATE SET active = excluded.active",
        [accountId, key, Number(active)],
      )
      return active && !previous?.active
    })()
    if (created) {
      if (pending) pending.push({ accountId, event: created })
      else deliver(accountId, created)
    }
    return changed
  }
  return {
    rules,
    prune,
    transition,
    subscribe(accountId: string, listener: (event: AlertEvent) => void) {
      if (!accountId) throw new Error("Account is required")
      const group = listeners.get(accountId) ?? new Set()
      group.add(listener)
      listeners.set(accountId, group)
      return () => {
        group.delete(listener)
        if (!group.size) listeners.delete(accountId)
      }
    },
    markAllRead(accountId: string) {
      db.run("UPDATE alert_events SET read = 1 WHERE account_id = ?", [accountId])
    },
    clearEvents(accountId: string) {
      clearAlertEvents(db, accountId)
    },
    active(accountId: string, balance?: number) {
      const current = rules(accountId)
      const rows = db
        .query("SELECT rule_key FROM alert_states WHERE account_id = ? AND active = 1")
        .all(accountId) as { rule_key: string }[]
      const keys = new Set(rows.map((row) => row.rule_key))
      const result: NonNullable<BalanceStatus["alerts"]> = current.thresholds
        .filter(
          (rule) =>
            rule.enabled &&
            (balance === undefined || balance < rule.value) &&
            keys.has(`low:${rule.value}`),
        )
        .map((rule) => ({ type: "lowBalance", threshold: rule.value }))
      if (current.zeroEnabled && keys.has("zero"))
        result.push({ type: "zeroBalance", threshold: 0 })
      if (current.rateEnabled && current.rateLimit != null && keys.has(rateKey(current.rateLimit)))
        result.push({ type: "highRate", threshold: current.rateLimit })
      if (current.authEnabled && keys.has("auth"))
        result.push({ type: "authorizationInvalid", threshold: null })
      if (current.failureEnabled && keys.has("failure"))
        result.push({ type: "collectionFailure", threshold: 3 })
      return result
    },
    setRules(accountId: string, value: AlertRules) {
      if (
        !accountId ||
        !Array.isArray(value.thresholds) ||
        typeof value.zeroEnabled !== "boolean" ||
        (value.authEnabled !== undefined && typeof value.authEnabled !== "boolean") ||
        (value.rateEnabled !== undefined && typeof value.rateEnabled !== "boolean") ||
        (value.failureEnabled !== undefined && typeof value.failureEnabled !== "boolean") ||
        (value.rateLimit != null && (!Number.isFinite(value.rateLimit) || value.rateLimit < 0)) ||
        (value.rateEnabled === true && value.rateLimit == null) ||
        value.thresholds.some(
          (rule) =>
            !Number.isFinite(rule.value) || rule.value <= 0 || typeof rule.enabled !== "boolean",
        ) ||
        new Set(value.thresholds.map((rule) => rule.value)).size !== value.thresholds.length
      )
        throw new Error("Invalid alert rules")
      db.run(
        "INSERT INTO alert_rules(account_id, rules) VALUES (?, ?) ON CONFLICT(account_id) DO UPDATE SET rules = excluded.rules",
        [accountId, JSON.stringify(value)],
      )
    },
    observeCollection(
      accountId: string,
      outcome: "success" | "failure" | "authInvalid",
      occurredAt: string,
    ) {
      if (!accountId) return
      batch(() => {
        const configured = rules(accountId)
        const previous = db
          .query("SELECT count FROM alert_failures WHERE account_id = ?")
          .get(accountId) as { count: number } | null
        const count = outcome === "success" ? 0 : Math.min((previous?.count ?? 0) + 1, 3)
        db.run(
          "INSERT INTO alert_failures(account_id, count) VALUES (?, ?) ON CONFLICT(account_id) DO UPDATE SET count = excluded.count",
          [accountId, count],
        )
        if (outcome === "success" || configured.failureEnabled)
          transition(
            accountId,
            "failure",
            outcome !== "success" && count >= 3 && !!configured.failureEnabled,
            {
              type: "collectionFailure",
              value: count,
              threshold: 3,
              occurredAt,
            },
          )
        if (outcome === "success" || (outcome === "authInvalid" && configured.authEnabled))
          transition(accountId, "auth", outcome === "authInvalid" && !!configured.authEnabled, {
            type: "authorizationInvalid",
            value: null,
            threshold: null,
            occurredAt,
          })
      })
    },
    observeRate(accountId: string, rate: number | undefined, occurredAt: string) {
      if (!accountId || rate === undefined || !Number.isFinite(rate) || rate < 0) return
      const configured = rules(accountId)
      const limit = configured.rateLimit
      db.run(
        "DELETE FROM alert_states WHERE account_id = ? AND rule_key LIKE ? AND CAST(substr(rule_key, ?) AS REAL) >= ?",
        [accountId, `${RATE_KEY_PREFIX}%`, RATE_KEY_PREFIX.length + 1, rate],
      )
      if (limit != null && configured.rateEnabled && rate > limit)
        transition(accountId, rateKey(limit), true, {
          type: "highRate",
          value: rate,
          threshold: limit,
          occurredAt,
        })
    },
    observeBalance(accountId: string, balance: number | undefined, occurredAt: string) {
      if (!accountId || balance === undefined || !Number.isFinite(balance)) return
      const configured = rules(accountId)
      const candidates = [
        ...configured.thresholds.map((rule) => ({
          key: `low:${rule.value}`,
          type: "lowBalance" as const,
          threshold: rule.value,
          triggered: rule.enabled && balance < rule.value,
          recovered: balance > rule.value,
        })),
        {
          key: "zero",
          type: "zeroBalance" as const,
          threshold: 0,
          triggered: configured.zeroEnabled && balance <= 0,
          recovered: balance > 0,
        },
      ]
      batch(() => {
        const previous = db
          .query(
            "SELECT rule_key FROM alert_states WHERE account_id = ? AND active = 1 AND rule_key LIKE 'low:%'",
          )
          .all(accountId) as { rule_key: string }[]
        for (const row of previous) {
          const threshold = Number(row.rule_key.slice(4))
          if (balance > threshold)
            transition(accountId, row.rule_key, false, {
              type: "lowBalance",
              value: balance,
              threshold,
              occurredAt,
            })
        }
        for (const candidate of candidates) {
          if (candidate.triggered || candidate.recovered)
            transition(accountId, candidate.key, candidate.triggered, {
              type: candidate.type,
              value: balance,
              threshold: candidate.threshold,
              occurredAt,
            })
        }
      })
    },
    events(accountId: string, at = now()): AlertEvent[] {
      prune(accountId, at)
      const rows = db
        .query(
          "SELECT id, type, value, threshold, occurred_at, read FROM alert_events WHERE account_id = ? ORDER BY occurred_at, id",
        )
        .all(accountId) as {
        id: number
        type: AlertEvent["type"]
        value: number | null
        threshold: number | null
        occurred_at: string
        read: number
      }[]
      return rows.map((row) => ({
        id: row.id,
        type: row.type,
        value: row.value,
        threshold: row.threshold,
        occurredAt: row.occurred_at,
        read: Boolean(row.read),
      }))
    },
    close() {
      listeners.clear()
      db.close()
    },
  }
}
