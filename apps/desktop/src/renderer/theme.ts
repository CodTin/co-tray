import { useEffect } from "react"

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

export function useTheme(theme: DeviceTheme, locale: string) {
  useEffect(() => {
    applyTheme(theme)
    document.documentElement.lang = locale
    if (theme !== "system") return
    const media = window.matchMedia?.("(prefers-color-scheme: dark)")
    if (!media) return
    const update = () => applyTheme(theme)
    media.addEventListener?.("change", update)
    media.addListener?.(update)
    return () => {
      media.removeEventListener?.("change", update)
      media.removeListener?.(update)
    }
  }, [theme, locale])
}
