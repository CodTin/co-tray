import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { BrowserView } from "electrobun/main/browser-view"
import { BrowserWindow } from "electrobun/main/browser-window"
import { Screen } from "electrobun/main/native"
import { Tray } from "electrobun/main/tray"
import { Updater } from "electrobun/main/updater"
import { quit, setDockIconVisible, isDockIconVisible, openExternal } from "electrobun/main/utils"

import type { DesktopRPC } from "../rpc"
import { accountRequests } from "./account-rpc"
import { createBundledSignIn } from "./bundled-sign-in"
import { createDesktopAuth, initialRefreshPaused, loadStableRefreshToken } from "./desktop-auth"
import { createDesktopRefresh } from "./desktop-refresh"
import {
  loadRefreshToken,
  saveRefreshToken,
  deleteRefreshToken,
  saveClientSecret,
  deleteClientSecret,
  loadVerifiedIdentity,
  saveVerifiedIdentity,
  deleteVerifiedIdentity,
} from "./keychain"
import { createOAuthService } from "./oauth-service"
import { panelPosition, panelSize } from "./panel-position"

declare global {
  var coTrayBundledOAuth: { clientId: string; clientSecret: string } | undefined
}

const dev = (await Updater.localInfo.channel()) === "dev"
const smoke = dev && process.env.CO_TRAY_SMOKE === "1"
const configDir = join(homedir(), "Library", "Application Support", "co-tray")
const configFile = join(configDir, "oauth-client-id")
const bundledCredentials = {
  clientId: dev
    ? (process.env.CO_TRAY_GOOGLE_CLIENT_ID ?? "").trim()
    : (globalThis.coTrayBundledOAuth?.clientId ?? ""),
  clientSecret: dev
    ? (process.env.CO_TRAY_GOOGLE_CLIENT_SECRET ?? "").trim()
    : (globalThis.coTrayBundledOAuth?.clientSecret ?? ""),
}
let clientId = ""
try {
  clientId = readFileSync(configFile, "utf8").trim()
} catch {}
let credentialsReady = false
let panel: BrowserWindow | undefined
let dashboard: BrowserWindow | undefined
const loadReadyRefreshToken = () =>
  credentialsReady ? loadRefreshToken() : Promise.resolve(undefined)
const oauth = createOAuthService(
  clientId,
  {
    load: () => loadStableRefreshToken(configFile, loadReadyRefreshToken),
    save: saveRefreshToken,
    delete: deleteRefreshToken,
    loadIdentity: () => loadStableRefreshToken(configFile, loadVerifiedIdentity),
    saveIdentity: saveVerifiedIdentity,
    deleteIdentity: deleteVerifiedIdentity,
  },
  async (url) => {
    if (!openExternal(url)) throw new Error("Unable to open browser")
  },
)
const refresh = createDesktopRefresh(
  oauth,
  join(configDir, "history.sqlite"),
  (value) => {
    if (panel) rpc.send.refreshed(value)
    if (dashboard) dashboardRpc.send.refreshed(value)
  },
  true,
)
const auth = createDesktopAuth({
  clientId,
  hasClientSecret: false,
  configDir,
  configFile,
  oauth,
  refresh: {
    ...refresh,
    invalidate: () => {
      refresh.invalidate()
      if (dashboard) dashboardRpc.send.accountReset()
    },
  },
  loadRefreshToken: loadReadyRefreshToken,
  saveClientSecret,
  deleteClientSecret,
  onSignedOut: () => {
    if (panel)
      rpc.send.refreshed({ balance: { error: "Signed out." }, sessions: { error: "Signed out." } })
    if (dashboard) dashboardRpc.send.accountReset()
  },
})
let initializing: Promise<void> | undefined
function initializeBundled() {
  if (!initializing) {
    initializing = auth
      .initializeBundled(bundledCredentials)
      .then(() => {
        credentialsReady = true
      })
      .finally(() => {
        initializing = undefined
      })
  }
  return initializing
}
try {
  await initializeBundled()
  if (
    !(await initialRefreshPaused(() => loadStableRefreshToken(configFile, loadReadyRefreshToken)))
  )
    refresh.resume()
} catch {}
const { initializeBundled: _initializeBundled, ...authHandlers } = auth
let signInGeneration = 0
refresh.start()
void refresh.refresh()
setDockIconVisible(false)
const tray = new Tray({ image: "views://main/gpu.png", template: true })
setTimeout(function compactTrayAfterLayout() {
  tray.setTitle("")
}, 0)
const url =
  dev && process.env.CO_TRAY_HMR === "1" ? "http://127.0.0.1:5174" : "views://main/index.html"

