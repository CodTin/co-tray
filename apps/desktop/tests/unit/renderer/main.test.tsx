import { act, fireEvent, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test"

import { DEFAULT_DEVICE_SETTINGS } from "../../../src/device-settings"
import type { DesktopRPC } from "../../../src/rpc"

type Messages = {
  [K in keyof DesktopRPC["webview"]["messages"]]: (
    value: DesktopRPC["webview"]["messages"][K],
  ) => void
}

function panelRequests() {
  return {
    refreshPanel: vi.fn(),
    oauthSignedIn: vi.fn().mockResolvedValue(true),
    openDashboard: vi.fn().mockResolvedValue(undefined),
    platform: vi.fn().mockResolvedValue("test"),
    smoke: vi.fn().mockResolvedValue(false),
    deviceSettings: vi.fn().mockResolvedValue(DEFAULT_DEVICE_SETTINGS),
  }
}

const panelHeight = vi.fn()
const messages = {} as Messages
let requests: ReturnType<typeof panelRequests>
let root: import("react-dom/client").Root | undefined

beforeEach(() => {
  requests = panelRequests()
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  document.documentElement.removeAttribute("lang")
  delete document.documentElement.dataset.theme
  delete document.documentElement.dataset.themePreference
})

vi.mock("react-dom/client", async (importOriginal) => {
  const client = await importOriginal<typeof import("react-dom/client")>()
  return {
    ...client,
    createRoot(...args: Parameters<typeof client.createRoot>) {
      root = client.createRoot(...args)
      return root
    },
  }
})

async function mountPanel() {
  document.body.innerHTML = '<div id="root"></div>'
  vi.resetModules()
  await act(async () => {
    await import("../../../src/renderer/main")
  })
}

vi.mock("electrobun/view", () => ({
  Electroview: class {
    static defineRPC(options: { handlers: { messages: Messages } }) {
      Object.assign(messages, options.handlers.messages)
      return { request: requests, send: { ready: vi.fn(), panelHeight } }
    }
  },
}))

function dashboardButton() {
  const button = screen.getByRole("button", { name: "Open Dashboard" })
  expect(screen.getAllByRole("button")).toEqual([button])
  expect(screen.queryByRole("searchbox")).toBeNull()
  expect(screen.queryByRole("combobox")).toBeNull()
  return button
}

const notebook = {
  name: "Notebook",
  endpoint: "host",
  hardware: "GPU",
  createdAt: "2026-01-01T00:00:00Z",
}
const snapshot = { balance: { balance: 4 }, sessions: { sessions: [notebook] } }

test("only Open Dashboard is actionable, with no panel shortcuts or runtime IDs", async () => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true)
  try {
    requests.refreshPanel.mockResolvedValue(snapshot)
    await mountPanel()
    await screen.findByText("Notebook")
    expect(screen.queryByText("host")).toBeNull()
    expect(screen.getByText("GPU")).toBeTruthy()
    fireEvent.keyDown(window, { metaKey: true, key: "f" })
    fireEvent.keyDown(window, { metaKey: true, key: "r" })
    expect(requests.refreshPanel.mock.calls).toEqual([[{ manual: false }]])
    fireEvent.click(dashboardButton())
    expect(requests.openDashboard).toHaveBeenCalledOnce()
  } finally {
    focus.mockRestore()
  }
})

test("reports the measured content height and stops observing on unmount", async () => {
  const disconnect = vi.fn()
  const observe = vi.fn()
  let resize!: (entries: { contentRect: { height: number } }[]) => void
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = observe
      disconnect = disconnect
      constructor(callback: typeof resize) {
        resize = callback
      }
    },
  )
  try {
    requests.refreshPanel.mockResolvedValue(snapshot)
    await mountPanel()
    expect(observe).toHaveBeenCalledWith(document.querySelector(".panel > div"))
    resize([{ contentRect: { height: 302.2 } }])
    expect(panelHeight).toHaveBeenLastCalledWith(303)
    resize([{ contentRect: { height: 199 } }])
    expect(panelHeight).toHaveBeenLastCalledWith(199)
    act(() => root?.unmount())
    root = undefined
    expect(disconnect).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
  }
})

