import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, expect, test } from "vite-plus/test"

import { notificationRequests, type NotificationCenter } from "../../../src/bun/notifications"
import { loadDeviceSettings, saveDeviceSettings } from "../../../src/bun/settings"

let directory: string

afterEach(() => rmSync(directory, { recursive: true, force: true }))

function fixture(center: NotificationCenter | undefined) {
  directory = mkdtempSync(join(tmpdir(), "co-tray-notifications-"))
  const path = join(directory, "settings.json")
  function restart() {
    let settings = loadDeviceSettings(path)
    return notificationRequests({
      enabled: () => settings.notificationsEnabled,
      save: (enabled) => {
        saveDeviceSettings(path, { notificationsEnabled: enabled })
        settings = loadDeviceSettings(path)
      },
      center,
    })
  }
  return { rpc: restart(), restart }
}

test("opening Settings reports current macOS permission without prompting or opting in", async () => {
  let prompted = false
  const { rpc } = fixture({
    status: async () => (prompted ? "authorized" : "notDetermined"),
    request: async () => {
      prompted = true
    },
  })
  expect(await rpc.notificationSettings()).toEqual({ enabled: false, permission: "notDetermined" })
  expect(prompted).toBe(false)
})

test("first opt-in requests permission, then keeps the device switch across restarts and revocation", async () => {
  let permission: "notDetermined" | "denied" | "authorized" = "notDetermined"
  let prompts = 0
  const { rpc, restart } = fixture({
    status: async () => permission,
    request: async () => {
      prompts++
      permission = "authorized"
    },
  })
  expect(await rpc.setNotificationsEnabled({ enabled: true })).toEqual({
    enabled: true,
    permission: "authorized",
  })
  permission = "denied"
  const next = restart()
  expect(await next.notificationSettings()).toEqual({ enabled: true, permission: "denied" })
  await next.setNotificationsEnabled({ enabled: false })
  expect(await restart().notificationSettings()).toEqual({ enabled: false, permission: "denied" })
  expect(await next.setNotificationsEnabled({ enabled: true })).toEqual({
    enabled: true,
    permission: "denied",
  })
  expect(prompts).toBe(1)
})

test("a failed permission lookup blocks opt-in but still allows turning notifications off", async () => {
  let offline = false
  const { rpc, restart } = fixture({
    status: async () => {
      if (offline) throw new Error("private native error")
      return "authorized"
    },
    request: async () => {},
  })
  await rpc.setNotificationsEnabled({ enabled: true })
  offline = true
  expect(await rpc.notificationSettings()).toEqual({ enabled: true, permission: "unavailable" })
  expect(await rpc.setNotificationsEnabled({ enabled: false })).toEqual({
    enabled: false,
    permission: "unavailable",
  })
  expect(await rpc.setNotificationsEnabled({ enabled: true })).toEqual({
    enabled: false,
    permission: "unavailable",
  })
  expect((await restart().notificationSettings()).enabled).toBe(false)
})

test("unsupported desktops cannot opt in", async () => {
  const { rpc } = fixture(undefined)
  expect(await rpc.setNotificationsEnabled({ enabled: true })).toEqual({
    enabled: false,
    permission: "unsupported",
  })
})

test("an authorization error keeps the switch preference and reports actual status with a stable code", async () => {
  const { rpc } = fixture({
    status: async () => "notDetermined",
    request: async () => {
      throw new Error("private native error")
    },
  })
  expect(await rpc.setNotificationsEnabled({ enabled: true })).toEqual({
    enabled: true,
    permission: "notDetermined",
    errorCode: "notificationRequestFailed",
  })
})

test("a device write failure leaves notifications off without triggering a prompt", async () => {
  let prompted = false
  const { rpc } = fixture({
    status: async () => "notDetermined",
    request: async () => {
      prompted = true
    },
  })
  mkdirSync(join(directory, "settings.json"))
  expect(await rpc.setNotificationsEnabled({ enabled: true })).toEqual({
    enabled: false,
    permission: "notDetermined",
    errorCode: "settingsSaveFailed",
  })
  expect(prompted).toBe(false)
})

test("a malformed opt-in cannot trigger an authorization prompt", async () => {
  let prompted = false
  const { rpc } = fixture({
    status: async () => "notDetermined",
    request: async () => {
      prompted = true
    },
  })
  await rpc.setNotificationsEnabled({ enabled: "true" as never })
  expect(prompted).toBe(false)
  expect((await rpc.notificationSettings()).enabled).toBe(false)
})

test("turning off while macOS is checking permission cancels an older opt-in", async () => {
  const check = Promise.withResolvers<"notDetermined">()
  let waiting = true
  let prompted = false
  const { rpc, restart } = fixture({
    status: async () => (waiting ? check.promise : "notDetermined"),
    request: async () => {
      prompted = true
    },
  })
  const previous = rpc.setNotificationsEnabled({ enabled: true })
  waiting = false
  await rpc.setNotificationsEnabled({ enabled: false })
  check.resolve("notDetermined")
  await previous
  expect(prompted).toBe(false)
  expect((await restart().notificationSettings()).enabled).toBe(false)
})

test("reopening Settings and toggling during a pending decision shares the same macOS prompt", async () => {
  const decision = Promise.withResolvers<void>()
  const opened = Promise.withResolvers<void>()
  let prompts = 0
  let decided = false
  const { rpc } = fixture({
    status: async () => (decided ? "denied" : "notDetermined"),
    request: async () => {
      prompts++
      opened.resolve()
      await decision.promise
      decided = true
    },
  })
  const enable = () => rpc.setNotificationsEnabled({ enabled: true })
  const first = enable()
  await opened.promise
  await rpc.setNotificationsEnabled({ enabled: false })
  const second = enable()
  await rpc.notificationSettings()
  decision.resolve()
  await Promise.all([first, second])
  expect(prompts).toBe(1)
  expect(await rpc.notificationSettings()).toEqual({ enabled: true, permission: "denied" })
})
