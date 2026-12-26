import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, expect, test } from "vite-plus/test"

import {
  loadDeviceSettings,
  saveDeviceSettings,
  setDeviceSettingsRequest,
} from "../../../src/bun/settings"
import { DEFAULT_DEVICE_SETTINGS } from "../../../src/device-settings"
import { DEFAULT_REFRESH_INTERVAL } from "../../../src/refresh-interval"

let directory: string | undefined

test("ordinary device settings cannot bypass explicit notification opt-in", () => {
  const request = setDeviceSettingsRequest((patch) => ({ ...DEFAULT_DEVICE_SETTINGS, ...patch }))
  expect(request({ notificationsEnabled: true } as never)).toEqual({
    errorCode: "settingsSaveFailed",
  })
})

test("settings RPC returns a stable error when saving device preferences fails", () => {
  const request = setDeviceSettingsRequest(() => {
    throw new Error("private database details")
  })
  expect(request({ theme: "dark" })).toEqual({ errorCode: "settingsSaveFailed" })
})

afterEach(() => {
  if (directory) rmSync(directory, { recursive: true, force: true })
  directory = undefined
})

test("device refresh interval defaults to one minute", () => {
  directory = mkdtempSync(join(tmpdir(), "co-tray-settings-"))
  expect(loadDeviceSettings(join(directory, "settings.json"))).toEqual(DEFAULT_DEVICE_SETTINGS)
})

test("a legacy unscoped retention period cannot become another account's preference", () => {
  directory = mkdtempSync(join(tmpdir(), "co-tray-settings-"))
  const path = join(directory, "settings.json")
  writeFileSync(path, JSON.stringify({ historyRetentionDays: 30, language: "zh-CN" }))

  expect(loadDeviceSettings(path)).toEqual({ ...DEFAULT_DEVICE_SETTINGS, language: "zh-CN" })
  expect(loadDeviceSettings(path)).not.toHaveProperty("historyRetentionDays")
})

test("device refresh interval persists across loads independent of account", () => {
  directory = mkdtempSync(join(tmpdir(), "co-tray-settings-"))
  const path = join(directory, "settings.json")
  saveDeviceSettings(path, { refreshInterval: 300_000 })

  expect(loadDeviceSettings(path)).toEqual({
    ...DEFAULT_DEVICE_SETTINGS,
    refreshInterval: 300_000,
  })
  expect(readFileSync(path, "utf8")).toContain('"refreshInterval":300000')
})

test("device language, theme, and tray mode persist independently of account", () => {
  directory = mkdtempSync(join(tmpdir(), "co-tray-settings-"))
  const path = join(directory, "settings.json")
  saveDeviceSettings(path, {
    refreshInterval: DEFAULT_REFRESH_INTERVAL,
    language: "zh-CN",
    theme: "dark",
    trayDisplayMode: "icon+rate",
  })

  expect(loadDeviceSettings(path)).toEqual({
    ...DEFAULT_DEVICE_SETTINGS,
    language: "zh-CN",
    theme: "dark",
    trayDisplayMode: "icon+rate",
  })
})

test("unknown persisted preference values fall back without turning zero into unknown", () => {
  directory = mkdtempSync(join(tmpdir(), "co-tray-settings-"))
  const path = join(directory, "settings.json")
  writeFileSync(
    path,
    JSON.stringify({
      refreshInterval: 0,
      language: "unknown",
      theme: "unknown",
      trayDisplayMode: "unknown",
    }),
  )

  expect(loadDeviceSettings(path)).toEqual(DEFAULT_DEVICE_SETTINGS)
})

test("invalid persisted refresh interval falls back to default", () => {
  directory = mkdtempSync(join(tmpdir(), "co-tray-settings-"))
  const path = join(directory, "settings.json")
  saveDeviceSettings(path, { refreshInterval: 600_000 })
  saveDeviceSettings(path, { refreshInterval: 123_456 as never })

  expect(loadDeviceSettings(path).refreshInterval).toBe(DEFAULT_REFRESH_INTERVAL)
})

test("settings replacement leaves no temporary file behind", () => {
  directory = mkdtempSync(join(tmpdir(), "co-tray-settings-"))
  const path = join(directory, "settings.json")
  saveDeviceSettings(path, { language: "zh-CN" })
  saveDeviceSettings(path, { theme: "dark" })

  expect(loadDeviceSettings(path)).toMatchObject({ language: "zh-CN", theme: "dark" })
  expect(readdirSync(directory).filter((name) => name.includes(".tmp"))).toEqual([])
})
