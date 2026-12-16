import { BrowserWindow } from 'electrobun/main/browser-window'
import { BrowserView } from 'electrobun/main/browser-view'
import { Tray } from 'electrobun/main/tray'
import { Updater } from 'electrobun/main/updater'
import { quit, setDockIconVisible, isDockIconVisible } from 'electrobun/main/utils'
import { requests, type DesktopRPC } from '../rpc'

const dev = (await Updater.localInfo.channel()) === 'dev'
const smoke = dev && process.env.CO_TRAY_SMOKE === '1'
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
  const bounds = tray.getBounds()
  if (!panel) {
    panel = new BrowserWindow({
      title: 'CoTray',
      url,
      rpc,
      titleBarStyle: 'hidden',
      frame: { x: 0, y: 0, width: 320, height: 328 },
      hidden: true,
    })
    panel.on('blur', () => panel?.hide())
  }
  panel.setPosition(
    Math.round(bounds.x + bounds.width / 2 - 160),
    Math.round(bounds.y + bounds.height),
  )
  panel.show()
}

const rpc = BrowserView.defineRPC<DesktopRPC>({
  handlers: {
    requests: {
      ...requests,
      smoke: () => smoke,
      openDashboard: () => {
        panel?.hide()
        if (dashboard) return dashboard.activate()
        dashboard = new BrowserWindow({
          title: 'CoTray',
          url: `${url}?dashboard`,
          frame: { width: 880, height: 600 },
        })
        dashboard.on('close', () => {
          dashboard = undefined
        })
      },
      quitApp: () => {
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
