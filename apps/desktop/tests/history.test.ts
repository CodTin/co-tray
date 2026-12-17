import { Database } from "bun:sqlite"
import { test, expect } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { createColabData } from "../src/bun/colab-data"
import { createDesktopRefresh } from "../src/bun/desktop-refresh"
import { createHistory } from "../src/bun/history"

test("refresh persists valid balances across restarts without sensitive responses", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-history-"))
  const path = join(dir, "history.sqlite")
  const original = globalThis.fetch
  let balance: unknown = 0
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) => {
      if ((input instanceof Request ? input.url : input.toString()).includes("ccu-info"))
        return Response.json({ currentBalance: balance, secret: "raw-secret-marker" })
      return new Response("private-session-marker", { status: 500 })
    },
    { preconnect: original.preconnect },
  )
  try {
    const data = createColabData(async () => "credential-marker")
    let desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    await desktop.refresh()
    balance = "invalid"
    await desktop.refresh()
    desktop.close()
    balance = 4.5
    desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    desktop.close()
    const db = new Database(path, { readonly: true })
    const rows = db.query("SELECT * FROM balance_history ORDER BY rowid").all() as {
      balance: number
      collected_at: string
    }[]
    db.close()
    expect(rows.map((row) => row.balance)).toEqual([0, 0, 4.5])
    for (const row of rows) expect(new Date(row.collected_at).toISOString()).toBe(row.collected_at)
    const bytes = readFileSync(path).toString("latin1")
    for (const marker of ["raw-secret-marker", "private-session-marker", "credential-marker"])
      expect(bytes).not.toContain(marker)
  } finally {
    globalThis.fetch = original
    rmSync(dir, { recursive: true, force: true })
  }
})

