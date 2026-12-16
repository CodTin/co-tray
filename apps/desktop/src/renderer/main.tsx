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
  const rpc = Electroview.defineRPC<DesktopRPC>({ handlers: {} })
  new Electroview({ rpc })
  function Panel() {
    const [balance, setBalance] = useState('Loading balance…')
    const [authRequired, setAuthRequired] = useState(false)
    const [retry, setRetry] = useState(0)
    const [sessions, setSessions] = useState<Awaited<
      ReturnType<typeof rpc.request.sessions>
    > | null>(null)
    useEffect(() => {
      let sequence = 0
      function refresh(manual = false) {
        const current = ++sequence
        setBalance('Loading balance…')
        void (async () => {
          try {
            const result = await (manual ? rpc.request.retryBalance() : rpc.request.balance())
            if (current !== sequence) return
            setAuthRequired(
              'error' in result && result.error.includes('authentication is required'),
            )
            setBalance(
              'balance' in result
                ? `${result.balance.toFixed(2)} CU`
                : `Balance unknown. ${result.error}`,
            )
          } catch {
            if (current !== sequence) return
            setBalance('Balance unknown. Run colab usage in Terminal to check your CLI.')
          }
          try {
            const result = await rpc.request.sessions()
            if (current === sequence) setSessions(result)
          } catch {
            if (current === sequence) setSessions({ error: 'Unable to read sessions.' })
          }
        })()
      }
      refresh(retry > 0)
      const onFocus = () => refresh()
      window.addEventListener('focus', onFocus)
      return () => {
        sequence++
        window.removeEventListener('focus', onFocus)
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
          <p>{balance}</p>
          <button onClick={() => setRetry((value) => value + 1)}>
            {authRequired ? 'Retry balance' : 'Refresh'}
          </button>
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
