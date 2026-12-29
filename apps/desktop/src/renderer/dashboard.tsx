import type { Electroview } from "electrobun/view"
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"

import { APP_VERSION, PROJECT_URL } from "../app-info"
import {
  DEFAULT_DEVICE_SETTINGS,
  historyRetentionPeriods,
  normalizeHistoryRetentionDays,
  usesChinese,
  type DeviceLanguage,
  type HistoryRetentionDays,
  type DeviceSettings,
  type DeviceSettingsPatch,
  type DeviceTheme,
  type TrayDisplayMode,
} from "../device-settings"
import { authState, errorText, legacyErrorCode, type ErrorCode, type ErrorInfo } from "../errors"
import {
  DEFAULT_REFRESH_INTERVAL,
  normalizeRefreshInterval,
  refreshIntervals,
  type RefreshInterval,
} from "../refresh-interval"
import {
  normalizeSessions,
  refreshCancelled,
  type AccountIdentity,
  type BalanceStatus,
  type HardwareDistribution,
  type DesktopRPC,
  type HistoryCleanupScope,
  type HistoryResponse,
  type HistorySample,
  type LaunchAtLoginState,
  type Session,
  type SessionHistory,
  type SessionResult,
} from "../rpc"
import { trayDisplayText } from "../tray-display"
import { ConfirmationDialog } from "./confirmation-dialog"
import { AlertsPage } from "./dashboard-alerts"
import { translateDashboard, type TranslationKey } from "./dashboard-i18n"
import { NotificationPreferences } from "./dashboard-notifications"
import {
  navigationIntentKey,
  overviewNavigation,
  pages,
  type DashboardNavigationIntent,
  type Page,
} from "./dashboard-pages"
import { ResourcesPage } from "./dashboard-resources"
import { useDashboardShortcuts } from "./dashboard-shortcuts"
import { UsagePage } from "./dashboard-usage"
import { DesktopIcon } from "./desktop-icon"
import {
  hasHistoryRecords,
  normalizeHistoryResponse,
  normalizeHistorySamples,
} from "./history-data"
import {
  emptyFilters,
  SessionBrowser,
  Sessions,
  type SessionFilters,
  type SessionTableRow,
} from "./sessions"
import {
  parseSubscriptionTier,
  subscriptionTierLabels,
  type SubscriptionTier,
} from "./subscription-tier"
import { useTheme } from "./theme"
import { OverviewChart } from "./usage-history"
import { WindowControls } from "./window-controls"

import "./dashboard.css"

