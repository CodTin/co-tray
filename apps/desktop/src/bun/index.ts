import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { BrowserView } from "electrobun/main/browser-view"
import { BrowserWindow } from "electrobun/main/browser-window"
import { Screen } from "electrobun/main/native"
import { Tray } from "electrobun/main/tray"
import { Updater } from "electrobun/main/updater"
import { quit, setDockIconVisible, isDockIconVisible, openExternal } from "electrobun/main/utils"

import { APP_VERSION, PROJECT_URL } from "../app-info"
import { normalizeDeviceSettings } from "../device-settings"
import { CodedError, errorText } from "../errors"
import { normalizeRefreshInterval } from "../refresh-interval"
import type { BalanceStatus, DesktopRPC } from "../rpc"
import { trayDisplayImage, trayDisplayText, updateTrayImage } from "../tray-display"
import { accountRequests } from "./account-rpc"
import { createBundledSignIn } from "./bundled-sign-in"
import { createDesktopAuth, initialRefreshPaused, loadStableRefreshToken } from "./desktop-auth"
import { createDesktopRefresh } from "./desktop-refresh"
import { credentials as keychain } from "./keychain"
import { createLaunchAtLogin, LaunchAtLoginError, packagedLauncherPath } from "./launch-at-login"
import { macOSNotificationCenter } from "./macos-notifications"
import { notificationRequests, type NotificationCenter } from "./notifications"
import { createOAuthService } from "./oauth-service"
import { clampPanelHeight, panelPosition, panelSize } from "./panel-position"
import { loadDeviceSettings, saveDeviceSettings, setDeviceSettingsRequest } from "./settings"

declare global {
  var coTrayBundledOAuth: { clientId: string; clientSecret: string } | undefined
}

const dev = (await Updater.localInfo.channel()) === "dev"
const smoke = dev && process.env.CO_TRAY_SMOKE === "1"
const smokeDir = process.env.CO_TRAY_SMOKE_DIR
if (smoke && !smokeDir) throw new Error("CO_TRAY_SMOKE_DIR is required for smoke tests")
const configDir =
  smoke && smokeDir ? smokeDir : join(homedir(), "Library", "Application Support", "co-tray")
const configFile = join(configDir, "oauth-client-id")
const sidebarFile = join(configDir, "dashboard-sidebar.json")
const dashboardFrameFile = join(configDir, "dashboard-frame.json")
const settingsFile = join(configDir, "settings.json")
let deviceSettings = loadDeviceSettings(settingsFile)
const launchAtLogin = createLaunchAtLogin({
  executablePath: packagedLauncherPath(process.execPath),
})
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
let currentPanelHeight = panelSize.height
let dashboard: BrowserWindow | undefined
let tray: Tray | undefined
let latestBalance: BalanceStatus | undefined
let smokeClosedAt = 0
let smokeBackgroundUpdate: (() => void) | undefined
function updateTrayDisplay(balance?: BalanceStatus) {
  if (balance) latestBalance = balance
  if (tray) {
    tray.setTitle(trayDisplayText(deviceSettings.trayDisplayMode, latestBalance))
    updateTrayImage(tray, deviceSettings.trayDisplayMode)
  }
}
function clearTrayMetrics() {
  latestBalance = undefined
  updateTrayDisplay()
}
function resetAccountWindows() {
  if (panel) rpc.send.accountReset({ preservePage: true })
  if (dashboard) dashboardRpc.send.accountReset({ preservePage: true })
}
function broadcastDeviceSettings() {
  if (panel) rpc.send.deviceSettings(deviceSettings)
  if (dashboard) dashboardRpc.send.deviceSettings(deviceSettings)
}
function persistDeviceSettings(patch: Partial<typeof deviceSettings>) {
  const previous = deviceSettings
  const next = normalizeDeviceSettings({ ...previous, ...patch })
  try {
    saveDeviceSettings(settingsFile, next)
    refresh.setRefreshInterval(next.refreshInterval)
    deviceSettings = next
  } catch (error) {
    deviceSettings = previous
    refresh.setRefreshInterval(previous.refreshInterval)
    throw error
  }
  updateTrayDisplay()
  broadcastDeviceSettings()
  return deviceSettings
}
const loadReadyRefreshToken = () =>
  credentialsReady ? keychain.load() : Promise.resolve(undefined)
