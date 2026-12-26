import {
  DEFAULT_REFRESH_INTERVAL,
  normalizeRefreshInterval,
  type RefreshInterval,
} from "./refresh-interval"

export const deviceLanguages = ["system", "zh-CN", "en"] as const
export type DeviceLanguage = (typeof deviceLanguages)[number]

export const deviceThemes = ["system", "light", "dark"] as const
export type DeviceTheme = (typeof deviceThemes)[number]

export const trayDisplayModes = [
  "icon-only",
  "icon+balance",
  "icon+rate",
  "icon+assignments",
  "balance-only",
] as const
export type TrayDisplayMode = (typeof trayDisplayModes)[number]

export const historyRetentionPeriods = [0, 30, 90, 180, 365] as const
export type HistoryRetentionDays = (typeof historyRetentionPeriods)[number]

export type DeviceSettings = {
  notificationsEnabled: boolean
  refreshInterval: RefreshInterval
  language: DeviceLanguage
  theme: DeviceTheme
  trayDisplayMode: TrayDisplayMode
}

export type DeviceSettingsPatch = Partial<Omit<DeviceSettings, "notificationsEnabled">>

export const DEFAULT_DEVICE_SETTINGS: DeviceSettings = {
  notificationsEnabled: false,
  refreshInterval: DEFAULT_REFRESH_INTERVAL,
  language: "system",
  theme: "system",
  trayDisplayMode: "icon-only",
}

export function normalizeDeviceLanguage(value: unknown): DeviceLanguage {
  return typeof value === "string" && deviceLanguages.includes(value as DeviceLanguage)
    ? (value as DeviceLanguage)
    : DEFAULT_DEVICE_SETTINGS.language
}

export function usesChinese(language: DeviceLanguage, systemLocale?: string) {
  if (language !== "system") return language === "zh-CN"
  const locale = systemLocale ?? Intl.DateTimeFormat().resolvedOptions().locale
  return locale.toLowerCase().startsWith("zh")
}

export function normalizeDeviceTheme(value: unknown): DeviceTheme {
  return typeof value === "string" && deviceThemes.includes(value as DeviceTheme)
    ? (value as DeviceTheme)
    : DEFAULT_DEVICE_SETTINGS.theme
}

export function normalizeTrayDisplayMode(value: unknown): TrayDisplayMode {
  return typeof value === "string" && trayDisplayModes.includes(value as TrayDisplayMode)
    ? (value as TrayDisplayMode)
    : DEFAULT_DEVICE_SETTINGS.trayDisplayMode
}

export function normalizeHistoryRetentionDays(value: unknown): HistoryRetentionDays {
  return typeof value === "number" &&
    historyRetentionPeriods.includes(value as HistoryRetentionDays)
    ? (value as HistoryRetentionDays)
    : 0
}

export function normalizeDeviceSettings(value: unknown): DeviceSettings {
  const settings = value !== null && typeof value === "object" ? value : {}
  const candidate = settings as Record<string, unknown>
  return {
    notificationsEnabled: candidate.notificationsEnabled === true,
    refreshInterval: normalizeRefreshInterval(candidate.refreshInterval),
    language: normalizeDeviceLanguage(candidate.language),
    theme: normalizeDeviceTheme(candidate.theme),
    trayDisplayMode: normalizeTrayDisplayMode(candidate.trayDisplayMode),
  }
}
