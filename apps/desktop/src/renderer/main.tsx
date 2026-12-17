import { Electroview } from "electrobun/view"
import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"

import "./panel.css"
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
  root.render(<main className="dashboard">CoTray</main>)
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
      <main className="panel">
        <header>
          <img src="./gpu.svg" alt="" />
          <strong>CoTray</strong>
          <button
            aria-label="Refresh"
            title="Refresh"
            aria-busy={refreshing}
            disabled={refreshing}
            onClick={refresh}
          >
            <Icon name="refresh" />
          </button>
          {signedIn && (
            <button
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
          <button className="back" onClick={() => setAccountOpen(false)}>
            ← Back
          </button>
        )}
        {accountVisible && (
          <section className="account" aria-label="Account settings">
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
            <div className="stats">
              <div>
                Balance
                {balance?.balance === undefined ? (
                  <strong>—</strong>
                ) : (
                  <strong className={balance.balance >= 10000 ? "large" : ""}>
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
            <div className="notices" aria-live="polite">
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
                <button className="retry" onClick={refresh} disabled={refreshing}>
                  Retry
                </button>
              )}
            </div>
            <div className="label">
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
        <footer>
          <button
            onClick={() => {
              void rpc.request.openDashboard()
            }}
          >
            Open Dashboard <Icon name="open" />
          </button>
          <button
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
