import { randomUUID } from "node:crypto"
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { dirname } from "node:path"

import {
  normalizeDeviceSettings,
  type DeviceSettings,
  type DeviceSettingsPatch,
} from "../device-settings"

export type { DeviceSettings, DeviceSettingsPatch } from "../device-settings"

export function setDeviceSettingsRequest(save: (patch: DeviceSettingsPatch) => DeviceSettings) {
  return (patch: DeviceSettingsPatch): DeviceSettings | { errorCode: "settingsSaveFailed" } => {
    try {
      if ("notificationsEnabled" in patch) return { errorCode: "settingsSaveFailed" }
      return save(patch)
    } catch {
      return { errorCode: "settingsSaveFailed" }
    }
  }
}

export function loadDeviceSettings(path: string): DeviceSettings {
  try {
    const value: unknown = JSON.parse(readFileSync(path, "utf8"))
    return normalizeDeviceSettings(value)
  } catch {}
  return normalizeDeviceSettings(undefined)
}

export function saveDeviceSettings(path: string, settings: Partial<DeviceSettings>) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    writeFileSync(
      temporary,
      JSON.stringify(normalizeDeviceSettings({ ...loadDeviceSettings(path), ...settings })) + "\n",
      { encoding: "utf8", flag: "wx", flush: true },
    )
    renameSync(temporary, path)
  } finally {
    rmSync(temporary, { force: true })
  }
}
