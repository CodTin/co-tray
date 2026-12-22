import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { createAlerts } from "../src/bun/alerts"

test("a threshold re-arms only after the balance recovers above it", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-alerts-"))
  const alerts = createAlerts(
    join(dir, "history.sqlite"),
    () => new Date("2026-01-02T00:00:00.000Z"),
  )
  try {
    alerts.setRules("a", { thresholds: [{ value: 50, enabled: true }], zeroEnabled: false })
    for (const value of [51, 49, 48, 51, 49])
      alerts.observeBalance("a", value, "2026-01-01T00:00:00.000Z")
    expect(alerts.events("a").map((event) => event.value)).toEqual([49, 49])
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("rules and deduplication survive restart and stay isolated by account", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-alerts-"))
  const path = join(dir, "history.sqlite")
  let alerts = createAlerts(path, () => new Date("2026-01-02T00:00:00.000Z"))
  try {
    alerts.setRules("a", { thresholds: [{ value: 50, enabled: true }], zeroEnabled: true })
    alerts.observeBalance("a", 0, "2026-01-01T00:00:00.000Z")
    alerts.close()
    alerts = createAlerts(path, () => new Date("2026-01-02T00:00:00.000Z"))
    alerts.observeBalance("a", undefined, "2026-01-01T00:01:00.000Z")
    alerts.observeBalance("a", 0, "2026-01-01T00:02:00.000Z")
    alerts.observeBalance("b", 0, "2026-01-01T00:03:00.000Z")
    expect(alerts.rules("a").thresholds).toEqual([{ value: 50, enabled: true }])
    expect(alerts.rules("b").thresholds.map((rule) => rule.value)).toEqual([20, 5])
    expect(alerts.events("a").map((event) => event.type)).toEqual(["lowBalance", "zeroBalance"])
    expect(alerts.events("b")).toHaveLength(3)
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("refresh records only fresh balance values for the verified account", async () => {
  const { createDesktopRefresh } = await import("../src/bun/desktop-refresh")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-alerts-refresh-"))
  let account = "a"
  let value: number | undefined = 49
  const desktop = createDesktopRefresh(
    {
      identity: async () => ({ id: account, email: `${account}@example.com` }),
      balance: async () => (value === undefined ? { error: "offline" } : { balance: value }),
      sessions: async () => ({ sessions: [] }),
    },
    join(dir, "history.sqlite"),
  )
  try {
    await desktop.setAlertRules({ thresholds: [{ value: 50, enabled: true }], zeroEnabled: true })
    await desktop.refresh()
    value = undefined
    await desktop.refresh()
    expect((await desktop.alertEvents()).map((event) => event.value)).toEqual([49])
    desktop.invalidate()
    account = "b"
    expect(await desktop.alertEvents()).toEqual([])
    account = "a"
    desktop.invalidate()
    expect(await desktop.alertEvents()).toHaveLength(1)
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("shared alert events can be marked and cleared without resetting deduplication", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-alerts-events-"))
  const alerts = createAlerts(
    join(dir, "history.sqlite"),
    () => new Date("2026-01-02T00:00:00.000Z"),
  )
  try {
    alerts.transition("a", "other", true, {
      type: "collectionFailure",
      value: null,
      threshold: null,
      occurredAt: "2026-01-01T00:00:00.000Z",
    })
    alerts.transition("a", "other", true, {
      type: "collectionFailure",
      value: null,
      threshold: null,
      occurredAt: "2026-01-01T00:01:00.000Z",
    })
    alerts.transition("b", "other", true, {
      type: "collectionFailure",
      value: null,
      threshold: null,
      occurredAt: "2026-01-01T00:00:00.000Z",
    })
    alerts.markAllRead("a")
    expect(alerts.events("a").map((event) => event.read)).toEqual([true])
    alerts.clearEvents("a")
    alerts.transition("a", "other", true, {
      type: "collectionFailure",
      value: null,
      threshold: null,
      occurredAt: "2026-01-01T00:02:00.000Z",
    })
    expect(alerts.events("a")).toEqual([])
    expect(alerts.events("b")).toHaveLength(1)
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("disabled rules observe recovery without emitting an alert", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-alerts-disabled-"))
  const alerts = createAlerts(
    join(dir, "history.sqlite"),
    () => new Date("2026-01-02T00:00:00.000Z"),
  )
  try {
    const rule = { thresholds: [{ value: 50, enabled: true }], zeroEnabled: false }
    alerts.setRules("a", rule)
    alerts.observeBalance("a", 49, "2026-01-01T00:00:00.000Z")
    alerts.setRules("a", { ...rule, thresholds: [{ value: 50, enabled: false }] })
    alerts.observeBalance("a", 51, "2026-01-01T00:01:00.000Z")
    alerts.setRules("a", rule)
    alerts.observeBalance("a", 49, "2026-01-01T00:02:00.000Z")
    expect(alerts.events("a")).toHaveLength(2)
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("history expires at 30 days and persists scoped read state", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-alerts-retention-"))
  const path = join(dir, "history.sqlite")
  let alerts = createAlerts(path, () => new Date("2026-01-02T00:00:00.000Z"))
  try {
    for (const [key, occurredAt] of [
      ["old", "2026-01-01T00:00:00.000Z"],
      ["edge", "2026-01-01T00:00:00.001Z"],
    ])
      alerts.transition("a", key, true, { type: key, value: 3, threshold: null, occurredAt })
    alerts.markAllRead("a")
    alerts.close()
    alerts = createAlerts(path, () => new Date("2026-01-02T00:00:00.000Z"))
    expect(
      alerts
        .events("a", new Date("2026-01-31T00:00:00.000Z"))
        .map(({ type, read }) => [type, read]),
    ).toEqual([["edge", true]])
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("an in-flight clear is cancelled when the account changes", async () => {
  const { createDesktopRefresh } = await import("../src/bun/desktop-refresh")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-alerts-race-"))
  let account = "a"
  let resolveIdentity: ((identity: { id: string; email: string }) => void) | undefined
  let block = false
  const desktop = createDesktopRefresh(
    {
      identity: () =>
        block
          ? new Promise((resolve) => {
              resolveIdentity = resolve
            })
          : Promise.resolve({ id: account, email: `${account}@example.com` }),
      balance: async () => ({ balance: 0 }),
      sessions: async () => ({ sessions: [] }),
    },
    join(dir, "history.sqlite"),
  )
  try {
    await desktop.refresh()
    block = true
    const clear = desktop.clearAlertHistory()
    desktop.invalidate()
    account = "b"
    resolveIdentity?.({ id: "a", email: "a@example.com" })
    await expect(clear).rejects.toThrow("Alert request cancelled")
    block = false
    account = "a"
    expect(await desktop.alertEvents()).toHaveLength(3)
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("clearing survives restart without resetting rules or rearming alerts", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-alerts-clear-"))
  const path = join(dir, "history.sqlite")
  let alerts = createAlerts(path)
  try {
    const rules = { thresholds: [{ value: 50, enabled: true }], zeroEnabled: false }
    alerts.setRules("a", rules)
    alerts.observeBalance("a", 49, new Date().toISOString())
    alerts.observeBalance("b", 1, new Date().toISOString())
    alerts.clearEvents("a")
    alerts.clearEvents("a")
    alerts.close()
    alerts = createAlerts(path)
    alerts.observeBalance("a", 49, new Date().toISOString())
    expect(alerts.events("a")).toEqual([])
    expect(alerts.rules("a")).toEqual(rules)
    expect(alerts.events("b")).toHaveLength(2)
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
