import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, expect, test } from "vite-plus/test"

import { loadDeviceSettings, saveDeviceSettings } from "../../../src/bun/settings"
import { DEFAULT_REFRESH_INTERVAL } from "../../../src/refresh-interval"

let directory: string | undefined

afterEach(() => {
  if (directory) rmSync(directory, { recursive: true, force: true })
  directory = undefined
})

test("device refresh interval defaults to one minute", () => {
  directory = mkdtempSync(join(tmpdir(), "co-tray-settings-"))
  expect(loadDeviceSettings(join(directory, "settings.json"))).toEqual({
    refreshInterval: DEFAULT_REFRESH_INTERVAL,
  })
})

test("device refresh interval persists across loads independent of account", () => {
  directory = mkdtempSync(join(tmpdir(), "co-tray-settings-"))
  const path = join(directory, "settings.json")
  saveDeviceSettings(path, { refreshInterval: 300_000 })

  expect(loadDeviceSettings(path)).toEqual({ refreshInterval: 300_000 })
  expect(readFileSync(path, "utf8")).toContain('"refreshInterval":300000')
})

test("invalid persisted refresh interval falls back to default", () => {
  directory = mkdtempSync(join(tmpdir(), "co-tray-settings-"))
  const path = join(directory, "settings.json")
  saveDeviceSettings(path, { refreshInterval: 600_000 })
  saveDeviceSettings(path, { refreshInterval: 123_456 as never })

  expect(loadDeviceSettings(path).refreshInterval).toBe(DEFAULT_REFRESH_INTERVAL)
})
