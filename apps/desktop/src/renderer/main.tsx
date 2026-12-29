import { Electroview } from "electrobun/view"
import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"

import "./tailwind.css"
import "./theme.css"
import "./panel.css"
import { alertSummary } from "../alert-labels"
import { DEFAULT_DEVICE_SETTINGS, usesChinese, type DeviceSettings } from "../device-settings"
import { errorText } from "../errors"
import { normalizeSessions, type DesktopRPC } from "../rpc"
import { Dashboard } from "./dashboard"
import { translateDashboard, type TranslationKey } from "./dashboard-i18n"
import { DesktopIcon } from "./desktop-icon"
import { Duration, durationSeconds } from "./duration"
import { usePanelState } from "./panel-state"
import { uniqueSessionRows } from "./sessions"
import { useTheme } from "./theme"

const previewLimit = 4

function updateTime(value: Date, locale: string) {
  const today = new Date()
  return value.toDateString() === today.toDateString()
    ? value.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
    : value.toLocaleDateString(locale, {
        month: "short",
        day: "2-digit",
        year: value.getFullYear() === today.getFullYear() ? undefined : "numeric",
      })
}

const root = createRoot(document.getElementById("root")!)
const parameters = new URLSearchParams(location.search)
if (parameters.has("dashboard")) {
  let onUpdate: ((value: DesktopRPC["webview"]["messages"]["refreshed"]) => void) | undefined
  let onReset: ((value?: DesktopRPC["webview"]["messages"]["accountReset"]) => void) | undefined
  let onDeviceSettings: ((value: DeviceSettings) => void) | undefined
  const rpc = Electroview.defineRPC<DesktopRPC>({
    handlers: {
      messages: {
        refreshed: (value) => onUpdate?.(value),
        accountReset: (value) => onReset?.(value),
        deviceSettings: (value) => onDeviceSettings?.(value),
      },
    },
  })
  new Electroview({ rpc })
  function subscribe(
    update: NonNullable<typeof onUpdate>,
    reset: NonNullable<typeof onReset>,
    settings?: (value: DeviceSettings) => void,
  ) {
    onUpdate = update
    onReset = reset
    onDeviceSettings = settings
    return () => {
      onUpdate = undefined
      onReset = undefined
      onDeviceSettings = undefined
    }
  }
  root.render(
    <Dashboard
      rpc={rpc}
      subscribe={subscribe}
      customTitleBar={parameters.get("titlebar") === "custom"}
    />,
  )
} else {
  let accountVersion = 0
  let onRefreshed: ((value: DesktopRPC["webview"]["messages"]["refreshed"]) => void) | undefined
  let onDeviceSettings: ((value: DeviceSettings) => void) | undefined
  const rpc = Electroview.defineRPC<DesktopRPC>({
    handlers: {
      messages: {
        refreshed: (value) => onRefreshed?.(value),
        accountReset: () => root.render(<Panel key={++accountVersion} />),
        deviceSettings: (value) => onDeviceSettings?.(value),
      },
    },
  })
  function setRefreshed(handler: typeof onRefreshed) {
    onRefreshed = handler
  }
  function setDeviceSettings(handler: typeof onDeviceSettings) {
    onDeviceSettings = handler
  }
  new Electroview({ rpc })
  function Panel() {
    const [deviceSettings, setDeviceSettingsState] =
      useState<DeviceSettings>(DEFAULT_DEVICE_SETTINGS)
    const zh = usesChinese(deviceSettings.language, navigator.language)
    const text = (key: TranslationKey) => translateDashboard(key, zh)
    useEffect(() => {
      const apply = (value: DeviceSettings) => setDeviceSettingsState(value)
      setDeviceSettings(apply)
      if (typeof rpc.request.deviceSettings === "function")
        void rpc.request
          .deviceSettings()
          .then(apply)
          .catch(() => {})
      return () => setDeviceSettings(undefined)
    }, [])
    useTheme(deviceSettings.theme, zh ? "zh-CN" : "en")
    const { balance, refreshing, signedIn, authErrorCode, sessions, sessionsLoaded } =
      usePanelState(rpc, setRefreshed)
    const content = useRef<HTMLDivElement>(null)
    useEffect(() => {
      if (!content.current || typeof ResizeObserver === "undefined") return
      const observer = new ResizeObserver(([entry]) => {
        if (entry) rpc.send.panelHeight(Math.ceil(entry.contentRect.height))
      })
      observer.observe(content.current)
      return () => observer.disconnect()
    }, [])

    const locale = zh ? "zh-CN" : navigator.language || "en-US"
    const timestamp =
      balance?.updatedAt ??
      balance?.rateUpdatedAt ??
      balance?.assignmentsUpdatedAt ??
      sessions.updatedAt
    const updated = timestamp != null ? new Date(timestamp) : null
    const alerts = balance?.alerts ?? []
    const authAlert = alerts.find((alert) => alert.type === "authorizationInvalid")
    const metricsFailed = !!(balance?.error || balance?.errorCode)
    const cached = metricsFailed && !!sessions.error && updated !== null
    const snapshot = normalizeSessions(sessions.list?.sessions)
    const sampledAt = sessions.updatedAt ?? Date.now()
    const rows = uniqueSessionRows(snapshot ?? [])
      .map((row) => ({ row, seconds: durationSeconds(row, sampledAt) }))
      .sort(
        (a, b) =>
          (Number.isFinite(b.seconds) ? b.seconds : -1) -
          (Number.isFinite(a.seconds) ? a.seconds : -1),
      )

    function metric(
      label: TranslationKey,
      value: string | undefined,
      updatedAt?: string,
      failed?: string,
    ) {
      const stale = !cached && value !== undefined && (failed || metricsFailed)
      return (
        <div title={updatedAt ? new Date(updatedAt).toLocaleString(locale) : undefined}>
          <dt>{text(label)}</dt>
          <dd data-compact={value && value.length > 12 ? "extra" : !!value && value.length > 9}>
            {value ?? <span aria-label={text("unavailable")}>—</span>}
          </dd>
          {stale && <small>{text("stale")}</small>}
        </div>
      )
    }

    return (
      <main className="panel">
        <div ref={content}>
          <header>
            <img src="./tray.png" alt="" width={20} height={20} />
            <strong>CoTray</strong>
            {signedIn &&
              (refreshing ? (
                <output>{text("refreshing")}</output>
              ) : (
                updated &&
                Number.isFinite(updated.getTime()) && (
                  <time
                    data-cached={cached}
                    dateTime={updated.toISOString()}
                    title={updated.toLocaleString(locale)}
                  >
                    {text(cached ? "cachedAt" : "updated")} {updateTime(updated, locale)}
                  </time>
                )
              ))}
          </header>
          {signedIn === null ? (
            <output className="panel-note">{text("refreshing")}</output>
          ) : !signedIn ? (
            <output className="panel-note">
              {authAlert && authErrorCode !== "permissionDenied"
                ? alertSummary(authAlert, zh)
                : authErrorCode
                  ? errorText(authErrorCode, zh)
                  : text("signInPanelHint")}
            </output>
          ) : (
            <>
              <dl className="stats">
                {metric(
                  "balance",
                  balance?.balance === undefined
                    ? undefined
                    : `${balance.balance.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} CU`,
                  balance?.updatedAt,
                  balance?.balanceError ?? balance?.balanceErrorCode,
                )}
                {metric(
                  "cuRate",
                  balance?.rate === undefined ? undefined : `${balance.rate.toFixed(2)} CU/h`,
                  balance?.rateUpdatedAt,
                  balance?.rateError ?? balance?.rateErrorCode,
                )}
                {metric(
                  "active",
                  balance?.assignmentsCount?.toString(),
                  balance?.assignmentsUpdatedAt,
                  balance?.assignmentsError ?? balance?.assignmentsErrorCode,
                )}
              </dl>
              {alerts[0] && (
                <output className="panel-alert" aria-label={text("alerts")}>
                  <DesktopIcon name="Alerts" size={14} />
                  {alertSummary(alerts[0], zh)}
                  {alerts.length > 1 && <span>+{alerts.length - 1}</span>}
                </output>
              )}
              {rows.length > 0 ? (
                <table aria-label={text("activeSessions")}>
                  <thead>
                    <tr>
                      <th scope="col">
                        {text("activeSessions")}
                        {rows.length > previewLimit && (
                          <span>
                            {" "}
                            {previewLimit}/{rows.length}
                          </span>
                        )}
                        {sessions.error && !cached && <small> {text("stale")}</small>}
                      </th>
                      <th scope="col">{text("device")}</th>
                      <th scope="col" aria-sort="descending">
                        {text("sessionDuration")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(0, previewLimit).map(({ row }) => (
                      <tr key={row.endpoint}>
                        <td title={row.name} dir="auto">
                          {row.name.trim() || text("unnamedSession")}
                        </td>
                        <td title={row.hardware}>{row.hardware.trim() || text("unknown")}</td>
                        <td>
                          <Duration
                            zh={zh}
                            createdAt={row.createdAt}
                            estimated={row.estimated}
                            frozenAt={sessions.error ? sampledAt : undefined}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="panel-empty">
                  {!sessionsLoaded
                    ? text("loadingSessions")
                    : sessions.error || !snapshot
                      ? text("sessionsUnavailable")
                      : text("noActiveSessions")}
                </p>
              )}
            </>
          )}
          <footer>
            <button onClick={() => void rpc.request.openDashboard()}>
              {text("openDashboard")}
              <DesktopIcon name="open" size={15} />
            </button>
          </footer>
        </div>
      </main>
    )
  }
  root.render(<Panel />)
  void (async () => {
    const platform = await rpc.request.platform()
    await rpc.send.ready(platform)
    if (await rpc.request.smoke()) {
      await rpc.request.openDashboard()
      await rpc.request.smokeDashboard()
    }
  })()
}
