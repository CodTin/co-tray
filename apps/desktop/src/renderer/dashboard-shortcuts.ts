import { useEffect, useState } from "react"

import { pages, type Page } from "./dashboard-pages"

export function useDashboardShortcuts({
  setPage,
  refresh,
  refreshing,
  closeDashboard,
  minimizeDashboard,
  quitApp,
}: {
  setPage: (page: Page) => void
  refresh: () => Promise<void>
  refreshing: boolean
  closeDashboard: () => Promise<void>
  minimizeDashboard?: (() => Promise<void>) | undefined
  quitApp: () => Promise<void>
}) {
  const [commandHeld, setCommandHeld] = useState(false)
  useEffect(() => {
    function trackCommand(event: KeyboardEvent) {
      const held = event.metaKey || (event.type === "keydown" && event.key === "Meta")
      setCommandHeld(held && document.hasFocus() && !document.hidden)
    }
    const reset = () => setCommandHeld(false)
    window.addEventListener("keydown", trackCommand, true)
    window.addEventListener("keyup", trackCommand, true)
    window.addEventListener("blur", reset)
    document.addEventListener("visibilitychange", reset)
    return () => {
      window.removeEventListener("keydown", trackCommand, true)
      window.removeEventListener("keyup", trackCommand, true)
      window.removeEventListener("blur", reset)
      document.removeEventListener("visibilitychange", reset)
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!document.hasFocus() || event.defaultPrevented || event.isComposing) return
      if (event.ctrlKey || event.altKey || event.shiftKey) return
      const scope = "[data-dashboard-page]:not([hidden])"
      if (event.key === "Escape" && !event.metaKey) {
        const dialogs = document.querySelectorAll<HTMLDialogElement>(`${scope} dialog[open]`)
        const dialog = dialogs[dialogs.length - 1]
        if (dialog) {
          const cancel = new Event("cancel", { cancelable: true })
          if (dialog.dispatchEvent(cancel)) dialog.close()
          event.preventDefault()
        }
        return
      }
      if (!event.metaKey || event.repeat) return
      const key = event.key.toLowerCase()
      if (key === "w") void closeDashboard()
      else if (key === "m" && minimizeDashboard) void minimizeDashboard()
      else if (key === "q") void quitApp()
      else if (document.querySelector(`${scope} dialog[open]`)) return
      else if (/^[1-5]$/.test(key)) setPage(pages[Number(key) - 1]!)
      else if (key === ",") setPage("Settings")
      else if (key === "r") {
        if (!refreshing) void refresh()
      } else if (key === "f") {
        const search = document.querySelector<HTMLElement>(`${scope} [data-dashboard-search]`)
        if (!search) return
        search.focus()
      } else return
      event.preventDefault()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  })
  return commandHeld
}
