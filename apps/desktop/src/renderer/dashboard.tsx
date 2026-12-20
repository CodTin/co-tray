import type { Electroview } from "electrobun/view"
import { useEffect, useRef, useState, type ReactNode } from "react"

import { errorText, legacyErrorCode, type ErrorCode, type ErrorInfo } from "../errors"
import type { AccountIdentity, BalanceStatus, DesktopRPC, Session, SessionResult } from "../rpc"
import { translateDashboard, type Language, type TranslationKey } from "./dashboard-i18n"
import {
  navigationIntentKey,
  overviewNavigation,
  pages,
  type DashboardNavigationIntent,
  type Page,
} from "./dashboard-pages"
import { useDashboardShortcuts } from "./dashboard-shortcuts"
import { historyQueryRange, type DateRangeSelection } from "./history-range"
import { Sessions } from "./sessions"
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
type HistoryResponse = Awaited<ReturnType<RPC["request"]["history"]>>
type TrendSample = { collected_at: string; balance: number | null; balance_valid: number }
type SessionState = {
  rows: Session[] | null
  updatedAt: number | null
  error?: string
  errorCode?: ErrorCode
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

function balanceSampleIsValid(sample: TrendSample) {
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
  if (!result || (result.samples.length === 0 && result.balances.length === 0))
    return <p>{text("noBalanceHistory")}</p>

  const samples: TrendSample[] = result.samples.length
    ? result.samples.map(({ collected_at, balance, balance_valid }) => ({
        collected_at,
        balance,
        balance_valid,
      }))
    : result.balances.map((sample) => ({ ...sample, balance_valid: 1 }))
  const valid = samples.filter(balanceSampleIsValid)
  if (!valid.length) return <p>{text("noValidBalanceSamples")}</p>

  const values = valid.map((sample) => sample.balance as number)
  const minimum = Math.min(...values)
  const maximum = Math.max(...values)
  const width = 640
  const height = 180
  type TrendPoint = { x: number; y: number; sample: TrendSample; gapBefore: boolean }
  const points = samples.map((sample, index) => {
    const timestamp = Date.parse(sample.collected_at)
    const previousTimestamp = index > 0 ? Date.parse(samples[index - 1]!.collected_at) : undefined
    const gapBefore =
      previousTimestamp !== undefined && timestamp - previousTimestamp > 2 * 60 * 1000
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

type UsageMetric = "balance" | "rate"
type UsageMetricSample = {
  collected_at: string
  value: number | null
  valid: number
}

function usageMetricSamples(result: HistoryResponse, metric: UsageMetric): UsageMetricSample[] {
  if (metric === "balance" && result.samples.length === 0)
    return result.balances.map(({ collected_at, balance }) => ({
      collected_at,
      value: balance,
      valid: 1,
    }))
  return result.samples.map((sample) => ({
    collected_at: sample.collected_at,
    value: metric === "balance" ? sample.balance : sample.rate,
    valid: metric === "balance" ? sample.balance_valid : sample.rate_valid,
  }))
}

function usageMetricSampleIsValid(sample: UsageMetricSample) {
  return (
    sample.valid === 1 &&
    typeof sample.value === "number" &&
    Number.isFinite(sample.value) &&
    Number.isFinite(Date.parse(sample.collected_at))
  )
}

function UsageMetricChart({
  result,
  metric,
  zh,
}: {
  result: HistoryResponse | null
  metric: UsageMetric
  zh: boolean
}) {
  const text = (key: TranslationKey) => translateDashboard(key, zh)
  const title = text(metric === "balance" ? "balanceHistory" : "rateHistory")
  const samples = result ? usageMetricSamples(result, metric) : []
  const valid = samples.filter(usageMetricSampleIsValid)
  const chartId = `usage-${metric}-history`

  if (!result || samples.length === 0)
    return (
      <section
        id={chartId}
        data-dashboard-chart={metric}
        tabIndex={-1}
        aria-label={title}
        className="rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]"
      >
        <h2 className="font-semibold">{title}</h2>
        <p className="mt-3">{text(metric === "balance" ? "noBalanceHistory" : "noRateHistory")}</p>
      </section>
    )

  if (!valid.length)
    return (
      <section
        id={chartId}
        data-dashboard-chart={metric}
        tabIndex={-1}
        aria-label={title}
        className="rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]"
      >
        <h2 className="font-semibold">{title}</h2>
        <p className="mt-3">
          {text(metric === "balance" ? "noValidBalanceSamples" : "noRateSamples")}
        </p>
      </section>
    )

  const values = valid.map((sample) => sample.value as number)
  const minimum = Math.min(...values)
  const maximum = Math.max(...values)
  const width = 640
  const height = 180
  type TrendPoint = { x: number; y: number; sample: UsageMetricSample; gapBefore: boolean }
  const points = samples.map((sample, index) => {
    if (!usageMetricSampleIsValid(sample)) return null
    const timestamp = Date.parse(sample.collected_at)
    const previousTimestamp = index > 0 ? Date.parse(samples[index - 1]!.collected_at) : undefined
    const gapBefore =
      previousTimestamp !== undefined &&
      Number.isFinite(previousTimestamp) &&
      timestamp - previousTimestamp > 2 * 60 * 1000
    const x = samples.length === 1 ? width / 2 : (index / (samples.length - 1)) * width
    const y = height - 20 - ((sample.value! - minimum) / (maximum - minimum || 1)) * (height - 40)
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
    samples.some((sample) => !usageMetricSampleIsValid(sample)) ||
    points.some((point) => point?.gapBefore)
  const formatValue = (value: number) =>
    `${value.toFixed(2)} ${metric === "balance" ? "CU" : "CU/h"}`
  return (
    <section
      id={chartId}
      data-dashboard-chart={metric}
      tabIndex={-1}
      aria-label={title}
      className="rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]"
    >
      <h2 className="font-semibold">{title}</h2>
      <svg
        role="img"
        aria-label={title}
        viewBox={`0 0 ${width} ${height}`}
        className="mt-3 h-44 w-full"
        preserveAspectRatio="none"
      >
        {segments.map((items, index) => (
          <path
            key={index}
            aria-label={`${title} ${index + 1}`}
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
                  {formatValue(point.sample.value as number)} ·{" "}
                  {new Date(point.sample.collected_at).toLocaleString(zh ? "zh-CN" : "en")}
                </title>
              </circle>
            ),
        )}
      </svg>
      {hasGap && <p className="mt-2 text-sm">{text("collectionGap")}</p>}
    </section>
  )
}

function UsageHistoryCharts({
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
  if (state === "loading") return <output>{text("loadingHistory")}</output>
  if (state === "error")
    return (
      <p>
        {text("unableToLoadHistory")} <button onClick={onRetry}>{text("retry")}</button>
      </p>
    )
  return (
    <>
      {state === "empty" && <p className="mb-4">{text("noHistoryForThisDateRangeYet")}</p>}
      <div className="grid gap-4">
        <UsageMetricChart result={result} metric="balance" zh={zh} />
        <UsageMetricChart result={result} metric="rate" zh={zh} />
      </div>
    </>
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
  const [dateRange, setDateRange] = useState("7")
  const [startDate, setStartDate] = useState("")
  const [endDate, setEndDate] = useState("")
  const customRangeInvalid =
    dateRange === "custom" &&
    Boolean(startDate && endDate) &&
    historyQueryRange("custom", startDate, endDate) === null
  const [historyState, setHistoryState] = useState<"loading" | "empty" | "ready" | "error">(
    "loading",
  )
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
    setPage(intent.page)
  }
  function selectPage(next: Page) {
    setNavigationIntent(null)
    setPage(next)
  }
  function applySessions(next: SessionResult) {
    setSessionState((previous) => {
      if ("sessions" in next && Array.isArray(next.sessions)) {
        return {
          rows: next.sessions,
          updatedAt: next.updatedAt ?? Date.now(),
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
    const range = historyQueryRange(dateRange as DateRangeSelection, startDate, endDate)
    if (range === null) return
    let active = true
    setHistoryState("loading")
    setUsageHistory(null)
    void rpc.request
      .history(range)
      .then((result) => {
        if (active) {
          setUsageHistory(result)
          setHistoryState(result.samples.length || result.balances.length ? "ready" : "empty")
        }
      })
      .catch(() => {
        if (active) {
          setUsageHistory(null)
          setHistoryState("error")
        }
      })
    return () => {
      active = false
    }
  }, [page, signedIn, dateRange, startDate, endDate, historyRetry, rpc, pageContent])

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
          setTrend(result)
          setTrendState(result.samples.length || result.balances.length ? "ready" : "empty")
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
                  historyState === "loading" ? (
                    <output>{t("loadingHistory")}</output>
                  ) : historyState === "empty" ? (
                    <p>{t("noHistoryForThisDateRangeYet")}</p>
                  ) : historyState === "error" ? (
                    <p>
                      {t("unableToLoadHistory")}{" "}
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
                          rows={sessionState.rows}
                          updatedAt={sessionState.updatedAt}
                          frozenAt={sessionState.error ? sessionState.updatedAt : null}
                        />
                      )}
                    </section>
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
