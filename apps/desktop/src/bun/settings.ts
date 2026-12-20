import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

import {
  DEFAULT_REFRESH_INTERVAL,
  normalizeRefreshInterval,
  type RefreshInterval,
} from "../refresh-interval"

export type DeviceSettings = { refreshInterval: RefreshInterval }

export function loadDeviceSettings(path: string): DeviceSettings {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"))
    if (value !== null && typeof value === "object" && "refreshInterval" in value)
      return { refreshInterval: normalizeRefreshInterval(value.refreshInterval) }
  } catch {}
  return { refreshInterval: DEFAULT_REFRESH_INTERVAL }
}

export function saveDeviceSettings(path: string, settings: DeviceSettings) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(settings) + "\n", "utf8")
}
