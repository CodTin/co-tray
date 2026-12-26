import { expect, test } from "bun:test"
import { rejects } from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { accountRequests } from "../src/bun/account-rpc"
import { createColabData } from "../src/bun/colab-data"
import { createDesktopAuth } from "../src/bun/desktop-auth"
import { createDesktopRefresh } from "../src/bun/desktop-refresh"
import {
  notificationRequests,
  type NotificationCenter,
  type NotificationMessage,
} from "../src/bun/notifications"
import { createOAuthService } from "../src/bun/oauth-service"
import type { DeviceLanguage } from "../src/device-settings"
import type { AlertEvent, DesktopRPC } from "../src/rpc"

function colabFixture(identity = async () => ({ id: "a", email: "a@example.com" })) {
  const original = globalThis.fetch
  const dir = mkdtempSync(join(tmpdir(), "co-tray-colab-alerts-"))
  const data = {
    ...createColabData(async () => "test-token"),
    identity,
    subscription: async () => null,
  }
  const updates: DesktopRPC["webview"]["messages"]["refreshed"][] = []
  const delivered: AlertEvent[] = []
  const desktop = createDesktopRefresh(
    data,
    join(dir, "history.sqlite"),
    (update) => updates.push(update),
    false,
    undefined,
    (event) => delivered.push(event),
  )
  const response: { currentBalance: number; consumptionRateHourly?: number } = {
    currentBalance: 100,
  }
  const sessions = { status: 200 }
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) =>
      (input instanceof Request ? input.url : input.toString()).includes("ccu-info")
        ? Response.json(response)
        : Response.json({ assignments: [] }, sessions),
    { preconnect: original.preconnect },
  )
  return {
    dir,
    desktop,
    rpc: accountRequests(data, desktop),
    response,
    sessions,
    updates,
    delivered,
    close: () => {
      globalThis.fetch = original
      desktop.close()
      data.stop()
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

function deliveryFixture() {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-notification-alerts-"))
  const messages: NotificationMessage[] = []
  const device = { enabled: true, language: "en" as DeviceLanguage, prompts: 0 }
  const center: Required<NotificationCenter> = {
    status: async () => "authorized",
    request: async () => {
      device.prompts++
    },
    send: async (message) => {
      messages.push(message)
    },
  }
  const notifications = notificationRequests({
    enabled: () => device.enabled,
    save: (enabled) => {
      device.enabled = enabled
    },
    language: () => device.language,
    center,
  })
  const state = { id: "private-id", balance: 4, rate: 0, offline: false, trusted: true }
  const current = () => ({ id: state.id, email: "private@example.com" })
  const data = {
    identity: async () => {
      if (state.offline) throw new CodedError("signInRequired", "private-token")
      return current()
    },
    trustedIdentity: async () => (state.trusted ? current() : undefined),
    subscription: async () => null,
    balance: async () => ({ balance: state.balance, rate: state.rate }),
    sessions: async () => ({ sessions: [], complete: true }),
  }
  const start = () =>
    createDesktopRefresh(
      data,
      join(dir, "history.sqlite"),
      undefined,
      true,
      undefined,
      notifications.deliverAlert,
    )
  const desktop = start()
  const rpc = accountRequests(data, desktop)
  return { dir, desktop, start, rpc, state, messages, device, center, notifications }
}

test("startup delivers each committed threshold once, including after recovery and history cleanup", async () => {
  const { dir, desktop: initial, start, state, messages } = deliveryFixture()
  let desktop = initial
  try {
    desktop.resume()
    await Promise.all([desktop.refresh(), desktop.refresh(true)])
    await desktop.refresh()
    expect(messages).toEqual([
      { title: "CoTray", body: "Balance below 20 CU" },
      { title: "CoTray", body: "Balance below 5 CU" },
    ])
    await desktop.clearHistory("private-id", "alerts")
    desktop.close()
    desktop = start()
    desktop.resume()
    await desktop.refresh()
    expect(messages).toHaveLength(2)
    state.balance = 100
    await desktop.refresh()
    state.balance = 10
    await desktop.refresh()
    expect(messages.slice(2)).toEqual([{ title: "CoTray", body: "Balance below 20 CU" }])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("only credential-bound authorization loss and collection failures reach the device", async () => {
  const { dir, desktop, rpc, state, device, messages } = deliveryFixture()
  try {
    device.language = "zh-CN"
    state.offline = true
    state.trusted = false
    desktop.resume()
    await desktop.refresh()
    expect(messages).toEqual([])
    state.trusted = true
    await desktop.setAlertRules(state.id, {
      ...(await desktop.alertRules()).rules,
      failureEnabled: true,
      rateEnabled: true,
      rateLimit: 2,
      thresholds: [],
    })
    await desktop.refresh()
    await desktop.refresh()
    await desktop.refresh()
    expect(messages).toEqual([
      { title: "CoTray", body: "授权失效，请重新登录" },
      { title: "CoTray", body: "连续 3 次采集失败" },
    ])
    state.offline = false
    state.rate = 3
    state.balance = 0
    await desktop.refresh()
    expect(messages.slice(2)).toEqual([
      { title: "CoTray", body: "余额已耗尽" },
      { title: "CoTray", body: "费率高于 2 CU/小时" },
    ])
    expect((await rpc.alertEvents()).events).toHaveLength(4)
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test.each(["switch", "cancel", "sign out", "lose identity", "disable and re-enable", "quit"])(
  "an outstanding permission check cannot send an old alert after %s",
  async (action) => {
    const { dir, desktop, state, messages, center, notifications } = deliveryFixture()
    const check = Promise.withResolvers<"authorized">()
    try {
      state.balance = 10
      center.status = () => check.promise
      desktop.resume()
      await desktop.refresh()
      center.status = async () => "authorized"
      if (action === "switch" || action === "cancel") {
        await desktop.pauseAndSettle()
        if (action === "switch") {
          state.id = "other"
          desktop.invalidate()
        }
        desktop.resume()
      } else if (action === "sign out") {
        desktop.pause()
        desktop.resume()
      } else if (action === "lose identity") {
        state.offline = true
        state.trusted = false
        await desktop.refresh()
        state.offline = false
      } else if (action === "disable and re-enable") {
        await notifications.setNotificationsEnabled({ enabled: false })
        await notifications.setNotificationsEnabled({ enabled: true })
      } else {
        desktop.close()
      }
      check.resolve("authorized")
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(messages).toEqual([])
      if (action === "quit") return
      state.balance = 4
      await desktop.refresh()
      expect(messages.map(({ body }) => body)).toEqual(
        action === "switch"
          ? ["Balance below 20 CU", "Balance below 5 CU"]
          : ["Balance below 5 CU"],
      )
    } finally {
      desktop.close()
      rmSync(dir, { recursive: true, force: true })
    }
  },
)

test.each(["disabled", "notDetermined", "denied", "lookup failed", "send failed", "send rejected"])(
  "%s leaves panel and unread history intact without prompting or replaying the alert",
  async (failure) => {
    const { dir, desktop, state, messages, center, device, rpc, notifications } = deliveryFixture()
    try {
      state.balance = 10
      desktop.resume()
      await desktop.refresh()
      expect(messages).toHaveLength(1)
      if (failure === "disabled") await notifications.setNotificationsEnabled({ enabled: false })
      if (failure === "notDetermined") center.status = async () => "notDetermined"
      if (failure === "denied") center.status = async () => "denied"
      if (failure === "lookup failed")
        center.status = async () => {
          throw new Error("private lookup error")
        }
      const send = center.send
      if (failure === "send failed")
        center.send = () => {
          throw new Error("private send error")
        }
      if (failure === "send rejected")
        center.send = async () => {
          throw new Error("private send error")
        }
      state.balance = 4
      expect((await desktop.refresh()).balance).toMatchObject({
        balance: 4,
        alerts: [
          { type: "lowBalance", threshold: 20 },
          { type: "lowBalance", threshold: 5 },
        ],
      })
      expect((await rpc.alertEvents()).events).toMatchObject([
        { type: "lowBalance", threshold: 20, read: false },
        { type: "lowBalance", threshold: 5, read: false },
      ])
      center.status = async () => "authorized"
      center.send = send
      await notifications.setNotificationsEnabled({ enabled: true })
      await desktop.refresh()
      expect(device.prompts).toBe(0)
      expect(messages).toEqual([{ title: "CoTray", body: "Balance below 20 CU" }])
    } finally {
      desktop.close()
      rmSync(dir, { recursive: true, force: true })
    }
  },
)

test("repeating the enabled preference keeps an authorized delivery in flight", async () => {
  const { dir, desktop, state, center, messages, notifications } = deliveryFixture()
  const check = Promise.withResolvers<"authorized">()
  try {
    state.balance = 10
    center.status = () => check.promise
    desktop.resume()
    await desktop.refresh()
    center.status = async () => "authorized"
    await notifications.setNotificationsEnabled({ enabled: true })
    check.resolve("authorized")
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(messages).toEqual([{ title: "CoTray", body: "Balance below 20 CU" }])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("quiet delivery follows the device language without another permission request", async () => {
  const { dir, desktop, state, messages, center, device } = deliveryFixture()
  try {
    center.status = async () => "provisional"
    state.balance = 10
    desktop.resume()
    await desktop.refresh()
    device.language = "zh-CN"
    state.balance = 4
    await desktop.refresh()
    expect(messages).toEqual([
      { title: "CoTray", body: "Balance below 20 CU" },
      { title: "CoTray", body: "余额低于 5 CU" },
    ])
    expect(device.prompts).toBe(0)
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("overlapping opt-ins prompt once and denial leaves panel alerts and history intact", async () => {
  const { desktop, rpc, response, close } = colabFixture()
  let prompts = 0
  let enabled = false
  const notifications = notificationRequests({
    enabled: () => enabled,
    save: (value) => {
      enabled = value
    },
    center: {
      status: async () => (prompts ? "denied" : "notDetermined"),
      request: async () => {
        prompts++
      },
    },
  })
  try {
    const enable = () => notifications.setNotificationsEnabled({ enabled: true })
    await Promise.all([enable(), enable()])
    expect(prompts).toBe(1)
    expect(await notifications.notificationSettings()).toEqual({
      enabled: true,
      permission: "denied",
    })
    await desktop.refresh()
    response.currentBalance = 15
    expect((await desktop.refresh()).balance).toMatchObject({
      alerts: [{ type: "lowBalance", threshold: 20 }],
    })
    expect((await rpc.alertEvents()).events).toMatchObject([
      { type: "lowBalance", threshold: 20, value: 15 },
    ])
  } finally {
    close()
  }
})

test("a sessions 401 requests sign-in until a complete recovery reaches subscribed panels", async () => {
  const { desktop, sessions, updates, delivered, close } = colabFixture()
  try {
    sessions.status = 401
    expect(await desktop.refresh()).toMatchObject({
      balance: { balance: 100, authState: "required", alerts: [{ type: "authorizationInvalid" }] },
      sessions: { errorCode: "signInRequired" },
    })
    await desktop.refresh()
    expect(delivered.map((event) => event.type)).toEqual(["authorizationInvalid"])
    sessions.status = 200
    updates.length = 0
    const recovered = await desktop.refresh()
    expect(recovered.balance).not.toHaveProperty("authState")
    expect(recovered.balance).toMatchObject({ alerts: [] })
    expect(updates).toContainEqual(recovered)
  } finally {
    close()
  }
})

test("changing the rate limit waits for new measurements and delivers once per limit", async () => {
  const { desktop, rpc, response, delivered, close } = colabFixture()
  try {
    const configure = (rateLimit: number, rateEnabled = true) =>
      rpc.setAlertRules({
        accountId: "a",
        rules: { thresholds: [], zeroEnabled: true, rateLimit, rateEnabled },
      })
    await configure(5)
    response.consumptionRateHourly = 6
    await desktop.refresh()
    await configure(10)
    delete response.consumptionRateHourly
    expect((await desktop.refresh()).balance).toMatchObject({
      alerts: [],
      rateErrorCode: "rateUnavailable",
    })
    response.consumptionRateHourly = 11
    expect((await desktop.refresh()).balance).toMatchObject({
      alerts: [{ type: "highRate", threshold: 10 }],
    })
    await configure(10, false)
    await desktop.refresh()
    await configure(10)
    await desktop.refresh()
    await configure(5)
    await desktop.refresh()
    response.consumptionRateHourly = 10
    await desktop.refresh()
    await configure(10)
    response.consumptionRateHourly = 11
    await desktop.refresh()
    expect(delivered.map(({ threshold, value }) => [threshold, value])).toEqual([
      [5, 6],
      [10, 11],
      [10, 11],
    ])
    expect((await rpc.alertEvents()).events).toEqual(delivered)
  } finally {
    close()
  }
})

test("an in-flight failed refresh cannot count against a switched account", async () => {
  const { createDesktopRefresh } = await import("../src/bun/desktop-refresh")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-partial-switch-"))
  let account = "a"
  let release!: (value: { error: string }) => void
  let started!: () => void
  const ready = new Promise<void>((resolve) => {
    started = resolve
  })
  let block = true
  const desktop = createDesktopRefresh(
    {
      identity: async () => ({ id: account, email: `${account}@example.com` }),
      balance: async () => ({ balance: 100 }),
      sessions: async () =>
        block
          ? new Promise<{ error: string }>((resolve) => {
              release = resolve
              started()
            })
          : { error: "offline" },
    },
    join(dir, "history.sqlite"),
  )
  try {
    await desktop.setAlertRules(account, {
      ...(await desktop.alertRules()).rules,
      failureEnabled: true,
    })
    const old = desktop.refresh()
    await ready
    desktop.invalidate()
    account = "b"
    block = false
    await desktop.setAlertRules(account, {
      ...(await desktop.alertRules()).rules,
      failureEnabled: true,
    })
    release({ error: "offline" })
    await old
    await desktop.refresh()
    await desktop.refresh()
    expect((await desktop.alertEvents()).events).toEqual([])
    await desktop.refresh()
    expect((await desktop.alertEvents()).events.map((event) => event.type)).toEqual([
      "collectionFailure",
    ])
    account = "a"
    desktop.invalidate()
    expect((await desktop.alertEvents()).events).toEqual([])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a cancelled switch cannot revive an alert edit awaiting account verification", async () => {
  const identity = Promise.withResolvers<{ id: string; email: string }>()
  const { desktop, rpc, close } = colabFixture(() => identity.promise)
  try {
    const pending = rpc.setAlertRules({
      accountId: "a",
      rules: { thresholds: [], zeroEnabled: false },
    })
    await desktop.pauseAndSettle()
    desktop.resume()
    identity.resolve({ id: "a", email: "a@example.com" })
    expect(await pending).toEqual({ errorCode: "alertsCancelled" })
    expect((await rpc.alertRules()).rules?.zeroEnabled).toBe(true)
  } finally {
    close()
  }
})

test("a refresh invalidated by alert cleanup stays cancelled after resuming the same account", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-cleanup-switch-"))
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  let first = true
  const desktop = createDesktopRefresh(
    {
      identity: async () => ({ id: "a", email: "a@example.com" }),
      balance: async () => ({ balance: 9 }),
      sessions: async () => {
        if (first) {
          first = false
          started.resolve()
          await release.promise
        }
        return { sessions: [], complete: true }
      },
    },
    join(dir, "history.sqlite"),
  )
  try {
    const pending = desktop.refresh(true)
    await started.promise
    expect(await desktop.clearHistory("a", "alerts")).toBe(1)
    await desktop.pauseAndSettle()
    desktop.resume()
    const resumed = await desktop.refresh()
    expect(resumed.balance).toMatchObject({
      balance: 9,
      alerts: [{ type: "lowBalance", threshold: 20 }],
    })
    release.resolve()
    expect((await pending).sessions).toEqual({
      errorCode: "refreshCancelled",
      error: expect.any(String),
    })
    expect((await desktop.refresh()).balance).toMatchObject({
      alerts: [{ type: "lowBalance", threshold: 20 }],
    })
    expect((await desktop.alertEvents()).events).toEqual([])
  } finally {
    release.resolve()
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test.each(["cancel", "signOut"])(
  "a switch interrupted by %s while a panel refresh settles respects the surviving account",
  async (action) => {
    const { dir, desktop, response, updates, delivered, close } = colabFixture()
    const clientId = "fixture.apps.googleusercontent.com"
    const store = { load: async () => "test-token", save: async () => {}, delete: async () => {} }
    const oauth = createOAuthService(clientId, store, async () => {})
    const auth = createDesktopAuth({
      clientId,
      hasClientSecret: true,
      configDir: dir,
      configFile: join(dir, "client"),
      oauth,
      refresh: desktop,
      loadRefreshToken: store.load,
      saveClientSecret: async () => {},
      deleteClientSecret: async () => {},
      onSignedOut: () => {},
    })
    try {
      await desktop.refresh()
      const interrupted = desktop.refresh(true)
      const switching = auth.switchAccount()
      const paused = desktop.refresh(true)
      response.currentBalance = 9
      if (action === "signOut") {
        await auth.signOut()
        await switching
        expect((await desktop.refresh()).balance).toMatchObject({ authState: "signedOut" })
        expect(delivered).toEqual([])
        return
      }
      await auth.cancelSignIn()
      expect(await switching).toMatchObject({ errorCode: "signInCancelled" })
      for (const result of [await interrupted, await paused]) {
        expect(result).toMatchObject({
          balance: { errorCode: "refreshCancelled" },
          sessions: { errorCode: "refreshCancelled" },
        })
      }
      const resumed = await desktop.refresh()
      expect(resumed.balance).toMatchObject({
        balance: 9,
        alerts: [{ type: "lowBalance", threshold: 20 }],
      })
      expect(updates).toContainEqual(resumed)
      expect(delivered.map((event) => event.threshold)).toEqual([20])
    } finally {
      oauth.stop()
      close()
    }
  },
)

test("partial failures count once per refresh, recovery resets them, and accounts stay isolated", async () => {
  const { createDesktopRefresh } = await import("../src/bun/desktop-refresh")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-partial-alert-"))
  let account = "a"
  let sessionsFail = true
  let metricsFail = false
  const desktop = createDesktopRefresh(
    {
      identity: async () => ({ id: account, email: `${account}@example.com` }),
      balance: async () => (metricsFail ? { error: "offline" } : { balance: 100, rate: 1 }),
      sessions: async () =>
        sessionsFail ? { error: "offline" } : { sessions: [], complete: true },
    },
    join(dir, "history.sqlite"),
  )
  try {
    await desktop.setAlertRules(account, {
      ...(await desktop.alertRules()).rules,
      failureEnabled: true,
    })
    await Promise.all([desktop.refresh(), desktop.refresh()])
    metricsFail = true
    await desktop.refresh()
    expect((await desktop.alertEvents()).events).toEqual([])
    metricsFail = false
    await desktop.refresh()
    expect((await desktop.alertEvents()).events.map((event) => event.type)).toEqual([
      "collectionFailure",
    ])
    sessionsFail = false
    await desktop.refresh()
    sessionsFail = true
    await desktop.refresh()
    await desktop.refresh()
    expect((await desktop.alertEvents()).events).toHaveLength(1)
    account = "b"
    desktop.invalidate()
    await desktop.setAlertRules(account, {
      ...(await desktop.alertRules()).rules,
      failureEnabled: true,
    })
    await desktop.refresh()
    expect((await desktop.alertEvents()).events).toEqual([])
    account = "a"
    desktop.invalidate()
    await desktop.refresh()
    expect((await desktop.alertEvents()).events.map((event) => event.type)).toEqual([
      "collectionFailure",
      "collectionFailure",
    ])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
import { createAlerts } from "../src/bun/alerts"
import { CodedError } from "../src/errors"

test.each(["before", "during"])("alert writes reject a switch %s verification", async (when) => {
  const { createDesktopRefresh } = await import("../src/bun/desktop-refresh")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-alert-write-"))
  let account = "a"
  let offline = false
  const current = () => ({ id: account, email: `${account}@example.com` })
  const data = {
    identity: async () => {
      if (offline) throw new CodedError("oauthNetwork", "Offline")
      return current()
    },
    trustedIdentity: async () => current(),
    subscription: async () => null,
    balance: async () => ({ balance: 0 }),
    sessions: async () => ({ sessions: [], complete: true }),
  }
  const desktop = createDesktopRefresh(data, join(dir, "history.sqlite"))
  const rpc = accountRequests(data, desktop)
  function switchTo(id: string) {
    account = id
    desktop.invalidate()
  }
  try {
    switchTo("b")
    await desktop.refresh()
    switchTo("a")
    await desktop.refresh()
    const settings = await rpc.alertRules()
    const history = await rpc.alertEvents()
    if (!settings.rules || !history.events) throw new Error("Missing alerts")
    const rules = { ...settings.rules, zeroEnabled: false }
    if (when === "before") switchTo("b")
    const mark = rpc.markAlertHistoryRead({ accountId: history.accountId })
    const save = rpc.setAlertRules({ accountId: settings.accountId, rules })
    if (when === "during") switchTo("b")
    expect(history.accountId).toBe("a")
    expect(settings.accountId).toBe("a")
    expect(await mark).toEqual({ errorCode: "alertsCancelled" })
    expect(await save).toEqual({ errorCode: "alertsCancelled" })
    await desktop.refresh()
    for (const id of ["b", "a"]) {
      switchTo(id)
      expect(await rpc.alertRules()).toEqual({ accountId: id, rules: settings.rules })
      expect((await rpc.alertEvents()).events?.filter((event) => !event.read)).toHaveLength(3)
    }
    offline = true
    expect(await rpc.markAlertHistoryRead({ accountId: "a" })).toEqual({})
    expect(await rpc.setAlertRules({ accountId: "a", rules })).toEqual({ rules })
    expect((await rpc.alertEvents()).events?.every((event) => event.read)).toBe(true)
    expect((await rpc.alertRules()).rules?.zeroEnabled).toBe(false)
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("rule RPC validates rate limits and scopes settings to the signed-in account", async () => {
  const { createDesktopRefresh } = await import("../src/bun/desktop-refresh")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-alert-rpc-"))
  let account = "a"
  const desktop = createDesktopRefresh(
    {
      identity: async () => ({ id: account, email: "a@example.com" }),
      balance: async () => ({}),
      sessions: async () => ({ sessions: [], complete: true }),
    },
    join(dir, "history.sqlite"),
  )
  const rpc = accountRequests(
    {
      identity: async () => ({ id: account, email: "a@example.com" }),
      subscription: async () => null,
    },
    desktop,
  )
  try {
    const initial = (await rpc.alertRules()).rules
    if (!initial) throw new Error("Missing rules")
    expect(
      await rpc.setAlertRules({
        accountId: account,
        rules: { ...initial, rateEnabled: true, rateLimit: -1 },
      }),
    ).toEqual({
      errorCode: "alertsFailed",
    })
    expect(
      (
        await rpc.setAlertRules({
          accountId: account,
          rules: { ...initial, rateEnabled: true, rateLimit: 3 },
        })
      ).rules?.rateLimit,
    ).toBe(3)
    account = "b"
    desktop.invalidate()
    expect((await rpc.alertRules()).rules).toMatchObject({ rateEnabled: false, rateLimit: null })
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("refresh distinguishes network failure from confirmed authorization loss and ignores stale rates", async () => {
  const { createDesktopRefresh } = await import("../src/bun/desktop-refresh")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-alert-refresh-"))
  let outcome = "success"
  const desktop = createDesktopRefresh(
    {
      identity: async () => {
        if (outcome === "auth") throw new CodedError("signInRequired", "Sign in required")
        if (outcome === "network") throw new CodedError("oauthNetwork", "Offline")
        return { id: "a", email: "a@example.com" }
      },
      trustedIdentity: async () => ({ id: "a", email: "a@example.com" }),
      balance: async () => ({ balance: 100, rate: 6 }),
      sessions: async () => ({ sessions: [], complete: true }),
    },
    join(dir, "history.sqlite"),
  )
  try {
    await desktop.setAlertRules("a", {
      ...(await desktop.alertRules()).rules,
      failureEnabled: true,
      rateEnabled: true,
      rateLimit: 5,
    })
    await desktop.refresh()
    outcome = "network"
    await desktop.refresh()
    await desktop.refresh()
    expect((await desktop.alertEvents()).events.map((event) => event.type)).toEqual(["highRate"])
    await desktop.refresh()
    outcome = "auth"
    await desktop.refresh()
    expect((await desktop.alertEvents()).events.map((event) => event.type)).toEqual([
      "highRate",
      "collectionFailure",
      "authorizationInvalid",
    ])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("authorization and consecutive failures are independent and reset on success", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-failures-"))
  const path = join(dir, "history.sqlite")
  let alerts = createAlerts(path, () => new Date("2026-01-02T00:00:00.000Z"))
  try {
    alerts.setRules("a", { ...alerts.rules("a"), failureEnabled: true })
    alerts.observeCollection("a", "failure", "2026-01-01T00:00:00.000Z")
    alerts.observeCollection("a", "failure", "2026-01-01T00:00:00.000Z")
    alerts.close()
    alerts = createAlerts(path, () => new Date("2026-01-02T00:00:00.000Z"))
    alerts.observeCollection("b", "failure", "2026-01-01T00:00:00.000Z")
    alerts.observeCollection("a", "failure", "2026-01-01T00:00:00.000Z")
    alerts.observeCollection("a", "authInvalid", "2026-01-01T00:00:00.000Z")
    alerts.observeCollection("a", "success", "2026-01-01T00:00:00.000Z")
    for (let i = 0; i < 3; i++) alerts.observeCollection("a", "failure", "2026-01-01T00:00:00.000Z")
    expect(alerts.events("a").map((event) => event.type)).toEqual([
      "collectionFailure",
      "authorizationInvalid",
      "collectionFailure",
    ])
    expect(alerts.events("b")).toEqual([])
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("cleared legacy history cannot prove the saved limit fired before upgrade", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-rate-upgrade-"))
  const path = join(dir, "history.sqlite")
  const now = new Date().toISOString()
  let alerts = createAlerts(path)
  try {
    alerts.setRules("a", { ...alerts.rules("a"), rateEnabled: true, rateLimit: 5.5 })
    alerts.transition("a", "rate", true, {
      type: "highRate",
      value: 6,
      threshold: 5.5,
      occurredAt: now,
    })
    alerts.clearEvents("a")
    alerts.setRules("a", { ...alerts.rules("a"), rateLimit: 10 })
    alerts.observeRate("a", undefined, now)
    alerts.close()
    alerts = createAlerts(path)
    alerts.observeRate("a", undefined, now)
    expect(alerts.active("a")).toEqual([])
    expect(alerts.events("a")).toEqual([])
    alerts.observeRate("a", 11, now)
    expect(alerts.events("a")).toMatchObject([{ type: "highRate", threshold: 10, value: 11 }])
    alerts.clearEvents("a")
    alerts.close()
    alerts = createAlerts(path)
    expect(alerts.active("a")).toEqual([{ type: "highRate", threshold: 10 }])
    alerts.observeRate("a", 12, now)
    expect(alerts.events("a")).toEqual([])
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test.each([29, 30, 31])("legacy rate migration respects history age of %i days", (days) => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-rate-cutoff-"))
  const path = join(dir, "history.sqlite")
  const now = new Date("2026-12-31T00:00:00Z")
  let alerts = createAlerts(path, () => now)
  try {
    alerts.setRules("a", { ...alerts.rules("a"), rateEnabled: true, rateLimit: 5 })
    alerts.transition("a", "rate", true, {
      type: "highRate",
      value: 6,
      threshold: 5,
      occurredAt: new Date(now.getTime() - days * 86_400_000).toISOString(),
    })
    alerts.close()
    alerts = createAlerts(path, () => now)
    expect(alerts.active("a")).toHaveLength(days === 29 ? 1 : 0)
    alerts.observeRate("a", 7, now.toISOString())
    expect(alerts.events("a").map((event) => event.value)).toEqual([days === 29 ? 6 : 7])
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("upgrading never attributes an older rate alert to a newly saved limit", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-rate-change-"))
  const path = join(dir, "history.sqlite")
  const now = new Date().toISOString()
  let alerts = createAlerts(path)
  try {
    alerts.setRules("a", { ...alerts.rules("a"), rateEnabled: true, rateLimit: 5 })
    alerts.transition("a", "rate", true, {
      type: "highRate",
      value: 6,
      threshold: 5,
      occurredAt: now,
    })
    alerts.setRules("a", { ...alerts.rules("a"), rateLimit: 10 })
    alerts.close()
    alerts = createAlerts(path)
    expect(alerts.active("a")).toEqual([])
    alerts.observeRate("a", 11, now)
    alerts.setRules("a", { ...alerts.rules("a"), rateLimit: 5 })
    expect(alerts.active("a")).toEqual([{ type: "highRate", threshold: 5 }])
    alerts.observeRate("a", 12, now)
    expect(alerts.events("a").map((event) => event.threshold)).toEqual([5, 10])
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("rate alerts use fresh valid measurements and rearm at the limit", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-rate-"))
  const alerts = createAlerts(
    join(dir, "history.sqlite"),
    () => new Date("2026-01-02T00:00:00.000Z"),
  )
  try {
    alerts.setRules("a", { ...alerts.rules("a"), rateEnabled: true, rateLimit: 5 })
    for (const rate of [undefined, NaN, 5, 6, 7, undefined, 5, 6])
      alerts.observeRate("a", rate, "2026-01-01T00:00:00.000Z")
    expect(alerts.events("a").map((event) => [event.type, event.value])).toEqual([
      ["highRate", 6],
      ["highRate", 6],
    ])
    expect(alerts.events("b")).toEqual([])
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("new accounts enable authorization alerts and disable rate and failure alerts", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-alerts-defaults-"))
  const alerts = createAlerts(join(dir, "history.sqlite"))
  try {
    expect(alerts.rules("a")).toMatchObject({
      authEnabled: true,
      rateEnabled: false,
      rateLimit: null,
      failureEnabled: false,
    })
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("reaching the threshold hides the panel warning without rearming delivery", async () => {
  const { desktop, state, messages, dir } = deliveryFixture()
  try {
    desktop.resume()
    await desktop.setAlertRules(state.id, {
      thresholds: [{ value: 5, enabled: true }],
      zeroEnabled: true,
    })
    const counts = []
    for (const balance of [6, 4, 5, 4, 6, 4]) {
      state.balance = balance
      const snapshot = (await desktop.refresh()).balance
      counts.push("alerts" in snapshot ? snapshot.alerts?.length : undefined)
    }
    expect(counts).toEqual([0, 1, 0, 1, 0, 1])
    expect(messages).toHaveLength(2)
    expect((await desktop.alertEvents()).events).toHaveLength(2)
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a threshold re-arms only after the balance recovers above it", async () => {
  const { desktop, rpc, response, delivered, close } = colabFixture()
  try {
    await rpc.setAlertRules({
      accountId: "a",
      rules: { thresholds: [{ value: 50, enabled: true }], zeroEnabled: false },
    })
    for (const value of [51, 49, 48, 51, 49]) {
      response.currentBalance = value
      await desktop.refresh()
    }
    expect(delivered.map((event) => event.value)).toEqual([49, 49])
    expect((await rpc.alertEvents()).events).toEqual(delivered)
  } finally {
    close()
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
      sessions: async () => ({ sessions: [], complete: true }),
    },
    join(dir, "history.sqlite"),
  )
  try {
    await desktop.setAlertRules(account, {
      thresholds: [{ value: 50, enabled: true }],
      zeroEnabled: true,
    })
    await desktop.refresh()
    value = undefined
    await desktop.refresh()
    expect((await desktop.alertEvents()).events.map((event) => event.value)).toEqual([49])
    desktop.invalidate()
    account = "b"
    expect((await desktop.alertEvents()).events).toEqual([])
    account = "a"
    desktop.invalidate()
    expect((await desktop.alertEvents()).events).toHaveLength(1)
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
    ] as const)
      alerts.transition("a", key, true, { type: "lowBalance", value: 3, threshold: 5, occurredAt })
    alerts.markAllRead("a")
    alerts.close()
    alerts = createAlerts(path, () => new Date("2026-01-02T00:00:00.000Z"))
    expect(
      alerts
        .events("a", new Date("2026-01-31T00:00:00.000Z"))
        .map(({ occurredAt, read }) => [occurredAt, read]),
    ).toEqual([["2026-01-01T00:00:00.001Z", true]])
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("opening and pruning one account never expires another account's alerts", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-alerts-scoped-expiry-"))
  const path = join(dir, "history.sqlite")
  const created = "2026-01-01T00:00:00.000Z"
  const later = "2026-02-01T00:00:00.000Z"
  let alerts = createAlerts(path, () => new Date(created))
  try {
    alerts.observeBalance("a", 1, created)
    alerts.observeBalance("b", 1, created)
    alerts.close()
    alerts = createAlerts(path, () => new Date(later))
    alerts.observeBalance("a", 50, later)
    expect(alerts.events("a")).toEqual([])
    expect(alerts.events("b", new Date(created))).toHaveLength(2)
    expect(alerts.events("b")).toEqual([])
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("offline alert cleanup requires the account bound to the current credentials", async () => {
  const { createDesktopRefresh } = await import("../src/bun/desktop-refresh")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-alerts-offline-"))
  const account = { id: "a", email: "a@example.com" }
  let offline = false
  const data = {
    identity: async () => {
      if (offline) throw new CodedError("oauthNetwork", "Offline")
      return account
    },
    trustedIdentity: async () => account,
    subscription: async () => null,
    balance: async () => ({ balance: 0 }),
    sessions: async () => ({ sessions: [], complete: true }),
  }
  const desktop = createDesktopRefresh(data, join(dir, "history.sqlite"))
  const rpc = accountRequests(data, desktop)
  try {
    await desktop.refresh()
    offline = true
    const history = await rpc.alertEvents()
    if (!history.events) throw new Error("Missing events")
    expect(history.accountId).toBe("a")
    expect(history.events).toHaveLength(3)
    for (const request of [
      { accountId: "b", scope: "alerts" },
      { accountId: "a", scope: "all" },
    ] as const) {
      expect(await rpc.clearHistory(request)).toEqual({
        ok: false,
        errorCode: "historyCleanupCancelled",
      })
    }
    expect(await rpc.clearHistory({ accountId: "a", scope: "alerts" })).toEqual({
      ok: true,
      removed: 3,
    })
    expect(await rpc.alertEvents()).toEqual({ accountId: "a", events: [] })
  } finally {
    desktop.close()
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
      sessions: async () => ({ sessions: [], complete: true }),
    },
    join(dir, "history.sqlite"),
  )
  try {
    await desktop.refresh()
    block = true
    const clear = desktop.clearHistory("a", "alerts")
    desktop.invalidate()
    account = "b"
    resolveIdentity?.({ id: "a", email: "a@example.com" })
    await rejects(clear, /Account operation cancelled/)
    block = false
    account = "a"
    expect((await desktop.alertEvents()).events).toHaveLength(3)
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
    expect(alerts.rules("a")).toMatchObject(rules)
    expect(alerts.events("b")).toHaveLength(2)
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("rule update is cancelled if account changes after identity verification", async () => {
  const { createDesktopRefresh } = await import("../src/bun/desktop-refresh")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-rule-race-"))
  let cancel = false
  const desktop = createDesktopRefresh(
    {
      identity: () =>
        Promise.resolve({ id: "a", email: "a@example.com" }).then((identity) => {
          if (cancel) queueMicrotask(() => queueMicrotask(() => desktop.invalidate()))
          return identity
        }),
      balance: async () => ({ balance: 100 }),
      sessions: async () => ({ sessions: [], complete: true }),
    },
    join(dir, "history.sqlite"),
  )
  try {
    const initial = await desktop.alertRules()
    cancel = true
    await rejects(
      desktop.setAlertRules(initial.accountId, { ...initial.rules, zeroEnabled: false }),
      /Account operation cancelled/,
    )
    cancel = false
    expect(await desktop.alertRules()).toEqual(initial)
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("removed thresholds rearm after recovery before they are readded", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-removed-rule-"))
  const alerts = createAlerts(join(dir, "history.sqlite"))
  try {
    const rule = { thresholds: [{ value: 50, enabled: true }], zeroEnabled: false }
    const now = new Date().toISOString()
    alerts.setRules("a", rule)
    alerts.observeBalance("a", 49, now)
    alerts.setRules("a", { ...rule, thresholds: [] })
    alerts.observeBalance("a", 51, now)
    alerts.setRules("a", rule)
    alerts.observeBalance("a", 49, now)
    expect(alerts.events("a").map((event) => event.value)).toEqual([49, 49])
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("new alert delivery is account-scoped, deduplicated, and stops after unsubscribe", () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-delivery-"))
  const alerts = createAlerts(join(dir, "history.sqlite"))
  try {
    const delivered: unknown[] = []
    const unsubscribe = alerts.subscribe("a", (event) => delivered.push(event))
    const now = new Date().toISOString()
    alerts.observeBalance("a", 4, now)
    alerts.observeBalance("a", 4, now)
    alerts.observeBalance("b", 4, now)
    expect(delivered).toEqual(alerts.events("a"))
    expect(delivered).toHaveLength(2)
    unsubscribe()
    alerts.observeBalance("a", 100, now)
    alerts.observeBalance("a", 4, now)
    expect(delivered).toHaveLength(2)
  } finally {
    alerts.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("returning to an account never revives its old pending deliveries", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-subscription-"))
  let account = "a"
  let balance = 4
  const current: (() => boolean)[] = []
  const desktop = createDesktopRefresh(
    {
      identity: async () => ({ id: account, email: `${account}@example.com` }),
      balance: async () => ({ balance }),
      sessions: async () => ({ sessions: [], complete: true }),
    },
    join(dir, "history.sqlite"),
    undefined,
    false,
    undefined,
    (_, isCurrent) => current.push(isCurrent),
  )
  try {
    await desktop.refresh()
    expect(current.map((check) => check())).toEqual([true, true])
    desktop.invalidate()
    account = "b"
    await desktop.refresh()
    expect(current.map((check) => check())).toEqual([false, false, true, true])
    account = "a"
    desktop.invalidate()
    balance = 100
    await desktop.refresh()
    balance = 4
    await desktop.refresh()
    expect(current.map((check) => check())).toEqual([false, false, false, false, true, true])
  } finally {
    desktop.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
