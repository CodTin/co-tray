import { Electroview } from "electrobun/view"
import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"

import "tailwindcss/index.css"
import type { DesktopRPC } from "../rpc"
import { Sessions } from "./sessions"

const paths = {
  refresh: "M20 10a8 8 0 1 0-1 7M20 4v6h-6",
  more: "M5 12h.1M12 12h.1M19 12h.1",
  open: "M6 18 18 6M7 6h11v11",
  power: "M12 2v10M6 5a9 9 0 1 0 12 0",
}
function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      className="size-4"
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "more" ? 3.4 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}

const root = createRoot(document.getElementById("root")!)
if (location.search === "?dashboard") {
  root.render(
    <main className="dashboard grid h-screen place-items-center bg-[#f5f6f8] font-[-apple-system,BlinkMacSystemFont,sans-serif] text-[13px] text-[22px] leading-[normal] text-[#212329] [color-scheme:light_dark] dark:bg-[#202127] dark:text-[#f6f6f7]">
      CoTray
    </main>,
  )
} else {
  let onRefreshed:
    | ((value: Partial<Awaited<ReturnType<typeof rpc.request.refreshPanel>>>) => void)
    | undefined
  const rpc = Electroview.defineRPC<DesktopRPC>({
    handlers: { messages: { refreshed: (value) => onRefreshed?.(value) } },
  })
  new Electroview({ rpc })
  function Panel() {
    const [balance, setBalance] = useState<
      Awaited<ReturnType<typeof rpc.request.refreshPanel>>["balance"] | null
    >(null)
    const [accountOpen, setAccountOpen] = useState(false)
    const [refreshing, setRefreshing] = useState(true)
    const [retry, setRetry] = useState(0)
    const generation = useRef(0)
    const [clientId, setClientId] = useState("")
    const [configured, setConfigured] = useState(false)
    const [signedIn, setSignedIn] = useState<boolean | null>(null)
    const [signingIn, setSigningIn] = useState(false)
    const [authError, setAuthError] = useState("")
    const [clientSecret, setClientSecret] = useState("")
    useEffect(() => {
      void rpc.request.oauthClientId().then(setClientId)
      void rpc.request.oauthConfigured().then(setConfigured)
      const current = generation.current
      void rpc.request.oauthSignedIn().then(
        (value) => {
          if (current === generation.current) setSignedIn(value)
        },
        () => {
          if (current === generation.current) {
            setSignedIn(false)
            setAuthError("Unable to access Keychain.")
          }
        },
      )
    }, [])
    const [sessions, setSessions] = useState<{
      list: Extract<
        Awaited<ReturnType<typeof rpc.request.refreshPanel>>["sessions"],
        { sessions: unknown }
      > | null
      updatedAt: number | null
      error: string | null
    }>({ list: null, updatedAt: null, error: null })
    const [sessionsLoaded, setSessionsLoaded] = useState(false)
    useEffect(() => {
      let active = true
      const current = generation.current
      const apply = ({
        balance: result,
        sessions: list,
      }: Partial<Awaited<ReturnType<typeof rpc.request.refreshPanel>>>) => {
        if (!active || current !== generation.current) return
        if (result?.error?.startsWith("Sign in ") || list?.error?.startsWith("Sign in "))
          setSignedIn(false)
        if (result) setBalance(result)
        if (!list) return
        setSessionsLoaded(true)
        setSessions((previous) =>
          "sessions" in list
            ? { list, updatedAt: list.updatedAt ?? Date.now(), error: list.error ?? null }
            : { ...previous, error: list.error },
        )
      }
      onRefreshed = apply
      void rpc.request
        .refreshPanel({ manual: retry > 0 })
        .then(apply)
        .catch(() => {
          if (active && current === generation.current) {
            setBalance((previous) => ({ ...previous, error: "Unable to refresh. Try again." }))
            setSessionsLoaded(true)
            setSessions((previous) => ({ ...previous, error: "Unable to refresh sessions." }))
          }
        })
        .finally(() => {
          if (active) setRefreshing(false)
        })
      return () => {
        active = false
        onRefreshed = undefined
      }
    }, [retry])
    function refresh() {
      setRefreshing(true)
      setRetry((value) => value + 1)
    }
    useEffect(() => {
      if (!accountOpen) return
      function close(event: KeyboardEvent) {
        if (event.key === "Escape") setAccountOpen(false)
      }
      window.addEventListener("keydown", close)
      return () => window.removeEventListener("keydown", close)
    }, [accountOpen])
    const rows = sessions.list?.sessions
    const formatTime = (value: string | number) => {
      const date = new Date(value)
      const today = new Date()
      return date.toLocaleString(
        "en-GB",
        date.toDateString() === today.toDateString()
          ? { hour: "2-digit", minute: "2-digit" }
          : {
              day: "2-digit",
              month: "short",
              year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
              hour: "2-digit",
              minute: "2-digit",
            },
      )
    }
    const accountVisible = accountOpen || signedIn === false || signingIn
    return (
      <main className="panel flex h-screen flex-col overflow-hidden rounded-[14px] bg-[#f5f6f8] px-4 font-[-apple-system,BlinkMacSystemFont,sans-serif] text-[13px] leading-[normal] text-[#212329] [font-variant-numeric:tabular-nums] [color-scheme:light_dark] shadow-[inset_0_0_0_1px_#1518291a] dark:bg-[#202127] dark:text-[#f6f6f7] dark:shadow-[inset_0_0_0_1px_#ffffff1a] [@media(max-height:350px)]:overflow-y-auto [@media(max-width:220px)]:overflow-y-auto">
        <header className="flex h-12 shrink-0 items-center gap-[7px] text-sm [&>button]:-mr-1.5 [&>button:first-of-type]:ml-auto [&>img]:w-[19px] dark:[&>img]:invert">
          <img src="./gpu.svg" alt="" />
          <strong>CoTray</strong>
          <button
            aria-label="Refresh"
            title="Refresh"
            className="inline-flex cursor-pointer items-center gap-[7px] rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-[140ms] ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12] motion-safe:[&[aria-busy=true]_svg]:animate-spin"
            aria-busy={refreshing}
            disabled={refreshing}
            onClick={refresh}
          >
            <Icon name="refresh" />
          </button>
          {signedIn && (
            <button
              className="inline-flex cursor-pointer items-center gap-[7px] rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-[140ms] ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
              aria-label="Account"
              title="Account"
              aria-expanded={accountVisible}
              onClick={() => setAccountOpen(!accountOpen)}
            >
              <Icon name="more" />
            </button>
          )}
        </header>
        {accountVisible && signedIn !== false && (
          <button
            className="back -ml-1.5 inline-flex cursor-pointer items-center gap-[7px] self-start rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-[140ms] ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
            onClick={() => setAccountOpen(false)}
          >
            ← Back
          </button>
        )}
        {accountVisible && (
          <section
            className="account flex-1 overflow-auto pb-3 text-xs [overflow-wrap:anywhere] [&_button]:mt-2 [&_button]:bg-[#282b4010] [&_button]:px-3 [&_button]:py-1.5 [&_button]:font-[550] dark:[&_button]:bg-[#ffffff12] [&_h2]:my-2 [&_h2]:text-[17px] [&_h2]:font-bold [&_input]:mt-[3px] [&_input]:block [&_input]:w-full [&_input]:rounded-md [&_input]:border [&_input]:border-[#1518291a] [&_input]:p-[5px] dark:[&_input]:border-[#ffffff1a] [&_label]:mt-1.5 [&_label]:block [&_label]:text-[#62646d] dark:[&_label]:text-[#b3b5bf] [&_p]:my-2 [&_p]:text-[#925000] dark:[&_p]:text-[#ffc064]"
            aria-label="Account settings"
          >
            <h2>Account</h2>
            {!configured && (
              <p>Enter your Google OAuth client ID and secret to connect your account.</p>
            )}
            <details open={!configured}>
              <summary>OAuth configuration</summary>
              <label>
                Google OAuth client ID
                <input value={clientId} onChange={(event) => setClientId(event.target.value)} />
              </label>
              <label>
                Google OAuth client secret
                <input
                  type="password"
                  value={clientSecret}
                  onChange={(event) => setClientSecret(event.target.value)}
                />
              </label>
            </details>
            {signedIn === false && !signingIn && (
              <button
                className="inline-flex cursor-pointer items-center gap-[7px] rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-[140ms] ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
                onClick={() => {
                  const current = ++generation.current
                  setSigningIn(true)
                  setBalance(null)
                  setSessions({ list: null, updatedAt: null, error: null })
                  setSessionsLoaded(false)
                  setAuthError("")
                  void rpc.request
                    .signIn({ clientId, clientSecret })
                    .then((result) => {
                      if (current !== generation.current) return
                      setClientSecret("")
                      if (result?.error) setAuthError(result.error)
                      else {
                        setSignedIn(true)
                        setConfigured(true)
                        setAccountOpen(false)
                        refresh()
                      }
                    })
                    .catch(() => {
                      if (current === generation.current)
                        setAuthError("Unable to sign in. Check your OAuth client configuration.")
                    })
                    .finally(() => {
                      if (current === generation.current) {
                        setClientSecret("")
                        setSigningIn(false)
                      }
                    })
                }}
              >
                Sign in
              </button>
            )}
            {signingIn && <output>Signing in… Complete authorization in your browser.</output>}
            {signedIn === true && !signingIn && (
              <button
                className="inline-flex cursor-pointer items-center gap-[7px] rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-[140ms] ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
                onClick={() => {
                  generation.current++
                  setSigningIn(false)
                  setBalance(null)
                  setSessions({ list: null, updatedAt: null, error: null })
                  setSessionsLoaded(false)
                  void rpc.request
                    .signOut()
                    .then(() => {
                      setSignedIn(false)
                      setAccountOpen(false)
                      setAuthError("")
                    })
                    .catch(() => setAuthError("Unable to sign out."))
                }}
              >
                Sign out
              </button>
            )}
            {authError && <p>{authError}</p>}
          </section>
        )}
        {!accountOpen && !signingIn && (
          <>
            <div className="stats grid shrink-0 grid-cols-[48%_26%_26%] border-y border-[#1518291a] py-3 text-xs text-[#62646d] dark:border-[#ffffff1a] dark:text-[#b3b5bf] [&_small]:mt-[3px] [&_small]:block [&_strong]:mt-1 [&_strong]:block [&_strong]:text-2xl [&_strong]:font-semibold [&_strong]:tracking-[-0.8px] [&_strong]:[overflow-wrap:anywhere] [&_strong]:text-[#212329] dark:[&_strong]:text-[#f6f6f7] [&>div]:min-w-0 [&>div+div]:border-l [&>div+div]:border-[#1518291a] [&>div+div]:text-center dark:[&>div+div]:border-[#ffffff1a] [&>div:not(:first-child)_strong]:text-xl [&>div:not(:first-child)_strong]:font-[550] [@media(max-height:350px)]:grid-cols-1 [@media(max-height:350px)]:gap-1.5 [@media(max-height:350px)]:[&>div+div]:border-0 [@media(max-height:350px)]:[&>div+div]:text-left [@media(max-width:220px)]:grid-cols-1 [@media(max-width:220px)]:gap-1.5 [@media(max-width:220px)]:[&>div+div]:border-0 [@media(max-width:220px)]:[&>div+div]:text-left">
              <div>
                Balance
                {balance?.balance === undefined ? (
                  <strong>—</strong>
                ) : (
                  <strong className={balance.balance >= 10000 ? "large !text-[15px]" : ""}>
                    {balance.balance.toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                      useGrouping: balance.balance >= 1000,
                    })}{" "}
                    CU
                  </strong>
                )}
                {balance?.updatedAt && (
                  <small title={new Date(balance.updatedAt).toLocaleString()}>
                    Last updated {formatTime(balance.updatedAt)}
                  </small>
                )}
              </div>
              <div>
                Active<strong>{rows?.length ?? "—"}</strong>
              </div>
              <div>
                GPUs
                <strong>
                  {rows?.filter((row) => row.hardware && !/^(CPU|TPU)\b/i.test(row.hardware))
                    .length ?? "—"}
                </strong>
              </div>
            </div>
            <div
              className="notices max-h-[145px] shrink-0 overflow-auto text-xs [overflow-wrap:anywhere] [&_p]:mt-1 [&_p]:text-[#925000] dark:[&_p]:text-[#ffc064]"
              aria-live="polite"
            >
              {balance && balance.balance === undefined && <p>Balance unknown.</p>}
              {balance?.error && (
                <p>
                  {balance.balance !== undefined ? "Stale. " : ""}
                  {balance.error}
                </p>
              )}
              {sessions.error && sessions.error !== balance?.error && (
                <p>
                  {rows ? "Stale. " : "No data. "}
                  {sessions.error}
                </p>
              )}
              {(balance?.error || sessions.error) && (
                <button
                  className="retry mt-1 inline-flex cursor-pointer items-center gap-[7px] rounded-[7px] bg-[#282b4010] p-1.5 font-semibold text-inherit transition-[background-color,transform] duration-[140ms] ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:bg-[#ffffff12] dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
                  onClick={refresh}
                  disabled={refreshing}
                >
                  Retry
                </button>
              )}
            </div>
            <div className="label flex h-[39px] shrink-0 items-center gap-[7px] text-xs font-semibold text-[#62646d] dark:text-[#b3b5bf] [&>span]:ml-auto [&>span]:text-[11px] [&>span]:font-normal">
              Sessions
              <span>
                {refreshing
                  ? "Refreshing…"
                  : sessions.updatedAt !== null && (
                      <time title={new Date(sessions.updatedAt).toLocaleString()}>
                        Updated {formatTime(sessions.updatedAt)}
                      </time>
                    )}
              </span>
            </div>
            {!sessionsLoaded ? (
              <p>{signedIn !== false && "Loading sessions…"}</p>
            ) : (
              rows &&
              (rows.length === 0 ? (
                <p>No active sessions</p>
              ) : (
                <Sessions
                  updatedAt={sessions.updatedAt}
                  rows={rows}
                  frozenAt={sessions.error ? sessions.updatedAt : null}
                />
              ))
            )}
          </>
        )}
        <footer className="mt-auto flex h-12 shrink-0 items-center gap-[7px] border-t border-[#1518291a] text-[13px] dark:border-[#ffffff1a] [&_svg]:w-[14px] [&>button:first-child]:-ml-1.5 [&>button:first-child]:font-[550] [&>button:last-child]:-mr-1.5 [&>button:last-child]:ml-auto [&>button:last-child]:text-[#62646d] dark:[&>button:last-child]:text-[#b3b5bf]">
          <button
            className="inline-flex cursor-pointer items-center gap-[7px] rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-[140ms] ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
            onClick={() => {
              void rpc.request.openDashboard()
            }}
          >
            Open Dashboard <Icon name="open" />
          </button>
          <button
            className="inline-flex cursor-pointer items-center gap-[7px] rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-[140ms] ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
            aria-label="Quit"
            title="Quit"
            onClick={() => {
              void rpc.request.quitApp()
            }}
          >
            <Icon name="power" />
          </button>
        </footer>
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
      await rpc.request.quitApp()
    }
  })()
}