function togglePanel() {
  if (panel?.isVisible()) {
    panel.hide()
    return
  }
  void refresh.refresh()
  const bounds = tray.getBounds()
  if (!panel) {
    panel = new BrowserWindow({
      title: "CoTray",
      url,
      rpc,
      titleBarStyle: "hidden",
      transparent: true,
      frame: { x: 0, y: 0, ...panelSize },
      hidden: true,
    })
    panel.on("blur", () => panel?.hide())
  }
  const displays = Screen.getAllDisplays()
  const primary = displays.find((display) => display.isPrimary)
  const position = panelPosition(
    bounds,
    displays.map((display) => display.bounds),
    process.platform === "darwin" ? primary?.bounds.height : undefined,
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
    title: "CoTray",
    url: `${url}?dashboard`,
    rpc: dashboardRpc,
    frame: { width: 880, height: 600 },
  })
  dashboard.on("close", () => {
    dashboard = undefined
  })
  return dashboard
}

const makeRPC = () =>
  BrowserView.defineRPC<DesktopRPC>({
    handlers: {
      requests: {
        platform: () => process.platform,
        refreshPanel: ({ manual }) => refresh.refresh(manual),
        ...authHandlers,
        ...accountRequests(oauth, refresh),
        signIn: createBundledSignIn(async (credentials) => {
          const current = signInGeneration
          if (!credentialsReady) {
            try {
              await initializeBundled()
            } catch {
              return {
                error:
                  "Unable to update credentials. Check Keychain and storage access, then retry.",
              }
            }
          }
          if (current !== signInGeneration) return { error: "Sign in cancelled." }
          return auth.signIn(credentials)
        }, bundledCredentials),
        signOut: async () => {
          signInGeneration++
          await initializing?.catch(() => {})
          await auth.signOut()
        },
        cancelSignIn: async () => {
          signInGeneration++
          await initializing?.catch(() => {})
          await auth.cancelSignIn()
        },
        smoke: () => smoke,
        openDashboard: () => {
          openDashboard()
        },
        smokeDashboard: async () => {
          if (!smoke || !dashboard?.isVisible()) throw new Error("Dashboard did not open")
          const first = dashboard
          console.log("CO_TRAY_DASHBOARD_OPEN")
          openDashboard()
          if (dashboard !== first || !dashboard.isVisible())
            throw new Error("Dashboard was replaced")
          console.log("CO_TRAY_DASHBOARD_REUSED")
          await new Promise<void>((resolve) => {
            first.on("close", () => resolve())
            first.close()
          })
          if (dashboard) throw new Error("Dashboard did not close")
          console.log("CO_TRAY_DASHBOARD_CLOSED")
          const reopened = openDashboard()
          if (reopened === first || !reopened.isVisible()) {
            throw new Error("Dashboard did not reopen")
          }
          console.log("CO_TRAY_DASHBOARD_REOPENED")
        },
        quitApp: () => {
          refresh.close()
          oauth.stop()
          if (smoke) console.log("CO_TRAY_QUIT")
          setTimeout(() => quit(0), 50)
        },
      },
      messages: {
        ready(platform) {
          if (!smoke) return
          if (platform !== process.platform || !panel?.isVisible()) return quit(1)
          console.log("CO_TRAY_READY=" + platform)
          console.log("CO_TRAY_PANEL_OPEN")
          togglePanel()
          if (panel.isVisible()) return quit(1)
          console.log("CO_TRAY_PANEL_CLOSED")
          togglePanel()
          if (!panel.isVisible()) return quit(1)
        },
      },
    },
  })
const rpc = makeRPC()
const dashboardRpc = makeRPC()
tray.on("tray-clicked", togglePanel)
if (smoke) {
  if (!tray.visible || isDockIconVisible() || panel) quit(1)
  console.log("CO_TRAY_STARTED")
  togglePanel()
  setTimeout(() => quit(1), 15000)
}