test("shows the four longest unique sessions, keeping unknown durations last", async () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({
    name: "Run " + i,
    endpoint: "worker-" + i,
    hardware: "A100",
    createdAt: "2025-01-0" + (5 - i) + "T00:00:00Z",
  }))
  requests.refreshPanel.mockResolvedValue({
    balance: { balance: 0 },
    sessions: {
      sessions: [
        { ...notebook, estimated: true, createdAt: "2020-01-01T00:00:00Z" },
        ...rows,
        rows[4],
      ],
    },
  })
  await mountPanel()
  const table = await screen.findByRole("table", { name: "Active sessions" })
  expect(within(table).getByText("4/6")).toBeTruthy()
  expect(
    within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.querySelector("td")?.textContent),
  ).toEqual(["Run 4", "Run 3", "Run 2", "Run 1"])
  expect(table.querySelector('[aria-sort="descending"]')?.textContent).toBe("Duration")
  expect(screen.getByText("Active").parentElement?.textContent).toBe("Active—")
  act(() => messages.refreshed({ sessions: { sessions: [{ ...notebook, estimated: true }] } }))
  expect(screen.getByText("Unknown")).toBeTruthy()
  expect(screen.queryByText("4/6")).toBeNull()
})

test("renders one timestamp and source-specific freshness, preserving zero values", async () => {
  const balance = {
    balance: 0,
    rate: 0,
    assignmentsCount: 0,
    updatedAt: "2026-01-01T12:00:00Z",
    rateUpdatedAt: "2026-01-01T12:00:01Z",
    assignmentsUpdatedAt: "2026-01-01T12:00:02Z",
    rateErrorCode: "rateUnavailable" as const,
  }
  requests.refreshPanel.mockResolvedValue({ balance, sessions: snapshot.sessions })
  await mountPanel()
  expect(await screen.findByText("0.00 CU")).toBeTruthy()
  expect(screen.getByText("0.00 CU/h")).toBeTruthy()
  expect(screen.getByText("Active").parentElement?.textContent).toBe("Active0")
  expect(screen.getByText("Stale").parentElement?.textContent).toContain("CU rate")
  expect(screen.getByText(/Updated /).getAttribute("datetime")).toEqual(
    new Date(balance.updatedAt).toISOString(),
  )
  expect(screen.getByTitle(new Date(balance.assignmentsUpdatedAt).toLocaleString())).toBeTruthy()
  expect(screen.getByTitle(new Date(balance.rateUpdatedAt).toLocaleString())).toBeTruthy()
})

test("freezes cached sessions during a failed collection and recovers from automatic updates", async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-01-01T01:00:00Z"))
  onTestFinished(() => {
    now.mockRestore()
    vi.useRealTimers()
  })
  requests.refreshPanel.mockResolvedValue(snapshot)
  await mountPanel()
  await screen.findByText("01:00:00")
  now.mockReturnValue(Date.parse("2026-01-01T01:01:00Z"))
  act(() => messages.refreshed({ balance: { balance: 3 }, sessions: { error: "Offline" } }))
  act(() => {
    vi.advanceTimersByTime(1000)
  })
  expect(screen.getByText("01:00:00")).toBeTruthy()
  expect(screen.getByText("3.00 CU")).toBeTruthy()
  expect(screen.getByText("Stale")).toBeTruthy()
  act(() => messages.refreshed({ balance: { error: "Offline" }, sessions: { error: "Offline" } }))
  expect(screen.getByText(/Cached /)).toBeTruthy()
  expect(screen.getByText("3.00 CU")).toBeTruthy()
  expect(screen.queryByText("Offline")).toBeNull()
  dashboardButton()
  act(() => messages.refreshed(snapshot))
  expect(screen.getByText("01:01:00")).toBeTruthy()
  expect(screen.queryByText(/Stale|Cached /)).toBeNull()
})

test("loading, unavailable data and a confirmed empty list remain distinct", async () => {
  const pending = Promise.withResolvers<object>()
  requests.refreshPanel.mockReturnValue(pending.promise)
  await mountPanel()
  await screen.findByText("Loading sessions…")
  dashboardButton()
  await act(async () => pending.reject(new Error("Transport failure")))
  expect(screen.getByText("Sessions unavailable")).toBeTruthy()
  expect(screen.getAllByText("—")).toHaveLength(3)
  act(() => messages.refreshed({ balance: { balance: 0 }, sessions: { sessions: {} } }))
  expect(screen.getByText("No active sessions")).toBeTruthy()
  expect(screen.getByText("0.00 CU")).toBeTruthy()
})

