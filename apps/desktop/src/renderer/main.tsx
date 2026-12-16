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
  root.render(
    <main className="panel">
      <header>
        <span className="mark">●</span>
        <strong>CoTray</strong>
        <span className="status">Not connected</span>
      </header>
      <section>
        <h2>Compute units</h2>
        <p>Balance unavailable</p>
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
    </main>,
  )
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
