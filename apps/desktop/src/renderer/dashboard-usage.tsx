import type { Electroview } from "electrobun/view"
import { useEffect, useMemo, useRef, useState } from "react"

import type { ErrorCode } from "../errors"
import { type DesktopRPC, type HistoryResponse } from "../rpc"
import { translateDashboard, type TranslationKey } from "./dashboard-i18n"
import { navigationIntentKey, type DashboardNavigationIntent } from "./dashboard-pages"
import { DesktopIcon } from "./desktop-icon"
import { hasHistoryRecords, normalizeHistoryResponse } from "./history-data"
import { historyQueryRange, isDateRangeSelection, type DateRangeSelection } from "./history-range"
import { UsageBalanceChange } from "./usage-balance-change"
import { UsageCharts } from "./usage-history"

type RPC = ReturnType<typeof Electroview.defineRPC<DesktopRPC>>

type LoadedUsage = {
  key: string
  result: HistoryResponse
}

export type UsagePageProps = {
  rpc: RPC
  active: boolean
  signedIn: boolean
  accountGeneration: number
  refreshKey: number
  zh: boolean
  navigationIntent: DashboardNavigationIntent | null
  displayError: (message?: string, code?: ErrorCode, status?: number) => string
}

export function UsagePage({
  rpc,
  active,
  signedIn,
  accountGeneration,
  refreshKey,
  zh,
  navigationIntent,
  displayError,
}: UsagePageProps) {
  const t = (key: TranslationKey) => translateDashboard(key, zh)
  const [dateRange, setDateRange] = useState<DateRangeSelection>("7")
  const [startDate, setStartDate] = useState("")
  const [endDate, setEndDate] = useState("")
  const [retry, setRetry] = useState(0)
  const [loaded, setLoaded] = useState<LoadedUsage | null>(null)
  const history = rpc.request.history
  const queryRange = useMemo(
    () => historyQueryRange(dateRange, startDate, endDate),
    [dateRange, startDate, endDate],
  )
  const chart = active && navigationIntent?.page === "Usage" ? navigationIntent.intent : null
  const [previousChart, setPreviousChart] = useState<typeof chart>(null)
  if (chart !== previousChart) {
    setPreviousChart(chart)
    if (chart) {
      if (queryRange === null) setDateRange("7")
      setLoaded(null)
    }
  }
  const customRangeInvalid =
    dateRange === "custom" && Boolean(startDate && endDate) && queryRange === null
  const customRangePending = dateRange === "custom" && (!startDate || !endDate)
  const rangeKey =
    queryRange === undefined
      ? "all"
      : queryRange === null
        ? "invalid"
        : `${queryRange.start ?? ""}:${queryRange.end ?? ""}`
  const requestKey =
    signedIn && typeof history === "function" && queryRange !== null
      ? `${accountGeneration}:${refreshKey}:${retry}:${dateRange}:${startDate}:${endDate}:${rangeKey}`
      : null

  useEffect(() => {
    if (!active || !requestKey || typeof history !== "function" || queryRange === null) return
    let current = true
    void history(queryRange).then(
      (result) => {
        if (current) setLoaded({ key: requestKey, result: normalizeHistoryResponse(result) })
      },
      () => {
        if (current)
          setLoaded({
            key: requestKey,
            result: { balances: [], samples: [], sessions: [], errorCode: "historyFailed" },
          })
      },
    )
    return () => {
      current = false
    }
  }, [active, history, queryRange, requestKey])

  const result = requestKey && loaded?.key === requestKey ? loaded.result : null
  const state =
    result === null
      ? "loading"
      : result.errorCode
        ? "error"
        : hasHistoryRecords(result)
          ? "ready"
          : "empty"

  const pendingChart = useRef<typeof chart>(null)
  useEffect(() => {
    pendingChart.current = chart
  }, [chart])

  useEffect(() => {
    if (!pendingChart.current || state === "loading") return
    const target = document.getElementById(`usage-${pendingChart.current}-history`)
    pendingChart.current = null
    if (!target) return
    target.scrollIntoView?.({ block: "start" })
    target.focus({ preventScroll: true })
  }, [chart, state])

  const controls = (
    <div
      className="usage-controls"
      onFocus={() => {
        pendingChart.current = null
      }}
    >
      <label>
        {t("dateRange")}{" "}
        <select
          value={dateRange}
          onChange={(event) => {
            if (isDateRangeSelection(event.target.value)) setDateRange(event.target.value)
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
              aria-invalid={customRangeInvalid}
              aria-describedby={customRangeInvalid ? "usage-range-error" : undefined}
              value={startDate}
              onChange={(event) => setStartDate(event.target.value)}
            />
          </label>
          <label>
            {t("endDate")}{" "}
            <input
              type="date"
              aria-invalid={customRangeInvalid}
              aria-describedby={customRangeInvalid ? "usage-range-error" : undefined}
              value={endDate}
              onChange={(event) => setEndDate(event.target.value)}
            />
          </label>
        </>
      )}
      {state === "ready" &&
        result &&
        (result.samples.length || result.balances.length) > 1 &&
        dateRange !== "custom" && <span className="chart-instructions">{t("dragToZoom")}</span>}
    </div>
  )

  let content: React.ReactNode
  if (!signedIn) content = active ? <p>{t("signInToViewAccountMetrics")}</p> : null
  else if (customRangePending) content = <output>{t("customDatesRequired")}</output>
  else if (customRangeInvalid)
    content = (
      <p role="alert" id="usage-range-error">
        {t("startDateMustBeBeforeEndDate")}
      </p>
    )
  else if (state === "loading") content = <output>{t("loadingHistory")}</output>
  else if (state === "empty") content = <p>{t("noHistoryForThisDateRangeYet")}</p>
  else if (state === "error")
    content = (
      <p>
        {displayError(undefined, result?.errorCode) || t("unableToLoadHistory")}{" "}
        <button onClick={() => setRetry((value) => value + 1)}>{t("retry")}</button>
      </p>
    )
  else if (state === "ready" && result)
    content = (
      <>
        <UsageCharts
          key={`${refreshKey}:${retry}:${dateRange}:${startDate}:${endDate}`}
          result={result}
          zh={zh}
        />
        <UsageBalanceChange result={result} zh={zh} />
      </>
    )
  else content = <p>{t("noHistoryForThisDateRangeYet")}</p>

  return (
    <div
      data-dashboard-usage
      data-dashboard-navigation={
        navigationIntent ? navigationIntentKey(navigationIntent) : undefined
      }
    >
      {controls}
      {state === "ready" || customRangePending || customRangeInvalid ? (
        content
      ) : (
        <div className="dashboard-placeholder usage-placeholder surface">
          <DesktopIcon name="trend" size={24} />
          {content}
        </div>
      )}
    </div>
  )
}
