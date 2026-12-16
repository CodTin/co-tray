import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Electroview } from 'electrobun/view'
import './panel.css'
import type { DesktopRPC } from '../rpc'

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
    useEffect(() => {
      let sequence = 0
      function refresh(manual = false) {
        const current = ++sequence
        setBalance('Loading balance…')
        void (manual ? rpc.request.retryBalance() : rpc.request.balance())
          .then((result) => {
            if (current !== sequence) return
            setAuthRequired(
              'error' in result && result.error.includes('authentication is required'),
            )
            setBalance(
              'balance' in result
                ? `${result.balance.toFixed(2)} CU`
                : `Balance unknown. ${result.error}`,
            )
          })
          .catch(() => {
            if (current === sequence)
              setBalance('Balance unknown. Run colab usage in Terminal to check your CLI.')
          })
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
          {authRequired && (
            <button onClick={() => setRetry((value) => value + 1)}>Retry balance</button>
          )}
        </section>
        <section>
          <h2>Sessions</h2>
          <p>No session data</p>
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