test("refresh retains sessions by endpoint across restarts even when balance fails", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-sessions-"))
  const path = join(dir, "history.sqlite")
  let sessions = [
    {
      endpoint: "one",
      name: "same",
      hardware: "T4",
      createdAt: "2025-01-01T00:00:00Z",
      estimated: true,
    },
    { endpoint: "two", name: "same", hardware: "CPU", raw: "session-secret-marker" },
  ]
  const data = {
    balance: async () => ({ error: "unavailable" }),
    sessions: async () => ({ sessions, complete: true }),
  }
  try {
    let desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    desktop.close()
    sessions = [{ ...sessions[0]!, hardware: "A100" }, sessions[1]!]
    desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    desktop.close()
    const db = new Database(path, { readonly: true })
    const rows = db.query("SELECT * FROM session_history ORDER BY endpoint").all() as any[]
    db.close()
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      endpoint: "one",
      name: "same",
      hardware: "A100",
      created_at: "2025-01-01T00:00:00.000Z",
      created_at_source: "estimated",
    })
    expect(rows[1]).toMatchObject({
      endpoint: "two",
      name: "same",
      created_at: null,
      created_at_source: null,
    })
    expect(readFileSync(path).toString("latin1")).not.toContain("session-secret-marker")
    for (const row of rows) {
      expect(new Date(row.first_observed_at).toISOString()).toBe(row.first_observed_at)
      expect(new Date(row.last_observed_at).toISOString()).toBe(row.last_observed_at)
      expect(row.last_observed_at >= row.first_observed_at).toBe(true)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("unverified session lists do not change activity across restarts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-activity-"))
  const path = join(dir, "history.sqlite")
  let result: any = {
    sessions: [{ endpoint: "one", name: "one", hardware: "CPU" }],
    complete: true,
  }
  const data = { balance: async () => ({ error: "offline" }), sessions: async () => result }
  const rows = () => {
    const db = new Database(path, { readonly: true })
    const records = db.query("SELECT * FROM session_history ORDER BY endpoint").all() as any[]
    db.close()
    return records
  }
  try {
    let desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    expect(rows()[0]).toMatchObject({ active: 1, ended_at: null })
    result = { error: "offline" }
    await desktop.refresh()
    result = { sessions: [], error: "incomplete" }
    await desktop.refresh()
    expect(rows()[0].active).toBe(1)
    result = { sessions: [] }
    await desktop.refresh()
    expect(rows()[0]).toMatchObject({ active: 1, ended_at: null })
    desktop.close()
    desktop = createDesktopRefresh(data, path)
    result = { sessions: [{ endpoint: "one", name: "one", hardware: "T4" }], complete: true }
    await desktop.refresh()
    desktop.close()
    expect(rows()).toHaveLength(1)
    expect(rows()[0]).toMatchObject({
      active: 1,
      ended_at: null,
      hardware: "T4",
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("migrating observations without activity evidence leaves activity unknown", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-migration-"))
  const path = join(dir, "history.sqlite")
  try {
    const old = new Database(path)
    old.run(`CREATE TABLE session_history (endpoint TEXT PRIMARY KEY, name TEXT NOT NULL,
      hardware TEXT NOT NULL, created_at TEXT, created_at_source TEXT,
      first_observed_at TEXT NOT NULL, last_observed_at TEXT NOT NULL)`)
    old.run("INSERT INTO session_history VALUES ('one', 'one', 'CPU', NULL, NULL, 'first', 'last')")
    old.close()
    const desktop = createDesktopRefresh(
      { balance: async () => ({ balance: 0 }), sessions: async () => ({ sessions: [] }) },
      path,
    )
    desktop.close()
    const migrated = new Database(path, { readonly: true })
    expect(migrated.query("SELECT active, ended_at FROM session_history").get()).toEqual({
      active: -1,
      ended_at: null,
    })
    migrated.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history failures do not stop monitoring or overwrite corrupt data", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-corrupt-"))
  const path = join(dir, "history.sqlite")
  writeFileSync(path, "corrupt history")
  const data = { balance: async () => ({ balance: 2 }), sessions: async () => ({ sessions: [] }) }
  try {
    const desktop = createDesktopRefresh(data, path)
    expect((await desktop.refresh()).balance).toMatchObject({ balance: 2 })
    desktop.close()
    expect(readFileSync(path, "utf8")).toBe("corrupt history")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("new history database is private", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-private-"))
  const path = join(dir, "private", "history.sqlite")
  const data = { balance: async () => ({ balance: 2 }), sessions: async () => ({ sessions: [] }) }
  try {
    const desktop = createDesktopRefresh(data, path)
    if (process.platform !== "win32") {
      expect(statSync(path).mode & 0o077).toBe(0)
      expect(statSync(join(dir, "private")).mode & 0o077).toBe(0)
    }
    desktop.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("unverified assignment responses do not mark missing sessions inactive", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-complete-"))
  const path = join(dir, "history.sqlite")
  const original = globalThis.fetch
  let body = '{"assignments":[{"endpoint":"one","accelerator":"","variant":0}]}'
  globalThis.fetch = Object.assign(async () => new Response(body), {
    preconnect: original.preconnect,
  })
  const desktop = createDesktopRefresh(
    createColabData(async () => "mock"),
    path,
  )
  const row = () => {
    const db = new Database(path, { readonly: true })
    const value = db
      .query("SELECT active, ended_at FROM session_history WHERE endpoint = ?")
      .get("one")
    db.close()
    return value
  }
  try {
    const seed = new Database(path)
    seed.run(
      "INSERT INTO session_history (endpoint, name, hardware, first_observed_at, last_observed_at, active, ended_at) VALUES ('one', 'one', 'CPU', '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z', 1, '2025-01-01T00:00:00.000Z')",
    )
    seed.close()
    for (body of [
      '{"assignments":[],"nextPageToken":"next"}',
      '{"assignments":[{}]}',
      '{"assignments":',
    ]) {
      await desktop.refresh()
      expect(row()).toEqual({ active: 1, ended_at: "2025-01-01T00:00:00.000Z" })
    }
    body = '{"assignments":[]}'
    await desktop.refresh()
    expect(row()).toEqual({ active: 1, ended_at: "2025-01-01T00:00:00.000Z" })
  } finally {
    desktop.close()
    globalThis.fetch = original
    rmSync(dir, { recursive: true, force: true })
  }
})

test("incomplete lists cannot reactivate inactive sessions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-incomplete-"))
  const path = join(dir, "history.sqlite")
  let result = { sessions: [{ endpoint: "one", name: "one", hardware: "CPU" }], complete: true }
  const desktop = createDesktopRefresh(
    { balance: async () => ({ error: "offline" }), sessions: async () => result },
    path,
  )
  try {
    await desktop.refresh()
    result = { sessions: [], complete: true }
    await desktop.refresh()
    result = {
      sessions: [
        { endpoint: "one", name: "one", hardware: "T4" },
        { endpoint: "two", name: "two", hardware: "CPU" },
      ],
      complete: false,
    }
    await desktop.refresh()
    desktop.close()
    const db = new Database(path, { readonly: true })
    expect(
      db.query("SELECT endpoint, hardware, active FROM session_history ORDER BY endpoint").all(),
    ).toEqual([
      { endpoint: "one", hardware: "T4", active: 0 },
      { endpoint: "two", hardware: "CPU", active: -1 },
    ])
    db.close()
    result = { sessions: [{ endpoint: "two", name: "two", hardware: "CPU" }], complete: true }
    const reopened = createDesktopRefresh(
      { balance: async () => ({ error: "offline" }), sessions: async () => result },
      path,
    )
    await reopened.refresh()
    reopened.close()
    const verified = new Database(path, { readonly: true })
    expect(
      verified.query("SELECT endpoint, active FROM session_history ORDER BY endpoint").all(),
    ).toEqual([
      { endpoint: "one", active: 0 },
      { endpoint: "two", active: 1 },
    ])
    verified.close()
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("closing prevents late writes and future refreshes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-close-"))
  const path = join(dir, "history.sqlite")
  let release!: (value: { balance: number }) => void
  const updates: unknown[] = []
  const desktop = createDesktopRefresh(
    {
      balance: () =>
        new Promise((resolve) => {
          release = resolve
        }),
      sessions: async () => ({ sessions: [], complete: true }),
    },
    path,
    (value) => updates.push(value),
  )
  try {
    const pending = desktop.refresh()
    desktop.close()
    release({ balance: 1 })
    await pending
    expect(updates).toEqual([])
    await expect(desktop.refresh()).rejects.toThrow("Refresh closed")
    const db = new Database(path, { readonly: true })
    expect(db.query("SELECT count(*) as count FROM balance_history").get()).toEqual({ count: 0 })
    db.close()
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history keeps actual creation times when later observations are estimated", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-history-source-"))
  const path = join(dir, "history.sqlite")
  const history = createHistory(path)
  try {
    history.recordSessions(
      [{ endpoint: "one", name: "one", hardware: "CPU", createdAt: "2025-01-01T00:00:00Z" }],
      true,
      Date.parse("2025-01-02T00:00:00Z"),
    )
    history.recordSessions(
      [
        {
          endpoint: "one",
          name: "one",
          hardware: "T4",
          createdAt: "2025-01-03T00:00:00Z",
          estimated: true,
        },
      ],
      false,
      Date.parse("2025-01-04T00:00:00Z"),
    )
    history.close()
    const db = new Database(path, { readonly: true })
    expect(
      db.query("SELECT created_at, created_at_source, hardware, active FROM session_history").get(),
    ).toEqual({
      created_at: "2025-01-01T00:00:00.000Z",
      created_at_source: "actual",
      hardware: "T4",
      active: 1,
    })
    db.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history rolls back a complete observation if one session cannot be saved", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-history-transaction-"))
  const path = join(dir, "history.sqlite")
  const history = createHistory(path)
  try {
    const session = { endpoint: "one", name: "one", hardware: "CPU" }
    history.recordSessions([session], true, Date.parse("2025-01-01T00:00:00Z"))
    history.recordSessions(
      [
        { ...session, hardware: "T4" },
        { ...session, endpoint: "two", name: null as unknown as string },
      ],
      true,
      Date.parse("2025-01-02T00:00:00Z"),
    )
    history.close()
    const db = new Database(path, { readonly: true })
    expect(db.query("SELECT endpoint, hardware, active FROM session_history").all()).toEqual([
      { endpoint: "one", hardware: "CPU", active: 1 },
    ])
    db.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
