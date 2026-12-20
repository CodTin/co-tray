import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

import {
  normalizeDeviceSettings,
  type DeviceSettings,
  type DeviceSettingsPatch,
} from "../device-settings"

export type { DeviceSettings, DeviceSettingsPatch } from "../device-settings"

export function loadDeviceSettings(path: string): DeviceSettings {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"))
    return normalizeDeviceSettings(value)
  } catch {}
  return normalizeDeviceSettings(undefined)
}

export function saveDeviceSettings(path: string, settings: DeviceSettings | DeviceSettingsPatch) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(
    path,
    JSON.stringify(normalizeDeviceSettings({ ...loadDeviceSettings(path), ...settings })) + "\n",
    "utf8",
  )
}
