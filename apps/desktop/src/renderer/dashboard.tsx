import type { Electroview } from "electrobun/view"
import { useEffect, useRef, useState, type ReactNode } from "react"

import { errorText, legacyErrorCode, type ErrorCode, type ErrorInfo } from "../errors"
import {
  normalizeSessions,
  type AccountIdentity,
  type BalanceStatus,
  type HardwareDistribution,
  type DesktopRPC,
  type HistoryResponse,
  type HistorySample,
  type Session,
  type SessionHistory,
  type SessionResult,
  type ResourceSpec,
  type RuntimeSpecsResult,
} from "../rpc"
import { translateDashboard, type Language, type TranslationKey } from "./dashboard-i18n"
import {
  navigationIntentKey,
  overviewNavigation,
  pages,
  type DashboardNavigationIntent,
  type Page,
} from "./dashboard-pages"
import { useDashboardShortcuts } from "./dashboard-shortcuts"
import {
  hasHistoryRecords,
  normalizeHistoryResponse,
  normalizeHistorySamples,
} from "./history-data"
import { historyQueryRange, isDateRangeSelection, type DateRangeSelection } from "./history-range"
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
import { UsageBalanceChange } from "./usage-balance-change"
import { UsageCharts } from "./usage-history"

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

type ResourceCategory = "CPU" | "GPU" | "TPU" | "Other"

function resourceCategory(spec: ResourceSpec): ResourceCategory {
  switch (spec.variant) {
    case "VARIANT_CPU":
      return "CPU"
    case "VARIANT_GPU":
      return "GPU"
    case "VARIANT_TPU":
      return "TPU"
    default:
      return "Other"
  }
}

function resourceEligibility(spec: ResourceSpec): "eligible" | "ineligible" | "unknown" {
  if (spec.eligible === true) return "eligible"
  if (spec.eligible === false) return "ineligible"
  return "unknown"
}

