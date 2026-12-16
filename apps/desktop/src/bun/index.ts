import { BrowserWindow } from 'electrobun/main/browser-window'
import { BrowserView } from 'electrobun/main/browser-view'
import { Tray } from 'electrobun/main/tray'
import { Screen } from 'electrobun/main/native'
import { panelPosition, panelSize } from './panel-position'
import { Updater } from 'electrobun/main/updater'
import { quit, setDockIconVisible, isDockIconVisible } from 'electrobun/main/utils'
import { requests, stopQueries, type DesktopRPC } from '../rpc'
import { createRefresh } from './refresh'

const dev = (await Updater.localInfo.channel()) === 'dev'
const smoke = dev && process.env.CO_TRAY_SMOKE === '1'
let lastBalance: { balance: number; updatedAt: string } | undefined
let lastSessions:
  | {
      sessions: Awaited<ReturnType<typeof requests.sessions>> & { sessions: unknown[] }
      updatedAt: number
    }
  | undefined
const refresh = createRefresh(
  async (manual) => {
    const result = await (manual ? requests.retryBalance() : requests.balance())
    if ('balance' in result) {
      lastBalance = { balance: result.balance, updatedAt: new Date().toISOString() }
      return lastBalance
    }
    return { ...lastBalance, error: result.error }
  },
  async () => {
    const result = await requests.sessions()
    if ('sessions' in result) {
      lastSessions = { sessions: result, updatedAt: Date.now() }
      return { ...result, updatedAt: lastSessions.updatedAt }
    }
    return lastSessions
      ? { ...lastSessions.sessions, updatedAt: lastSessions.updatedAt, error: result.error }
      : result
  },
  (value) => {
    if (panel) rpc.send.refreshed(value)
  },
)
refresh.start()
void refresh.refresh()
setDockIconVisible(false)
const tray = new Tray({ image: 'views://main/gpu.png', template: true })
let panel: BrowserWindow | undefined
let dashboard: BrowserWindow | undefined
const url =
  dev && process.env.CO_TRAY_HMR === '1' ? 'http://127.0.0.1:5174' : 'views://main/index.html'

function togglePanel() {
  if (panel?.isVisible()) {
    panel.hide()
    return
  }
  void refresh.refresh()
  const bounds = tray.getBounds()
  if (!panel) {
    panel = new BrowserWindow({
      title: 'CoTray',
      url,
      rpc,
      titleBarStyle: 'hidden',
      frame: { x: 0, y: 0, ...panelSize },
      hidden: true,
    })
    panel.on('blur', () => panel?.hide())
  }
  const displays = Screen.getAllDisplays()
  const primary = displays.find((display) => display.isPrimary)
  const position = panelPosition(
    bounds,
    displays.map((display) => display.bounds),
    process.platform === 'darwin' ? primary?.bounds.height : undefined,
  )
  panel.setPosition(position.x, position.y)
  panel.show()
}

function openDashboard() {
  panel?.hide()
  if (dashboard) {
    dashboard.activate()
    return dashboard
  }
  dashboard = new BrowserWindow({
    title: 'CoTray',
    url: `${url}?dashboard`,
    frame: { width: 880, height: 600 },
  })
  dashboard.on('close', () => {
    dashboard = undefined
  })
  return dashboard
}

const rpc = BrowserView.defineRPC<DesktopRPC>({
  handlers: {
    requests: {
      ...requests,
      refreshPanel: ({ manual }) => refresh.refresh(manual),
      smoke: () => smoke,
      openDashboard: () => {
        openDashboard()
      },
      smokeDashboard: async () => {
        if (!smoke || !dashboard?.isVisible()) throw new Error('Dashboard did not open')
        const first = dashboard
        console.log('CO_TRAY_DASHBOARD_OPEN')
        openDashboard()
        if (dashboard !== first || !dashboard.isVisible()) throw new Error('Dashboard was replaced')
        console.log('CO_TRAY_DASHBOARD_REUSED')
        await new Promise<void>((resolve) => {
          first.on('close', () => resolve())
          first.close()
        })
        if (dashboard) throw new Error('Dashboard did not close')
        console.log('CO_TRAY_DASHBOARD_CLOSED')
        const reopened = openDashboard()
        if (reopened === first || !reopened.isVisible()) {
          throw new Error('Dashboard did not reopen')
        }
        console.log('CO_TRAY_DASHBOARD_REOPENED')
      },
      quitApp: () => {
        refresh.stop()
        stopQueries()
        if (smoke) console.log('CO_TRAY_QUIT')
        setTimeout(() => quit(0), 50)
      },
    },
    messages: {
      ready(platform) {
        if (!smoke) return
        if (platform !== process.platform || !panel?.isVisible()) return quit(1)
        console.log('CO_TRAY_READY=' + platform)
        console.log('CO_TRAY_PANEL_OPEN')
        togglePanel()
        if (panel.isVisible()) return quit(1)
        console.log('CO_TRAY_PANEL_CLOSED')
        togglePanel()
        if (!panel.isVisible()) return quit(1)
      },
    },
  },
})
tray.on('tray-clicked', togglePanel)
if (smoke) {
  if (!tray.visible || isDockIconVisible() || panel) quit(1)
  console.log('CO_TRAY_STARTED')
  togglePanel()
  setTimeout(() => quit(1), 15000)
}
