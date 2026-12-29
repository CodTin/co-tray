import type { Electroview } from "electrobun/view"
import { useEffect, useState } from "react"

import type { DesktopRPC } from "../rpc"
import { translateDashboard, type TranslationKey } from "./dashboard-i18n"

type WindowRequests = Pick<
  ReturnType<typeof Electroview.defineRPC<DesktopRPC>>["request"],
  "closeDashboard" | "minimizeDashboard" | "toggleDashboardMaximize" | "dashboardMaximized"
>

export function WindowControls({ request, zh }: { request: WindowRequests; zh: boolean }) {
  const [maximized, setMaximized] = useState(false)
  const [active, setActive] = useState(() => document.hasFocus())
  const text = (key: TranslationKey) => translateDashboard(key, zh)
  useEffect(() => {
    let revision = 0
    let timer: number | undefined
    const readSize = () => {
      const current = ++revision
      void request
        .dashboardMaximized()
        .then((value) => {
          if (current === revision) setMaximized(value)
        })
        .catch(() => {})
    }
    const resize = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(readSize, 80)
    }
    const focus = () => {
      setActive(true)
      readSize()
    }
    const blur = () => setActive(false)
    readSize()
    window.addEventListener("resize", resize)
    window.addEventListener("focus", focus)
    window.addEventListener("blur", blur)
    return () => {
      revision++
      window.clearTimeout(timer)
      window.removeEventListener("resize", resize)
      window.removeEventListener("focus", focus)
      window.removeEventListener("blur", blur)
    }
  }, [request])

  const zoom = text(maximized ? "restoreWindow" : "maximizeWindow")
  return (
    <fieldset
      className="window-controls electrobun-webkit-app-region-no-drag"
      aria-label={text("windowControls")}
      data-active={active}
      data-maximized={maximized}
    >
      <button
        className="window-close"
        aria-label={text("closeWindow")}
        title={text("closeWindow")}
        aria-keyshortcuts="Meta+w"
        onClick={() => void request.closeDashboard()}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M3.5 3.5 8.5 8.5m0-5-5 5" />
        </svg>
      </button>
      <button
        className="window-minimize"
        aria-label={text("minimizeWindow")}
        title={text("minimizeWindow")}
        aria-keyshortcuts="Meta+m"
        onClick={() => void request.minimizeDashboard()}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.8 6h6.4" />
        </svg>
      </button>
      <button
        className="window-zoom"
        aria-label={zoom}
        title={zoom}
        onClick={() => void request.toggleDashboardMaximize()}
      >
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path
            fill="currentColor"
            stroke="none"
            d={maximized ? "M2.2 5.5h4v-4ZM9.8 6.5h-4v4Z" : "M3 7V3h4ZM9 5v4H5Z"}
          />
        </svg>
      </button>
    </fieldset>
  )
}