function resourceShape(spec: ResourceSpec, t: (key: TranslationKey) => string) {
  if (spec.shape === "SHAPE_STANDARD") return t("standard")
  if (spec.shape === "SHAPE_HIGHMEM") return t("highMemory")
  return spec.shape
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

function authState(value: BalanceStatus) {
  if (value.authState) return value.authState
  const code = value.errorCode ?? (value.error ? legacyErrorCode(value.error) : undefined)
  if (code === "signedOut") return "signedOut"
  if (code === "signInRequired" || code === "permissionDenied") return "required"
  return undefined
}

function balanceSampleIsValid(sample: HistorySample) {
  return (
    sample.balance_valid === 1 &&
    typeof sample.balance === "number" &&
    Number.isFinite(sample.balance) &&
    Number.isFinite(Date.parse(sample.collected_at))
  )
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
  subscribe: (update: (value: Update) => void, reset: () => void) => () => void
}) {
  const [language, setLanguage] = useState<Language>(() => {
    const saved = localStorage.getItem("dashboard-language")
    return saved === "zh-CN" || saved === "en" ? saved : "system"
  })
  const zh =
    language === "zh-CN" ||
    (language === "system" && navigator.language.toLowerCase().startsWith("zh"))
  const t = (text: TranslationKey) => translateDashboard(text, zh)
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
  const [dateRange, setDateRange] = useState<DateRangeSelection>("7")
  const [startDate, setStartDate] = useState("")
  const [endDate, setEndDate] = useState("")
  const customRangeInvalid =
    dateRange === "custom" &&
    Boolean(startDate && endDate) &&
    historyQueryRange("custom", startDate, endDate) === null
  const customRangePending = dateRange === "custom" && (!startDate || !endDate)
  const [historyState, setHistoryState] = useState<"loading" | "empty" | "ready" | "error">(
    "loading",
  )
  const [historyErrorCode, setHistoryErrorCode] = useState<ErrorCode | undefined>()
  const [usageHistory, setUsageHistory] = useState<HistoryResponse | null>(null)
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
  const [resourceState, setResourceState] = useState<RuntimeSpecsResult | null>(null)
  const [resourceLoading, setResourceLoading] = useState(false)
  const [resourceRetry, setResourceRetry] = useState(0)
  const [sessionFilters, setSessionFilters] = useState<SessionFilters>(emptyFilters)
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [signInError, setSignInError] = useState<ErrorInfo | null>(null)
  const [identity, setIdentity] = useState<AccountIdentity | null>(null)
  const [subscription, setSubscription] = useState<SubscriptionTier | null>(null)
  const [subscriptionLoaded, setSubscriptionLoaded] = useState(false)
  function resetUsageHistoryForRangeChange() {
    setUsageHistory(null)
    setHistoryState("loading")
  }
  const generation = useRef(0)
  function resetAccount() {
    generation.current++
    setBalance(null)
    setSessionState({ rows: null, updatedAt: null })
    setSessionHistoryState({ rows: null, error: undefined })
    setResourceState(null)
    setResourceLoading(false)
    setSessionFilters(emptyFilters)
    setIdentity(null)
    setSubscription(null)
    setSubscriptionLoaded(false)
    setAccountGeneration((value) => value + 1)
    setSignedIn(false)
    setRefreshing(false)
    setPage("Overview")
    setNavigationIntent(null)
    setDateRange("7")
    setStartDate("")
    setEndDate("")
    setSignInError(null)
    setTrend(null)
    setTrendState("loading")
    setUsageHistory(null)
    setHistoryState("loading")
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
    const unsubscribe = subscribe(
      (value) => {
        if (value.refreshing !== undefined) setRefreshing(value.refreshing)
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
      () => {
        resetAccount()
      },
    )
    void rpc.request
      .oauthSignedIn()
      .then(async (signed) => {
        if (!active || current !== generation.current) return
        setSignedIn(signed)
        if (!signed) return
        const result = await rpc.request.refreshPanel({ manual: false })
        if (active && current === generation.current) {
          if (authState(result.balance) === "signedOut") resetAccount()
          else {
            setBalance((previous) => preserveCached(previous, result.balance))
            applySessions(result.sessions)
          }
        }
      })
      .catch(() => {
        if (active && current === generation.current)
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
  }, [signedIn, rpc])

  useEffect(() => {
    if (page !== "Usage" || !signedIn || pageContent?.Usage) return
    if (typeof rpc.request.history !== "function") return
    const range = historyQueryRange(dateRange, startDate, endDate)
    if (range === null) return
    let active = true
    setHistoryState("loading")
    setUsageHistory(null)
    void rpc.request
      .history(range)
      .then((result) => {
        if (active) {
          const normalized = normalizeHistoryResponse(result)
          if (normalized.errorCode) {
            setUsageHistory(null)
            setHistoryErrorCode(normalized.errorCode)
            setHistoryState("error")
            return
          }
          setHistoryErrorCode(undefined)
          setUsageHistory(normalized)
          setHistoryState(hasHistoryRecords(normalized) ? "ready" : "empty")
        }
      })
      .catch(() => {
        if (active) {
          setUsageHistory(null)
          setHistoryErrorCode("historyFailed")
          setHistoryState("error")
        }
      })
    return () => {
      active = false
    }
  }, [page, signedIn, dateRange, startDate, endDate, historyRetry, rpc, pageContent])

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
    historyRetry,
    rpc,
    pageContent,
    sessionFilters.startDate,
    sessionFilters.endDate,
  ])

  useEffect(() => {
    if (page !== "Resources" || !signedIn || pageContent?.Resources) return
    if (typeof rpc.request.runtimeSpecs !== "function") return
    let active = true
    const current = generation.current
    setResourceLoading(true)
    setResourceState(null)
    void rpc.request.runtimeSpecs().then(
      (result) => {
        if (!active || current !== generation.current) return
        setResourceState(result)
        setResourceLoading(false)
      },
      () => {
        if (!active || current !== generation.current) return
        setResourceState({ listed: false, specs: [], errorCode: "runtimeSpecsFailed" })
        setResourceLoading(false)
      },
    )
    return () => {
      active = false
    }
  }, [page, signedIn, resourceRetry, rpc, pageContent])

  useEffect(() => {
    if (page !== "Usage" || !navigationIntent || navigationIntent.page !== "Usage") return
    const target = document.getElementById(`usage-${navigationIntent.intent}-history`)
    if (!target) return
    target.scrollIntoView?.({ block: "start" })
    target.focus({ preventScroll: true })
  }, [page, navigationIntent, usageHistory, historyState])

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
  }, [page, signedIn, historyRetry, rpc, pageContent])

  async function refresh() {
    const current = generation.current
    setRefreshing(true)
    try {
      const result = await rpc.request.refreshPanel({ manual: true })
      if (current === generation.current && authState(result.balance) === "signedOut") {
        resetAccount()
        return
      }
      if (current === generation.current) {
        setBalance((previous) => preserveCached(previous, result.balance))
        applySessions(result.sessions)
        setHistoryRetry((value) => value + 1)
        setResourceRetry((value) => value + 1)
      }
    } catch {
      if (current === generation.current)
        setBalance((previous) =>
          preserveCached(previous, {
            error: "Unable to refresh. Try again.",
            errorCode: "refreshFailed",
          }),
        )
      if (current === generation.current)
        setSessionState((previous) => ({ ...previous, error: "Unable to refresh sessions." }))
    } finally {
      if (current === generation.current) setRefreshing(false)
    }
  }

  async function signIn() {
    setSigningIn(true)
    setSignInError(null)
    try {
      const result = await rpc.request.signIn(undefined, { maxRequestTime: Infinity })
      if (result?.error || result?.errorCode) setSignInError(result)
      else {
        setSignedIn(true)
        await refresh()
      }
    } catch {
      setSignInError({ errorCode: "signInFailed" })
    } finally {
      setSigningIn(false)
    }
  }

  useDashboardShortcuts({
    setPage: selectPage,
    refresh,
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
            onClick={() => void refresh()}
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
  const providedContentForPage = (item: Page) => {
    const content = pageContent?.[item]
    return typeof content === "function" ? content(intentForPage(item)) : content
  }
  const resourceContent = (() => {
    const inventoryNote = (
      <p data-resource-inventory-note className="text-sm text-[#62646d] dark:text-[#b3b5bf]">
        {t("runtimeInventoryNote")}
      </p>
    )
    const withInventoryNote = (content: ReactNode) => (
      <div className="grid gap-4">
        {content}
        {inventoryNote}
      </div>
    )
    if (!signedIn || typeof rpc.request.runtimeSpecs !== "function")
      return withInventoryNote(<p>{t("comingSoon")}</p>)
    if (resourceLoading || resourceState === null)
      return withInventoryNote(<output>{t("loadingRuntimeSpecs")}</output>)
    if (resourceState.error || resourceState.errorCode)
      return withInventoryNote(
        <p>
          {displayError(resourceState.error, resourceState.errorCode, resourceState.httpStatus) ||
            t("runtimeSpecsFailed")}{" "}
          <button onClick={() => setResourceRetry((value) => value + 1)}>{t("retry")}</button>
        </p>,
      )
    if (!resourceState.listed) return withInventoryNote(<p>{t("runtimeSpecsNotListed")}</p>)
    if (resourceState.specs.length === 0) return withInventoryNote(<p>{t("noRuntimeSpecs")}</p>)
    const groups: Record<ResourceCategory, ResourceSpec[]> = {
      CPU: [],
      GPU: [],
      TPU: [],
      Other: [],
    }
    resourceState.specs.forEach((spec) => groups[resourceCategory(spec)].push(spec))
    const categoryLabel = (category: ResourceCategory) =>
      t(
        category === "CPU"
          ? "cpu"
          : category === "GPU"
            ? "gpu"
            : category === "TPU"
              ? "tpu"
              : "other",
      )
    const categoryAriaLabel = (category: ResourceCategory) =>
      t(
        category === "CPU"
          ? "cpuResources"
          : category === "GPU"
            ? "gpuResources"
            : category === "TPU"
              ? "tpuResources"
              : "otherResources",
      )
    return withInventoryNote(
      <>
        {(Object.keys(groups) as ResourceCategory[]).map((category) => {
          const specs = groups[category]
          if (!specs.length) return null
          return (
            <section
              key={category}
              aria-label={categoryAriaLabel(category)}
              className="rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]"
            >
              <h2 className="mb-2 text-lg font-semibold">{categoryLabel(category)}</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead>
                    <tr>
                      <th className="p-2">{t("model")}</th>
                      <th className="p-2">{t("shape")}</th>
                      <th className="p-2">{t("eligibility")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {specs.map((spec, index) => {
                      const eligibility = resourceEligibility(spec)
                      const model =
                        category === "CPU" && spec.accelerator === "NONE"
                          ? t("cpu")
                          : spec.accelerator
                      return (
                        <tr
                          key={`${spec.variant}:${spec.accelerator}:${spec.shape}:${index}`}
                          data-resource-row
                          data-eligibility={eligibility}
                        >
                          <td className="p-2">{model}</td>
                          <td className="p-2">{resourceShape(spec, t)}</td>
                          <td className="p-2">
                            {t(
                              eligibility === "eligible"
                                ? "eligible"
                                : eligibility === "ineligible"
                                  ? "ineligible"
                                  : "unknown",
                            )}
                            {spec.eligibilityConflict && (
                              <small className="ml-2" data-eligibility-conflict>
                                {t("eligibilityConflict")}
                              </small>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )
        })}
      </>,
    )
  })()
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
              {item === "Usage" && (
                <div>
                  <label>
                    {t("dateRange")}{" "}
                    <select
                      value={dateRange}
                      onChange={(event) => {
                        if (!isDateRangeSelection(event.target.value)) return
                        resetUsageHistoryForRangeChange()
                        setDateRange(event.target.value)
                      }}
                    >
                      <option value="1">{t("last24Hours")}</option>
                      <option value="7">{t("last7Days")}</option>
                      <option value="30">{t("last30Days")}</option>
                      <option value="all">{t("allHistory")}</option>
                      <option value="custom">{t("custom")}</option>
                    </select>
                  </label>
                  {dateRange === "custom" && (
                    <>
                      <label>
                        {t("startDate")}{" "}
                        <input
                          type="date"
                          value={startDate}
                          onChange={(event) => {
                            resetUsageHistoryForRangeChange()
                            setStartDate(event.target.value)
                          }}
                        />
                      </label>
                      <label>
                        {t("endDate")}{" "}
                        <input
                          type="date"
                          value={endDate}
                          onChange={(event) => {
                            resetUsageHistoryForRangeChange()
                            setEndDate(event.target.value)
                          }}
                        />
                      </label>
                      {customRangeInvalid && (
                        <span role="alert">{t("startDateMustBeBeforeEndDate")}</span>
                      )}
                    </>
                  )}
                </div>
              )}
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
              <button disabled={refreshing} onClick={() => void refresh()}>
                {t("refresh")}
              </button>
            </header>
            {item === "Settings" && (
              <label>
                {t("language")}{" "}
                <select
                  value={language}
                  onChange={(event) => {
                    const next = event.target.value as Language
                    setLanguage(next)
                    localStorage.setItem("dashboard-language", next)
                  }}
                >
                  <option value="system">{t("system")}</option>
                  <option value="zh-CN">简体中文</option>
                  <option value="en">English</option>
                </select>
              </label>
            )}
            {item !== "Overview"
              ? (providedContentForPage(item) ??
                (item === "Usage" && signedIn ? (
                  customRangePending ? (
                    <output>{t("customDatesRequired")}</output>
                  ) : customRangeInvalid ? (
                    <output>{t("startDateMustBeBeforeEndDate")}</output>
                  ) : historyState === "loading" ? (
                    <output>{t("loadingHistory")}</output>
                  ) : historyState === "empty" ? (
                    <p>{t("noHistoryForThisDateRangeYet")}</p>
                  ) : historyState === "error" ? (
                    <p>
                      {displayError(undefined, historyErrorCode) || t("unableToLoadHistory")}{" "}
                      <button onClick={() => setHistoryRetry((value) => value + 1)}>
                        {t("retry")}
                      </button>
                    </p>
                  ) : historyState === "ready" && usageHistory ? (
                    <>
                      <UsageCharts
                        key={`${historyRetry}:${dateRange}:${startDate}:${endDate}`}
                        result={usageHistory}
                        zh={zh}
                      />
                      <UsageBalanceChange result={usageHistory} zh={zh} />
                    </>
                  ) : (
                    <p>{t("noHistoryForThisDateRangeYet")}</p>
                  )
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
                  resourceContent
                ) : (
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
