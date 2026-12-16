import { BrowserWindow } from 'electrobun/main/browser-window'
import { BrowserView } from 'electrobun/main/browser-view'
import { Updater } from 'electrobun/main/updater'
import { quit } from 'electrobun/main/utils'
import { requests, type DesktopRPC } from '../rpc'

const dev = (await Updater.localInfo.channel()) === 'dev'
const smoke = dev && process.env.CO_TRAY_SMOKE === '1'
const rpc = BrowserView.defineRPC<DesktopRPC>({
  handlers: {
    requests,
    messages: {
      ready(platform) {
        if (!smoke) return
        console.log('CO_TRAY_READY=' + platform)
        quit(platform === process.platform ? 0 : 1)
      },
    },
  },
})
new BrowserWindow({
  title: 'CoTray',
  url: dev && process.env.CO_TRAY_HMR === '1' ? 'http://127.0.0.1:5174' : 'views://main/index.html',
  rpc,
  frame: { x: 120, y: 120, width: 880, height: 600 },
})
if (smoke) setTimeout(() => quit(1), 15000)
