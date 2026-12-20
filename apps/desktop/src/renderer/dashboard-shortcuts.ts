import { useEffect } from "react"

import { pages, type Page } from "./dashboard-pages"

export function useDashboardShortcuts({
  setPage,
  refresh,
  refreshing,
  closeDashboard,
  quitApp,
}: {
  setPage: (page: Page) => void
  refresh: () => Promise<void>
  refreshing: boolean
  closeDashboard: () => Promise<void>
  quitApp: () => Promise<void>
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!document.hasFocus() || event.defaultPrevented || event.isComposing) return
      if (
        event.key === "Escape" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey
      ) {
        const dialogs = document.querySelectorAll<HTMLDialogElement>(
          "section:not([hidden]) dialog[open]",
        )
        const dialog = dialogs[dialogs.length - 1]
        if (dialog) {
          const cancel = new Event("cancel", { cancelable: true })
          if (dialog.dispatchEvent(cancel)) dialog.close()
          event.preventDefault()
        }
        return
      }
      if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.repeat) return
      const key = event.key.toLowerCase()
      if (/^[1-5]$/.test(key)) setPage(pages[Number(key) - 1]!)
      else if (key === ",") setPage("Settings")
      else if (key === "r") {
        if (!refreshing) void refresh()
      } else if (key === "w") void closeDashboard()
      else if (key === "q") void quitApp()
      else if (key === "f") {
        const search = document.querySelector<HTMLElement>(
          "section:not([hidden]) [data-dashboard-search]",
        )
        if (!search) return
        search.focus()
      } else return
      event.preventDefault()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  })
}