test("many alerts share a single concise line above the session preview", async () => {
  requests.refreshPanel.mockResolvedValue({
    balance: {
      balance: 4,
      alerts: Array.from({ length: 40 }, (_, i) => ({ type: "lowBalance", threshold: i + 5 })),
    },
    sessions: snapshot.sessions,
  })
  await mountPanel()
  const alerts = await screen.findByRole("status", { name: "Alerts" })
  expect(alerts.textContent).toBe("Balance below 5 CU+39")
  expect(screen.queryByText("Balance below 6 CU")).toBeNull()
  expect(screen.getByText("Notebook")).toBeTruthy()
  dashboardButton()
})

test("signed-out users reach Dashboard without exposing data or panel sign-in controls", async () => {
  requests.oauthSignedIn.mockResolvedValue(false)
  requests.refreshPanel.mockResolvedValue(snapshot)
  await mountPanel()
  expect(await screen.findByText(/Sign in from Dashboard/)).toBeTruthy()
  expect(screen.queryByText("Notebook")).toBeNull()
  expect(screen.queryByText("4.00 CU")).toBeNull()
  fireEvent.click(dashboardButton())
  expect(requests.openDashboard).toHaveBeenCalledOnce()
})

test("Keychain access can recover through Dashboard without a panel retry", async () => {
  requests.oauthSignedIn.mockRejectedValueOnce(new Error("Keychain denied"))
  requests.refreshPanel.mockResolvedValue({
    balance: { errorCode: "keychainAccess" },
    sessions: { errorCode: "keychainAccess" },
  })
  await mountPanel()
  await screen.findByText(/Unable to access Keychain/)
  dashboardButton()
  act(() => messages.refreshed(snapshot))
  expect(screen.getByText("4.00 CU")).toBeTruthy()
  expect(screen.queryByText(/Keychain/)).toBeNull()
})

test.each([
  ["zh-CN", "授权失效，请重新登录", "打开仪表盘"],
  ["en", "Authorization expired. Sign in again.", "Open Dashboard"],
] as const)(
  "authorization expiry hides private data with a localized Dashboard entry in %s",
  async (language, warning, action) => {
    requests.deviceSettings.mockResolvedValue({
      ...DEFAULT_DEVICE_SETTINGS,
      language,
      theme: "dark",
    })
    requests.refreshPanel.mockResolvedValue(snapshot)
    await mountPanel()
    await screen.findByText("Notebook")
    expect(document.documentElement.dataset.theme).toBe("dark")
    expect(document.documentElement.lang).toBe(language)
    act(() =>
      messages.refreshed({
        balance: {
          balance: 4,
          errorCode: "signInRequired",
          error: "Changed RPC wording",
          alerts: [
            { type: "lowBalance", threshold: 5 },
            { type: "authorizationInvalid", threshold: null },
          ],
        },
      }),
    )
    expect(screen.getByRole("status").textContent).toBe(warning)
    expect(screen.queryByText("4.00 CU")).toBeNull()
    expect(screen.queryByText("Notebook")).toBeNull()
    expect(screen.queryByText(/Changed RPC wording|5 CU/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: action }))
    expect(requests.openDashboard).toHaveBeenCalledOnce()
  },
)

test("missing permissions explain what to grant in Dashboard", async () => {
  const failure = { errorCode: "permissionDenied", error: "RPC details" }
  requests.refreshPanel.mockResolvedValue({ balance: failure, sessions: failure })
  await mountPanel()
  expect(await screen.findByText(/Colab and email permissions/)).toBeTruthy()
  dashboardButton()
})

test("a reused panel rejects late data after Dashboard sign-out and sign-in", async () => {
  const old = Promise.withResolvers<object>()
  requests.refreshPanel.mockReturnValueOnce(old.promise).mockResolvedValueOnce({
    balance: { balance: 8, alerts: [{ type: "lowBalance", threshold: 15 }] },
    sessions: { sessions: [] },
  })
  await mountPanel()
  act(() => messages.refreshed({ balance: { errorCode: "signedOut" } }))
  act(() => messages.refreshed(snapshot))
  expect(screen.queryByText("Notebook")).toBeNull()
  expect(screen.getByText(/Sign in from Dashboard/)).toBeTruthy()
  act(() => messages.accountReset({ preservePage: true }))
  await screen.findByText("Balance below 15 CU")
  await act(async () => old.resolve(snapshot))
  expect(screen.queryByText("Notebook")).toBeNull()
  expect(screen.getByText("8.00 CU")).toBeTruthy()
  act(() =>
    messages.refreshed({ balance: { balance: 18, alerts: [{ type: "highRate", threshold: 10 }] } }),
  )
  expect(screen.getByText("Rate above 10 CU/hour")).toBeTruthy()
})
