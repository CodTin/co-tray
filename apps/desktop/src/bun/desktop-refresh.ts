import { Database } from "bun:sqlite"
import { closeSync, mkdirSync, openSync } from "node:fs"
import { dirname } from "node:path"

import type { DesktopRPC } from "../rpc"
import type { createColabData } from "./colab-data"
import { createRefresh } from "./refresh"

export function createDesktopRefresh(
  data: Pick<ReturnType<typeof createColabData>, "balance" | "sessions">,
  path: string,
  onUpdate: (value: DesktopRPC["webview"]["messages"]["refreshed"]) => void = () => {},
) {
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
    insert = db.prepare("INSERT INTO balance_history (collected_at, balance) VALUES (?, ?)")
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
    saveSession = db.prepare(`INSERT INTO session_history
    (endpoint, name, hardware, created_at, created_at_source, first_observed_at, last_observed_at, active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET name = excluded.name, hardware = excluded.hardware,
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
  let generation = 0
  let closed = false
  let lastBalance: { balance: number; updatedAt: string } | undefined
  let lastSessions:
    | {
        sessions: NonNullable<Awaited<ReturnType<typeof data.sessions>>["sessions"]>
        updatedAt: number
      }
    | undefined
  const scheduler = createRefresh(
    async () => {
      const current = generation
      const result = await data.balance()
      if (current !== generation) return { error: "Signed out." }
      if (
        "balance" in result &&
        typeof result.balance === "number" &&
        Number.isFinite(result.balance)
      ) {
        lastBalance = { balance: result.balance, updatedAt: new Date().toISOString() }
        try {
          insert?.run(lastBalance.updatedAt, lastBalance.balance)
        } catch {
          console.error("Unable to save balance history.")
        }
        return lastBalance
      }
      return { ...lastBalance, error: "error" in result ? result.error : "Unable to read balance." }
    },
    async () => {
      const current = generation
      const result = await data.sessions()
      if (current !== generation) return { error: "Signed out." }
      if ("sessions" in result && Array.isArray(result.sessions) && !result.error) {
        lastSessions = { sessions: result.sessions, updatedAt: Date.now() }
        try {
          const observed = new Date(lastSessions.updatedAt).toISOString()
          if (!db || !saveSession) throw new Error("History unavailable")
          const historyDb = db
          const save = saveSession
          historyDb.transaction(() => {
            if (result.complete === true) historyDb.run("UPDATE session_history SET active = 0")
            for (const session of result.sessions!) {
              const created =
                session.createdAt && Number.isFinite(Date.parse(session.createdAt))
                  ? new Date(session.createdAt).toISOString()
                  : null
              save.run(
                session.endpoint,
                session.name,
                session.hardware,
                created,
                created ? (session.estimated ? "estimated" : "actual") : null,
                observed,
                observed,
                result.complete === true ? 1 : -1,
              )
            }
          })()
        } catch {
          console.error("Unable to save session history.")
        }
        return lastSessions
      }
      return { ...lastSessions, error: result.error ?? "Unable to read sessions." }
    },
    onUpdate,
    () => {
      generation++
      lastBalance = undefined
      lastSessions = undefined
    },
  )
  return {
    ...scheduler,
    refresh: (manual = false) =>
      closed ? Promise.reject(new Error("Refresh closed")) : scheduler.refresh(manual),
    start: () => {
      if (!closed) scheduler.start()
    },
    close: () => {
      if (closed) return
      closed = true
      scheduler.stop()
      scheduler.invalidate()
      db?.close()
    },
  }
}
