import type { DeviceTheme } from "../device-settings"

export function effectiveTheme(theme: DeviceTheme): "light" | "dark" {
  if (theme !== "system") return theme
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

export function applyTheme(theme: DeviceTheme) {
  const root = document.documentElement
  root.dataset.themePreference = theme
  root.dataset.theme = effectiveTheme(theme)
}
