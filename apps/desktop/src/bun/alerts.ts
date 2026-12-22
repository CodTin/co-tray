import { Database } from "bun:sqlite"
import { closeSync, mkdirSync, openSync } from "node:fs"
import { dirname } from "node:path"

import type { AlertRules } from "../rpc"

export type AlertEvent = {
  id: number
  type: string
  value: number | null
  threshold: number | null
  occurredAt: string
  read: boolean
}
export type NewAlertEvent = Omit<AlertEvent, "id" | "read">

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
  function prune(at: Date) {
    const cutoff = new Date(at.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString()
    db.run("DELETE FROM alert_events WHERE occurred_at <= ?", [cutoff])
  }
  prune(now())
  function rules(accountId: string): AlertRules {
    const row = db.query("SELECT rules FROM alert_rules WHERE account_id = ?").get(accountId) as {
      rules: string
    } | null
    return row
      ? (JSON.parse(row.rules) as AlertRules)
      : {
          thresholds: [
            { value: 20, enabled: true },
            { value: 5, enabled: true },
          ],
          zeroEnabled: true,
        }
  }
  function transition(accountId: string, key: string, active: boolean, event: NewAlertEvent) {
    if (!accountId || !key) throw new Error("Account and rule are required")
    return db.transaction(() => {
      prune(now())
      const previous = db
        .query("SELECT active FROM alert_states WHERE account_id = ? AND rule_key = ?")
        .get(accountId, key) as { active: number } | null
      if (active && !previous?.active) {
        db.run(
          "INSERT INTO alert_events(account_id, type, value, threshold, occurred_at) VALUES (?, ?, ?, ?, ?)",
          [accountId, event.type, event.value, event.threshold, event.occurredAt],
        )
      }
      db.run(
        "INSERT INTO alert_states(account_id, rule_key, active) VALUES (?, ?, ?) ON CONFLICT(account_id, rule_key) DO UPDATE SET active = excluded.active",
        [accountId, key, Number(active)],
      )
      return active && !previous?.active
    })()
  }
  return {
    rules,
    transition,
    markAllRead(accountId: string) {
      db.run("UPDATE alert_events SET read = 1 WHERE account_id = ?", [accountId])
    },
    clearEvents(accountId: string) {
      db.run("DELETE FROM alert_events WHERE account_id = ?", [accountId])
    },
    active(accountId: string) {
      const current = rules(accountId)
      const rows = db
        .query("SELECT rule_key FROM alert_states WHERE account_id = ? AND active = 1")
        .all(accountId) as { rule_key: string }[]
      const keys = new Set(rows.map((row) => row.rule_key))
      const result: { type: "lowBalance" | "zeroBalance"; threshold: number }[] = current.thresholds
        .filter((rule) => rule.enabled && keys.has(`low:${rule.value}`))
        .map((rule) => ({ type: "lowBalance", threshold: rule.value }))
      if (current.zeroEnabled && keys.has("zero"))
        result.push({ type: "zeroBalance", threshold: 0 })
      return result
    },
    setRules(accountId: string, value: AlertRules) {
      if (
        !accountId ||
        !Array.isArray(value.thresholds) ||
        typeof value.zeroEnabled !== "boolean" ||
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
    observeBalance(accountId: string, balance: number | undefined, occurredAt: string) {
      if (!accountId || balance === undefined || !Number.isFinite(balance)) return
      const configured = rules(accountId)
      const candidates = [
        ...configured.thresholds.map((rule) => ({
          key: `low:${rule.value}`,
          type: "lowBalance",
          threshold: rule.value,
          triggered: rule.enabled && balance < rule.value,
          recovered: balance > rule.value,
        })),
        {
          key: "zero",
          type: "zeroBalance",
          threshold: 0,
          triggered: configured.zeroEnabled && balance <= 0,
          recovered: balance > 0,
        },
      ]
      db.transaction(() => {
        for (const candidate of candidates) {
          if (candidate.triggered || candidate.recovered)
            transition(accountId, candidate.key, candidate.triggered, {
              type: candidate.type,
              value: balance,
              threshold: candidate.threshold,
              occurredAt,
            })
        }
      })()
    },
    events(accountId: string, at = now()): AlertEvent[] {
      prune(at)
      const rows = db
        .query(
          "SELECT id, type, value, threshold, occurred_at, read FROM alert_events WHERE account_id = ? ORDER BY occurred_at, id",
        )
        .all(accountId) as {
        id: number
        type: string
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
      db.close()
    },
  }
}
