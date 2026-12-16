import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Electroview } from 'electrobun/view'
import './panel.css'
import type { DesktopRPC } from '../rpc'
import { Duration } from './duration'

const root = createRoot(document.getElementById('root')!)
if (location.search === '?dashboard') {
  root.render(<main className="dashboard">CoTray</main>)
} else {
  let onRefreshed:
    | ((value: Awaited<ReturnType<typeof rpc.request.refreshPanel>>) => void)
    | undefined
  const rpc = Electroview.defineRPC<DesktopRPC>({
    handlers: { messages: { refreshed: (value) => onRefreshed?.(value) } },
  })
  new Electroview({ rpc })
  function Panel() {
    const [balance, setBalance] = useState<
      Awaited<ReturnType<typeof rpc.request.refreshPanel>>['balance'] | null
    >(null)
    const [retry, setRetry] = useState(0)
    const [sessions, setSessions] = useState<Awaited<
      ReturnType<typeof rpc.request.sessions>
    > | null>(null)
    useEffect(() => {
      let active = true
      const apply = ({
        balance: result,
        sessions: list,
      }: Awaited<ReturnType<typeof rpc.request.refreshPanel>>) => {
        if (!active) return
        setBalance(result)
        setSessions(list)
      }
      onRefreshed = apply
      void rpc.request
        .refreshPanel({ manual: retry > 0 })
        .then(apply)
        .catch(() => {
          if (active)
            setBalance((previous) => ({ ...previous, error: 'Unable to refresh. Try again.' }))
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
          <h2>Compute units</h2>
          <p>
            {!balance
              ? 'Loading balance…'
              : balance.balance === undefined
                ? 'Balance unknown.'
                : `${balance.balance.toFixed(2)} CU`}
          </p>
          {balance?.updatedAt && (
            <p>Last updated: {new Date(balance.updatedAt).toLocaleString()}</p>
          )}
          {balance?.error && (
            <p>
              {balance.balance !== undefined ? 'Stale. ' : ''}
              {balance.error}
            </p>
          )}
          <button onClick={() => setRetry((value) => value + 1)}>Refresh</button>
        </section>
        <section>
          <h2>
            Sessions{sessions && 'sessions' in sessions ? ` (${sessions.sessions.length})` : ''}
          </h2>
          {!sessions ? (
            <p>Loading sessions…</p>
          ) : 'error' in sessions ? (
            <p>{sessions.error}</p>
          ) : sessions.sessions.length === 0 ? (
            <p>No active sessions</p>
          ) : (
            <ul className="sessions">
              {sessions.sessions.map((session) => (
                <li key={session.endpoint} title={session.endpoint}>
                  <div className="session-name">
                    <b>{session.name}</b> <span>({session.endpoint})</span>
                  </div>
                  <div className="session-details">
                    <span>{session.hardware}</span>
                    <Duration createdAt={session.createdAt} estimated={session.estimated} />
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
