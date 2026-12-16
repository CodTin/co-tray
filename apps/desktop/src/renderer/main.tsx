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
    useEffect(() => {
      let sequence = 0
      function refresh() {
        const current = ++sequence
        setBalance('Loading balance…')
        void rpc.request
          .balance()
          .then((result) => {
            if (current !== sequence) return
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
      refresh()
      window.addEventListener('focus', refresh)
      return () => {
        sequence++
        window.removeEventListener('focus', refresh)
      }
    }, [])
    return (
      <main className="panel">
        <header>
          <span className="mark">●</span>
          <strong>CoTray</strong>
        </header>
        <section>
          <h2>Compute units</h2>
          <p>{balance}</p>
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
