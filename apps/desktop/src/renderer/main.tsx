import { createRoot } from 'react-dom/client'
import { Electroview } from 'electrobun/view'
import { App } from '@co-tray/ui'
import { readEnv } from '@co-tray/ui/env'
import '@co-tray/ui/theme.css'
import type { DesktopRPC } from '../rpc'

const env = readEnv(import.meta.env)
const rpc = Electroview.defineRPC<DesktopRPC>({ handlers: {} })
new Electroview({ rpc })
const root = createRoot(document.getElementById('root')!)
function render(platform: string) {
  root.render(<App title={env.VITE_APP_TITLE} platform={platform} />)
}
render('正在连接桌面端…')
rpc.request
  .platform()
  .then((platform) => {
    render('桌面端 · ' + platform)
    rpc.send.ready(platform)
  })
  .catch(() => render('无法连接桌面端'))
