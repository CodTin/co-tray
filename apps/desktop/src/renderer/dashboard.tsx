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
const icons: Record<Page, string> = {
  Overview: "◫",
  Usage: "⌁",
  Sessions: "▤",
  Resources: "▦",
  Alerts: "♧",
  Settings: "⚙",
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
  if (state === "loading") return <output>{text("loadingBalanceTrend")}</output>
  if (state === "error")
    return (
      <p>
        {text("unableToLoadHistory")} <button onClick={onRetry}>{text("retry")}</button>
      </p>
    )
  if (!result || !hasHistoryRecords(result)) return <p>{text("noBalanceHistory")}</p>

  const samples = normalizeHistorySamples(result)
  const valid = samples.filter(balanceSampleIsValid)
  if (!valid.length) return <p>{text("noValidBalanceSamples")}</p>

  const values = valid.map((sample) => sample.balance as number)
  const minimum = Math.min(...values)
  const maximum = Math.max(...values)
  const width = 640
  const height = 180
  type TrendPoint = { x: number; y: number; sample: HistorySample; gapBefore: boolean }
  const points = samples.map((sample, index) => {
    const timestamp = Date.parse(sample.collected_at)
    const previousTimestamp = index > 0 ? Date.parse(samples[index - 1]!.collected_at) : undefined
    const gapBefore =
      previousTimestamp !== undefined && timestamp - previousTimestamp >= 2 * 60 * 1000
    if (!balanceSampleIsValid(sample)) return null
    const x = samples.length === 1 ? width / 2 : (index / (samples.length - 1)) * width
    const y = height - 20 - ((sample.balance! - minimum) / (maximum - minimum || 1)) * (height - 40)
    return { x, y, sample, gapBefore }
  })
  const segments: TrendPoint[][] = []
  let segment: TrendPoint[] = []
  points.forEach((point) => {
    if (point && !point.gapBefore) segment.push(point)
    else if (point) {
      if (segment.length) segments.push(segment)
      segment = [point]
    } else if (segment.length) {
      segments.push(segment)
      segment = []
    }
  })
  if (segment.length) segments.push(segment)
  const hasGap =
    samples.some((sample) => !balanceSampleIsValid(sample)) ||
    points.some((point) => point?.gapBefore)
  const formatValue = (value: number) => `${value.toFixed(2)} CU`
  return (
    <figure className="mt-6 rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]">
      <figcaption className="font-semibold">{text("balanceTrend")}</figcaption>
      <svg
        role="img"
        aria-label={text("balanceTrend")}
        viewBox={`0 0 ${width} ${height}`}
        className="mt-3 h-44 w-full"
        preserveAspectRatio="none"
      >
        {segments.map((items, index) => (
          <path
            key={index}
            aria-label={`${text("balanceTrend")} ${index + 1}`}
            d={items
              .map((point, pointIndex) => `${pointIndex ? "L" : "M"}${point.x} ${point.y}`)
              .join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {points.map(
          (point, index) =>
            point && (
              <circle key={index} cx={point.x} cy={point.y} r="4" fill="currentColor">
                <title>
                  {formatValue(point.sample.balance as number)} ·{" "}
                  {new Date(point.sample.collected_at).toLocaleString(zh ? "zh-CN" : "en")}
                </title>
              </circle>
            ),
        )}
      </svg>
      {hasGap && <p className="mt-2 text-sm">{text("collectionGap")}</p>}
    </figure>
  )
}

export function Dashboard({
  rpc,
  subscribe,
  pageContent,
}: {
  rpc: RPC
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
        if (value.balance) {
          if (authState(value.balance) === "signedOut") {
            resetAccount()
            return
          }
          setBalance((previous) => preserveCached(previous, value.balance!))
          setSignedIn(true)
        }
        if (value.sessions) applySessions(value.sessions)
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
      .then(async (signed) => {
        if (!active || current !== generation.current) return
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
          if (authState(result.balance) === "signedOut") resetAccount()
          else {
            setBalance((previous) => preserveCached(previous, result.balance))
            applySessions(result.sessions)
            if (completions === refreshCompletions.current) setHistoryRetry((value) => value + 1)
          }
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
          setTrendState(hasHistoryRecords(normalized) ? "ready" : "empty")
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
      if (authState(result.balance) === "signedOut") {
        resetAccount()
        return
      }
      if (current === generation.current) {
        setBalance((previous) => preserveCached(previous, result.balance))
        applySessions(result.sessions)
        if (completions === refreshCompletions.current) setHistoryRetry((value) => value + 1)
      }
    } catch {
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

  useDashboardShortcuts({
    setPage: selectPage,
    refresh: () => refresh(true),
    refreshing,
    closeDashboard: () => rpc.request.closeDashboard(),
    quitApp: () => rpc.request.quitApp(),
  })

  const metric = (
    label: string,
    value: string,
    updatedAt?: string,
    error?: string,
    code?: ErrorCode,
    status?: number,
    intent?: DashboardNavigationIntent,
  ) => (
    <div className="min-w-0 rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]">
      <button
        type="button"
        data-dashboard-navigation={intent ? navigationIntentKey(intent) : undefined}
        onClick={intent ? () => navigate(intent) : undefined}
        className={
          intent
            ? "block w-full cursor-pointer rounded-[7px] bg-transparent p-0 text-left text-inherit transition-[background-color,transform] duration-140 ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
            : "block w-full bg-transparent p-0 text-left text-inherit"
        }
      >
        <span className="text-sm text-[#62646d] dark:text-[#b3b5bf]">{label}</span>
        <strong className="mt-1 block text-2xl font-semibold">{value}</strong>
        {updatedAt && (
          <small className="mt-1 block" title={new Date(updatedAt).toLocaleString()}>
            {t("lastUpdated")} {new Date(updatedAt).toLocaleString(zh ? "zh-CN" : "en")}
          </small>
        )}
        {value === "—" && !error && !code && (
          <small className="mt-1 block">{t("unavailable")}</small>
        )}
      </button>
      {(error || code) && (
        <div className="mt-1 text-sm">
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
  const subscriptionText = !subscriptionLoaded
    ? "…"
    : subscription === null
      ? t("unknown")
      : subscriptionTierLabels[subscription]
  const accountSummary = (compact: boolean) => (
    <div className="flex min-w-0 items-center gap-2" data-account-summary>
      {identity?.picture ? (
        <img
          src={identity.picture}
          alt={identity.email + " avatar"}
          className="size-8 shrink-0 rounded-full object-cover"
        />
      ) : (
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#1518291a] dark:bg-[#ffffff1a]"
        >
          ◯
        </span>
      )}
      {!compact && (
        <div className="min-w-0">
          <strong className="block truncate font-medium">{identity?.email ?? t("account")}</strong>
          <span className="block text-xs text-[#62646d] dark:text-[#b3b5bf]">
            {t("subscription")}: <strong className="font-medium">{subscriptionText}</strong>
          </span>
        </div>
      )}
    </div>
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
    <main className="dashboard flex h-screen bg-[#f5f6f8] font-[-apple-system,BlinkMacSystemFont,sans-serif] text-[#212329] scheme-light-dark dark:bg-[#202127] dark:text-[#f6f6f7]">
      <aside
        aria-label={t("sidebar")}
        style={{ width: collapsed ? 60 : 200 }}
        className="flex shrink-0 flex-col border-r border-[#1518291a] p-2 dark:border-[#ffffff1a]"
      >
        <button
          aria-label={t(collapsed ? "expandSidebar" : "collapseSidebar")}
          title={t(collapsed ? "expandSidebar" : "collapseSidebar")}
          onClick={toggleSidebar}
          className="mb-4 rounded p-2 text-left"
        >
          ☰
        </button>
        <nav aria-label={t("dashboard")} className="flex flex-col gap-1">
          {pages.map((item) => (
            <button
              key={item}
              aria-label={t(pageKey[item])}
              title={t(pageKey[item])}
              aria-current={page === item ? "page" : undefined}
              data-dashboard-page-link={item.toLowerCase()}
              onClick={() => selectPage(item)}
              className="rounded p-2 text-left aria-[current=page]:bg-[#282b4010] dark:aria-[current=page]:bg-[#ffffff12]"
            >
              <span aria-hidden="true">{icons[item]}</span>
              {!collapsed && <span className="ml-3">{t(pageKey[item])}</span>}
            </button>
          ))}
        </nav>
        <div className="mt-auto">
          <button
            aria-label={t("settings")}
            title={t("settings")}
            aria-current={page === "Settings" ? "page" : undefined}
            data-dashboard-page-link="settings"
            onClick={() => selectPage("Settings")}
            className="w-full rounded p-2 text-left aria-[current=page]:bg-[#282b4010] dark:aria-[current=page]:bg-[#ffffff12]"
          >
            <span aria-hidden="true">{icons.Settings}</span>
            {!collapsed && <span className="ml-3">{t("settings")}</span>}
          </button>
          <div
            aria-label={t("account")}
            className="mt-2 border-t border-[#1518291a] p-2 dark:border-[#ffffff1a]"
          >
            {accountSummary(collapsed)}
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
            className="h-full overflow-auto p-8"
          >
            <header className="mb-6 flex flex-wrap items-center gap-4">
              <h1 className="text-2xl font-semibold">{t(pageKey[item])}</h1>
              <span className="ml-auto text-sm">
                {balance?.updatedAt
                  ? `${t("updated")} ${new Date(balance.updatedAt).toLocaleString(zh ? "zh-CN" : "en")}`
                  : t("notYetUpdated")}
              </span>
              {(signedIn === false || (balance && authState(balance) === "required")) && (
                <button disabled={signingIn} onClick={() => void signIn()}>
                  {t("signInAgain")}
                </button>
              )}
              {signInError && (
                <span role="alert">
                  {displayError(signInError.error, signInError.errorCode, signInError.httpStatus)}
                </span>
              )}
              {refreshing && <output>{t("refreshing")}</output>}
              <button disabled={refreshing} onClick={() => void refresh(true)}>
                {t("refresh")}
              </button>
            </header>
            {item === "Settings" && (
              <div className="grid gap-4" data-dashboard-settings>
                <section
                  aria-labelledby="settings-general"
                  data-dashboard-settings-section="general"
                  className="rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]"
                >
                  <h2 id="settings-general" className="mb-3 text-lg font-semibold">
                    {t("general")}
                  </h2>
                  <div className="grid max-w-md gap-3">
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
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label={t("launchAtLogin")}
                        checked={launchAtLogin.enabled}
                        disabled={!launchAtLogin.supported || launchAtLoginBusy}
                        onChange={(event) => void changeLaunchAtLogin(event.target.checked)}
                      />
                      <span>{t("launchAtLogin")}</span>
                    </label>
                    <p className="text-sm">{t("launchAtLoginSettings")}</p>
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
                  className="rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]"
                >
                  <h2 id="settings-account" className="mb-3 text-lg font-semibold">
                    {t("account")}
                  </h2>
                  {page === "Settings" && (
                    <>
                      {signedIn === false ? (
                        <div className="space-y-2">
                          <p>{t("signInToManageAccount")}</p>
                          <button disabled={signingIn} onClick={() => void signIn()}>
                            {t("signIn")}
                          </button>
                        </div>
                      ) : (
                        <>
                          <dl className="grid max-w-xl grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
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
                  className="rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]"
                >
                  <h2 id="settings-appearance" className="mb-1 text-lg font-semibold">
                    {t("appearance")}
                  </h2>
                  <div className="grid max-w-md gap-3">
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
                      {t("trayDisplay")}{" "}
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
                  className="rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]"
                >
                  <h2 id="settings-notifications" className="mb-3 text-lg font-semibold">
                    {t("notifications")}
                  </h2>
                  {page === "Settings" && <NotificationPreferences rpc={rpc} zh={zh} />}
                </section>
                <section
                  aria-labelledby="settings-data"
                  data-dashboard-settings-section="data"
                  className="rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]"
                >
                  <h2 id="settings-data" className="mb-1 text-lg font-semibold">
                    {t("data")}
                  </h2>
                  <p>{t("dataSettings")}</p>
                  <p className="mt-2 text-sm">{t("historyRetentionSettings")}</p>
                  {retentionError && <p role="alert">{displayError(undefined, retentionError)}</p>}
                  <label className="mt-3 block max-w-md">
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
                  <dl className="mt-3 grid max-w-xl grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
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
                      onClick={() => openCleanup("all")}
                    >
                      {t("clearAllHistory")}
                    </button>
                  </div>
                  {cleanupScope !== null && (
                    <dialog
                      open
                      aria-labelledby="clear-history-confirmation"
                      onCancel={(event) => {
                        event.preventDefault()
                        closeCleanup()
                      }}
                      className="rounded-lg p-5 shadow-xl backdrop:bg-[#0008] dark:bg-[#1f2130]"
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
                        <button disabled={cleanupBusy} onClick={() => void confirmCleanup()}>
                          {t("confirm")}
                        </button>
                      </div>
                    </dialog>
                  )}
                </section>
                <section
                  aria-labelledby="settings-about"
                  data-dashboard-settings-section="about"
                  className="rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]"
                >
                  <h2 id="settings-about" className="mb-2 text-lg font-semibold">
                    {t("about")}
                  </h2>
                  <p>
                    {t("appVersion")}: <span data-app-version>{appInfo.version}</span>
                  </p>
                  <p>
                    {t("project")}:{" "}
                    <a href={appInfo.projectUrl} target="_blank" rel="noreferrer">
                      {appInfo.projectUrl}
                    </a>
                  </p>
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
                      <div
                        className="mb-4 flex gap-2"
                        role="tablist"
                        aria-label={t("sessionViews")}
                      >
                        {(["Active", "History"] as const).map((view) => (
                          <button
                            key={view}
                            ref={view === "Active" ? activeTab : undefined}
                            role="tab"
                            aria-selected={sessionView === view}
                            onClick={() => setSessionView(view)}
                            className="rounded p-2 aria-[selected=true]:bg-[#282b4010] dark:aria-[selected=true]:bg-[#ffffff12]"
                          >
                            {t(view === "Active" ? "active" : "history")}
                          </button>
                        ))}
                      </div>
                      {sessionView === "Active" ? (
                        <section aria-label={t("activeSessions")}>
                          <header className="mb-2 flex items-center gap-3">
                            <h2 className="text-lg font-semibold">{t("activeSessions")}</h2>
                            {sessionState.updatedAt !== null && (
                              <time
                                className="ml-auto text-sm text-[#62646d] dark:text-[#b3b5bf]"
                                title={new Date(sessionState.updatedAt).toLocaleString()}
                              >
                                {t(sessionState.error ? "stale" : "lastUpdated")}{" "}
                                {new Date(sessionState.updatedAt).toLocaleString(
                                  zh ? "zh-CN" : "en",
                                )}
                              </time>
                            )}
                          </header>
                          {sessionState.error && (
                            <p className="mb-2 text-sm text-[#925000] dark:text-[#ffc064]">
                              {t("stale")}:{" "}
                              {displayError(sessionState.error, sessionState.errorCode)}
                            </p>
                          )}
                          {sessionState.rows === null ? (
                            sessionState.error ? null : (
                              <output>{t("loadingSessions")}</output>
                            )
                          ) : sessionState.rows.length === 0 ? (
                            <p>{t("noActiveSessions")}</p>
                          ) : (
                            <SessionBrowser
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
                            {displayError(sessionHistoryState.error, sessionHistoryState.errorCode)}{" "}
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
                            <p className="mb-2 text-sm text-[#925000] dark:text-[#ffc064]">
                              {t("stale")}:{" "}
                              {displayError(
                                sessionHistoryState.error,
                                sessionHistoryState.errorCode,
                              )}
                            </p>
                          )}
                          {sessionHistoryRows.length === 0 ? (
                            <p>{t("noSessionHistory")}</p>
                          ) : (
                            <SessionBrowser
                              key="history-sessions"
                              rows={sessionHistoryRows}
                              view="history"
                              updatedAt={null}
                              frozenAt={null}
                              filters={sessionFilters}
                              onFiltersChange={setSessionFilters}
                              {...(sessionHistoryState.hardwareDistribution
                                ? { hardwareDistribution: sessionHistoryState.hardwareDistribution }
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
                    <p>{t("signInToViewAlerts")}</p>
                  ) : signedIn === null ? (
                    <output
                      aria-label={t("loadingDashboard")}
                      className="block h-24 rounded-lg bg-[#282b4010] motion-safe:animate-pulse dark:bg-[#ffffff12]"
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
                  <p>{t("comingSoon")}</p>
                )))
              : (providedContentForPage(item) ??
                (signedIn === false ? (
                  <p>{t("signInToViewAccountMetrics")}</p>
                ) : balance === null ? (
                  <output aria-label={t("loadingDashboard")} className="grid grid-cols-3 gap-3">
                    {[0, 1, 2].map((item) => (
                      <div
                        key={item}
                        className="h-24 animate-pulse rounded-lg bg-[#1518291a] dark:bg-[#ffffff1a]"
                      />
                    ))}
                  </output>
                ) : (
                  <>
                    <div
                      aria-label={t("accountSummary")}
                      className="mb-4 rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]"
                    >
                      {accountSummary(false)}
                    </div>
                    <div className="grid grid-cols-3 gap-3 max-sm:grid-cols-1">
                      {metric(
                        t("balance"),
                        balance?.balance === undefined ? "—" : `${balance.balance.toFixed(2)} CU`,
                        balance?.updatedAt,
                        balance?.balanceError,
                        balance?.balanceErrorCode,
                        balance?.httpStatus,
                        overviewNavigation.balance,
                      )}
                      {metric(
                        t("cuRate"),
                        balance?.rate === undefined ? "—" : `${balance.rate.toFixed(2)} CU/h`,
                        balance?.rateUpdatedAt,
                        balance?.rateError,
                        balance?.rateErrorCode,
                        balance?.httpStatus,
                        overviewNavigation.rate,
                      )}
                      {metric(
                        t("active"),
                        balance?.assignmentsCount === undefined
                          ? "—"
                          : String(balance.assignmentsCount),
                        balance?.assignmentsUpdatedAt,
                        balance?.assignmentsError,
                        balance?.assignmentsErrorCode,
                        balance?.httpStatus,
                        overviewNavigation.active,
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
                        className="mt-4 rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]"
                        aria-label={t("activeSessions")}
                      >
                        <header className="mb-2 flex items-center gap-3">
                          <h2 className="text-lg font-semibold">{t("activeSessions")}</h2>
                          <button
                            type="button"
                            data-dashboard-navigation={navigationIntentKey(
                              overviewNavigation.viewAll,
                            )}
                            onClick={() => navigate(overviewNavigation.viewAll)}
                          >
                            {t("viewAll")}
                          </button>
                          {sessionState.updatedAt !== null && (
                            <time
                              className="ml-auto text-sm text-[#62646d] dark:text-[#b3b5bf]"
                              title={new Date(sessionState.updatedAt).toLocaleString()}
                            >
                              {t(sessionState.error ? "stale" : "lastUpdated")}{" "}
                              {new Date(sessionState.updatedAt).toLocaleString(zh ? "zh-CN" : "en")}
                            </time>
                          )}
                        </header>
                        {sessionState.error && (
                          <p className="mb-2 text-sm text-[#925000] dark:text-[#ffc064]">
                            {t("stale")}: {displayError(sessionState.error, sessionState.errorCode)}
                          </p>
                        )}
                        {sessionState.rows === null ? (
                          sessionState.error ? null : (
                            <output>{t("loadingSessions")}</output>
                          )
                        ) : sessionState.rows.length === 0 ? (
                          <p>{t("noActiveSessions")}</p>
                        ) : (
                          <Sessions
                            key="overview-active-sessions"
                            rows={sessionState.rows}
                            updatedAt={sessionState.updatedAt}
                            frozenAt={sessionState.error ? sessionState.updatedAt : null}
                          />
                        )}
                      </section>
                    )}
                    {(balance?.error || balance?.errorCode) && (
                      <p className="mt-3 text-sm text-[#925000] dark:text-[#ffc064]">
                        {displayError(balance.error, balance.errorCode, balance.httpStatus)}
                      </p>
                    )}
                  </>
                )))}
          </section>
        ))}
      </div>
    </main>
  )
}