const oauth = createOAuthService(
  clientId,
  {
    load: () => loadStableRefreshToken(configFile, loadReadyRefreshToken),
    retry: () => keychain.retry(),
    save: keychain.save,
    delete: keychain.delete,
    loadIdentity: () => loadStableRefreshToken(configFile, keychain.loadIdentity),
    saveIdentity: keychain.saveIdentity,
    deleteIdentity: keychain.deleteIdentity,
  },
  async (url) => {
    if (!openExternal(url)) throw new CodedError("browserStart", "Unable to open browser")
  },
  () => {
    clearTrayMetrics()
    resetAccountWindows()
  },
)
const nativeCenter = process.platform === "darwin" ? macOSNotificationCenter : undefined
const smokeDeliveries: boolean[] = []
const smokeCenter: NotificationCenter = {
  status: async () => (!smokeClosedAt && nativeCenter ? nativeCenter.status() : "authorized"),
  request: async () => {
    throw new Error("Smoke tests must not request permission")
  },
  send: async ({ title, body }) => {
    smokeDeliveries.push(
      !!smokeClosedAt &&
        !dashboard &&
        !panel?.isVisible() &&
        title === "CoTray" &&
        body.includes("20 CU"),
    )
  },
}
const { deliverAlert, ...notifications } = notificationRequests({
  enabled: () => deviceSettings.notificationsEnabled,
  save: (enabled) => persistDeviceSettings({ notificationsEnabled: enabled }),
  language: () => deviceSettings.language,
  center: smoke ? smokeCenter : nativeCenter,
})
const refresh = createDesktopRefresh(
  smoke
    ? {
        identity: async () => ({ id: "smoke", email: "smoke@example.invalid" }),
        balance: async () => ({ balance: smokeClosedAt ? 10 : 100, rate: 1, assignmentsCount: 0 }),
        sessions: async () => ({ sessions: [], complete: true }),
      }
    : { ...oauth, keychain },
  join(configDir, "history.sqlite"),
  (value) => {
    updateTrayDisplay(value.balance)
    if (
      smokeClosedAt &&
      !dashboard &&
      Date.now() - smokeClosedAt > 50_000 &&
      value.refreshing === false &&
      latestBalance?.balance === 10
    )
      smokeBackgroundUpdate?.()
    if (panel) rpc.send.refreshed(value)
    if (dashboard) dashboardRpc.send.refreshed(value)
  },
  true,
  deviceSettings.refreshInterval,
  deliverAlert,
)
const auth = createDesktopAuth({
  clientId,
  hasClientSecret: false,
  configDir,
  configFile,
  oauth,
  refresh: {
    ...refresh,
    invalidate: () => refresh.invalidate(),
  },
  loadRefreshToken: loadReadyRefreshToken,
  saveClientSecret: keychain.saveClientSecret,
  deleteClientSecret: keychain.deleteClientSecret,
  onSignedOut: () => {
    clearTrayMetrics()
    if (panel)
      rpc.send.refreshed({
        balance: { error: "Signed out.", errorCode: "signedOut" },
        sessions: { error: "Signed out.", errorCode: "signedOut" },
      })
    if (dashboard) dashboardRpc.send.accountReset({})
  },
  onAccountSwitch: clearTrayMetrics,
  onAccountChanged: resetAccountWindows,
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
  if (!smoke) await initializeBundled()
  if (
    smoke ||
    !(await initialRefreshPaused(() => loadStableRefreshToken(configFile, loadReadyRefreshToken)))
  )
    refresh.resume()
} catch {}
const { initializeBundled: _initializeBundled, ...authHandlers } = auth
let signInGeneration = 0
refresh.start()
void refresh.refresh()
setDockIconVisible(false)
tray = new Tray({
  image: trayDisplayImage(deviceSettings.trayDisplayMode),
  title: trayDisplayText(deviceSettings.trayDisplayMode, latestBalance),
  template: process.platform === "darwin",
  width: 18,
  height: 18,
})
setTimeout(function compactTrayAfterLayout() {
  updateTrayDisplay()
}, 0)
const url =
  dev && process.env.CO_TRAY_HMR === "1" ? "http://127.0.0.1:5174" : "views://main/index.html"

function positionPanel(window: BrowserWindow) {
  const displays = Screen.getAllDisplays()
  const primary = displays.find((display) => display.isPrimary)
  const { x, y } = panelPosition(
    tray!.getBounds(),
    displays.map((display) => display.bounds),
    process.platform === "darwin" ? primary?.bounds.height : undefined,
    currentPanelHeight,
  )
  window.setFrame(x, y, panelSize.width, currentPanelHeight)
}

function togglePanel() {
  if (panel?.isVisible()) {
    panel.hide()
    return
  }
  void refresh.refresh()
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
  positionPanel(panel)
  panel.show()
}

function openDashboard() {
  panel?.hide()
  if (dashboard) {
    if (dashboard.isMinimized()) dashboard.unminimize()
    dashboard.activate()
    return dashboard
  }
  let frame: { x?: number; y?: number; width: number; height: number } = {
    width: 1100,
    height: 740,
  }
  try {
    const saved = JSON.parse(readFileSync(dashboardFrameFile, "utf8"))
    if (
      [saved.x, saved.y, saved.width, saved.height].every(Number.isFinite) &&
      saved.width >= 860 &&
      saved.height >= 600 &&
      Screen.getAllDisplays().some(
        ({ bounds }) =>
          saved.x < bounds.x + bounds.width &&
          saved.x + saved.width > bounds.x &&
          saved.y < bounds.y + bounds.height &&
          saved.y + saved.height > bounds.y,
      )
    )
      frame = saved
  } catch {}
  const customTitleBar = process.platform === "darwin"
  dashboard = new BrowserWindow({
    title: "CoTray",
    url: `${url}?dashboard${customTitleBar ? "&titlebar=custom" : ""}`,
    titleBarStyle: customTitleBar ? "hidden" : "default",
    transparent: customTitleBar,
    rpc: dashboardRpc,
    frame,
    hidden: true,
  })
  const window = dashboard
  const initialFrame = window.getFrame()
  window.setFrame(frame.x ?? initialFrame.x, frame.y ?? initialFrame.y, frame.width, frame.height)
  window.show()
  const saveFrame = () => {
    if (window.isMaximized() || window.isFullScreen() || window.isMinimized()) return
    const current = window.getFrame()
    if (current.width < 860 || current.height < 600) {
      window.setSize(Math.max(current.width, 860), Math.max(current.height, 600))
      return
    }
    try {
      mkdirSync(configDir, { recursive: true })
      writeFileSync(dashboardFrameFile, JSON.stringify(current))
    } catch {}
  }
  window.on("resize", saveFrame)
  window.on("move", saveFrame)
  window.on("will-close", saveFrame)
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
        ...notifications,
        appInfo: () => ({ version: APP_VERSION, projectUrl: PROJECT_URL }),
        launchAtLogin: () => launchAtLogin.getState(),
        setLaunchAtLogin: ({ enabled }) => {
          try {
            return launchAtLogin.setEnabled(enabled)
          } catch (error) {
            const code =
              error instanceof LaunchAtLoginError ? error.code : ("launchAtLoginFailed" as const)
            return { ...launchAtLogin.getState(), errorCode: code, error: errorText(code) }
          }
        },
        refreshInterval: () => refresh.refreshInterval,
        setRefreshInterval: ({ milliseconds }) =>
          persistDeviceSettings({ refreshInterval: normalizeRefreshInterval(milliseconds) })
            .refreshInterval,
        deviceSettings: () => deviceSettings,
        setDeviceSettings: setDeviceSettingsRequest(persistDeviceSettings),
        refreshPanel: ({ manual }) => refresh.refresh(manual),
        ...authHandlers,
        ...accountRequests(oauth, refresh),
        signIn: createBundledSignIn(async (credentials) => {
          const current = signInGeneration
          if (!credentialsReady) {
            try {
              keychain.retry()
              await initializeBundled()
            } catch {
              return {
                error:
                  "Unable to update credentials. Check Keychain and storage access, then retry.",
                errorCode: "credentialsUpdate" as const,
              }
            }
          }
          if (current !== signInGeneration)
            return { error: "Sign in cancelled.", errorCode: "signInCancelled" as const }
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
        sidebarCollapsed: () => {
          try {
            return JSON.parse(readFileSync(sidebarFile, "utf8")) === true
          } catch {
            return false
          }
        },
        setSidebarCollapsed: ({ collapsed }) => {
          mkdirSync(configDir, { recursive: true })
          writeFileSync(sidebarFile, JSON.stringify(collapsed))
        },
        closeDashboard: () => {
          dashboard?.close()
        },
        minimizeDashboard: () => {
          dashboard?.minimize()
        },
        dashboardMaximized: () => dashboard?.isMaximized() ?? false,
        toggleDashboardMaximize: () => {
          if (!dashboard) return
          if (dashboard.isMaximized()) dashboard.unmaximize()
          else dashboard.maximize()
        },
        openDashboard: () => {
          openDashboard()
        },
        smokeDashboard: () => {
          if (!smoke) throw new Error("Smoke test is disabled")
          void (async () => {
            if (!dashboard?.isVisible()) throw new Error("Dashboard did not open")
            const first = dashboard
            const initial = first.getFrame()
            if (
              initial.width < 860 ||
              initial.height < 600 ||
              initial.width > 1100 ||
              initial.height > 740
            )
              throw new Error(`Unexpected dashboard size: ${initial.width}x${initial.height}`)
            console.log("CO_TRAY_DASHBOARD_OPEN")
            openDashboard()
            if (dashboard !== first || !dashboard.isVisible())
              throw new Error("Dashboard was replaced")
            console.log("CO_TRAY_DASHBOARD_REUSED")
            first.setSize(700, 500)
            await new Promise((resolve) => setTimeout(resolve, 300))
            const minimum = first.getSize()
            if (minimum.width < 860 || minimum.height < 600)
              throw new Error("Dashboard is smaller than its minimum size")
            first.setFrame(initial.x + 20, initial.y + 20, 1000, 700)
            await new Promise((resolve) => setTimeout(resolve, 300))
            const resized = first.getFrame()
            await new Promise<void>((resolve) => {
              first.on("close", () => resolve())
              first.close()
            })
            if (dashboard) throw new Error("Dashboard did not close")
            console.log("CO_TRAY_DASHBOARD_CLOSED")
            smokeClosedAt = Date.now()
            await notifications.setNotificationsEnabled({ enabled: true })
            await new Promise<void>((resolve, reject) => {
              smokeBackgroundUpdate = resolve
              setTimeout(
                () => reject(new Error("No scheduled refresh while Dashboard was closed")),
                70_000,
              )
            })
            smokeBackgroundUpdate = undefined
            console.log("CO_TRAY_SCHEDULED_REFRESH_WHILE_CLOSED")
            await refresh.refresh()
            if (smokeDeliveries.length !== 1 || !smokeDeliveries[0])
              throw new Error("Expected one low balance notification while windows were closed")
            console.log("CO_TRAY_NOTIFICATION_WHILE_CLOSED")
            const reopened = openDashboard()
            if (reopened === first || !reopened.isVisible()) {
              throw new Error("Dashboard did not reopen")
            }
            const restored = reopened.getFrame()
            if (
              Object.keys(resized).some(
                (key) =>
                  resized[key as keyof typeof resized] !== restored[key as keyof typeof restored],
              )
            )
              throw new Error("Dashboard frame was not restored")
            console.log("CO_TRAY_DASHBOARD_FRAME_RESTORED")
            console.log("CO_TRAY_DASHBOARD_REOPENED")
            refresh.close()
            oauth.stop()
            console.log("CO_TRAY_QUIT")
            setTimeout(() => quit(0), 50)
          })().catch((error) => {
            console.error("CO_TRAY_SMOKE_FAILED", error)
            quit(1)
          })
        },
        quitApp: () => {
          refresh.close()
          oauth.stop()
          if (smoke) console.log("CO_TRAY_QUIT")
          setTimeout(() => quit(0), 50)
        },
      },
      messages: {
        panelHeight(height) {
          const next = clampPanelHeight(height)
          if (currentPanelHeight === next) return
          currentPanelHeight = next
          if (panel?.isVisible()) positionPanel(panel)
        },
        ready(platform) {
          if (panel) rpc.send.deviceSettings(deviceSettings)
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
tray!.on("tray-clicked", togglePanel)
if (smoke) {
  if (!tray!.visible || isDockIconVisible() || panel) quit(1)
  if (process.platform === "darwin") {
    const { enabled, permission } = await notifications.notificationSettings()
    console.log("CO_TRAY_NOTIFICATION_PERMISSION=" + permission)
    if (enabled || permission === "unavailable" || permission === "unsupported") quit(1)
  }
  console.log("CO_TRAY_STARTED")
  togglePanel()
  setTimeout(() => quit(1), 85_000)
}
