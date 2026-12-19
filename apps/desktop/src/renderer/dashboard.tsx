import type { Electroview } from "electrobun/view"
import { useEffect, useRef, useState } from "react"

import type { BalanceStatus, DesktopRPC } from "../rpc"

type RPC = ReturnType<typeof Electroview.defineRPC<DesktopRPC>>
type Update = DesktopRPC["webview"]["messages"]["refreshed"]

export function Dashboard({
  rpc,
  subscribe,
}: {
  rpc: RPC
  subscribe: (update: (value: Update) => void, reset: () => void) => () => void
}) {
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
          setSignedIn(false)
          return
        }
        setBalance(value.balance)
        setSignedIn(true)
      },
      () => {
        generation.current++
        setBalance(null)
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
    <main className="dashboard min-h-screen bg-[#f5f6f8] p-8 font-[-apple-system,BlinkMacSystemFont,sans-serif] text-[#212329] scheme-light-dark dark:bg-[#202127] dark:text-[#f6f6f7]">
      <h1 className="mb-6 text-2xl font-semibold">CoTray</h1>
      {signedIn === false ? (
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
              balance?.assignmentsCount === undefined ? "—" : String(balance.assignmentsCount),
              balance?.assignmentsUpdatedAt,
              balance?.assignmentsError,
            )}
          </div>
          {balance?.error && (
            <p className="mt-3 text-sm text-[#925000] dark:text-[#ffc064]">{balance.error}</p>
          )}
        </>
      )}
    </main>
  )
}
