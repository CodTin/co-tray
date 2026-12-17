import { Electroview } from "electrobun/view"
import { useEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"

import "./panel.css"
import type { DesktopRPC } from "../rpc"
import { Duration } from "./duration"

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
      return () => {
        active = false
        onRefreshed = undefined
      }
    }, [retry])
    return (
      <main className="panel">
        <header>
          <span className="mark">●</span>
          <strong>CoTray</strong>
        </header>
        <section>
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
                      setRetry((value) => value + 1)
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
          {(signedIn === true || signingIn) && (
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
        <section>
          <h2>Compute units</h2>
          <p>
            {!balance
              ? "Loading balance…"
              : balance.balance === undefined
                ? "Balance unknown."
                : `${balance.balance.toFixed(2)} CU`}
          </p>
          {balance?.updatedAt && (
            <p>Last updated: {new Date(balance.updatedAt).toLocaleString()}</p>
          )}
          {balance?.error && (
            <p>
              {balance.balance !== undefined ? "Stale. " : ""}
              {balance.error}
            </p>
          )}
          <button onClick={() => setRetry((value) => value + 1)}>Refresh</button>
        </section>
        <section>
          <h2>Sessions{sessions.list ? ` (${sessions.list.sessions.length})` : ""}</h2>
          {sessions.updatedAt !== null && (
            <p>Updated: {new Date(sessions.updatedAt).toLocaleString()}</p>
          )}
          {sessions.error && (
            <p>
              {sessions.list ? "Stale. " : "No data. "}
              {sessions.error}
            </p>
          )}
          {!sessionsLoaded ? (
            <p>Loading sessions…</p>
          ) : !sessions.list ? null : sessions.list.sessions.length === 0 ? (
            <p>No active sessions</p>
          ) : (
            <ul className="sessions">
              {sessions.list.sessions.map((session) => (
                <li key={session.endpoint} title={session.endpoint}>
                  <div className="session-name">
                    <b>{session.name}</b> <span>({session.endpoint})</span>
                  </div>
                  <div className="session-details">
                    <span>{session.hardware}</span>
                    <Duration
                      createdAt={session.createdAt}
                      estimated={session.estimated}
                      frozenAt={sessions.error ? (sessions.updatedAt ?? undefined) : undefined}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <footer>
          <button
            onClick={() => {
              void rpc.request.openDashboard()
            }}
          >
            Open Dashboard <span>↗</span>
          </button>
          <button
            onClick={() => {
              void rpc.request.quitApp()
            }}
          >
            Quit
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