type RPC = ReturnType<typeof Electroview.defineRPC<DesktopRPC>>
type DashboardPageContent = ReactNode | ((intent: DashboardNavigationIntent | null) => ReactNode)
const pageKey: Record<Page, TranslationKey> = {
  Overview: "overview",
  Usage: "usage",
  Sessions: "sessions",
  Resources: "resources",
  Alerts: "alerts",
  Settings: "settings",
}
function formatUpdate(value: number | string, zh: boolean) {
  const date = new Date(value)
  const now = new Date()
  const sameDay = date.toDateString() === now.toDateString()
  return date.toLocaleString(zh ? "zh-CN" : "en", {
    year: date.getFullYear() !== now.getFullYear() ? "numeric" : undefined,
    month: sameDay ? undefined : "short",
    day: sameDay ? undefined : "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
}

type Update = DesktopRPC["webview"]["messages"]["refreshed"]
type AccountReset = DesktopRPC["webview"]["messages"]["accountReset"]
type SessionState = {
  rows: Session[] | null
  updatedAt: number | null
  error?: string
  errorCode?: ErrorCode
}

type SessionHistoryState = {
  rows: SessionHistory[] | null
  error: string | undefined
  errorCode?: ErrorCode
  hardwareDistribution?: HardwareDistribution
}

function preserveCached(previous: BalanceStatus | null, next: BalanceStatus): BalanceStatus {
  if (
    (!next.error && !next.errorCode) ||
    next.balance !== undefined ||
    next.rate !== undefined ||
    next.assignmentsCount !== undefined
  )
    return next
  const message = next.error ?? errorText(next.errorCode!, false, next.httpStatus)
  const result = {
    ...previous,
    ...next,
    error: message,
    balanceError: message,
    rateError: message,
    assignmentsError: message,
    ...(next.errorCode
      ? {
          balanceErrorCode: next.errorCode,
          rateErrorCode: next.errorCode,
          assignmentsErrorCode: next.errorCode,
        }
      : {}),
  }
  if (!next.authState) delete result.authState
  if (next.httpStatus === undefined) delete result.httpStatus
  if (!next.errorCode) {
    delete result.errorCode
    delete result.balanceErrorCode
    delete result.rateErrorCode
    delete result.assignmentsErrorCode
  }
  return result
}

function balanceSampleIsValid(sample: HistorySample) {
  return (
    sample.balance_valid === 1 &&
    typeof sample.balance === "number" &&
    Number.isFinite(sample.balance) &&
    Number.isFinite(Date.parse(sample.collected_at))
  )
}

function formatDatabaseSize(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B"
  const units = ["B", "KB", "MB", "GB"]
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  const rounded = value >= 10 || unit === 0 ? Math.round(value) : Number(value.toFixed(1))
  return `${rounded} ${units[unit]}`
}

function BalanceTrend({
  result,
  state,
  zh,
  onRetry,
}: {
  result: HistoryResponse | null
  state: "loading" | "empty" | "ready" | "error"
  zh: boolean
  onRetry: () => void
}) {
  const text = (key: TranslationKey) => translateDashboard(key, zh)
  const samples = result ? normalizeHistorySamples(result) : []
  if (state !== "error" && samples.some(balanceSampleIsValid)) {
    return <OverviewChart samples={samples} zh={zh} />
  }
  return (
    <section className="surface trend-placeholder">
      {state !== "loading" && <h2>{text("balanceTrend")}</h2>}
      <div className="dashboard-placeholder">
        <DesktopIcon name="trend" size={24} />
        {state === "loading" ? (
          <output>{text("loadingBalanceTrend")}</output>
        ) : state === "error" ? (
          <p>
            {text("unableToLoadHistory")} <button onClick={onRetry}>{text("retry")}</button>
          </p>
        ) : (
          <p>{text(samples.length ? "noValidBalanceSamples" : "noBalanceHistory")}</p>
        )}
      </div>
    </section>
  )
}

export function Dashboard({
  rpc,
  subscribe,
  pageContent,
  customTitleBar = false,
}: {
  rpc: RPC
  customTitleBar?: boolean
  pageContent?: Partial<Record<Page, DashboardPageContent>>
  subscribe: (
    update: (value: Update) => void,
    reset: (value?: AccountReset) => void,
    settings?: (value: DeviceSettings) => void,
  ) => () => void
}) {
  const [language, setLanguage] = useState<DeviceLanguage>(DEFAULT_DEVICE_SETTINGS.language)
  const [theme, setTheme] = useState<DeviceTheme>(DEFAULT_DEVICE_SETTINGS.theme)
  const [trayDisplayMode, setTrayDisplayMode] = useState<TrayDisplayMode>(
    DEFAULT_DEVICE_SETTINGS.trayDisplayMode,
  )
  const zh = usesChinese(language, navigator.language)
  const t = (text: TranslationKey) => translateDashboard(text, zh)
  function applyDeviceSettings(settings: DeviceSettings) {
    setLanguage(settings.language)
    setTheme(settings.theme)
    setTrayDisplayMode(settings.trayDisplayMode)
  }
  useTheme(theme, zh ? "zh-CN" : "en")
  const displayError = (message?: string, code?: ErrorCode, status?: number) => {
    const legacyHttp =
      !code && message
        ? /^Balance request failed \(Colab API HTTP (\d{3})\)\.$/.exec(message)
        : null
    const resolved =
      code ?? (legacyHttp ? "balanceHttp" : message ? legacyErrorCode(message) : undefined)
    const httpStatus = status ?? (legacyHttp ? Number(legacyHttp[1]) : undefined)
    return resolved && (resolved !== "balanceHttp" || httpStatus !== undefined)
      ? errorText(resolved, zh, httpStatus)
      : (message ?? "")
  }
  const [page, setPage] = useState<Page>("Overview")
  const [navigationIntent, setNavigationIntent] = useState<DashboardNavigationIntent | null>(null)
  const [sessionView, setSessionView] = useState<"Active" | "History">("Active")
  const activeTab = useRef<HTMLButtonElement>(null)
  const historyTab = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (navigationIntent?.page !== "Sessions" || !activeTab.current) return
    const container = activeTab.current.closest("[data-dashboard-page]")
    if (container) container.scrollTop = 0
    activeTab.current.focus({ preventScroll: true })
  }, [navigationIntent])
  const [trendState, setTrendState] = useState<"loading" | "empty" | "ready" | "error">("loading")
  const [trend, setTrend] = useState<HistoryResponse | null>(null)
  const [historyRetry, setHistoryRetry] = useState(0)
  const [accountGeneration, setAccountGeneration] = useState(0)
  const [collapsed, setCollapsed] = useState(false)
  const sidebarChanged = useRef(false)
  useEffect(() => {
    let active = true
    void rpc.request
      .sidebarCollapsed()
      .then((saved) => {
        if (active && !sidebarChanged.current) setCollapsed(saved)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [rpc])
  const toggleSidebar = () => {
    const next = !collapsed
    sidebarChanged.current = true
    setCollapsed(next)
    void rpc.request.setSidebarCollapsed({ collapsed: next }).catch(() => {})
  }
  const [balance, setBalance] = useState<BalanceStatus | null>(null)
  const [sessionState, setSessionState] = useState<SessionState>({
    rows: null,
    updatedAt: null,
  })
  const [sessionHistoryState, setSessionHistoryState] = useState<SessionHistoryState>({
    rows: null,
    error: undefined,
  })
  const [sessionFilters, setSessionFilters] = useState<SessionFilters>(emptyFilters)
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [switchingAccount, setSwitchingAccount] = useState(false)
  const loginPending = signingIn && !switchingAccount
  const reauthorization = balance && authState(balance) === "required"
  const [signingOut, setSigningOut] = useState(false)
  const [signInError, setSignInError] = useState<ErrorInfo | null>(null)
  const [identity, setIdentity] = useState<AccountIdentity | null>(null)
  const [subscription, setSubscription] = useState<SubscriptionTier | null>(null)
  const [subscriptionLoaded, setSubscriptionLoaded] = useState(false)
  const [refreshInterval, setRefreshInterval] = useState<RefreshInterval>(DEFAULT_REFRESH_INTERVAL)
  const [appInfo, setAppInfo] = useState({ version: APP_VERSION, projectUrl: PROJECT_URL })
  const [refreshIntervalError, setRefreshIntervalError] = useState(false)
  const [deviceSettingsError, setDeviceSettingsError] = useState(false)
  const [launchAtLogin, setLaunchAtLogin] = useState<LaunchAtLoginState>({
    enabled: false,
    supported: true,
  })
  const [launchAtLoginBusy, setLaunchAtLoginBusy] = useState(false)
  const [historyUsageBytes, setHistoryUsageBytes] = useState<number | null>(null)
  const [historyUsageError, setHistoryUsageError] = useState(false)
  const [historyRetentionDays, setHistoryRetentionDays] = useState<HistoryRetentionDays | null>(
    null,
  )
  const [retentionBusy, setRetentionBusy] = useState(false)
  const [retentionError, setRetentionError] = useState<ErrorCode | null>(null)
  const dataAccountId = signedIn && !signingIn && !signingOut ? identity?.id : undefined
  const [cleanupScope, setCleanupScope] = useState<HistoryCleanupScope | null>(null)
  const [cleanupAccount, setCleanupAccount] = useState<AccountIdentity | null>(null)
  const [cleanupBusy, setCleanupBusy] = useState(false)
  const [cleanupError, setCleanupError] = useState<ErrorCode | null>(null)
  const generation = useRef(0)
  const historyGeneration = useRef(0)
  const authOperation = useRef(0)
  const authorizationRequired = useRef(false)
  const refreshInProgress = useRef(false)
  const refreshCompletions = useRef(0)
  useEffect(() => {
    let active = true
    if (typeof rpc.request.refreshInterval === "function")
      void rpc.request
        .refreshInterval()
        .then((value) => {
          if (active) setRefreshInterval(normalizeRefreshInterval(value))
        })
        .catch(() => {})
    if (typeof rpc.request.appInfo === "function")
      void rpc.request
        .appInfo()
        .then((value) => {
          if (active && value) setAppInfo(value)
        })
        .catch(() => {})
    if (typeof rpc.request.launchAtLogin === "function")
      void rpc.request
        .launchAtLogin()
        .then((value) => {
          if (active) setLaunchAtLogin(value)
        })
        .catch(() => {})
    return () => {
      active = false
    }
  }, [rpc])
  function resetHistoryRetention() {
    setHistoryRetentionDays(null)
    setRetentionBusy(false)
    setRetentionError(null)
  }
  function resetAccount(preservePage = false) {
    generation.current++
    authorizationRequired.current = false
    historyGeneration.current++
    setBalance(null)
    setSessionState({ rows: null, updatedAt: null })
    setSessionHistoryState({ rows: null, error: undefined })
    setSessionFilters(emptyFilters)
    setIdentity(null)
    resetHistoryRetention()
    setSubscription(null)
    setSubscriptionLoaded(false)
    setAccountGeneration((value) => value + 1)
    setSignedIn(false)
    setRefreshing(false)
    refreshInProgress.current = false
    if (!preservePage) setPage("Overview")
    setNavigationIntent(null)
    setSignInError(null)
    setTrend(null)
    setTrendState("loading")
    setCleanupScope(null)
    setCleanupAccount(null)
    setCleanupBusy(false)
    setCleanupError(null)
  }
  function navigate(intent: DashboardNavigationIntent) {
    setNavigationIntent(intent)
    if (intent.page === "Sessions" && intent.intent === "Active") setSessionView("Active")
    setPage(intent.page)
  }
  function selectPage(next: Page) {
    setNavigationIntent(null)
    setPage(next)
  }
  function applySessions(next: SessionResult) {
    setSessionState((previous) => {
      const rows = "sessions" in next ? normalizeSessions(next.sessions) : null
      if (rows) {
        return {
          rows,
          updatedAt: "updatedAt" in next ? (next.updatedAt ?? Date.now()) : Date.now(),
          ...(next.error ? { error: next.error } : {}),
          ...(next.errorCode ? { errorCode: next.errorCode } : {}),
        }
      }
      return {
        ...previous,
        ...(next.error ? { error: next.error } : {}),
        ...(next.errorCode ? { errorCode: next.errorCode } : {}),
      }
    })
  }
  function applyUpdate({ balance: next, sessions }: Update) {
    const account = authState(next)
    const session = authState(sessions)
    if (account === "signedOut" || session === "signedOut") {
      resetAccount()
      return
    }
    if (account === "required" || session === "required") {
      if (!authorizationRequired.current) resetAccount(true)
      authorizationRequired.current = true
      const reason = session === "required" ? sessions : next
      const code = reason?.errorCode ?? (reason?.error && legacyErrorCode(reason.error))
      setBalance({
        authState: "required",
        errorCode: code === "permissionDenied" ? code : "signInRequired",
      })
      return
    }
    if (authorizationRequired.current) return
    if (next) {
      setBalance((previous) => preserveCached(previous, next))
      if (!next.error && !next.errorCode) setSignedIn(true)
    }
    if (sessions) applySessions(sessions)
  }
  useEffect(() => {
    let active = true
    const current = generation.current
    const historyCurrent = historyGeneration.current
    const unsubscribe = subscribe(
      (value) => {
        if (refreshCancelled(value)) return
        if (value.refreshing !== undefined) {
          setRefreshing(value.refreshing)
          if (value.refreshing) refreshInProgress.current = true
          else if (refreshInProgress.current) {
            refreshInProgress.current = false
            refreshCompletions.current++
            setHistoryRetry((value) => value + 1)
          }
        }
        applyUpdate(value)
      },
      (value) => {
        resetAccount(value?.preservePage === true)
      },
      (settings) => {
        applyDeviceSettings(settings)
      },
    )
    if (typeof rpc.request.deviceSettings === "function")
      void rpc.request
        .deviceSettings()
        .then(applyDeviceSettings)
        .catch(() => {})
    void rpc.request
      .oauthSignedIn()
      .catch(() => null)
      .then(async (signed) => {
        if (!active || current !== generation.current) return
        if (signed === null) {
          setSignedIn((previous) => previous ?? false)
          setBalance((previous) => previous ?? { errorCode: "keychainAccess" })
          return
        }
        setSignedIn(signed)
        if (!signed) return
        const completions = refreshCompletions.current
        const result = await rpc.request.refreshPanel({ manual: false })
        if (refreshCancelled(result)) return
        if (
          active &&
          current === generation.current &&
          historyCurrent === historyGeneration.current
        ) {
          applyUpdate(result)
          if (current === generation.current && completions === refreshCompletions.current)
            setHistoryRetry((value) => value + 1)
        }
      })
      .catch(() => {
        if (
          active &&
          current === generation.current &&
          historyCurrent === historyGeneration.current
        )
          setBalance({ error: "Unable to refresh. Try again.", errorCode: "refreshFailed" })
      })
    return () => {
      active = false
      unsubscribe()
    }
  }, [rpc, subscribe])

  useEffect(() => {
    if (signedIn !== true) return
    let active = true
    const current = generation.current
    const identityRequest = rpc.request.oauthIdentity?.()
    if (identityRequest !== undefined) {
      void identityRequest.then(
        (value) => {
          if (active && current === generation.current) setIdentity(value)
        },
        () => {},
      )
    }
    const subscriptionRequest = rpc.request.oauthSubscription?.()
    if (subscriptionRequest !== undefined) {
      void subscriptionRequest
        .then(
          (value) => {
            if (active && current === generation.current)
              setSubscription(parseSubscriptionTier(value))
          },
          () => {},
        )
        .finally(() => {
          if (active && current === generation.current) setSubscriptionLoaded(true)
        })
    }
    return () => {
      active = false
    }
  }, [signedIn, accountGeneration, rpc])

  useEffect(() => {
    if (
      page !== "Settings" ||
      !dataAccountId ||
      historyRetentionDays !== null ||
      typeof rpc.request.historyRetention !== "function"
    )
      return
    let active = true
    void rpc.request.historyRetention({ accountId: dataAccountId }).then(
      (result) => {
        if (!active) return
        if ("days" in result) {
          setHistoryRetentionDays(result.days)
          setRetentionError(null)
        } else setRetentionError(result.errorCode)
      },
      () => {
        if (active) setRetentionError("historyFailed")
      },
    )
    return () => {
      active = false
    }
  }, [page, dataAccountId, accountGeneration, historyRetentionDays, rpc])

  useEffect(() => {
    if (page !== "Settings" || typeof rpc.request.historyUsage !== "function") return
    let active = true
    void rpc.request.historyUsage().then(
      (result) => {
        if (!active) return
        if ("bytes" in result) {
          setHistoryUsageBytes(result.bytes)
          setHistoryUsageError(false)
        } else {
          setHistoryUsageBytes(null)
          setHistoryUsageError(true)
        }
      },
      () => {
        if (active) {
          setHistoryUsageBytes(null)
          setHistoryUsageError(true)
        }
      },
    )
    return () => {
      active = false
    }
  }, [page, accountGeneration, historyRetry, rpc])

  useEffect(() => {
    if (page !== "Sessions" || !signedIn || pageContent?.Sessions) return
    if (typeof rpc.request.history !== "function") return
    let active = true
    const range =
      sessionFilters.startDate || sessionFilters.endDate
        ? {
            ...(sessionFilters.startDate
              ? { start: `${sessionFilters.startDate}T00:00:00.000Z` }
              : {}),
            ...(sessionFilters.endDate ? { end: `${sessionFilters.endDate}T23:59:59.999Z` } : {}),
          }
        : undefined
    void rpc.request
      .history(range)
      .then((result) => {
        if (!active) return
        const normalized = normalizeHistoryResponse(result)
        setSessionHistoryState({
          rows: normalized.errorCode ? null : normalized.sessions,
          error: undefined,
          ...(normalized.errorCode ? { errorCode: normalized.errorCode } : {}),
          ...(normalized.hardwareDistribution
            ? { hardwareDistribution: normalized.hardwareDistribution }
            : {}),
        })
      })
      .catch(() => {
        if (active)
          setSessionHistoryState((previous) => ({
            ...previous,
            error: undefined,
            errorCode: "historyFailed",
          }))
      })
    return () => {
      active = false
    }
  }, [
    page,
    signedIn,
    accountGeneration,
    historyRetry,
    rpc,
    pageContent,
    sessionFilters.startDate,
    sessionFilters.endDate,
  ])

  useEffect(() => {
    if (page !== "Overview" || !signedIn || pageContent?.Overview) return
    if (typeof rpc.request.history !== "function") return
    let active = true
    const timer = setTimeout(() => {
      if (!active) return
      setTrendState("loading")
      const start = new Date(Date.now() - 7 * 86400000).toISOString()
      void rpc.request
        .history({ start })
        .then((result) => {
          if (!active) return
          const normalized = normalizeHistoryResponse(result)
          setTrend(normalized)
          setTrendState(
            normalized.errorCode ? "error" : hasHistoryRecords(normalized) ? "ready" : "empty",
          )
        })
        .catch(() => {
          if (active) setTrendState("error")
        })
    }, 0)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [page, signedIn, accountGeneration, historyRetry, rpc, pageContent])

  async function refresh(manual = false) {
    const current = generation.current
    const historyCurrent = historyGeneration.current
    const completions = refreshCompletions.current
    setRefreshing(true)
    try {
      const result = await rpc.request.refreshPanel({ manual })
      if (refreshCancelled(result)) return
      if (current !== generation.current || historyCurrent !== historyGeneration.current) return
      applyUpdate(result)
      if (current === generation.current && completions === refreshCompletions.current)
        setHistoryRetry((value) => value + 1)
    } catch {
      if (authorizationRequired.current) return
      if (current === generation.current && historyCurrent === historyGeneration.current)
        setBalance((previous) =>
          preserveCached(previous, {
            error: "Unable to refresh. Try again.",
            errorCode: "refreshFailed",
          }),
        )
      if (current === generation.current && historyCurrent === historyGeneration.current)
        setSessionState((previous) => ({ ...previous, error: "Unable to refresh sessions." }))
    } finally {
      if (current === generation.current && historyCurrent === historyGeneration.current)
        setRefreshing(false)
    }
  }

  async function changeRefreshInterval(value: string) {
    const next = normalizeRefreshInterval(Number(value))
    const previous = refreshInterval
    setRefreshInterval(next)
    setRefreshIntervalError(false)
    if (typeof rpc.request.setRefreshInterval !== "function") return
    try {
      const saved = await rpc.request.setRefreshInterval({ milliseconds: next })
      setRefreshInterval(normalizeRefreshInterval(saved))
      setDeviceSettingsError(false)
    } catch {
      setRefreshInterval(previous)
      setRefreshIntervalError(true)
      setDeviceSettingsError(true)
    }
  }

  async function changeDeviceSetting(patch: DeviceSettingsPatch) {
    const previous = { language, theme, trayDisplayMode }
    if (patch.language) {
      setLanguage(patch.language)
    }
    if (patch.theme) setTheme(patch.theme)
    if (patch.trayDisplayMode) setTrayDisplayMode(patch.trayDisplayMode)
    if (typeof rpc.request.setDeviceSettings !== "function") return
    try {
      const result = await rpc.request.setDeviceSettings(patch)
      if ("errorCode" in result) throw new Error(result.errorCode)
      applyDeviceSettings(result)
      setDeviceSettingsError(false)
    } catch {
      setLanguage(previous.language)
      setTheme(previous.theme)
      setTrayDisplayMode(previous.trayDisplayMode)
      setDeviceSettingsError(true)
    }
  }

  async function changeHistoryRetention(value: string) {
    if (!dataAccountId || !identity || historyRetentionDays === null || retentionBusy) return
    const next = normalizeHistoryRetentionDays(Number(value))
    const shortening = next !== 0 && (historyRetentionDays === 0 || next < historyRetentionDays)
    if (
      shortening &&
      !window.confirm(
        t("historyRetentionWarning")
          .replace("{days}", String(next))
          .replace("{account}", identity.email),
      )
    )
      return
    const current = generation.current
    const operation = authOperation.current
    const stillCurrent = () => generation.current === current && authOperation.current === operation
    setRetentionBusy(true)
    setRetentionError(null)
    try {
      const result = await rpc.request.setHistoryRetention({ accountId: dataAccountId, days: next })
      if (!stillCurrent()) return
      if ("errorCode" in result) {
        setRetentionError(result.errorCode)
        return
      }
      setHistoryRetentionDays(result.days)
      if (shortening) {
        setSessionHistoryState({ rows: null, error: undefined })
        setTrend(null)
        setTrendState("loading")
      }
      setHistoryRetry((value) => value + 1)
    } catch {
      if (stillCurrent()) setRetentionError("settingsSaveFailed")
    } finally {
      if (stillCurrent()) setRetentionBusy(false)
    }
  }

  async function changeLaunchAtLogin(enabled: boolean) {
    if (typeof rpc.request.setLaunchAtLogin !== "function") return
    const previous = launchAtLogin
    setLaunchAtLoginBusy(true)
    const optimistic = { ...previous, enabled }
    delete optimistic.error
    setLaunchAtLogin(optimistic)
    try {
      setLaunchAtLogin(await rpc.request.setLaunchAtLogin({ enabled }))
    } catch {
      let actual = previous
      try {
        actual = await rpc.request.launchAtLogin()
      } catch {}
      setLaunchAtLogin({ ...actual, error: "Unable to save settings." })
    } finally {
      setLaunchAtLoginBusy(false)
    }
  }

  function openCleanup(scope: HistoryCleanupScope) {
    if (signedIn !== true || !identity || switchingAccount || cleanupBusy) return
    setCleanupAccount(identity)
    setCleanupScope(scope)
    setCleanupError(null)
  }

  function closeCleanup() {
    if (cleanupBusy) return
    setCleanupScope(null)
    setCleanupAccount(null)
    setCleanupError(null)
  }

  async function clearHistory(request: DesktopRPC["bun"]["requests"]["clearHistory"]["params"]) {
    const current = generation.current
    const result = await rpc.request.clearHistory(request)
    if (result.ok && current === generation.current) {
      historyGeneration.current++
      refreshInProgress.current = false
      setRefreshing(false)
    }
    return result
  }

  async function confirmCleanup() {
    const account = cleanupAccount
    const scope = cleanupScope
    const operation = authOperation.current
    const accountGenerationAtStart = generation.current
    if (!account || !scope || signedIn !== true || switchingAccount) {
      closeCleanup()
      return
    }
    setCleanupBusy(true)
    setCleanupError(null)
    try {
      const result = await clearHistory({ accountId: account.id, scope })
      if (
        authOperation.current !== operation ||
        generation.current !== accountGenerationAtStart ||
        identity?.id !== account.id
      ) {
        return
      }
      if (!result.ok) {
        setCleanupError(result.errorCode)
        return
      }
      setCleanupScope(null)
      setCleanupAccount(null)
      if (scope === "sessions" || scope === "all") {
        setSessionHistoryState({ rows: null, error: undefined })
        setSessionState((previous) => ({
          ...previous,
          rows:
            previous.rows?.map(
              ({
                firstObservedAt: _firstObservedAt,
                lastObservedAt: _lastObservedAt,
                ...session
              }) => session,
            ) ?? null,
        }))
      }
      if (scope === "balanceRate" || scope === "all") {
        setTrend(null)
        setTrendState("loading")
      }
      setHistoryRetry((value) => value + 1)
    } catch {
      if (authOperation.current === operation && generation.current === accountGenerationAtStart)
        setCleanupError("historyCleanupFailed")
    } finally {
      if (authOperation.current === operation && generation.current === accountGenerationAtStart)
        setCleanupBusy(false)
    }
  }

  async function signIn() {
    const current = ++authOperation.current
    resetHistoryRetention()
    setSigningIn(true)
    setSwitchingAccount(false)
    setSignInError(null)
    try {
      const result = await rpc.request.signIn(undefined, { maxRequestTime: Infinity })
      if (current !== authOperation.current) return
      if (result?.error || result?.errorCode) setSignInError(result)
      else {
        authorizationRequired.current = false
        setSigningIn(false)
        setSignedIn(true)
        await refresh()
      }
    } catch {
      if (current === authOperation.current) setSignInError({ errorCode: "signInFailed" })
    } finally {
      if (current === authOperation.current) setSigningIn(false)
    }
  }

  async function switchAccount() {
    const current = ++authOperation.current
    resetHistoryRetention()
    setCleanupScope(null)
    setCleanupAccount(null)
    setCleanupBusy(false)
    setCleanupError(null)
    setSigningIn(true)
    setSwitchingAccount(true)
    setSignInError(null)
    try {
      const result = await rpc.request.switchAccount(undefined, { maxRequestTime: Infinity })
      if (current !== authOperation.current) return
      if (result?.error || result?.errorCode) {
        setSignInError(result)
        return
      }
      resetAccount(true)
      setSignedIn(true)
      await refresh()
    } catch {
      if (current === authOperation.current) setSignInError({ errorCode: "signInFailed" })
    } finally {
      if (current === authOperation.current) {
        setSigningIn(false)
        setSwitchingAccount(false)
      }
    }
  }

  async function cancelSignIn() {
    authOperation.current++
    try {
      await rpc.request.cancelSignIn()
      setSigningIn(false)
      setSwitchingAccount(false)
    } catch {
      setSigningIn(false)
      setSwitchingAccount(false)
      setSignInError({ errorCode: "cancelSignInFailed" })
    }
  }

  async function signOut() {
    if (signingOut) return
    authOperation.current++
    resetHistoryRetention()
    setCleanupScope(null)
    setCleanupAccount(null)
    setCleanupBusy(false)
    setCleanupError(null)
    setSigningOut(true)
    setSignInError(null)
    try {
      await rpc.request.signOut()
      resetAccount()
    } catch {
      setSignInError({ errorCode: "signOutFailed" })
    } finally {
      setSigningOut(false)
    }
  }

  const commandHeld = useDashboardShortcuts({
    setPage: selectPage,
    refresh: () => refresh(true),
    refreshing,
    closeDashboard: () => rpc.request.closeDashboard(),
    minimizeDashboard: customTitleBar ? () => rpc.request.minimizeDashboard() : undefined,
    quitApp: () => rpc.request.quitApp(),
  })

  const metric = (
    name: "balance" | "rate" | "active",
    value: string,
    updatedAt?: string,
    error?: string,
    code?: ErrorCode,
    status?: number,
  ) => {
    const label = t(name === "rate" ? "cuRate" : name)
    const intent = overviewNavigation[name]
    return (
      <div className="metric surface">
        <button
          type="button"
          data-dashboard-navigation={navigationIntentKey(intent)}
          onClick={() => navigate(intent)}
          className="metric-button"
        >
          <span className="metric-title">
            <DesktopIcon name={name} />
            {label}
            <DesktopIcon name="chevron" size={14} />
          </span>
          <strong>{value}</strong>
          {updatedAt && (
            <small title={new Date(updatedAt).toLocaleString()}>
              {t("lastUpdated")} {formatUpdate(updatedAt, zh)}
            </small>
          )}
          {value === "—" && !error && !code && <small>{t("unavailable")}</small>}
        </button>
        {(error || code) && (
          <div className="metric-warning">
            <span>
              {t(value === "—" ? "unavailable" : "stale")}: {displayError(error, code, status)}
            </span>{" "}
            <button
              disabled={refreshing}
              aria-label={`${t("retry")} ${label}`}
              onClick={() => void refresh(true)}
            >
              {t("retry")}
            </button>
          </div>
        )}
      </div>
    )
  }
  const subscriptionText = !subscriptionLoaded
    ? "…"
    : subscription === null
      ? t("unknown")
      : subscriptionTierLabels[subscription]
  const sidebarAccount = (
    <div
      className="dashboard-account"
      data-account-summary
      title={
        collapsed && identity && signedIn
          ? `${identity.email} · ${subscriptionText}`
          : identity?.email
      }
    >
      {identity?.picture ? (
        <img
          src={identity.picture}
          alt={identity.email + " avatar"}
          className="avatar"
          draggable={false}
        />
      ) : (
        <span aria-hidden="true" className="avatar">
          {identity?.email.slice(0, 1).toUpperCase() || <DesktopIcon name="user" />}
        </span>
      )}
      {!collapsed && (
        <div className="account-details">
          <strong className="truncate">{identity?.email ?? t("account")}</strong>
          {signedIn && (
            <span className="tier">
              <span className="sr-only">{t("subscription")}: </span>
              <strong>{subscriptionText}</strong>
            </span>
          )}
        </div>
      )}
    </div>
  )
  const navItem = (item: Page, shortcut: string) => (
    <button
      key={item}
      aria-label={t(pageKey[item])}
      title={collapsed ? t(pageKey[item]) : undefined}
      aria-keyshortcuts={`Meta+${shortcut}`}
      aria-current={page === item ? "page" : undefined}
      data-dashboard-page-link={item.toLowerCase()}
      onClick={() => selectPage(item)}
      className="nav-item"
    >
      <DesktopIcon name={item} size={17} />
      {!collapsed && <span>{t(pageKey[item])}</span>}
      {commandHeld && <kbd aria-hidden="true">⌘{shortcut}</kbd>}
    </button>
  )
  const intentForPage = (item: Page) => (navigationIntent?.page === item ? navigationIntent : null)
  const refreshIntervalText = (value: RefreshInterval) =>
    t(
      value === 30_000
        ? "refresh30Seconds"
        : value === 60_000
          ? "refresh1Minute"
          : value === 300_000
            ? "refresh5Minutes"
            : "refresh10Minutes",
    )
  const providedContentForPage = (item: Page) => {
    const content = pageContent?.[item]
    return typeof content === "function" ? content(intentForPage(item)) : content
  }
  const sessionHistoryRows: SessionTableRow[] = (sessionHistoryState.rows ?? []).map((row) => ({
    name: row.name,
    endpoint: row.endpoint,
    hardware: row.hardware,
    ...(row.created_at ? { createdAt: row.created_at } : {}),
    firstObservedAt: row.first_observed_at,
    lastObservedAt: row.last_observed_at,
    ...(row.ended_at ? { endedAt: row.ended_at } : {}),
    ...(row.runtime_id ? { runtimeId: row.runtime_id } : {}),
    ...(row.runtime_spec ? { runtimeSpec: row.runtime_spec } : {}),
    ...(row.runtime_version ? { runtimeVersion: row.runtime_version } : {}),
    status: row.status,
  }))
  return (
    <main className="dashboard" data-custom-titlebar={customTitleBar}>
      <aside
        aria-label={t("sidebar")}
        style={{ width: collapsed ? 60 : 200 }}
        data-collapsed={collapsed}
        className="dashboard-sidebar"
      >
        <div
          className={
            customTitleBar ? "sidebar-brand electrobun-webkit-app-region-drag" : "sidebar-brand"
          }
        >
          {customTitleBar ? (
            <WindowControls request={rpc.request} zh={zh} />
          ) : (
            !collapsed && (
              <>
                <img src="./tray.png" width="25" height="25" alt="" />
                CoTray
              </>
            )
          )}
          <button
            className="electrobun-webkit-app-region-no-drag"
            aria-label={t(collapsed ? "expandSidebar" : "collapseSidebar")}
            title={t(collapsed ? "expandSidebar" : "collapseSidebar")}
            aria-expanded={!collapsed}
            onClick={toggleSidebar}
          >
            <DesktopIcon name="sidebar" size={18} />
          </button>
        </div>
        <nav aria-label={t("dashboard")}>
          {pages.map((item, index) => navItem(item, String(index + 1)))}
        </nav>
        <div className="mt-auto">
          {navItem("Settings", ",")}
          <div aria-label={t("account")} className="sidebar-account">
            {sidebarAccount}
          </div>
        </div>
      </aside>
      <div className="min-w-0 flex-1" key={accountGeneration}>
        {([...pages, "Settings"] as Page[]).map((item) => (
          <section
            key={item}
            hidden={page !== item}
            data-dashboard-page={item.toLowerCase()}
            data-dashboard-intent={intentForPage(item)?.intent}
            aria-label={zh ? `${t(pageKey[item])}页面` : `${item} page`}
            className="dashboard-page"
          >
            <header
              className={
                customTitleBar
                  ? "dashboard-toolbar electrobun-webkit-app-region-drag"
                  : "dashboard-toolbar"
              }
            >
              <h1>{t(pageKey[item])}</h1>
              <div className="toolbar-actions electrobun-webkit-app-region-no-drag">
                {loginPending ? (
                  <output>{t("signingIn")}</output>
                ) : refreshing ? (
                  <output>{t("refreshing")}</output>
                ) : (
                  <span>
                    {balance?.updatedAt
                      ? `${t("updated")} ${formatUpdate(balance.updatedAt, zh)}`
                      : t("notYetUpdated")}
                  </span>
                )}
                {loginPending ? (
                  <button onClick={() => void cancelSignIn()}>{t("cancel")}</button>
                ) : (
                  (signedIn === false || balance?.errorCode === "keychainAccess") && (
                    <button className="primary" disabled={signingIn} onClick={() => void signIn()}>
                      {t(reauthorization ? "signInAgain" : "signIn")}
                    </button>
                  )
                )}
                <button
                  className="refresh-button"
                  title={`${t("refresh")}  ⌘R`}
                  aria-keyshortcuts="Meta+r"
                  aria-busy={refreshing}
                  disabled={refreshing}
                  onClick={() => void refresh(true)}
                >
                  <DesktopIcon name="refresh" size={15} />
                  {t("refresh")}
                </button>
              </div>
              {signInError && (
                <span className="basis-full" role="alert">
                  {displayError(signInError.error, signInError.errorCode, signInError.httpStatus)}
                </span>
              )}
            </header>
            <div className="page-body">
              {item === "Settings" && (
                <div data-dashboard-settings>
                  <section
                    aria-labelledby="settings-general"
                    data-dashboard-settings-section="general"
                    className="surface settings-group"
                  >
                    <h2 id="settings-general">
                      <DesktopIcon name="Settings" size={17} />
                      {t("general")}
                    </h2>
                    <div className="settings-controls">
                      <label>
                        {t("refreshFrequency")}{" "}
                        <select
                          aria-label={t("refreshFrequency")}
                          value={refreshInterval}
                          onChange={(event) => void changeRefreshInterval(event.target.value)}
                        >
                          {refreshIntervals.map((value) => (
                            <option key={value} value={value}>
                              {refreshIntervalText(value)}
                            </option>
                          ))}
                        </select>
                      </label>
                      {(refreshIntervalError || deviceSettingsError) && (
                        <p role="alert">{t("unableToSaveSettings")}</p>
                      )}
                      <label className="switch-setting">
                        <input
                          type="checkbox"
                          aria-label={t("launchAtLogin")}
                          checked={launchAtLogin.enabled}
                          disabled={!launchAtLogin.supported || launchAtLoginBusy}
                          onChange={(event) => void changeLaunchAtLogin(event.target.checked)}
                        />
                        <span>
                          {t("launchAtLogin")}
                          <small>{t("launchAtLoginSettings")}</small>
                        </span>
                      </label>
                      {(launchAtLogin.errorCode ||
                        launchAtLogin.error ||
                        !launchAtLogin.supported) && (
                        <p role="alert">
                          {displayError(
                            launchAtLogin.error,
                            launchAtLogin.errorCode ??
                              (!launchAtLogin.supported ? "launchAtLoginUnsupported" : undefined),
                          ) || t("unableToSaveSettings")}
                        </p>
                      )}
                      <label>
                        {t("language")}{" "}
                        <select
                          aria-label={t("language")}
                          value={language}
                          onChange={(event) =>
                            void changeDeviceSetting({
                              language: event.target.value as DeviceLanguage,
                            })
                          }
                        >
                          <option value="system">{t("system")}</option>
                          <option value="zh-CN">简体中文</option>
                          <option value="en">English</option>
                        </select>
                      </label>
                    </div>
                  </section>
                  <section
                    aria-labelledby="settings-account"
                    data-dashboard-settings-section="account"
                    className="surface settings-group"
                  >
                    <h2 id="settings-account">
                      <DesktopIcon name="user" size={17} />
                      {t("account")}
                    </h2>
                    {page === "Settings" && (
                      <>
                        {signedIn === false ? (
                          <p>{t("signInToManageAccount")}</p>
                        ) : (
                          <>
                            <dl className="preference-values">
                              <dt>{t("email")}</dt>
                              <dd>{identity?.email ?? t("unknown")}</dd>
                              <dt>{t("subscription")}</dt>
                              <dd>{subscriptionText}</dd>
                            </dl>
                            <div className="mt-4 flex flex-wrap gap-2">
                              <button
                                disabled={signingIn || signingOut}
                                onClick={() => void switchAccount()}
                              >
                                {t("switchAccount")}
                              </button>
                              <button
                                disabled={signingIn || signingOut}
                                className="danger"
                                onClick={() => void signOut()}
                              >
                                {signingOut ? t("signingOut") : t("signOut")}
                              </button>
                              {signingIn && switchingAccount && (
                                <button onClick={() => void cancelSignIn()}>{t("cancel")}</button>
                              )}
                            </div>
                            {signingIn && switchingAccount && (
                              <output>{t("switchingAccount")}</output>
                            )}
                          </>
                        )}
                      </>
                    )}
                  </section>
                  <section
                    aria-labelledby="settings-appearance"
                    data-dashboard-settings-section="appearance"
                    className="surface settings-group"
                  >
                    <h2 id="settings-appearance">
                      <DesktopIcon name="appearance" size={17} />
                      {t("appearance")}
                    </h2>
                    <div className="settings-controls">
                      <label>
                        {t("theme")}{" "}
                        <select
                          aria-label={t("theme")}
                          value={theme}
                          onChange={(event) =>
                            void changeDeviceSetting({ theme: event.target.value as DeviceTheme })
                          }
                        >
                          <option value="system">{t("themeSystem")}</option>
                          <option value="light">{t("themeLight")}</option>
                          <option value="dark">{t("themeDark")}</option>
                        </select>
                      </label>
                      <label>
                        <span>
                          {t("trayDisplay")}
                          {trayDisplayMode !== "icon-only" && <small>{t("trayStaleHint")}</small>}
                        </span>
                        <span aria-hidden="true" className="tray-preview">
                          {trayDisplayMode !== "balance-only" && (
                            <img alt="" src="./tray.png" width="18" height="18" />
                          )}
                          {trayDisplayText(trayDisplayMode, balance ?? undefined)}
                        </span>
                        <select
                          aria-label={t("trayDisplay")}
                          value={trayDisplayMode}
                          onChange={(event) =>
                            void changeDeviceSetting({
                              trayDisplayMode: event.target.value as TrayDisplayMode,
                            })
                          }
                        >
                          <option value="icon-only">{t("trayIconOnly")}</option>
                          <option value="icon+balance">{t("trayIconBalance")}</option>
                          <option value="icon+rate">{t("trayIconRate")}</option>
                          <option value="icon+assignments">{t("trayIconAssignments")}</option>
                          <option value="balance-only">{t("trayBalanceOnly")}</option>
                        </select>
                      </label>
                    </div>
                  </section>
                  <section
                    aria-labelledby="settings-notifications"
                    data-dashboard-settings-section="notifications"
                    className="surface settings-group"
                  >
                    <h2 id="settings-notifications">
                      <DesktopIcon name="Alerts" size={17} />
                      {t("notifications")}
                    </h2>
                    {page === "Settings" && <NotificationPreferences rpc={rpc} zh={zh} />}
                  </section>
                  <section
                    aria-labelledby="settings-data"
                    data-dashboard-settings-section="data"
                    className="surface settings-group"
                  >
                    <h2 id="settings-data">
                      <DesktopIcon name="data" size={17} />
                      {t("data")}
                    </h2>
                    <p>{t("dataSettings")}</p>
                    <p className="mt-2 text-sm">{t("historyRetentionSettings")}</p>
                    {retentionError && (
                      <p role="alert">{displayError(undefined, retentionError)}</p>
                    )}
                    <label className="setting-retention">
                      {t("historyRetention")}{" "}
                      <select
                        aria-label={t("historyRetention")}
                        disabled={!dataAccountId || historyRetentionDays === null || retentionBusy}
                        value={historyRetentionDays ?? ""}
                        onChange={(event) => void changeHistoryRetention(event.target.value)}
                      >
                        {historyRetentionDays === null && (
                          <option value="">
                            {!dataAccountId || retentionError
                              ? t("unavailable")
                              : t("loadingRetention")}
                          </option>
                        )}
                        {historyRetentionPeriods.map((days) => (
                          <option key={days} value={days}>
                            {days === 0
                              ? t("historyRetentionForever")
                              : t("historyRetentionDays").replace("{days}", String(days))}
                          </option>
                        ))}
                      </select>
                    </label>
                    <dl className="preference-values">
                      <dt>{t("databaseSize")}</dt>
                      <dd>
                        {historyUsageBytes !== null
                          ? formatDatabaseSize(historyUsageBytes)
                          : historyUsageError
                            ? t("unableToReadDatabaseSize")
                            : t("loadingDatabaseSize")}
                      </dd>
                    </dl>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        disabled={signedIn !== true || !identity || cleanupBusy}
                        onClick={() => openCleanup("balanceRate")}
                      >
                        {t("clearBalanceRateHistory")}
                      </button>
                      <button
                        disabled={signedIn !== true || !identity || cleanupBusy}
                        onClick={() => openCleanup("sessions")}
                      >
                        {t("clearSessionHistory")}
                      </button>
                      <button
                        disabled={signedIn !== true || !identity || cleanupBusy}
                        onClick={() => openCleanup("alerts")}
                      >
                        {t("clearAlertHistory")}
                      </button>
                      <button
                        disabled={signedIn !== true || !identity || cleanupBusy}
                        className="danger"
                        onClick={() => openCleanup("all")}
                      >
                        {t("clearAllHistory")}
                      </button>
                    </div>
                    {cleanupScope !== null && page === "Settings" && (
                      <ConfirmationDialog
                        aria-labelledby="clear-history-confirmation"
                        onCancel={(event) => {
                          event.preventDefault()
                          closeCleanup()
                        }}
                      >
                        <h3 id="clear-history-confirmation" className="mb-3 text-lg font-semibold">
                          {t("confirmClearHistory")}
                        </h3>
                        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                          <dt>{t("confirmClearHistoryAccount")}</dt>
                          <dd>{cleanupAccount?.email ?? t("unknown")}</dd>
                          <dt>{t("confirmClearHistoryScope")}</dt>
                          <dd>
                            {cleanupScope === "sessions"
                              ? t("sessionHistory")
                              : cleanupScope === "alerts"
                                ? t("alertHistory")
                                : cleanupScope === "all"
                                  ? t("allHistory")
                                  : t("balanceRateHistory")}
                          </dd>
                        </dl>
                        {cleanupError && (
                          <p role="alert" className="mt-2">
                            {displayError(undefined, cleanupError)}
                          </p>
                        )}
                        <div className="mt-4 flex justify-end gap-2">
                          <button disabled={cleanupBusy} onClick={closeCleanup}>
                            {t("cancel")}
                          </button>
                          <button
                            className="destructive"
                            disabled={cleanupBusy}
                            onClick={() => void confirmCleanup()}
                          >
                            {t("confirm")}
                          </button>
                        </div>
                      </ConfirmationDialog>
                    )}
                  </section>
                  <section
                    aria-labelledby="settings-about"
                    data-dashboard-settings-section="about"
                    className="surface settings-group"
                  >
                    <h2 id="settings-about">
                      <DesktopIcon name="about" size={17} />
                      {t("about")}
                    </h2>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p>
                          {t("appVersion")}: <span data-app-version>{appInfo.version}</span>
                        </p>
                        <p>
                          {t("project")}:{" "}
                          <a href={appInfo.projectUrl} target="_blank" rel="noreferrer">
                            {appInfo.projectUrl}
                          </a>
                        </p>
                      </div>
                      <button aria-keyshortcuts="Meta+q" onClick={() => void rpc.request.quitApp()}>
                        {t("quit")} CoTray
                        <kbd aria-hidden="true" className="ml-2 text-xs text-(--muted)">
                          ⌘Q
                        </kbd>
                      </button>
                    </div>
                  </section>
                </div>
              )}
              {item !== "Overview"
                ? (providedContentForPage(item) ??
                  (item === "Usage" ? (
                    <UsagePage
                      rpc={rpc}
                      active={page === "Usage"}
                      signedIn={signedIn === true}
                      accountGeneration={accountGeneration}
                      refreshKey={historyRetry}
                      zh={zh}
                      navigationIntent={intentForPage("Usage")}
                      displayError={displayError}
                    />
                  ) : item === "Sessions" && signedIn ? (
                    page === "Sessions" ? (
                      <>
                        <div className="session-tabs" role="tablist" aria-label={t("sessionViews")}>
                          {(["Active", "History"] as const).map((view) => (
                            <button
                              key={view}
                              ref={view === "Active" ? activeTab : historyTab}
                              role="tab"
                              tabIndex={sessionView === view ? 0 : -1}
                              onKeyDown={(event) => {
                                const { key } = event
                                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key))
                                  return
                                event.preventDefault()
                                const active =
                                  key === "Home" || (key !== "End" && view === "History")
                                const target = active ? activeTab : historyTab
                                target.current?.focus()
                                setSessionView(active ? "Active" : "History")
                              }}
                              aria-selected={sessionView === view}
                              onClick={() => setSessionView(view)}
                            >
                              {t(view === "Active" ? "sessionActive" : "history")}
                            </button>
                          ))}
                        </div>
                        {sessionView === "Active" ? (
                          <section aria-label={t("activeSessions")}>
                            <header className="mb-2 flex items-center gap-3">
                              <h2>{t("activeSessions")}</h2>
                              {sessionState.updatedAt !== null && (
                                <time
                                  className="session-timestamp"
                                  title={new Date(sessionState.updatedAt).toLocaleString()}
                                >
                                  {t(sessionState.error ? "stale" : "lastUpdated")}{" "}
                                  {formatUpdate(sessionState.updatedAt, zh)}
                                </time>
                              )}
                            </header>
                            {sessionState.error && (
                              <p className="session-warning">
                                {t("stale")}:{" "}
                                {displayError(sessionState.error, sessionState.errorCode)}
                              </p>
                            )}
                            {sessionState.rows === null ? (
                              sessionState.error ? null : (
                                <output>{t("loadingSessions")}</output>
                              )
                            ) : sessionState.rows.length === 0 ? (
                              <p className="dashboard-placeholder">
                                <DesktopIcon name="Sessions" size={24} />
                                {t("noActiveSessions")}
                              </p>
                            ) : (
                              <SessionBrowser
                                zh={zh}
                                key="active-sessions"
                                rows={sessionState.rows}
                                updatedAt={sessionState.updatedAt}
                                frozenAt={sessionState.error ? sessionState.updatedAt : null}
                              />
                            )}
                          </section>
                        ) : sessionHistoryState.rows === null ? (
                          sessionHistoryState.error || sessionHistoryState.errorCode ? (
                            <p>
                              {displayError(
                                sessionHistoryState.error,
                                sessionHistoryState.errorCode,
                              )}{" "}
                              <button onClick={() => setHistoryRetry((value) => value + 1)}>
                                {t("retry")}
                              </button>
                            </p>
                          ) : (
                            <output>{t("loadingSessionHistory")}</output>
                          )
                        ) : (
                          <section aria-label={t("sessionHistory")}>
                            {sessionHistoryState.error && (
                              <p className="session-warning">
                                {t("stale")}:{" "}
                                {displayError(
                                  sessionHistoryState.error,
                                  sessionHistoryState.errorCode,
                                )}
                              </p>
                            )}
                            {sessionHistoryRows.length === 0 ? (
                              <p className="dashboard-placeholder">
                                <DesktopIcon name="Sessions" size={24} />
                                {t("noSessionHistory")}
                              </p>
                            ) : (
                              <SessionBrowser
                                zh={zh}
                                key="history-sessions"
                                rows={sessionHistoryRows}
                                view="history"
                                updatedAt={null}
                                frozenAt={null}
                                filters={sessionFilters}
                                onFiltersChange={setSessionFilters}
                                {...(sessionHistoryState.hardwareDistribution
                                  ? {
                                      hardwareDistribution:
                                        sessionHistoryState.hardwareDistribution,
                                    }
                                  : {})}
                              />
                            )}
                          </section>
                        )}
                      </>
                    ) : null
                  ) : item === "Resources" && signedIn ? (
                    <ResourcesPage
                      rpc={rpc}
                      active={page === "Resources"}
                      signedIn={signedIn}
                      accountGeneration={accountGeneration}
                      refreshKey={historyRetry}
                      zh={zh}
                      displayError={displayError}
                    />
                  ) : item === "Alerts" ? (
                    page !== "Alerts" ? null : signedIn === false ? (
                      <p className="dashboard-placeholder">
                        <DesktopIcon name="Alerts" size={24} />
                        {t("signInToViewAlerts")}
                      </p>
                    ) : signedIn === null ? (
                      <output
                        aria-label={t("loadingDashboard")}
                        className="metric-skeleton block motion-safe:animate-pulse"
                      />
                    ) : (
                      <AlertsPage
                        rpc={rpc}
                        zh={zh}
                        refreshKey={historyRetry}
                        clearHistory={clearHistory}
                      />
                    )
                  ) : item === "Settings" ? null : (
                    <p className="dashboard-placeholder">
                      <DesktopIcon name={item} size={24} />
                      {t(
                        signedIn === null
                          ? "loadingDashboard"
                          : item === "Sessions"
                            ? "signInToViewSessions"
                            : "signInToViewResources",
                      )}
                    </p>
                  )))
                : (providedContentForPage(item) ??
                  (signedIn === false ? (
                    page === "Overview" && (
                      <p className="dashboard-placeholder">
                        <DesktopIcon name="user" size={26} />
                        {balance?.errorCode
                          ? errorText(balance.errorCode, zh)
                          : t("signInToViewAccountMetrics")}
                      </p>
                    )
                  ) : balance === null ? (
                    <output aria-label={t("loadingDashboard")} className="overview-metrics">
                      {[0, 1, 2].map((item) => (
                        <div key={item} className="metric-skeleton motion-safe:animate-pulse" />
                      ))}
                    </output>
                  ) : (
                    <>
                      <div className="overview-metrics">
                        {metric(
                          "balance",
                          balance?.balance === undefined ? "—" : `${balance.balance.toFixed(2)} CU`,
                          balance?.updatedAt,
                          balance?.balanceError,
                          balance?.balanceErrorCode,
                          balance?.httpStatus,
                        )}
                        {metric(
                          "rate",
                          balance?.rate === undefined ? "—" : `${balance.rate.toFixed(2)} CU/h`,
                          balance?.rateUpdatedAt,
                          balance?.rateError,
                          balance?.rateErrorCode,
                          balance?.httpStatus,
                        )}
                        {metric(
                          "active",
                          balance?.assignmentsCount === undefined
                            ? "—"
                            : String(balance.assignmentsCount),
                          balance?.assignmentsUpdatedAt,
                          balance?.assignmentsError,
                          balance?.assignmentsErrorCode,
                          balance?.httpStatus,
                        )}
                      </div>
                      {typeof rpc.request.history === "function" && (
                        <BalanceTrend
                          result={trend}
                          state={trendState}
                          zh={zh}
                          onRetry={() => setHistoryRetry((value) => value + 1)}
                        />
                      )}
                      {page === "Overview" && (
                        <section
                          className="surface overview-sessions"
                          aria-label={t("activeSessions")}
                        >
                          <header className="overview-sessions-header">
                            <h2>{t("activeSessions")}</h2>
                            <button
                              type="button"
                              data-dashboard-navigation={navigationIntentKey(
                                overviewNavigation.viewAll,
                              )}
                              onClick={() => navigate(overviewNavigation.viewAll)}
                            >
                              {t("viewAll")} <DesktopIcon name="chevron" size={13} />
                            </button>
                            {sessionState.updatedAt !== null && (
                              <time
                                className="session-timestamp"
                                title={new Date(sessionState.updatedAt).toLocaleString()}
                              >
                                {t(sessionState.error ? "stale" : "lastUpdated")}{" "}
                                {formatUpdate(sessionState.updatedAt, zh)}
                              </time>
                            )}
                          </header>
                          {sessionState.error && (
                            <p className="session-warning">
                              {t("stale")}:{" "}
                              {displayError(sessionState.error, sessionState.errorCode)}
                            </p>
                          )}
                          {sessionState.rows === null ? (
                            sessionState.error ? null : (
                              <output>{t("loadingSessions")}</output>
                            )
                          ) : sessionState.rows.length === 0 ? (
                            <p className="dashboard-placeholder">
                              <DesktopIcon name="Sessions" size={24} />
                              {t("noActiveSessions")}
                            </p>
                          ) : (
                            <Sessions
                              zh={zh}
                              key="overview-active-sessions"
                              rows={sessionState.rows}
                              updatedAt={sessionState.updatedAt}
                              frozenAt={sessionState.error ? sessionState.updatedAt : null}
                            />
                          )}
                        </section>
                      )}
                      {(balance?.error || balance?.errorCode) && (
                        <p className="session-warning">
                          {displayError(balance.error, balance.errorCode, balance.httpStatus)}
                        </p>
                      )}
                    </>
                  )))}
            </div>
          </section>
        ))}
      </div>
    </main>
  )
}
