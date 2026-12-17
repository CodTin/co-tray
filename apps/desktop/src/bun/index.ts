import { BrowserWindow } from 'electrobun/main/browser-window'
import { BrowserView } from 'electrobun/main/browser-view'
import { Tray } from 'electrobun/main/tray'
import { Screen } from 'electrobun/main/native'
import { panelPosition, panelSize } from './panel-position'
import { Updater } from 'electrobun/main/updater'
import { quit, setDockIconVisible, isDockIconVisible, openExternal } from 'electrobun/main/utils'
import { requests, stopQueries, type DesktopRPC } from '../rpc'
import { createRefresh } from './refresh'
import { createOAuthService } from './oauth-service'
import {
  loadRefreshToken,
  saveRefreshToken,
  deleteRefreshToken,
  loadClientSecret,
  saveClientSecret,
  deleteClientSecret,
} from './keychain'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const dev = (await Updater.localInfo.channel()) === 'dev'
const smoke = dev && process.env.CO_TRAY_SMOKE === '1'
const configDir = join(homedir(), 'Library', 'Application Support', 'co-tray')
const configFile = join(configDir, 'oauth-client-id')
let clientId = ''
try {
  clientId = readFileSync(configFile, 'utf8').trim()
} catch {}
const oauth = createOAuthService(
  clientId,
  { load: loadRefreshToken, save: saveRefreshToken, delete: deleteRefreshToken },
  async (url) => {
    if (!openExternal(url)) throw new Error('Unable to open browser')
  },
)
let hasClientSecret = false
try {
  const secret = await loadClientSecret()
  oauth.setClientSecret(secret)
  hasClientSecret = Boolean(secret)
} catch {}
let signingIn = false
let authGeneration = 0
let lastBalance: { balance: number; updatedAt: string } | undefined
let lastSessions:
  | {
      sessions: Extract<Awaited<ReturnType<typeof oauth.sessions>>, { sessions: unknown }>
      updatedAt: number
    }
  | undefined
const refresh = createRefresh(
  async (_manual) => {
    const current = authGeneration
    const result = await oauth.balance()
    if (current !== authGeneration) return { error: 'Signed out.' }
    if ('balance' in result) {
      lastBalance = { balance: result.balance, updatedAt: new Date().toISOString() }
      return lastBalance
    }
    return { ...lastBalance, error: result.error }
  },
  async () => {
    const current = authGeneration
    const result = await oauth.sessions()
    if (current !== authGeneration) return { error: 'Signed out.' }
    if ('sessions' in result && result.sessions) {
      const updatedAt = Date.now()
      lastSessions = { sessions: { sessions: result.sessions }, updatedAt }
      return { sessions: result.sessions, updatedAt }
    }
    const error = result.error ?? 'Unable to read sessions.'
    return lastSessions
      ? { ...lastSessions.sessions, updatedAt: lastSessions.updatedAt, error }
      : { error }
  },
  (value) => {
    if (panel) rpc.send.refreshed(value)
  },
  () => {
    lastBalance = undefined
    lastSessions = undefined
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
      platform: requests.platform,
      refreshPanel: ({ manual }) => refresh.refresh(manual),
      oauthClientId: () => clientId,
      oauthConfigured: () => Boolean(clientId && hasClientSecret),
      signIn: async ({ clientId: next, clientSecret }) => {
        if (signingIn) return { error: 'Sign in is already in progress.' }
        signingIn = true
        try {
          const value = next.trim()
          if (!/^[a-zA-Z0-9._-]+\.apps\.googleusercontent\.com$/.test(value))
            throw new Error('Invalid OAuth client ID')
          const current = ++authGeneration
          refresh.invalidate()
          if (value !== clientId) {
            await oauth.changeClientId(value)
            if (current !== authGeneration) return { error: 'Sign in cancelled.' }
            await deleteClientSecret()
            if (current !== authGeneration) return { error: 'Sign in cancelled.' }
            oauth.setClientSecret(undefined)
            hasClientSecret = false
            mkdirSync(configDir, { recursive: true })
            writeFileSync(configFile, value, { mode: 0o600 })
            clientId = value
          }
          try {
            if (clientSecret) {
              await saveClientSecret(clientSecret)
              if (current !== authGeneration) return { error: 'Sign in cancelled.' }
              oauth.setClientSecret(clientSecret)
              hasClientSecret = true
            }
            await oauth.signIn()
            if (current !== authGeneration) return { error: 'Sign in cancelled.' }
            void refresh.refresh()
            return {}
          } catch (error) {
            const message = error instanceof Error ? error.message : ''
            if (
              message === 'Unable to save token in Keychain' ||
              message === 'Unable to access Keychain'
            )
              return {
                error: 'Unable to save credentials in Keychain. Check Keychain access and retry.',
              }
            if (
              message === 'OAuth token request failed' ||
              message === 'Invalid OAuth token response' ||
              message === 'OAuth response missing refresh token'
            )
              return {
                error:
                  'Google authorization succeeded, but token exchange failed. Check your OAuth client configuration and retry.',
              }
            if (message === 'Colab permission not granted')
              return { error: 'Sign in again and select the Colab access permission on Google.' }
            if (message === 'Unable to contact the OAuth server')
              return {
                error: 'Unable to contact the OAuth server. Check your connection and retry.',
              }
            return { error: 'Unable to sign in. Try again.' }
          }
        } finally {
          signingIn = false
        }
      },
      signOut: async () => {
        authGeneration++
        refresh.invalidate()
        await oauth.signOut()
        if (panel)
          rpc.send.refreshed({
            balance: { error: 'Signed out.' },
            sessions: { error: 'Signed out.' },
          })
      },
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
        oauth.stop()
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
