import type { Electroview } from "electrobun/view"
import { useEffect, useRef, useState, type ReactNode } from "react"

import type { BalanceStatus, DesktopRPC } from "../rpc"
import { translateDashboard, type Language } from "./dashboard-i18n"
import { pages, type Page } from "./dashboard-pages"
import { useDashboardShortcuts } from "./dashboard-shortcuts"

type RPC = ReturnType<typeof Electroview.defineRPC<DesktopRPC>>
const icons: Record<Page, string> = {
  Overview: "◫",
  Usage: "⌁",
  Sessions: "▤",
  Resources: "▦",
  Alerts: "♧",
  Settings: "⚙",
}

type Update = DesktopRPC["webview"]["messages"]["refreshed"]

function preserveCached(previous: BalanceStatus | null, next: BalanceStatus): BalanceStatus {
  if (
    !next.error ||
    next.balance !== undefined ||
    next.rate !== undefined ||
    next.assignmentsCount !== undefined
  )
    return next
  const result = {
    ...previous,
    ...next,
    balanceError: next.error,
    rateError: next.error,
    assignmentsError: next.error,
  }
  if (!next.authState) delete result.authState
  return result
}

export function Dashboard({
  rpc,
  subscribe,
  pageContent,
}: {
  rpc: RPC
  pageContent?: Partial<Record<Page, ReactNode>>
  subscribe: (update: (value: Update) => void, reset: () => void) => () => void
}) {
  const [language, setLanguage] = useState<Language>(() => {
    const saved = localStorage.getItem("dashboard-language")
    return saved === "zh-CN" || saved === "en" ? saved : "system"
  })
  const zh =
    language === "zh-CN" ||
    (language === "system" && navigator.language.toLowerCase().startsWith("zh"))
  const t = (text: string) => translateDashboard(text, zh)
  const [page, setPage] = useState<Page>("Overview")
  const [dateRange, setDateRange] = useState("7")
  const [startDate, setStartDate] = useState("")
  const [endDate, setEndDate] = useState("")
  const [historyState, setHistoryState] = useState<"loading" | "empty" | "ready" | "error">(
    "loading",
  )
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
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [signInError, setSignInError] = useState("")
  const generation = useRef(0)
  function resetAccount() {
    generation.current++
    setBalance(null)
    setAccountGeneration((value) => value + 1)
    setSignedIn(false)
    setRefreshing(false)
    setPage("Overview")
    setDateRange("7")
    setStartDate("")
    setEndDate("")
    setSignInError("")
  }
  useEffect(() => {
    let active = true
    const current = generation.current
    const unsubscribe = subscribe(
      (value) => {
        if (value.refreshing !== undefined) setRefreshing(value.refreshing)
        if (!value.balance) return
        if (
          value.balance.authState === "signedOut" ||
          (!value.balance.authState && value.balance.error === "Signed out.")
        ) {
          resetAccount()
          return
        }
        setBalance((previous) => preserveCached(previous, value.balance!))
        setSignedIn(true)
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
        if (active && current === generation.current)
          setBalance((previous) => preserveCached(previous, result.balance))
      })
      .catch(() => {
        if (active && current === generation.current)
          setBalance({ error: "Unable to refresh. Try again." })
      })
    return () => {
      active = false
      unsubscribe()
    }
  }, [rpc, subscribe])

  useEffect(() => {
    if (page !== "Usage" || !signedIn || pageContent?.Usage) return
    if (dateRange === "custom" && (!startDate || !endDate || startDate > endDate)) return
    let active = true
    setHistoryState("loading")
    const range =
      dateRange === "all"
        ? undefined
        : dateRange === "custom"
          ? {
              start: new Date(`${startDate}T00:00:00`).toISOString(),
              end: new Date(`${endDate}T23:59:59.999`).toISOString(),
            }
          : { start: new Date(Date.now() - Number(dateRange) * 86400000).toISOString() }
    void rpc.request
      .history(range)
      .then((result) => {
        if (active) setHistoryState(result.samples.length ? "ready" : "empty")
      })
      .catch(() => {
        if (active) setHistoryState("error")
      })
    return () => {
      active = false
    }
  }, [page, signedIn, dateRange, startDate, endDate, historyRetry, rpc, pageContent])

  async function refresh() {
    const current = generation.current
    setRefreshing(true)
    try {
      const result = await rpc.request.refreshPanel({ manual: true })
      if (
        current === generation.current &&
        (result.balance.authState === "signedOut" ||
          (!result.balance.authState && result.balance.error === "Signed out."))
      ) {
        resetAccount()
        return
      }
      if (current === generation.current) {
        setBalance((previous) => preserveCached(previous, result.balance))
        setHistoryRetry((value) => value + 1)
      }
    } catch {
      if (current === generation.current)
        setBalance((previous) =>
          preserveCached(previous, { error: "Unable to refresh. Try again." }),
        )
    } finally {
      if (current === generation.current) setRefreshing(false)
    }
  }

  async function signIn() {
    setSigningIn(true)
    setSignInError("")
    try {
      const result = await rpc.request.signIn(undefined, { maxRequestTime: Infinity })
      if (result?.error) setSignInError(result.error)
      else {
        setSignedIn(true)
        await refresh()
      }
    } catch {
      setSignInError("Unable to sign in. Try again.")
    } finally {
      setSigningIn(false)
    }
  }

  useDashboardShortcuts({
    setPage,
    refresh,
    refreshing,
    closeDashboard: () => rpc.request.closeDashboard(),
    quitApp: () => rpc.request.quitApp(),
  })

  const metric = (label: string, value: string, updatedAt?: string, error?: string) => (
    <div className="min-w-0 rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]">
      <span className="text-sm text-[#62646d] dark:text-[#b3b5bf]">{label}</span>
      <strong className="mt-1 block text-2xl font-semibold">{value}</strong>
      {updatedAt && (
        <small className="mt-1 block" title={new Date(updatedAt).toLocaleString()}>
          {t("Last updated")} {new Date(updatedAt).toLocaleString(zh ? "zh-CN" : "en")}
        </small>
      )}
      {error && (
        <div className="mt-1 text-sm">
          <span>
            {t(value === "—" ? "Unavailable" : "Stale")}: {t(error)}
          </span>{" "}
          <button
            disabled={refreshing}
            aria-label={`${t("Retry")} ${label}`}
            onClick={() => void refresh()}
          >
            {t("Retry")}
          </button>
        </div>
      )}
    </div>
  )
  return (
    <main className="dashboard flex h-screen bg-[#f5f6f8] font-[-apple-system,BlinkMacSystemFont,sans-serif] text-[#212329] scheme-light-dark dark:bg-[#202127] dark:text-[#f6f6f7]">
      <aside
        aria-label={t("Sidebar")}
        style={{ width: collapsed ? 60 : 200 }}
        className="flex shrink-0 flex-col border-r border-[#1518291a] p-2 dark:border-[#ffffff1a]"
      >
        <button
          aria-label={t(collapsed ? "Expand sidebar" : "Collapse sidebar")}
          title={t(collapsed ? "Expand sidebar" : "Collapse sidebar")}
          onClick={toggleSidebar}
          className="mb-4 rounded p-2 text-left"
        >
          ☰
        </button>
        <nav aria-label={t("Dashboard")} className="flex flex-col gap-1">
          {pages.map((item) => (
            <button
              key={item}
              aria-label={t(item)}
              title={t(item)}
              aria-current={page === item ? "page" : undefined}
              onClick={() => setPage(item)}
              className="rounded p-2 text-left aria-[current=page]:bg-[#282b4010] dark:aria-[current=page]:bg-[#ffffff12]"
            >
              <span aria-hidden="true">{icons[item]}</span>
              {!collapsed && <span className="ml-3">{t(item)}</span>}
            </button>
          ))}
        </nav>
        <div className="mt-auto">
          <button
            aria-label={t("Settings")}
            title={t("Settings")}
            aria-current={page === "Settings" ? "page" : undefined}
            onClick={() => setPage("Settings")}
            className="w-full rounded p-2 text-left aria-[current=page]:bg-[#282b4010] dark:aria-[current=page]:bg-[#ffffff12]"
          >
            <span aria-hidden="true">{icons.Settings}</span>
            {!collapsed && <span className="ml-3">{t("Settings")}</span>}
          </button>
          <div
            aria-label={t("Account")}
            className="mt-2 border-t border-[#1518291a] p-2 dark:border-[#ffffff1a]"
          >
            <span aria-hidden="true">◯</span>
            {!collapsed && <span className="ml-3">{t("Account")}</span>}
          </div>
        </div>
      </aside>
      <div className="min-w-0 flex-1" key={accountGeneration}>
        {([...pages, "Settings"] as Page[]).map((item) => (
          <section
            key={item}
            hidden={page !== item}
            aria-label={zh ? `${t(item)}页面` : `${item} page`}
            className="h-full overflow-auto p-8"
          >
            <header className="mb-6 flex flex-wrap items-center gap-4">
              <h1 className="text-2xl font-semibold">{t(item)}</h1>
              <span className="ml-auto text-sm">
                {balance?.updatedAt
                  ? `${t("Updated")} ${new Date(balance.updatedAt).toLocaleString(zh ? "zh-CN" : "en")}`
                  : t("Not yet updated")}
              </span>
              {item === "Usage" && (
                <div>
                  <label>
                    {t("Date range")}{" "}
                    <select
                      value={dateRange}
                      onChange={(event) => setDateRange(event.target.value)}
                    >
                      <option value="1">{t("Last 24 hours")}</option>
                      <option value="7">{t("Last 7 days")}</option>
                      <option value="30">{t("Last 30 days")}</option>
                      <option value="all">{t("All history")}</option>
                      <option value="custom">{t("Custom")}</option>
                    </select>
                  </label>
                  {dateRange === "custom" && (
                    <>
                      <label>
                        {t("Start date")}{" "}
                        <input
                          type="date"
                          value={startDate}
                          onChange={(event) => setStartDate(event.target.value)}
                        />
                      </label>
                      <label>
                        {t("End date")}{" "}
                        <input
                          type="date"
                          value={endDate}
                          onChange={(event) => setEndDate(event.target.value)}
                        />
                      </label>
                      {startDate && endDate && startDate > endDate && (
                        <span role="alert">{t("Start date must be before end date.")}</span>
                      )}
                    </>
                  )}
                </div>
              )}
              {(signedIn === false ||
                balance?.authState === "required" ||
                (!balance?.authState && balance?.error?.startsWith("Sign in "))) && (
                <button disabled={signingIn} onClick={() => void signIn()}>
                  {t("Sign in again")}
                </button>
              )}
              {signInError && <span role="alert">{t(signInError)}</span>}
              {refreshing && <output>{t("Refreshing…")}</output>}
              <button disabled={refreshing} onClick={() => void refresh()}>
                {t("Refresh")}
              </button>
            </header>
            {item === "Settings" && (
              <label>
                {t("Language")}{" "}
                <select
                  value={language}
                  onChange={(event) => {
                    const next = event.target.value as Language
                    setLanguage(next)
                    localStorage.setItem("dashboard-language", next)
                  }}
                >
                  <option value="system">{t("System")}</option>
                  <option value="zh-CN">简体中文</option>
                  <option value="en">English</option>
                </select>
              </label>
            )}
            {item !== "Overview"
              ? (pageContent?.[item] ??
                (item === "Usage" && signedIn ? (
                  historyState === "loading" ? (
                    <output>{t("Loading history…")}</output>
                  ) : historyState === "empty" ? (
                    <p>{t("No history for this date range yet.")}</p>
                  ) : historyState === "error" ? (
                    <p>
                      {t("Unable to load history.")}{" "}
                      <button onClick={() => setHistoryRetry((value) => value + 1)}>
                        {t("Retry")}
                      </button>
                    </p>
                  ) : (
                    <p>{t("Coming soon.")}</p>
                  )
                ) : (
                  <p>{t("Coming soon.")}</p>
                )))
              : (pageContent?.Overview ??
                (signedIn === false ? (
                  <p>{t("Sign in to view account metrics.")}</p>
                ) : balance === null ? (
                  <output aria-label={t("Loading dashboard")} className="grid grid-cols-3 gap-3">
                    {[0, 1, 2].map((item) => (
                      <div
                        key={item}
                        className="h-24 animate-pulse rounded-lg bg-[#1518291a] dark:bg-[#ffffff1a]"
                      />
                    ))}
                  </output>
                ) : (
                  <>
                    <div className="grid grid-cols-3 gap-3 max-sm:grid-cols-1">
                      {metric(
                        t("Balance"),
                        balance?.balance === undefined ? "—" : `${balance.balance.toFixed(2)} CU`,
                        balance?.updatedAt,
                        balance?.balanceError,
                      )}
                      {metric(
                        t("CU rate"),
                        balance?.rate === undefined ? "—" : `${balance.rate.toFixed(2)} CU/h`,
                        balance?.rateUpdatedAt,
                        balance?.rateError,
                      )}
                      {metric(
                        t("Active"),
                        balance?.assignmentsCount === undefined
                          ? "—"
                          : String(balance.assignmentsCount),
                        balance?.assignmentsUpdatedAt,
                        balance?.assignmentsError,
                      )}
                    </div>
                    {balance?.error && (
                      <p className="mt-3 text-sm text-[#925000] dark:text-[#ffc064]">
                        {t(balance.error)}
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
