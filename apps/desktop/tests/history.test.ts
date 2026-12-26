import { Database } from "bun:sqlite"
import { test, expect } from "bun:test"
import { ok, rejects } from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { createAlerts } from "../src/bun/alerts"
import { createColabData } from "../src/bun/colab-data"
import { createDesktopRefresh as createVerifiedDesktopRefresh } from "../src/bun/desktop-refresh"
import { createHistory } from "../src/bun/history"
import { createOAuthService } from "../src/bun/oauth-service"
import { CodedError } from "../src/errors"
import type { BalanceStatus, HistoryBalance, Session, SessionHistory } from "../src/rpc"

async function emptySessions() {
  return { sessions: [], complete: true }
}

test("cleanup discards a session collection already in flight", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-clear-inflight-"))
  let release!: (result: { sessions: Session[]; complete: boolean }) => void
  let started!: () => void
  const waiting = new Promise<void>((resolve) => {
    started = resolve
  })
  const desktop = createVerifiedDesktopRefresh(
    {
      identity: async () => ({ id: "a", email: "a@example.com" }),
      balance: async () => ({ balance: 1 }),
      sessions: () =>
        new Promise((resolve) => {
          release = resolve
          started()
        }),
    },
    join(dir, "history.sqlite"),
  )
  try {
    const pending = desktop.refresh()
    await waiting
    await desktop.clearHistory("a", "sessions")
    release({ sessions: [{ endpoint: "one", name: "one", hardware: "CPU" }], complete: false })
    const result = await pending
    expect(result.sessions).toMatchObject({ errorCode: "refreshCancelled" })
    expect(result.balance.errorCode).not.toBe("signedOut")
    expect((await desktop.queryHistory()).sessions).toEqual([])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test.each(["sessions", "all"] as const)(
  "clearing %s removes observation times from cached active sessions",
  async (scope) => {
    const dir = mkdtempSync(join(tmpdir(), "co-tray-clear-active-"))
    let fail = false
    const desktop = createVerifiedDesktopRefresh(
      {
        identity: async () => ({ id: "a", email: "a@example.com" }),
        balance: async () => ({ balance: 1 }),
        sessions: async () =>
          fail
            ? { error: "offline" }
            : { sessions: [{ endpoint: "one", name: "one", hardware: "CPU" }], complete: false },
      },
      join(dir, "history.sqlite"),
    )
    try {
      const first = await desktop.refresh()
      expect(first.sessions).toMatchObject({ sessions: [{ firstObservedAt: expect.any(String) }] })
      await desktop.clearHistory("a", scope)
      fail = true
      const after = await desktop.refresh()
      ok("sessions" in after.sessions && after.sessions.sessions?.[0], "Expected cached session")
      expect(after.sessions.sessions[0].firstObservedAt).toBeUndefined()
      expect(after.sessions.sessions[0].lastObservedAt).toBeUndefined()
    } finally {
      desktop.close()
      rmSync(dir, { recursive: true, force: true })
    }
  },
)

test("an unavailable window cannot turn a committed cleanup into an RPC failure", async () => {
  const { accountRequests } = await import("../src/bun/account-rpc")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-clear-window-"))
  const data = {
    identity: async () => ({ id: "a", email: "a@example.com" }),
    subscription: async () => null,
    balance: async () => ({ balance: 1 }),
    sessions: emptySessions,
  }
  let connected = true
  const desktop = createVerifiedDesktopRefresh(data, join(dir, "history.sqlite"), () => {
    if (!connected) throw new Error("window closed")
  })
  try {
    const requests = accountRequests(data, desktop)
    await desktop.refresh()
    connected = false
    expect(await requests.clearHistory({ accountId: "a", scope: "all" })).toMatchObject({
      ok: true,
    })
    expect((await requests.history()).samples).toEqual([])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("failed retention cleanup rolls back and keeps the previous period", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-retention-failure-"))
  const path = join(dir, "history.sqlite")
  const desktop = createVerifiedDesktopRefresh(
    {
      identity: async () => ({ id: "a", email: "a@example.com" }),
      balance: async () => ({ balance: 1 }),
      sessions: emptySessions,
    },
    path,
  )
  const db = new Database(path)
  try {
    await desktop.refresh()
    db.run(
      "INSERT INTO balance_history (account_id, collected_at, balance) VALUES ('a', '2020-01-01T00:00:00.000Z', 5)",
    )
    db.run(
      "UPDATE metric_samples SET collected_at = '2020-01-01T00:00:00.000Z' WHERE account_id = 'a'",
    )
    db.run(
      "CREATE TRIGGER reject_retention BEFORE DELETE ON metric_samples BEGIN SELECT RAISE(ABORT, 'blocked'); END",
    )
    const { accountRequests } = await import("../src/bun/account-rpc")
    const requests = accountRequests(
      {
        identity: async () => ({ id: "a", email: "a@example.com" }),
        subscription: async () => null,
      },
      desktop,
    )
    expect(await requests.setHistoryRetention({ accountId: "a", days: 30 })).toEqual({
      errorCode: "settingsSaveFailed",
    })
    expect(await requests.historyRetention({ accountId: "a" })).toEqual({ days: 0 })
    expect((await requests.history()).balances.map(({ balance }) => balance)).toEqual([5, 1])
  } finally {
    db.close()
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("overlapping requests expire each account once per refresh, independent of rule count", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-expiry-cycle-"))
  const path = join(dir, "history.sqlite")
  const desktop = createDesktopRefresh(
    {
      balance: async () => ({ balance: 100 }),
      sessions: emptySessions,
    },
    path,
  )
  const db = new Database(path)
  try {
    await desktop.setHistoryRetention("test-account", 30)
    for (const account of ["test-account", "other"]) {
      db.run(
        "INSERT INTO balance_history(account_id, collected_at, balance) VALUES (?, '2020-01-01', 1)",
        [account],
      )
      db.run(
        "INSERT INTO alert_events(account_id, occurred_at, type) VALUES (?, '2020-01-01', 'lowBalance')",
        [account],
      )
    }
    db.run("CREATE TABLE expiry_log (owner TEXT, source TEXT)")
    for (const [table, columns] of [
      ["balance_history", "collected_at, balance"],
      ["alert_events", "occurred_at, type"],
    ] as const) {
      db.run(`CREATE TRIGGER track_${table} AFTER DELETE ON ${table} BEGIN
        INSERT INTO expiry_log VALUES (OLD.account_id, '${table}');
        INSERT INTO ${table} (account_id, ${columns}) VALUES (OLD.account_id, '2020-01-01', 1);
      END`)
    }
    for (const count of [1, 2]) {
      await Promise.all([desktop.refresh(), desktop.refresh(true)])
      expect(
        db
          .query(
            "SELECT owner, source, count(*) AS count FROM expiry_log GROUP BY owner, source ORDER BY source",
          )
          .all(),
      ).toEqual([
        { owner: "test-account", source: "alert_events", count },
        { owner: "test-account", source: "balance_history", count },
      ])
    }
  } finally {
    db.close()
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("retention uses account and timestamp ranges after upgrading legacy balances", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-expiry-plan-"))
  const path = join(dir, "history.sqlite")
  const db = new Database(path, { create: true })
  db.run("CREATE TABLE balance_history(collected_at TEXT NOT NULL, balance REAL NOT NULL)")
  const desktop = createDesktopRefresh({ balance: async () => ({}), sessions: emptySessions }, path)
  try {
    for (const [table, column, comparison] of [
      ["balance_history", "collected_at", "<"],
      ["alert_events", "occurred_at", "<="],
    ] as const) {
      const plan = db
        .query<{ detail: string }, [string, string]>(
          `EXPLAIN QUERY PLAN DELETE FROM ${table} WHERE account_id = ? AND ${column} ${comparison} ?`,
        )
        .get("test-account", "2020-01-01")
      expect(plan?.detail).toContain(`SEARCH ${table}`)
      expect(plan?.detail).toContain(`account_id=? AND ${column}<?`)
    }
  } finally {
    db.close()
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("an automatic retention failure does not stop new balance or session collection", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-retention-monitoring-"))
  const path = join(dir, "history.sqlite")
  const desktop = createDesktopRefresh(
    {
      balance: async () => ({ balance: 3 }),
      sessions: async () => ({
        sessions: [{ endpoint: "one", name: "one", hardware: "CPU" }],
        complete: false,
      }),
    },
    path,
  )
  const db = new Database(path)
  try {
    await desktop.setHistoryRetention("test-account", 30)
    db.run(
      "INSERT INTO balance_history (account_id, collected_at, balance) VALUES ('test-account', '2020-01-01T00:00:00.000Z', 1)",
    )
    db.run(
      "CREATE TRIGGER reject_expiry BEFORE DELETE ON balance_history BEGIN SELECT RAISE(ABORT, 'blocked'); END",
    )
    expect(await desktop.refresh()).toMatchObject({
      balance: { balance: 3 },
      sessions: { sessions: [{ endpoint: "one" }] },
    })
    db.run("DROP TRIGGER reject_expiry")
    expect(await desktop.queryHistory()).toMatchObject({
      balances: [{ balance: 3 }],
      sessions: [{ endpoint: "one" }],
    })
  } finally {
    db.close()
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("all history cleanup is atomic and preserves alert rules and other accounts", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-all-cleanup-"))
  const path = join(dir, "history.sqlite")
  const history = createHistory(path)
  const alerts = createAlerts(path)
  const db = new Database(path)
  try {
    const now = new Date().toISOString()
    history.recordSample(1, 1, now, "a")
    history.recordSample(2, 2, now, "b")
    alerts.observeBalance("a", 1, now)
    alerts.observeBalance("b", 1, now)
    db.run(
      "CREATE TRIGGER reject_alert_delete BEFORE DELETE ON alert_events BEGIN SELECT RAISE(ABORT, 'blocked'); END",
    )
    expect(() => history.clear("a", "all")).toThrow()
    expect(history.query("a").samples).toHaveLength(1)
    expect(alerts.events("a")).toHaveLength(2)
    db.run("DROP TRIGGER reject_alert_delete")
    history.clear("a", "all")
    history.clear("a", "all")
    expect(history.query("a").samples).toEqual([])
    expect(alerts.events("a")).toEqual([])
    expect(history.query("b").samples).toHaveLength(1)
    expect(alerts.events("b")).toHaveLength(2)
    alerts.observeBalance("a", 1, now)
    expect(alerts.events("a")).toEqual([])
    expect(alerts.rules("a").thresholds).toHaveLength(2)
  } finally {
    db.close()
    alerts.close()
    history.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("Data alert and all cleanup survive restart and collection continues", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-data-alerts-"))
  const path = join(dir, "history.sqlite")
  let account = "a"
  const data = {
    identity: async () => ({ id: account, email: `${account}@example.com` }),
    balance: async () => ({ balance: 1, rate: 1 }),
    sessions: async () => ({
      sessions: [{ endpoint: account, name: account, hardware: "CPU" }],
      complete: false,
    }),
  }
  let desktop = createVerifiedDesktopRefresh(data, path)
  try {
    await desktop.setHistoryRetention("a", 90)
    await desktop.refresh()
    account = "b"
    desktop.invalidate()
    await desktop.refresh()
    account = "a"
    desktop.invalidate()
    await desktop.clearHistory("a", "alerts")
    expect((await desktop.alertEvents()).events).toEqual([])
    expect((await desktop.queryHistory()).samples).toHaveLength(1)
    await desktop.clearHistory("a", "all")
    desktop.close()
    desktop = createVerifiedDesktopRefresh(data, path)
    expect(await desktop.historyRetention("a")).toBe(90)
    expect((await desktop.queryHistory()).samples).toEqual([])
    expect((await desktop.alertEvents()).events).toEqual([])
    await desktop.refresh()
    expect((await desktop.queryHistory()).samples).toHaveLength(1)
    expect((await desktop.alertEvents()).events).toEqual([])
    account = "b"
    desktop.invalidate()
    expect((await desktop.queryHistory()).samples).toHaveLength(1)
    expect((await desktop.alertEvents()).events.length).toBeGreaterThan(0)
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("in-flight all-history cleanup cannot delete after account switch", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-data-switch-"))
  let block = false
  let release!: (identity: { id: string; email: string }) => void
  const desktop = createVerifiedDesktopRefresh(
    {
      identity: () =>
        block
          ? new Promise((resolve) => {
              release = resolve
            })
          : Promise.resolve({ id: "a", email: "a@example.com" }),
      balance: async () => ({ balance: 1 }),
      sessions: emptySessions,
    },
    join(dir, "history.sqlite"),
  )
  try {
    await desktop.refresh()
    block = true
    const pending = desktop.clearHistory("a", "all")
    desktop.invalidate()
    release({ id: "a", email: "a@example.com" })
    await rejects(pending)
    block = false
    expect((await desktop.queryHistory()).samples).toHaveLength(1)
    expect((await desktop.alertEvents()).events.length).toBeGreaterThan(0)
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history retains the last known session name when CLI names are unavailable", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-name-"))
  let name = "Notebook"
  const desktop = createDesktopRefresh(
    {
      balance: async () => ({ balance: 1 }),
      sessions: async () => ({
        sessions: [{ endpoint: "one", name, hardware: "CPU" }],
        complete: false,
      }),
    },
    join(dir, "history.sqlite"),
  )
  try {
    await desktop.refresh()
    name = "?"
    await desktop.refresh()
    expect((await desktop.queryHistory()).sessions).toMatchObject([{ name: "Notebook" }])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history records an identity failure only for the already verified account", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-identity-gap-"))
  let offline = false
  const desktop = createVerifiedDesktopRefresh(
    {
      identity: async () => {
        if (offline) throw new Error("offline")
        return { id: "a", email: "a@example.com" }
      },
      balance: async () => ({ balance: 3, rate: 1 }),
      sessions: emptySessions,
    },
    join(dir, "history.sqlite"),
  )
  try {
    await desktop.refresh()
    offline = true
    await desktop.refresh()
    offline = false
    expect(
      (await desktop.queryHistory()).samples.map(({ balance, rate }) => [balance, rate]),
    ).toEqual([
      [3, 1],
      [null, null],
    ])
    desktop.invalidate()
    offline = true
    await desktop.refresh()
    offline = false
    expect((await desktop.queryHistory()).samples).toHaveLength(2)
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history usage and cleanup preserve other accounts and unowned rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-cleanup-"))
  const path = join(dir, "history.sqlite")
  const history = createHistory(path)
  try {
    history.recordBalance(1, "2025-01-01T00:00:00.000Z", "account-a")
    history.recordBalance(2, "2025-01-01T00:00:00.000Z", "account-b")
    history.recordSample(1, 0.5, "2025-01-01T00:00:00.000Z", "account-a")
    history.recordSample(2, 1.5, "2025-01-01T00:00:00.000Z", "account-b")
    history.recordSessions(
      [{ endpoint: "a", name: "A", hardware: "CPU" }],
      true,
      Date.parse("2025-01-01T00:00:00.000Z"),
      "account-a",
    )
    history.recordSessions(
      [{ endpoint: "b", name: "B", hardware: "GPU" }],
      true,
      Date.parse("2025-01-01T00:00:00.000Z"),
      "account-b",
    )
    const db = new Database(path)
    db.run("INSERT INTO balance_history (collected_at, balance, account_id) VALUES (?, ?, NULL)", [
      "2025-01-01T00:00:00.000Z",
      99,
    ])
    db.run(
      `INSERT INTO session_history
        (account_id, endpoint, name, hardware, first_observed_at, last_observed_at, status)
        VALUES (NULL, ?, ?, ?, ?, ?, 'Last seen')`,
      ["unknown", "Unknown", "CPU", "2025-01-01T00:00:00.000Z", "2025-01-01T00:00:00.000Z"],
    )
    db.close()

    const size = history.databaseSize()
    expect(size).toBeGreaterThan(0)
    expect(history.clear("account-a", "balanceRate")).toBeGreaterThan(0)
    expect(history.databaseSize()).toBe(size)
    expect(history.query("account-a").balances).toEqual([])
    expect(history.query("account-a").samples).toEqual([])
    expect(history.query("account-a").sessions).toHaveLength(1)
    expect(history.query("account-b").balances).toHaveLength(1)
    expect(history.query("account-b").samples).toHaveLength(1)
    expect(history.query("account-b").sessions).toHaveLength(1)

    expect(history.clear("account-a", "sessions")).toBeGreaterThan(0)
    expect(history.query("account-a").sessions).toEqual([])
    expect(history.query("account-b").sessions).toHaveLength(1)
    history.close()

    const remaining = new Database(path, { readonly: true })
    expect(
      remaining
        .query("SELECT COUNT(*) AS count FROM balance_history WHERE account_id IS NULL")
        .get(),
    ).toEqual({ count: 1 })
    expect(
      remaining
        .query("SELECT COUNT(*) AS count FROM session_history WHERE account_id IS NULL")
        .get(),
    ).toEqual({ count: 1 })
    remaining.close()
  } finally {
    history.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("cleanup rejects a changed account before deleting history", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-cleanup-account-"))
  const path = join(dir, "history.sqlite")
  let accountId = "account-a"
  const desktop = createVerifiedDesktopRefresh(
    {
      identity: async () => ({ id: accountId, email: `${accountId}@example.com` }),
      balance: async () => ({ balance: 1 }),
      sessions: emptySessions,
    },
    path,
  )
  try {
    await desktop.refresh()
    accountId = "account-b"
    await rejects(desktop.clearHistory("account-a", "balanceRate"))
    desktop.close()
    const history = createHistory(path)
    try {
      expect(history.query("account-a").balances).toHaveLength(1)
    } finally {
      history.close()
    }
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("runtime specs from an old account cannot enter the new account", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-runtime-account-"))
  let runtimeStartedResolve!: () => void
  const runtimeStarted = new Promise<void>((resolve) => {
    runtimeStartedResolve = resolve
  })
  let release!: (value: {
    listed: boolean
    specs: { variant: string; accelerator: string; shape: string }[]
  }) => void
  const desktop = createVerifiedDesktopRefresh(
    {
      identity: async () => ({ id: "account-a", email: "a@example.com" }),
      balance: async () => ({ balance: 1 }),
      sessions: emptySessions,
      runtimeSpecs: async () => {
        runtimeStartedResolve()
        return new Promise((resolve) => {
          release = resolve
        })
      },
    },
    join(dir, "history.sqlite"),
  )
  try {
    const pending = desktop.queryRuntimeSpecs()
    await runtimeStarted
    desktop.invalidate()
    release({
      listed: true,
      specs: [{ variant: "VARIANT_GPU", accelerator: "OLD", shape: "SHAPE_STANDARD" }],
    })
    expect(await pending).toEqual({
      listed: false,
      specs: [],
      error: "Signed out.",
      errorCode: "signedOut",
    })
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history hides estimated creation times and never ends omitted sessions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-observations-"))
  const path = join(dir, "history.sqlite")
  let sessions: Session[] = [
    {
      endpoint: "one",
      name: "same",
      hardware: "T4",
      createdAt: "2025-01-01T00:00:00Z",
      estimated: true,
    },
    { endpoint: "two", name: "same", hardware: "CPU" },
  ]
  const data = {
    balance: async () => ({ error: "offline" }),
    sessions: async () => ({ sessions, complete: true }),
  }
  let desktop = createDesktopRefresh(data, path)
  try {
    await desktop.refresh()
    sessions = []
    await desktop.refresh()
    desktop.close()
    desktop = createDesktopRefresh(data, path)
    const history = await desktop.queryHistory()
    expect(history.sessions).toHaveLength(2)
    expect(history.sessions).toMatchObject([
      { endpoint: "one", created_at: null, created_at_source: null, ended_at: null, active: 1 },
      { endpoint: "two", created_at: null, ended_at: null, active: 1 },
    ])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history does not expose old unverified session times or inferred endings", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-old-estimate-"))
  const path = join(dir, "history.sqlite")
  try {
    const initial = createHistory(path)
    initial.recordSessions(
      [{ endpoint: "one", name: "one", hardware: "CPU" }],
      true,
      Date.now(),
      "test-account",
    )
    initial.close()
    const db = new Database(path)
    db.run(
      "UPDATE session_history SET created_at = '2025-01-01', created_at_source = 'estimated', active = 0, ended_at = '2025-01-02'",
    )
    db.close()
    const history = createHistory(path)
    expect(history.query("test-account").sessions).toMatchObject([
      { created_at: null, created_at_source: null, active: -1, ended_at: null },
    ])
    history.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

function createDesktopRefresh(
  data:
    | Parameters<typeof createVerifiedDesktopRefresh>[0]
    | Omit<Parameters<typeof createVerifiedDesktopRefresh>[0], "identity">,
  path: string,
  onUpdate?: Parameters<typeof createVerifiedDesktopRefresh>[2],
) {
  return createVerifiedDesktopRefresh(
    { identity: async () => ({ id: "test-account", email: "test@example.com" }), ...data },
    path,
    onUpdate,
  )
}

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
    const rows = db
      .query<HistoryBalance, []>("SELECT balance, collected_at FROM balance_history ORDER BY rowid")
      .all()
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
    sessions = sessions.map((session) =>
      session.endpoint === "one" ? { ...session, hardware: "A100" } : session,
    )
    desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    desktop.close()
    const db = new Database(path, { readonly: true })
    const rows = db
      .query<Pick<SessionHistory, "first_observed_at" | "last_observed_at">, []>(
        "SELECT * FROM session_history ORDER BY endpoint",
      )
      .all()
    db.close()
    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      endpoint: "one",
      name: "same",
      hardware: "A100",
      created_at: null,
      created_at_source: null,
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
  let result: { sessions: Session[]; complete: boolean } | { error: string } = {
    sessions: [{ endpoint: "one", name: "one", hardware: "CPU" }],
    complete: true,
  }
  const data = { balance: async () => ({ error: "offline" }), sessions: async () => result }
  const rows = () => {
    const db = new Database(path, { readonly: true })
    const records = db.query("SELECT * FROM session_history ORDER BY endpoint").all()
    db.close()
    return records
  }
  try {
    let desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    expect(rows()[0]).toMatchObject({ active: 1, ended_at: null })
    result = { error: "offline" }
    await desktop.refresh()
    result = { error: "incomplete" }
    expect((await desktop.refresh()).sessions).toMatchObject({
      error: "incomplete",
      sessions: [{ endpoint: "one" }],
    })
    expect(rows()[0]).toMatchObject({ active: 1 })
    result = { sessions: [], complete: false }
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
      { balance: async () => ({ balance: 0 }), sessions: emptySessions },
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
  const data = { balance: async () => ({ balance: 2 }), sessions: emptySessions }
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
  const data = { balance: async () => ({ balance: 2 }), sessions: emptySessions }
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

test("omitted sessions remain observed across incomplete lists", async () => {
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
      { endpoint: "one", hardware: "T4", active: 1 },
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
      { endpoint: "one", active: 1 },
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
  let started!: () => void
  const balanceStarted = new Promise<void>((resolve) => {
    started = resolve
  })
  const updates: unknown[] = []
  const desktop = createDesktopRefresh(
    {
      balance: () =>
        new Promise((resolve) => {
          release = resolve
          started()
        }),
      sessions: emptySessions,
    },
    path,
    (value) => updates.push(value),
  )
  try {
    const pending = desktop.refresh()
    await balanceStarted
    const updatesBeforeClose = [...updates]
    desktop.close()
    release({ balance: 1 })
    await pending
    expect(updates).toEqual(updatesBeforeClose)
    await rejects(desktop.refresh(), /Refresh closed/)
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
      "test-account",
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
      "test-account",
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

test("history reports Last seen, Active, and explicitly Ended sessions across restart", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-session-status-"))
  const path = join(dir, "history.sqlite")
  const one = { endpoint: "runtime-one", name: "same", hardware: "CPU" }
  try {
    let history = createHistory(path)
    history.recordSessions([one], true, Date.parse("2026-01-01T00:00:00Z"), "account")
    history.recordSessions([], true, Date.parse("2026-01-01T01:00:00Z"), "account")
    expect(history.query("account").sessions).toMatchObject([{ status: "Last seen" }])
    history.recordSessions([one], true, Date.parse("2026-01-01T02:00:00Z"), "account")
    expect(history.query("account").sessions).toMatchObject([{ status: "Active" }])
    history.recordSessions(
      [{ ...one, status: "Ended", endedAt: "2026-01-01T03:00:00Z" }],
      true,
      Date.parse("2026-01-01T03:00:00Z"),
      "account",
    )
    history.close()
    history = createHistory(path)
    expect(history.query("account").sessions).toMatchObject([
      { status: "Ended", ended_at: "2026-01-01T03:00:00.000Z" },
    ])
    history.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history never fabricates ended_at from observation time", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-ended-null-"))
  const path = join(dir, "history.sqlite")
  const history = createHistory(path)
  try {
    history.recordSessions(
      [{ endpoint: "one", name: "one", hardware: "CPU", status: "Ended" }],
      true,
      Date.parse("2026-01-01T01:00:00Z"),
      "account",
    )
    expect(history.query("account").sessions).toMatchObject([{ status: "Ended", ended_at: null }])
  } finally {
    history.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history persists verified runtime metadata and keeps it out of unverified rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-runtime-history-"))
  const path = join(dir, "history.sqlite")
  const history = createHistory(path)
  try {
    history.recordSessions(
      [
        {
          endpoint: "one",
          name: "one",
          hardware: "T4",
          runtimeId: "runtimes/one",
          runtimeSpec: { variant: "VARIANT_GPU", accelerator: "T4", shape: "SHAPE_STANDARD" },
          runtimeVersion: "2026.01",
          runtimeMapping: "verified",
        },
        {
          endpoint: "two",
          name: "two",
          hardware: "CPU",
          runtimeId: "runtimes/two",
          runtimeVersion: "https://proxy.invalid/token",
          runtimeMapping: "unverified",
        },
      ],
      true,
      Date.parse("2026-01-01T01:00:00Z"),
      "account",
    )
    expect(history.query("account").sessions).toMatchObject([
      {
        endpoint: "one",
        runtime_id: "runtimes/one",
        runtime_spec: { variant: "VARIANT_GPU", accelerator: "T4", shape: "SHAPE_STANDARD" },
        runtime_version: "2026.01",
      },
      { endpoint: "two", runtime_id: null, runtime_spec: null, runtime_version: null },
    ])
  } finally {
    history.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("ranged history keeps legacy rows that have no observation samples", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-legacy-range-"))
  const path = join(dir, "history.sqlite")
  const history = createHistory(path)
  const db = new Database(path)
  db.run(
    `INSERT INTO session_history
      (account_id, endpoint, name, hardware, first_observed_at, last_observed_at, active, status)
      VALUES ('account', 'legacy', 'legacy', 'CPU', '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', -1, 'Last seen')`,
  )
  db.close()
  try {
    expect(
      history.query("account", {
        start: "2026-01-01T00:00:00.000Z",
        end: "2026-01-03T00:00:00.000Z",
      }).sessions,
    ).toMatchObject([{ endpoint: "legacy" }])
  } finally {
    history.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("session history filters observations by date and de-duplicates endpoint hardware counts", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-session-range-"))
  const path = join(dir, "history.sqlite")
  const history = createHistory(path)
  try {
    history.recordSessions(
      [{ endpoint: "runtime-one", name: "same", hardware: "A100" }],
      false,
      Date.parse("2026-01-02T10:00:00Z"),
      "account",
    )
    history.recordSessions(
      [{ endpoint: "runtime-one", name: "same", hardware: "A100" }],
      false,
      Date.parse("2026-01-02T10:00:00Z"),
      "account",
    )
    history.recordSessions(
      [{ endpoint: "runtime-two", name: "same", hardware: "CPU" }],
      false,
      Date.parse("2026-01-03T10:00:00Z"),
      "account",
    )
    history.recordSessions(
      [{ endpoint: "runtime-one", name: "same", hardware: "CPU" }],
      false,
      Date.parse("2026-01-03T11:00:00Z"),
      "account",
    )

    const range = history.query("account", {
      start: "2026-01-02T00:00:00.000Z",
      end: "2026-01-02T23:59:59.999Z",
    })
    expect(range.sessions.map(({ endpoint }) => endpoint)).toEqual(["runtime-one"])
    expect(range.hardwareDistribution).toMatchObject({
      totalEndpoints: 1,
      byType: { GPU: 1 },
      byModel: { A100: 1 },
    })

    const db = new Database(path, { readonly: true })
    expect(db.query("SELECT count(*) AS count FROM session_observations").get()).toEqual({
      count: 3,
    })
    db.close()
  } finally {
    history.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history rolls back a complete observation if one session cannot be saved", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-history-transaction-"))
  const path = join(dir, "history.sqlite")
  const history = createHistory(path)
  const db = new Database(path)
  try {
    const session = { endpoint: "one", name: "one", hardware: "CPU" }
    history.recordSessions([session], true, Date.parse("2025-01-01T00:00:00Z"), "test-account")
    db.run(`CREATE TRIGGER reject_session BEFORE INSERT ON session_history
      WHEN NEW.endpoint = 'two' BEGIN SELECT RAISE(ABORT, 'blocked'); END`)
    history.recordSessions(
      [
        { ...session, hardware: "T4" },
        { ...session, endpoint: "two" },
      ],
      true,
      Date.parse("2025-01-02T00:00:00Z"),
      "test-account",
    )
    expect(db.query("SELECT endpoint, hardware, active FROM session_history").all()).toEqual([
      { endpoint: "one", hardware: "CPU", active: 1 },
    ])
  } finally {
    db.close()
    history.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history isolates accounts sharing a session endpoint across restarts", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-accounts-"))
  const path = join(dir, "history.sqlite")
  try {
    let history = createHistory(path)
    history.recordBalance(10, "2025-01-01T00:00:00.000Z", "google-a")
    history.recordSessions(
      [{ endpoint: "same", name: "same", hardware: "T4" }],
      true,
      Date.parse("2025-01-01T00:00:00Z"),
      "google-a",
    )
    history.recordBalance(20, "2025-01-02T00:00:00.000Z", "google-b")
    history.recordSessions(
      [{ endpoint: "same", name: "same", hardware: "CPU" }],
      true,
      Date.parse("2025-01-02T00:00:00Z"),
      "google-b",
    )
    history.close()
    history = createHistory(path)
    expect(history.query("google-a")).toMatchObject({
      balances: [{ balance: 10 }],
      sessions: [{ endpoint: "same", hardware: "T4" }],
    })
    expect(history.query("google-b")).toMatchObject({
      balances: [{ balance: 20 }],
      sessions: [{ endpoint: "same", hardware: "CPU" }],
    })
    expect(history.query("")).toEqual({ balances: [], samples: [], sessions: [] })
    history.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history cleanup keeps exact cutoff records and protects other accounts and unowned rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-retention-boundary-"))
  const path = join(dir, "history.sqlite")
  const now = Date.parse("2026-02-01T00:00:00.000Z")
  const cutoff = "2026-01-02T00:00:00.000Z"
  const old = "2026-01-01T23:59:59.999Z"
  const history = createHistory(path)
  try {
    history.recordBalance(1, old, "account-a")
    history.recordBalance(2, cutoff, "account-a")
    history.recordBalance(3, old, "account-b")
    const unowned = new Database(path)
    unowned.run(
      "INSERT INTO balance_history (collected_at, balance, account_id) VALUES (?, ?, NULL)",
      [old, 4],
    )
    unowned.close()
    history.recordSample(1, 0.5, old, "account-a")
    history.recordSample(2, 0.6, cutoff, "account-a")
    history.recordSample(3, 0.7, old, "account-b")
    history.recordSessions(
      [{ endpoint: "old", name: "old", hardware: "CPU" }],
      false,
      Date.parse(old),
      "account-a",
    )
    history.recordSessions(
      [{ endpoint: "cutoff", name: "cutoff", hardware: "CPU" }],
      false,
      Date.parse(cutoff),
      "account-a",
    )
    history.recordSessions(
      [{ endpoint: "other", name: "other", hardware: "CPU" }],
      false,
      Date.parse(old),
      "account-b",
    )
    history.cleanupExpired("account-a", 30, now)

    expect(history.query("account-a")).toMatchObject({
      balances: [{ collected_at: cutoff, balance: 2 }],
      samples: [{ collected_at: cutoff, balance: 2, rate: 0.6 }],
      sessions: [{ endpoint: "cutoff" }],
    })
    expect(history.query("account-b")).toMatchObject({
      balances: [{ collected_at: old, balance: 3 }],
      samples: [{ collected_at: old, balance: 3, rate: 0.7 }],
      sessions: [{ endpoint: "other" }],
    })
    expect(history.query("account-a").balances).not.toContainEqual({ balance: 1 })
    const db = new Database(path, { readonly: true })
    expect(
      db.query("SELECT count(*) AS count FROM balance_history WHERE account_id IS NULL").get(),
    ).toEqual({ count: 1 })
    expect(
      db
        .query("SELECT count(*) AS count FROM session_observations WHERE account_id = 'account-a'")
        .get(),
    ).toEqual({ count: 1 })
    db.close()
  } finally {
    history.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("shortening retention never expires a different account on switch or restart", async () => {
  const { accountRequests } = await import("../src/bun/account-rpc")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-retention-accounts-"))
  const path = join(dir, "history.sqlite")
  const old = new Date(Date.now() - 31 * 86400000).toISOString()
  let id = "a"
  const data = {
    identity: async () => ({ id, email: id + "@example.com" }),
    subscription: async () => null,
    balance: async () => ({ balance: 3 }),
    sessions: emptySessions,
  }
  const seed = createHistory(path)
  seed.recordBalance(1, old, "a")
  seed.recordBalance(2, old, "b")
  seed.close()
  let desktop = createVerifiedDesktopRefresh(data, path)
  try {
    const requests = accountRequests(data, desktop)
    await desktop.refresh()
    expect(await requests.setHistoryRetention({ accountId: "a", days: 30 })).toEqual({ days: 30 })
    expect((await requests.history()).balances.map(({ balance }) => balance)).toEqual([3])
    desktop.invalidate()
    id = "b"
    await desktop.refresh()
    expect((await requests.history()).balances.map(({ balance }) => balance)).toEqual([2, 3])
    expect(await requests.historyRetention({ accountId: "b" })).toEqual({ days: 0 })
    desktop.close()
    desktop = createVerifiedDesktopRefresh(data, path)
    const restarted = accountRequests(data, desktop)
    expect(await restarted.historyRetention({ accountId: "b" })).toEqual({ days: 0 })
    expect((await restarted.history()).balances.map(({ balance }) => balance)).toEqual([2, 3])
    desktop.invalidate()
    id = "a"
    expect(await restarted.historyRetention({ accountId: "a" })).toEqual({ days: 30 })
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("retention cannot change if the account switches during verification", async () => {
  const { accountRequests } = await import("../src/bun/account-rpc")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-retention-switch-"))
  const path = join(dir, "history.sqlite")
  const account = { id: "a", email: "a@example.com" }
  const pending = Promise.withResolvers<typeof account>()
  let blocked = true
  const data = {
    identity: async () => (blocked ? pending.promise : account),
    subscription: async () => null,
    balance: async () => ({ balance: 3 }),
    sessions: emptySessions,
  }
  const seed = createHistory(path)
  seed.recordBalance(1, "2020-01-01T00:00:00.000Z", "a")
  seed.close()
  const desktop = createVerifiedDesktopRefresh(data, path)
  try {
    const requests = accountRequests(data, desktop)
    const change = requests.setHistoryRetention({ accountId: "a", days: 30 })
    desktop.invalidate()
    pending.resolve(account)
    expect(await change).toEqual({ errorCode: "historyCleanupCancelled" })
    blocked = false
    expect(await requests.setHistoryRetention({ accountId: "b", days: 30 })).toEqual({
      errorCode: "historyCleanupCancelled",
    })
    expect(await requests.historyRetention({ accountId: "a" })).toEqual({ days: 0 })
    expect((await requests.history()).balances.map(({ balance }) => balance)).toEqual([1])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("retention cleanup runs after restart and collection continues", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-retention-restart-"))
  const path = join(dir, "history.sqlite")
  const now = Date.now()
  const old = new Date(now - 31 * 86400000).toISOString()
  const recent = new Date(now - 29 * 86400000).toISOString()
  const seed = createHistory(path)
  seed.setRetentionDays("account", 30)
  seed.recordBalance(1, old, "account")
  seed.recordBalance(2, recent, "account")
  seed.close()
  const desktop = createVerifiedDesktopRefresh(
    {
      identity: async () => ({ id: "account", email: "account@example.com" }),
      balance: async () => ({ balance: 3 }),
      sessions: emptySessions,
    },
    path,
  )
  try {
    await desktop.refresh()
    expect((await desktop.queryHistory()).balances.map(({ balance }) => balance)).toEqual([2, 3])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("shortening retention immediately cleans the currently verified account", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-retention-change-"))
  const path = join(dir, "history.sqlite")
  const old = new Date(Date.now() - 31 * 86400000).toISOString()
  const seed = createHistory(path)
  seed.recordBalance(1, old, "account")
  seed.close()
  const desktop = createVerifiedDesktopRefresh(
    {
      identity: async () => ({ id: "account", email: "account@example.com" }),
      balance: async () => ({ balance: 2 }),
      sessions: emptySessions,
    },
    path,
  )
  try {
    await desktop.refresh()
    expect((await desktop.queryHistory()).balances.map(({ balance }) => balance)).toEqual([1, 2])
    expect(await desktop.setHistoryRetention("account", 30)).toBe(30)
    expect((await desktop.queryHistory()).balances.map(({ balance }) => balance)).toEqual([2])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("refresh records only verified accounts and isolates their history", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-verified-"))
  const path = join(dir, "history.sqlite")
  let identity = ""
  const data = {
    identity: async () => {
      if (!identity) throw new Error("unknown")
      return { id: identity, email: `${identity}@example.com` }
    },
    balance: async () => ({ balance: identity === "a" ? 1 : 2 }),
    sessions: async () => ({
      sessions: [{ endpoint: "same", name: "same", hardware: identity }],
      complete: true,
    }),
  }
  const desktop = createDesktopRefresh(data, path)
  try {
    await desktop.refresh()
    identity = "a"
    await desktop.refresh()
    identity = "b"
    desktop.invalidate()
    await desktop.refresh()
    expect(await desktop.queryHistory()).toMatchObject({
      balances: [{ balance: 2 }],
      sessions: [{ hardware: "b" }],
    })
    identity = "a"
    desktop.invalidate()
    expect(await desktop.queryHistory()).toMatchObject({
      balances: [{ balance: 1 }],
      sessions: [{ hardware: "a" }],
    })
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("legacy observations remain unclaimed through repeated upgrades", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-legacy-"))
  const path = join(dir, "history.sqlite")
  try {
    const old = new Database(path)
    old.run("CREATE TABLE balance_history (collected_at TEXT NOT NULL, balance REAL NOT NULL)")
    old.run("INSERT INTO balance_history VALUES ('old', 7)")
    old.run(
      "CREATE TABLE session_history (endpoint TEXT PRIMARY KEY, name TEXT NOT NULL, hardware TEXT NOT NULL, created_at TEXT, created_at_source TEXT, first_observed_at TEXT NOT NULL, last_observed_at TEXT NOT NULL)",
    )
    old.run(
      "INSERT INTO session_history VALUES ('same', 'same', 'CPU', NULL, NULL, 'first', 'last')",
    )
    old.close()
    for (let i = 0; i < 2; i++) {
      const history = createHistory(path)
      expect(history.query("account")).toEqual({ balances: [], samples: [], sessions: [] })
      history.close()
    }
    const migrated = new Database(path, { readonly: true })
    expect(migrated.query("SELECT account_id, balance FROM balance_history").all()).toEqual([
      { account_id: null, balance: 7 },
    ])
    expect(migrated.query("SELECT account_id, endpoint FROM session_history").all()).toEqual([
      { account_id: null, endpoint: "same" },
    ])
    migrated.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("missing credentials still prompt the user to sign in", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-no-identity-"))
  const desktop = createDesktopRefresh(
    {
      identity: async () => {
        throw new Error("Sign in required")
      },
      balance: async () => ({ balance: 5 }),
      sessions: emptySessions,
    },
    join(dir, "history.sqlite"),
  )
  try {
    expect((await desktop.refresh()).balance).toMatchObject({
      error: "Sign in required. Please sign in again.",
      authState: "required",
    })
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history RPC uses the verified account for matching endpoints", async () => {
  const { defineElectrobunRPC } = await import("../.hutch/devkit/api/sdks/main/entries/rpc")
  const { accountRequests } = await import("../src/bun/account-rpc")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-rpc-"))
  let id = "a"
  const data = {
    identity: async () => ({ id, email: `${id}@example.com` }),
    subscription: async () => null,
    balance: async () => ({ balance: id === "a" ? 1 : 2 }),
    sessions: async () => ({
      sessions: [{ endpoint: "same", name: "same", hardware: id }],
      complete: true,
    }),
  }
  const desktop = createDesktopRefresh(data, join(dir, "history.sqlite"))
  const main = defineElectrobunRPC<import("../src/rpc").DesktopRPC, "bun">("bun", {
    handlers: { requests: accountRequests(data, desktop) },
  })
  const view = defineElectrobunRPC<import("../src/rpc").DesktopRPC, "webview">("webview", {
    handlers: {},
  })
  let receiveMain!: (packet: unknown) => void
  let receiveView!: (packet: unknown) => void
  main.setTransport({
    registerHandler: (handler) => {
      receiveMain = handler
    },
    send: (packet) => receiveView(packet),
  })
  view.setTransport({
    registerHandler: (handler) => {
      receiveView = handler
    },
    send: (packet) => receiveMain(packet),
  })
  try {
    await desktop.refresh()
    id = "b"
    desktop.invalidate()
    await desktop.refresh()
    expect(await view.request.oauthIdentity()).toEqual({ id: "b", email: "b@example.com" })
    expect(await view.request.history()).toMatchObject({
      balances: [{ balance: 2 }],
      sessions: [{ hardware: "b" }],
    })
    id = "a"
    desktop.invalidate()
    expect(await view.request.history()).toMatchObject({
      balances: [{ balance: 1 }],
      sessions: [{ hardware: "a" }],
    })
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history RPC applies retention only to the verified account", async () => {
  const { accountRequests } = await import("../src/bun/account-rpc")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-retention-rpc-"))
  const path = join(dir, "history.sqlite")
  const old = new Date(Date.now() - 31 * 86400000).toISOString()
  const seed = createHistory(path)
  seed.setRetentionDays("account-a", 30)
  seed.recordBalance(1, old, "account-a")
  seed.recordBalance(2, old, "account-b")
  seed.close()
  let id = "account-a"
  const data = {
    identity: async () => ({ id, email: `${id}@example.com` }),
    subscription: async () => null,
    balance: async () => ({ balance: 3 }),
    sessions: emptySessions,
  }
  const desktop = createVerifiedDesktopRefresh(data, path)
  try {
    const requests = accountRequests(data, desktop)
    expect(await requests.history()).toMatchObject({ balances: [] })
    const db = new Database(path, { readonly: true })
    expect(
      db
        .query("SELECT count(*) AS count FROM balance_history WHERE account_id = 'account-b'")
        .get(),
    ).toEqual({ count: 1 })
    db.close()
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history RPC returns a stable error code when loading fails", async () => {
  const { defineElectrobunRPC } = await import("../.hutch/devkit/api/sdks/main/entries/rpc")
  const { accountRequests } = await import("../src/bun/account-rpc")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-history-error-rpc-"))
  const desktop = createDesktopRefresh(
    { balance: async () => ({ balance: 1 }), sessions: emptySessions },
    join(dir, "history.sqlite"),
  )
  const main = defineElectrobunRPC<import("../src/rpc").DesktopRPC, "bun">("bun", {
    handlers: {
      requests: accountRequests(
        {
          identity: async () => ({ id: "account", email: "account@example.com" }),
          subscription: async () => null,
        },
        desktop,
      ),
    },
  })
  const view = defineElectrobunRPC<import("../src/rpc").DesktopRPC, "webview">("webview", {
    handlers: {},
  })
  let receiveMain!: (packet: unknown) => void
  let receiveView!: (packet: unknown) => void
  main.setTransport({
    registerHandler: (handler) => (receiveMain = handler),
    send: (packet) => receiveView(packet),
  })
  view.setTransport({
    registerHandler: (handler) => (receiveView = handler),
    send: (packet) => receiveMain(packet),
  })
  try {
    expect(await view.request.history({ start: "invalid" })).toEqual({
      balances: [],
      samples: [],
      sessions: [],
      errorCode: "historyFailed",
    })
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("late account responses cannot enter the new account history", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-late-"))
  let id = "a"
  let release!: (value: { balance: number }) => void
  let started!: () => void
  const began = new Promise<void>((resolve) => {
    started = resolve
  })
  const updates: unknown[] = []
  const data = {
    identity: async () => ({ id, email: `${id}@example.com` }),
    balance: () =>
      id === "a"
        ? new Promise<{ balance: number }>((resolve) => {
            release = resolve
            started()
          })
        : Promise.resolve({ balance: 2 }),
    sessions: emptySessions,
  }
  const desktop = createDesktopRefresh(data, join(dir, "history.sqlite"), (value) =>
    updates.push(value),
  )
  try {
    const old = desktop.refresh()
    await began
    id = "b"
    desktop.invalidate()
    updates.length = 0
    await desktop.refresh()
    release({ balance: 1 })
    await old
    expect(await desktop.queryHistory()).toMatchObject({ balances: [{ balance: 2 }] })
    expect(updates).not.toContainEqual({ balance: { balance: 1 } })
    id = "a"
    desktop.invalidate()
    expect((await desktop.queryHistory()).balances).toEqual([])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("sign out stops collection, rejects late responses, and restores only the returning account", async () => {
  const { createDesktopAuth } = await import("../src/bun/desktop-auth")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-logout-"))
  let id: string | undefined = "a"
  let release!: (value: { balance: number }) => void
  let started!: () => void
  const began = new Promise<void>((resolve) => {
    started = resolve
  })
  let delayed = false
  const updates: unknown[] = []
  const data = {
    identity: async () => {
      if (!id) throw new Error("Sign in required")
      return { id, email: `${id}@example.com` }
    },
    balance: async () =>
      delayed
        ? new Promise<{ balance: number }>((resolve) => {
            release = resolve
            started()
          })
        : { balance: id === "a" ? 1 : 2 },
    sessions: async () => ({
      sessions: [{ endpoint: "same", name: "same", hardware: id ?? "none" }],
      complete: true,
    }),
  }
  const credentials = {
    load: async () => id,
    save: async (value: string) => {
      id = value
    },
    delete: async () => {
      id = undefined
    },
  }
  const clientId = "example.apps.googleusercontent.com"
  const oauth = createOAuthService(clientId, credentials, async () => {})
  const desktop = createDesktopRefresh(data, join(dir, "history.sqlite"), (value) =>
    updates.push(value),
  )
  const auth = createDesktopAuth({
    clientId,
    hasClientSecret: true,
    configDir: dir,
    configFile: join(dir, "client"),
    oauth: { ...oauth, signIn: () => credentials.save("a") },
    refresh: desktop,
    loadRefreshToken: credentials.load,
    saveClientSecret: async () => {},
    deleteClientSecret: async () => {},
    onSignedOut: () => {},
  })
  try {
    await desktop.refresh()
    id = "b"
    desktop.invalidate()
    await desktop.refresh()
    id = "a"
    desktop.invalidate()
    delayed = true
    const old = desktop.refresh()
    await began
    await auth.signOut()
    updates.length = 0
    release({ balance: 99 })
    await old
    expect(updates).toEqual([])
    await desktop.refresh()
    expect(updates).toEqual([])
    await rejects(desktop.queryHistory())
    expect(await auth.oauthSignedIn()).toBe(false)
    delayed = false
    expect(await auth.signIn({ clientId })).toEqual({})
    const restored = await desktop.queryHistory()
    expect(restored.balances.map((row) => row.balance).every((value) => value === 1)).toBe(true)
    expect(restored.balances.length).toBeGreaterThan(0)
    expect(restored.sessions).toMatchObject([{ hardware: "a" }])
    id = "b"
    desktop.invalidate()
    expect(await desktop.queryHistory()).toMatchObject({
      balances: [{ balance: 2 }],
      sessions: [{ hardware: "b" }],
    })
  } finally {
    desktop.close()
    oauth.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("refresh exposes independent account metrics and their last successful times", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-metrics-"))
  let metrics: BalanceStatus = { balance: 0, rate: 0, assignmentsCount: 0 }
  const desktop = createDesktopRefresh(
    { balance: async () => metrics, sessions: emptySessions },
    join(dir, "history.sqlite"),
  )
  try {
    const first: BalanceStatus = (await desktop.refresh()).balance
    expect(first).toMatchObject({ balance: 0, rate: 0, assignmentsCount: 0 })
    expect(first.updatedAt).toBeDefined()
    expect(first.rateUpdatedAt).toBeDefined()
    expect(first.assignmentsUpdatedAt).toBeDefined()
    metrics = { rate: 2 }
    const second = (await desktop.refresh()).balance
    expect(second).toMatchObject({
      balance: 0,
      rate: 2,
      assignmentsCount: 0,
      updatedAt: first.updatedAt,
      assignmentsUpdatedAt: first.assignmentsUpdatedAt,
      balanceError: expect.any(String),
      assignmentsError: expect.any(String),
    })
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history RPC preserves independent metric samples and gaps across offline restart", async () => {
  const { defineElectrobunRPC } = await import("../.hutch/devkit/api/sdks/main/entries/rpc")
  const { accountRequests } = await import("../src/bun/account-rpc")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-metric-history-"))
  const path = join(dir, "history.sqlite")
  let id = "a"
  let metrics: BalanceStatus = { balance: 0, rate: 0 }
  const data = {
    identity: async () => ({ id, email: `${id}@example.com` }),
    subscription: async () => null,
    balance: async () => metrics,
    sessions: emptySessions,
  }
  let desktop = createDesktopRefresh(data, path)
  try {
    await desktop.refresh()
    metrics = { rate: 2 }
    await desktop.refresh()
    metrics = { balance: 4 }
    await desktop.refresh()
    metrics = { error: "offline" }
    await desktop.refresh()
    id = "b"
    desktop.invalidate()
    metrics = { balance: 99, rate: 9 }
    await desktop.refresh()
    desktop.close()
    id = "a"
    desktop = createDesktopRefresh(data, path)
    const main = defineElectrobunRPC<import("../src/rpc").DesktopRPC, "bun">("bun", {
      handlers: { requests: accountRequests(data, desktop) },
    })
    const view = defineElectrobunRPC<import("../src/rpc").DesktopRPC, "webview">("webview", {
      handlers: {},
    })
    let receiveMain!: (packet: unknown) => void
    let receiveView!: (packet: unknown) => void
    main.setTransport({
      registerHandler: (handler) => {
        receiveMain = handler
      },
      send: (packet) => receiveView(packet),
    })
    view.setTransport({
      registerHandler: (handler) => {
        receiveView = handler
      },
      send: (packet) => receiveMain(packet),
    })
    const result = await view.request.history()
    expect(result.samples).toHaveLength(4)
    expect(result.samples.map(({ balance, rate }) => [balance, rate])).toEqual([
      [0, 0],
      [null, 2],
      [4, null],
      [null, null],
    ])
    expect(
      result.samples.map(({ balance_valid, rate_valid }) => [balance_valid, rate_valid]),
    ).toEqual([
      [1, 1],
      [0, 1],
      [1, 0],
      [0, 0],
    ])
    for (const sample of result.samples)
      expect(new Date(sample.collected_at).toISOString()).toBe(sample.collected_at)
    const [firstSample] = result.samples
    ok(firstSample, "Expected a collected metric sample")
    const at = firstSample.collected_at
    const bounded = await view.request.history({ start: at, end: at })
    expect(bounded.samples).toEqual(result.samples.filter((sample) => sample.collected_at === at))
    expect((await view.request.history({ start: "2100-01-01T00:00:00.000Z" })).samples).toEqual([])
    metrics = { balance: 5, rate: 3 }
    await desktop.refresh()
    expect((await view.request.history()).samples).toHaveLength(5)
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history RPC migrates old balances without inventing rates and applies inclusive account ranges", async () => {
  const { defineElectrobunRPC } = await import("../.hutch/devkit/api/sdks/main/entries/rpc")
  const { accountRequests } = await import("../src/bun/account-rpc")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-old-metrics-"))
  const path = join(dir, "history.sqlite")
  const db = new Database(path)
  db.run(
    "CREATE TABLE balance_history (collected_at TEXT NOT NULL, balance REAL NOT NULL, account_id TEXT)",
  )
  for (const [account, time, balance] of [
    ["a", "2025-01-01T00:00:00.000Z", 1],
    ["a", "2025-01-02T00:00:00.000Z", 2],
    ["a", "2025-01-03T00:00:00.000Z", 3],
    ["b", "2025-01-02T00:00:00.000Z", 99],
  ] as const)
    db.run("INSERT INTO balance_history VALUES (?, ?, ?)", [time, balance, account])
  db.close()
  const data = {
    identity: async () => ({ id: "a", email: "a@example.com" }),
    subscription: async () => null,
    balance: async () => ({ error: "offline" }),
    sessions: emptySessions,
  }
  const desktop = createDesktopRefresh(data, path)
  const main = defineElectrobunRPC<import("../src/rpc").DesktopRPC, "bun">("bun", {
    handlers: { requests: accountRequests(data, desktop) },
  })
  const view = defineElectrobunRPC<import("../src/rpc").DesktopRPC, "webview">("webview", {
    handlers: {},
  })
  let receiveMain!: (packet: unknown) => void
  let receiveView!: (packet: unknown) => void
  main.setTransport({
    registerHandler: (handler) => {
      receiveMain = handler
    },
    send: (packet) => receiveView(packet),
  })
  view.setTransport({
    registerHandler: (handler) => {
      receiveView = handler
    },
    send: (packet) => receiveMain(packet),
  })
  try {
    const result = await view.request.history({
      start: "2025-01-02T08:00:00+08:00",
      end: "2025-01-03T00:00:00Z",
    })
    expect(
      result.samples.map(({ balance, rate, rate_valid }) => [balance, rate, rate_valid]),
    ).toEqual([
      [2, null, 0],
      [3, null, 0],
    ])
    expect(result.balances.map(({ balance }) => balance)).toEqual([2, 3])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("refresh RPC broadcasts progress while an automatic collection is pending", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-progress-"))
  let finish!: (value: { balance: number }) => void
  const updates: { refreshing?: boolean }[] = []
  const desktop = createDesktopRefresh(
    {
      balance: () =>
        new Promise((resolve) => {
          finish = resolve
        }),
      sessions: emptySessions,
    },
    join(dir, "history.sqlite"),
    (value) => updates.push(value),
  )
  try {
    const pending = desktop.refresh()
    await Promise.resolve()
    await Promise.resolve()
    expect(updates.some((value) => value.refreshing === true)).toBe(true)
    finish({ balance: 5 })
    await pending
    expect(updates.at(-1)?.refreshing).toBe(false)
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("offline restart restores only the trusted account's last valid metrics and clears errors on recovery", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-offline-"))
  const path = join(dir, "history.sqlite")
  let account = "A"
  let offline = false
  const data = {
    identity: async () => {
      if (offline) throw new Error("offline")
      return { id: account, email: "test@example.com" }
    },
    trustedIdentity: async () => ({ id: account, email: "test@example.com" }),
    balance: async () => ({ balance: account === "A" ? 11 : 22, rate: account === "A" ? 1 : 2 }),
    sessions: emptySessions,
  }
  try {
    let desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    desktop.close()
    account = "B"
    desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    desktop.close()
    account = "A"
    offline = true
    desktop = createDesktopRefresh(data, path)
    const stale: BalanceStatus = (await desktop.refresh()).balance
    expect(stale).toMatchObject({
      balance: 11,
      rate: 1,
      error: "Unable to verify Google identity.",
      balanceError: "Unable to verify Google identity.",
      rateError: "Unable to verify Google identity.",
    })
    expect(stale.updatedAt).toBeDefined()
    expect(stale.rateUpdatedAt).toBeDefined()
    offline = false
    const recovered: BalanceStatus = (await desktop.refresh()).balance
    expect(recovered).toMatchObject({ balance: 11, rate: 1 })
    expect(recovered.error).toBeUndefined()
    expect(recovered.balanceError).toBeUndefined()
    expect(recovered.rateError).toBeUndefined()
    desktop.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("partial collection failure restores each last valid metric without crossing accounts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-partial-"))
  const path = join(dir, "history.sqlite")
  let account = "A"
  let failure = false
  const data = {
    identity: async () => ({ id: account, email: "test@example.com" }),
    balance: async () =>
      failure ? { rate: 3, error: "Balance unavailable." } : { balance: 13, rate: 2 },
    sessions: emptySessions,
  }
  try {
    let desktop = createDesktopRefresh(data, path)
    await desktop.refresh()
    desktop.close()
    failure = true
    desktop = createDesktopRefresh(data, path)
    const result: BalanceStatus = (await desktop.refresh()).balance
    expect(result).toMatchObject({
      balance: 13,
      rate: 3,
      balanceError: "Balance unavailable.",
    })
    expect(result.rateError).toBeUndefined()
    desktop.close()
    account = "B"
    desktop = createDesktopRefresh(data, path)
    const other: BalanceStatus = (await desktop.refresh()).balance
    expect(other.balance).toBeUndefined()
    desktop.close()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("refresh RPC preserves account isolation and reports coded authorization failures independently of wording", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-coded-identity-"))
  let account = "a"
  let denied = false
  const desktop = createVerifiedDesktopRefresh(
    {
      identity: async () => {
        if (denied) throw new CodedError("permissionDenied", "changed internal diagnostic")
        return { id: account, email: `${account}@example.com` }
      },
      balance: async () => ({ balance: account === "a" ? 8 : 3 }),
      sessions: emptySessions,
    },
    join(dir, "history.sqlite"),
  )
  try {
    expect((await desktop.refresh()).balance).toMatchObject({ balance: 8 })
    denied = true
    const failed = (await desktop.refresh()).balance
    expect(failed).toMatchObject({
      errorCode: "permissionDenied",
      authState: "required",
      balance: 8,
    })
    desktop.invalidate()
    account = "b"
    denied = false
    expect((await desktop.refresh()).balance).toMatchObject({ balance: 3 })
    expect((await desktop.queryHistory()).balances.map((row) => row.balance)).toEqual([3])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("unauthorized identity retains its old message and requests sign in", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-identity-unauthorized-"))
  const desktop = createVerifiedDesktopRefresh(
    {
      identity: async () => {
        throw new CodedError("identityUnauthorized", "changed diagnostic")
      },
      balance: async () => ({ balance: 1 }),
      sessions: emptySessions,
    },
    join(dir, "history.sqlite"),
  )
  try {
    expect((await desktop.refresh()).balance).toMatchObject({
      error: "Unable to verify Google identity.",
      errorCode: "identityFailed",
      authState: "required",
    })
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test.each(["tokenExchange", "keychainSave"] as const)(
  "refresh RPC preserves %s from Colab token acquisition",
  async (code) => {
    const dir = mkdtempSync(join(tmpdir(), "co-tray-token-code-"))
    const data = createColabData(async () => {
      throw new CodedError(code, "internal diagnostic")
    })
    const desktop = createVerifiedDesktopRefresh(
      { ...data, identity: async () => ({ id: "account", email: "a@example.com" }) },
      join(dir, "history.sqlite"),
    )
    try {
      const result = await desktop.refresh()
      expect(result.balance).toMatchObject({ errorCode: code, balanceErrorCode: code })
      expect(result.sessions).toMatchObject({ errorCode: code })
      expect(result.balance.error).not.toContain("internal diagnostic")
    } finally {
      desktop.close()
      data.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  },
)
