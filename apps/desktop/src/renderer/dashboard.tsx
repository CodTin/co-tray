import type { Electroview } from "electrobun/view"
import { useEffect, useRef, useState, type ReactNode } from "react"

import type { BalanceStatus, DesktopRPC } from "../rpc"

type RPC = ReturnType<typeof Electroview.defineRPC<DesktopRPC>>
const pages = ["Overview", "Usage", "Sessions", "Resources", "Alerts"] as const
type Page = (typeof pages)[number] | "Settings"
const icons: Record<Page, string> = {
  Overview: "◫",
  Usage: "⌁",
  Sessions: "▤",
  Resources: "▦",
  Alerts: "♧",
  Settings: "⚙",
}

type Update = DesktopRPC["webview"]["messages"]["refreshed"]

export function Dashboard({
  rpc,
  subscribe,
  pageContent,
}: {
  rpc: RPC
  pageContent?: Partial<Record<Page, ReactNode>>
  subscribe: (update: (value: Update) => void, reset: () => void) => () => void
}) {
  const [page, setPage] = useState<Page>("Overview")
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
  const generation = useRef(0)
  useEffect(() => {
    let active = true
    const current = generation.current
    const unsubscribe = subscribe(
      (value) => {
        if (!value.balance) return
        if (value.balance.error === "Signed out.") {
          generation.current++
          setBalance(null)
          setAccountGeneration((value) => value + 1)
          setSignedIn(false)
          return
        }
        setBalance(value.balance)
        setSignedIn(true)
      },
      () => {
        generation.current++
        setBalance(null)
        setAccountGeneration((value) => value + 1)
        setSignedIn(false)
      },
    )
    void rpc.request
      .oauthSignedIn()
      .then(async (signed) => {
        if (!active || current !== generation.current) return
        setSignedIn(signed)
        if (!signed) return
        const result = await rpc.request.refreshPanel({ manual: false })
        if (active && current === generation.current) setBalance(result.balance)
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

  const metric = (label: string, value: string, updatedAt?: string, error?: string) => (
    <div className="min-w-0 rounded-lg bg-[#ffffff80] p-4 dark:bg-[#ffffff0d]">
      <span className="text-sm text-[#62646d] dark:text-[#b3b5bf]">{label}</span>
      <strong className="mt-1 block text-2xl font-semibold">{value}</strong>
      {updatedAt && (
        <small className="mt-1 block" title={new Date(updatedAt).toLocaleString()}>
          Last updated {new Date(updatedAt).toLocaleString()}
        </small>
      )}
      {error && <small className="mt-1 block">{value === "—" ? "Unavailable" : "Stale"}</small>}
    </div>
  )
  return (
    <main className="dashboard flex h-screen bg-[#f5f6f8] font-[-apple-system,BlinkMacSystemFont,sans-serif] text-[#212329] scheme-light-dark dark:bg-[#202127] dark:text-[#f6f6f7]">
      <aside
        aria-label="Sidebar"
        style={{ width: collapsed ? 60 : 200 }}
        className="flex shrink-0 flex-col border-r border-[#1518291a] p-2 dark:border-[#ffffff1a]"
      >
        <button
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          onClick={toggleSidebar}
          className="mb-4 rounded p-2 text-left"
        >
          ☰
        </button>
        <nav aria-label="Dashboard" className="flex flex-col gap-1">
          {pages.map((item) => (
            <button
              key={item}
              aria-label={item}
              title={item}
              aria-current={page === item ? "page" : undefined}
              onClick={() => setPage(item)}
              className="rounded p-2 text-left aria-[current=page]:bg-[#282b4010] dark:aria-[current=page]:bg-[#ffffff12]"
            >
              <span aria-hidden="true">{icons[item]}</span>
              {!collapsed && <span className="ml-3">{item}</span>}
            </button>
          ))}
        </nav>
        <div className="mt-auto">
          <button
            aria-label="Settings"
            title="Settings"
            aria-current={page === "Settings" ? "page" : undefined}
            onClick={() => setPage("Settings")}
            className="w-full rounded p-2 text-left aria-[current=page]:bg-[#282b4010] dark:aria-[current=page]:bg-[#ffffff12]"
          >
            <span aria-hidden="true">{icons.Settings}</span>
            {!collapsed && <span className="ml-3">Settings</span>}
          </button>
          <div
            aria-label="Account"
            className="mt-2 border-t border-[#1518291a] p-2 dark:border-[#ffffff1a]"
          >
            <span aria-hidden="true">◯</span>
            {!collapsed && <span className="ml-3">Account</span>}
          </div>
        </div>
      </aside>
      <div className="min-w-0 flex-1" key={accountGeneration}>
        {([...pages, "Settings"] as Page[]).map((item) => (
          <section
            key={item}
            hidden={page !== item}
            aria-label={`${item} page`}
            className="h-full overflow-auto p-8"
          >
            <h1 className="mb-6 text-2xl font-semibold">{item}</h1>
            {item !== "Overview"
              ? (pageContent?.[item] ?? <p>Coming soon.</p>)
              : (pageContent?.Overview ??
                (signedIn === false ? (
                  <p>Sign in from the menu bar to view account metrics.</p>
                ) : (
                  <>
                    <div className="grid grid-cols-3 gap-3 max-sm:grid-cols-1">
                      {metric(
                        "Balance",
                        balance?.balance === undefined ? "—" : `${balance.balance.toFixed(2)} CU`,
                        balance?.updatedAt,
                        balance?.balanceError,
                      )}
                      {metric(
                        "CU rate",
                        balance?.rate === undefined ? "—" : `${balance.rate.toFixed(2)} CU/h`,
                        balance?.rateUpdatedAt,
                        balance?.rateError,
                      )}
                      {metric(
                        "Active",
                        balance?.assignmentsCount === undefined
                          ? "—"
                          : String(balance.assignmentsCount),
                        balance?.assignmentsUpdatedAt,
                        balance?.assignmentsError,
                      )}
                    </div>
                    {balance?.error && (
                      <p className="mt-3 text-sm text-[#925000] dark:text-[#ffc064]">
                        {balance.error}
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
