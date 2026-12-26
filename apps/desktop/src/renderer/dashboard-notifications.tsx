import type { Electroview } from "electrobun/view"
import { useEffect, useRef, useState } from "react"

import { errorText } from "../errors"
import type { DesktopRPC, NotificationSettings } from "../rpc"
import { translateDashboard, type TranslationKey } from "./dashboard-i18n"

type RPC = ReturnType<typeof Electroview.defineRPC<DesktopRPC>>
type NotificationState = Omit<NotificationSettings, "enabled"> & { enabled: boolean | undefined }
const labels: Record<NotificationSettings["permission"], TranslationKey> = {
  authorized: "notificationAuthorized",
  provisional: "notificationProvisional",
  denied: "notificationDenied",
  notDetermined: "notificationNotDetermined",
  unavailable: "unavailable",
  unsupported: "notificationUnsupported",
}

export function NotificationPreferences({ rpc, zh }: { rpc: RPC; zh: boolean }) {
  const t = (key: TranslationKey) => translateDashboard(key, zh)
  const [state, setState] = useState<NotificationState>()
  const [saving, setSaving] = useState(false)
  const latestRequest = useRef<Promise<NotificationSettings> | null>(null)

  useEffect(() => {
    if (typeof rpc.request.notificationSettings !== "function" || saving) return
    function refresh() {
      if (document.hidden) return
      const read = rpc.request.notificationSettings(undefined, { maxRequestTime: 10_000 })
      latestRequest.current = read
      void read.then(
        (result) => {
          if (latestRequest.current === read) setState(result)
        },
        () => {
          if (latestRequest.current === read)
            setState((previous) => ({
              enabled: previous?.enabled,
              permission: "unavailable",
            }))
        },
      )
    }
    if (!latestRequest.current) refresh()
    window.addEventListener("focus", refresh)
    document.addEventListener("visibilitychange", refresh)
    const timer = window.setInterval(refresh, 10_000)
    return () => {
      window.removeEventListener("focus", refresh)
      document.removeEventListener("visibilitychange", refresh)
      window.clearInterval(timer)
    }
  }, [rpc, saving])

  async function change(enabled: boolean) {
    if (saving) return
    setSaving(true)
    try {
      const write = rpc.request.setNotificationsEnabled({ enabled }, { maxRequestTime: 140_000 })
      latestRequest.current = write
      setState(await write)
    } catch {
      if (state) setState({ ...state, errorCode: "settingsSaveFailed" })
    } finally {
      setSaving(false)
    }
  }

  const canEnable =
    state && state.permission !== "unavailable" && state.permission !== "unsupported"
  return (
    <div className="grid gap-2">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          ref={(input) => {
            if (input) input.indeterminate = state?.enabled === undefined
          }}
          checked={state?.enabled === true}
          disabled={!state?.enabled && !canEnable}
          aria-disabled={saving || undefined}
          onChange={(event) => void change(event.target.checked)}
        />
        <span>{t("systemNotifications")}</span>
      </label>
      <p className="text-sm">
        {t("notificationPermission")} ·{" "}
        <output aria-label={t("notificationPermission")}>
          {t(state && !saving ? labels[state.permission] : "notificationChecking")}
        </output>
      </p>
      {state?.permission === "denied" && <p className="text-sm">{t("notificationDeniedHelp")}</p>}
      {state?.errorCode && <p role="alert">{errorText(state.errorCode, zh)}</p>}
      <p className="text-sm">{t("notificationsSettings")}</p>
    </div>
  )
}
