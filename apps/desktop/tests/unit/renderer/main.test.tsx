import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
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
    oauthClientId: vi.fn().mockResolvedValue(""),
    oauthConfigured: vi.fn().mockResolvedValue(false),
    oauthSignedIn: vi.fn().mockResolvedValue(false),
    oauthIdentity: vi.fn().mockResolvedValue({ id: "user", email: "user@example.com" }),
    signIn: vi.fn().mockResolvedValue(undefined),
    switchAccount: vi.fn().mockResolvedValue({}),
    signOut: vi.fn().mockResolvedValue(undefined),
    cancelSignIn: vi.fn().mockResolvedValue(undefined),
    platform: vi.fn().mockResolvedValue("test"),
    smoke: vi.fn().mockResolvedValue(false),
    deviceSettings: vi.fn().mockResolvedValue(DEFAULT_DEVICE_SETTINGS),
  }
}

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
      return { request: requests, send: { ready: vi.fn() } }
    }
  },
}))

test("retrying Keychain access restores the saved account without starting Google sign-in", async () => {
  requests.oauthSignedIn.mockRejectedValueOnce(new Error("Keychain denied"))
  const denied = { errorCode: "keychainAccess" }
  requests.refreshPanel.mockImplementation(async ({ manual }: { manual: boolean }) =>
    manual
      ? { balance: { balance: 5 }, sessions: { sessions: [] } }
      : { balance: denied, sessions: denied },
  )
  await mountPanel()
  await screen.findByText(/Unable to access Keychain/)
  expect(requests.refreshPanel.mock.calls).toEqual([[{ manual: false }]])
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  await screen.findByText("5.00 CU")
  expect(screen.queryByText(/Unable to access Keychain/)).toBeNull()
  expect(requests.signIn).not.toHaveBeenCalled()
  expect(requests.refreshPanel).toHaveBeenCalledTimes(2)
})

test.each(["cancel", "timeout", "rejection", "cancel failure"])(
  "a Keychain retry remains available after sign-in ends with %s",
  async (outcome) => {
    requests.oauthSignedIn.mockRejectedValueOnce(new Error("Keychain denied"))
    const denied = { errorCode: "keychainAccess" }
    requests.refreshPanel.mockResolvedValue({ balance: denied, sessions: denied })
    const login = Promise.withResolvers<object>()
    requests.signIn.mockReturnValueOnce(login.promise)
    await mountPanel()
    await screen.findByText(/Unable to access Keychain/)
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
    if (outcome === "timeout") login.resolve({ errorCode: "browserTimeout" })
    else if (outcome === "rejection") login.reject(new Error("offline"))
    else {
      if (outcome === "cancel failure")
        requests.cancelSignIn.mockRejectedValueOnce(new Error("offline"))
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    }
    await screen.findByRole("button", { name: "Sign in" })
    expect(screen.getByRole("button", { name: "Refresh" })).toBeTruthy()
    expect(requests.refreshPanel.mock.calls).toEqual([[{ manual: false }], [{ manual: false }]])
    act(() => messages.refreshed({ balance: { balance: 8 }, sessions: { sessions: [] } }))
    expect(await screen.findByText("8.00 CU")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull()
  },
)

test("retry refreshes sessions after a collection failure", async () => {
  requests.oauthSignedIn.mockResolvedValueOnce(true)
  requests.refreshPanel.mockImplementation(async ({ manual }: { manual: boolean }) =>
    manual
      ? { balance: { balance: 5 }, sessions: { sessions: [] } }
      : {
          balance: { error: "Colab authentication is required." },
          sessions: { error: "Sessions unavailable" },
        },
  )
  await mountPanel()
  expect(await screen.findByText("Balance unknown.")).toBeTruthy()
  expect(screen.getByText(/authentication is required/)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  await waitFor(() => expect(screen.getByText("No active sessions")).toBeTruthy())
  expect(screen.getByText("5.00 CU")).toBeTruthy()
  expect(requests.refreshPanel).toHaveBeenCalledTimes(2)
})

test("failed sessions freeze elapsed time until session collection recovers", async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
  const now = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-01-01T01:00:00Z"))
  onTestFinished(() => {
    now.mockRestore()
    vi.useRealTimers()
  })
  requests.oauthSignedIn.mockResolvedValueOnce(true)
  requests.refreshPanel.mockResolvedValueOnce({
    balance: { balance: 4 },
    sessions: {
      sessions: [
        { name: "Notebook", endpoint: "host", hardware: "GPU", createdAt: "2026-01-01T00:00:00Z" },
      ],
    },
  })
  await mountPanel()
  await screen.findByText("01:00:00")
  now.mockReturnValue(Date.parse("2026-01-01T01:01:00Z"))
  requests.refreshPanel.mockResolvedValueOnce({
    balance: { balance: 3 },
    sessions: { error: "Offline" },
  })
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  await screen.findByText(/Offline/)
  expect(screen.getByText("Notebook")).toBeTruthy()
  expect(screen.getByText("3.00 CU")).toBeTruthy()
  act(() => {
    vi.advanceTimersByTime(1000)
  })
  expect(screen.getByText("01:00:00")).toBeTruthy()
  expect(screen.getByText(/Stale/)).toBeTruthy()
  requests.refreshPanel.mockResolvedValueOnce({
    balance: { error: "Balance offline" },
    sessions: { error: "Offline" },
  })
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  await screen.findByText("Balance offline")
  expect(screen.getByText("Notebook")).toBeTruthy()
  requests.refreshPanel.mockResolvedValueOnce({
    balance: { balance: 2 },
    sessions: { error: "Offline" },
  })
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  await screen.findByText("2.00 CU")
  expect(screen.getByText("01:00:00")).toBeTruthy()
  now.mockReturnValue(Date.parse("2026-01-01T01:02:00Z"))
  requests.refreshPanel.mockResolvedValueOnce({
    balance: { error: "Balance offline" },
    sessions: {
      sessions: [
        { name: "Notebook", endpoint: "host", hardware: "GPU", createdAt: "2026-01-01T00:00:00Z" },
      ],
    },
  })
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  await screen.findByText("Balance offline")
  act(() => {
    vi.advanceTimersByTime(1000)
  })
  expect(screen.getByText("01:02:00")).toBeTruthy()
  expect(screen.queryByText(/Stale/)).toBeNull()
})

test("keeps the last successful balance and time through failures and recovers independently", async () => {
  requests.oauthSignedIn.mockResolvedValueOnce(true)
  requests.refreshPanel
    .mockResolvedValueOnce({
      balance: { balance: 12.5, updatedAt: "2026-01-01T12:00:00.000Z" },
      sessions: { sessions: [] },
    })
    .mockResolvedValueOnce({
      balance: { balance: 12.5, updatedAt: "2026-01-01T12:00:00.000Z", error: "Offline" },
      sessions: { sessions: [] },
    })
    .mockResolvedValueOnce({
      balance: { balance: 7, updatedAt: "2026-01-01T12:01:00.000Z" },
      sessions: { error: "Sessions unavailable" },
    })
  await mountPanel()
  expect(await screen.findByText("12.50 CU")).toBeTruthy()
  const time = screen.getByText(/Last updated/).textContent
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  expect(await screen.findByText(/Offline/)).toBeTruthy()
  expect(screen.getByText("12.50 CU")).toBeTruthy()
  expect(screen.getByText(/Last updated/).textContent).toBe(time)
  expect(screen.getByText(/Stale/)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  expect(await screen.findByText("7.00 CU")).toBeTruthy()
  expect(screen.queryByText(/Offline/)).toBeNull()
  expect(screen.getByText(/Sessions unavailable/)).toBeTruthy()
  expect(screen.getByText(/Last updated/).textContent).not.toBe(time)
})

test("menu bar renders zero metrics and source-specific exceptions from one snapshot", async () => {
  requests.oauthSignedIn.mockResolvedValueOnce(true)
  requests.refreshPanel.mockResolvedValue({
    balance: {
      balance: 0,
      rate: 0,
      assignmentsCount: 0,
      updatedAt: "2026-01-01T12:00:00Z",
      rateUpdatedAt: "2026-01-01T12:00:01Z",
      assignmentsUpdatedAt: "2026-01-01T12:00:02Z",
      rateError: "Rate source offline",
      assignmentsError: "Assignment source offline",
    },
    sessions: { sessions: [] },
  })
  await mountPanel()
  expect(await screen.findByText("0.00 CU")).toBeTruthy()
  expect(screen.getByText("0.00 CU/h")).toBeTruthy()
  expect(screen.getByText("Active").parentElement?.textContent).toContain("0")
  expect(screen.getByText(/Rate source offline/)).toBeTruthy()
  expect(screen.getByText(/Assignment source offline/)).toBeTruthy()
  expect(screen.getByTitle(new Date("2026-01-01T12:00:00Z").toLocaleString())).toBeTruthy()
  expect(screen.getByTitle(new Date("2026-01-01T12:00:01Z").toLocaleString())).toBeTruthy()
  expect(screen.getByTitle(new Date("2026-01-01T12:00:02Z").toLocaleString())).toBeTruthy()
})

test("menu bar applies persisted device language and theme", async () => {
  requests.oauthSignedIn.mockResolvedValueOnce(true)
  requests.deviceSettings.mockResolvedValueOnce({
    ...DEFAULT_DEVICE_SETTINGS,
    language: "zh-CN",
    theme: "dark",
  })
  requests.refreshPanel.mockResolvedValue({
    balance: { balance: 0 },
    sessions: { sessions: [] },
  })
  await mountPanel()
  expect(await screen.findByText("余额")).toBeTruthy()
  await waitFor(() => {
    expect(document.documentElement.dataset.theme).toBe("dark")
    expect(document.documentElement.lang).toBe("zh-CN")
  })
})

test("successful sign in handles an empty RPC response", async () => {
  requests.signIn.mockClear().mockResolvedValueOnce(undefined)
  requests.refreshPanel
    .mockClear()
    .mockResolvedValue({ balance: { balance: 5 }, sessions: { sessions: [] } })
  await mountPanel()
  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }))
  await waitFor(() => expect(requests.signIn).toHaveBeenCalled())
  await screen.findByText("5.00 CU")
  await waitFor(() => expect(requests.refreshPanel).toHaveBeenCalledTimes(2))
  expect(requests.refreshPanel).toHaveBeenLastCalledWith({ manual: false })
  expect(screen.queryByText(/Unable to sign in/)).toBeNull()
  expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Account" }))
  expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy()
})

test("restores sign-in controls from stored credentials and allows signing out", async () => {
  requests.oauthSignedIn.mockResolvedValueOnce(true)
  requests.refreshPanel.mockResolvedValue({ balance: { balance: 5 }, sessions: { sessions: [] } })
  await mountPanel()
  fireEvent.click(await screen.findByRole("button", { name: "Account" }))
  expect(await screen.findByText("user@example.com")).toBeTruthy()
  fireEvent.click(await screen.findByRole("button", { name: "Sign out" }))
  expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull()
})

test("sign-in failure restores the sign-in action", async () => {
  let rejectLogin!: (reason: Error) => void
  requests.signIn.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectLogin = reject
      }),
  )
  requests.refreshPanel.mockResolvedValue({
    balance: { error: "Signed out." },
    sessions: { error: "Signed out." },
  })
  await mountPanel()
  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }))
  expect(screen.getByText(/Signing in/)).toBeTruthy()
  rejectLogin(new Error("cancelled"))
  await screen.findByText(/Unable to sign in/)
  expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy()
})

test("Dense counts only GPU sessions and sorts without moving unknown uptimes ahead of known ones", async () => {
  requests.oauthSignedIn.mockResolvedValueOnce(true)
  requests.refreshPanel.mockResolvedValueOnce({
    balance: { balance: 0 },
    sessions: {
      sessions: [
        { name: "Alpha", endpoint: "one", hardware: "CPU" },
        { name: "Beta", endpoint: "two", hardware: "TPU v5e", createdAt: "2025-01-02T00:00:00Z" },
        { name: "Gamma", endpoint: "three", hardware: "A100", createdAt: "2025-01-01T00:00:00Z" },
      ],
    },
  })
  await mountPanel()
  await screen.findByRole("table")
  expect(screen.getByText("Active").textContent).toBe("Active—")
  const names = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.querySelector("b")?.textContent)
  expect(names()).toEqual(["Gamma", "Beta", "Alpha"])
  fireEvent.click(screen.getByRole("button", { name: "Duration" }))
  expect(names()).toEqual(["Beta", "Gamma", "Alpha"])
  fireEvent.click(screen.getByRole("button", { name: "Name" }))
  expect(names()).toEqual(["Alpha", "Beta", "Gamma"])
  fireEvent.click(screen.getByRole("button", { name: "Device" }))
  expect(names()).toEqual(["Gamma", "Alpha", "Beta"])
})

test("signed-out panel offers Google sign-in without asking for client credentials", async () => {
  requests.oauthSignedIn.mockResolvedValueOnce(false)
  requests.refreshPanel.mockResolvedValue({ balance: {}, sessions: { sessions: [] } })
  requests.signIn.mockClear().mockResolvedValueOnce({})
  await mountPanel()
  const button = await screen.findByRole("button", { name: /sign in/i })
  expect(screen.queryByLabelText(/client (id|secret)/i)).toBeNull()
  expect(screen.queryByText("Balance")).toBeNull()
  fireEvent.click(button)
  await waitFor(() =>
    expect(requests.signIn).toHaveBeenCalledWith(undefined, { maxRequestTime: Infinity }),
  )
})

test("cancel ignores a late sign-in result and restores retry", async () => {
  let finish!: (value: object) => void
  requests.oauthSignedIn.mockResolvedValueOnce(false)
  requests.signIn.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  )
  requests.refreshPanel.mockResolvedValue({ balance: {}, sessions: { sessions: [] } })
  await mountPanel()
  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }))
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  await screen.findByRole("button", { name: "Sign in" })
  finish({})
  await waitFor(() => expect(requests.cancelSignIn).toHaveBeenCalled())
  expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull()
})

test.each([
  ["zh-CN", "登录", "取消", "无法取消登录，请重试。"],
  ["en", "Sign in", "Cancel", "Unable to cancel sign-in. Try again."],
] as const)(
  "failed cancellation restores retry and explains the error in %s",
  async (language, login, cancel, error) => {
    requests.deviceSettings.mockResolvedValueOnce({ ...DEFAULT_DEVICE_SETTINGS, language })
    requests.signIn.mockReturnValueOnce(new Promise(() => {}))
    requests.cancelSignIn.mockRejectedValueOnce(new Error("Transport failed"))
    requests.refreshPanel.mockResolvedValueOnce({
      balance: { errorCode: "signedOut" },
      sessions: { error: "Signed out.", errorCode: "signedOut" },
    })
    await mountPanel()
    fireEvent.click(await screen.findByRole("button", { name: login }))
    fireEvent.click(await screen.findByRole("button", { name: cancel }))
    await screen.findByRole("button", { name: login })
    expect(screen.getByText(error)).toBeTruthy()
  },
)

test("missing permissions offers an explanation and sign-in retry", async () => {
  requests.oauthSignedIn.mockResolvedValueOnce(true)
  requests.refreshPanel.mockResolvedValueOnce({
    balance: { error: "Sign in again and select the Colab and email permissions on Google." },
    sessions: { error: "Sign in again and select the Colab and email permissions on Google." },
  })
  await mountPanel()
  expect(await screen.findByText(/Colab and email permissions/)).toBeTruthy()
  expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy()
})

test("switching accounts replaces the displayed identity and data", async () => {
  requests.oauthSignedIn.mockResolvedValueOnce(true)
  requests.oauthIdentity
    .mockResolvedValueOnce({ id: "a", email: "a@example.com" })
    .mockResolvedValueOnce({ id: "b", email: "b@example.com" })
  requests.refreshPanel
    .mockResolvedValueOnce({ balance: { balance: 10 }, sessions: { sessions: [] } })
    .mockResolvedValue({ balance: { balance: 20 }, sessions: { sessions: [] } })
  await mountPanel()
  fireEvent.click(await screen.findByRole("button", { name: "Account" }))
  await screen.findByText("a@example.com")
  fireEvent.click(screen.getByRole("button", { name: "Switch account" }))
  await screen.findByText("20.00 CU")
  fireEvent.click(screen.getByRole("button", { name: "Account" }))
  expect(await screen.findByText("b@example.com")).toBeTruthy()
  expect(screen.queryByText("a@example.com")).toBeNull()
})

test("failed account switch keeps the original identity and allows refresh", async () => {
  requests.oauthSignedIn.mockResolvedValueOnce(true)
  requests.oauthIdentity.mockResolvedValueOnce({ id: "a", email: "a@example.com" })
  requests.switchAccount.mockResolvedValueOnce({ error: "Unable to verify Google identity." })
  requests.refreshPanel.mockResolvedValue({ balance: { balance: 10 }, sessions: { sessions: [] } })
  await mountPanel()
  fireEvent.click(await screen.findByRole("button", { name: "Account" }))
  await screen.findByText("a@example.com")
  fireEvent.click(screen.getByRole("button", { name: "Switch account" }))
  await screen.findByText("Unable to verify Google identity.")
  expect(screen.getByText("a@example.com")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: /Back/ }))
  expect(await screen.findByText("10.00 CU")).toBeTruthy()
})

test("a late refresh from the old account cannot replace switched account data", async () => {
  let finishOld!: (value: object) => void
  requests.oauthSignedIn.mockResolvedValueOnce(true)
  requests.oauthIdentity.mockResolvedValue({ id: "b", email: "b@example.com" })
  requests.switchAccount.mockResolvedValueOnce({})
  requests.refreshPanel
    .mockReset()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishOld = resolve
        }),
    )
    .mockResolvedValue({ balance: { balance: 20 }, sessions: { sessions: [] } })
  await mountPanel()
  fireEvent.click(await screen.findByRole("button", { name: "Account" }))
  fireEvent.click(screen.getByRole("button", { name: "Switch account" }))
  await screen.findByText("20.00 CU")
  finishOld({ balance: { balance: 10 }, sessions: { sessions: [] } })
  await waitFor(() => expect(screen.getByText("20.00 CU")).toBeTruthy())
  expect(screen.queryByText("10.00 CU")).toBeNull()
})

test("panel shows reported rate and assignments independently of session rows", async () => {
  requests.oauthSignedIn.mockResolvedValueOnce(true)
  requests.refreshPanel.mockResolvedValueOnce({
    balance: {
      balance: 0,
      rate: 0,
      assignmentsCount: 0,
      updatedAt: "2026-01-01T12:00:00Z",
      rateUpdatedAt: "2026-01-01T12:00:00Z",
      assignmentsUpdatedAt: "2026-01-01T12:00:00Z",
    },
    sessions: { sessions: [{ name: "One", endpoint: "one", hardware: "CPU" }] },
  })
  await mountPanel()
  await screen.findByText("0.00 CU")
  expect(screen.getByText("CU rate").textContent).toContain("0.00 CU/h")
  expect(screen.getByText("Active").textContent).toContain("0")
  expect(screen.getAllByText(/Last updated/)).toHaveLength(3)
})

test("panel marks missing or stale metrics without replacing them with session counts", async () => {
  requests.oauthSignedIn.mockResolvedValueOnce(true)
  requests.refreshPanel.mockResolvedValueOnce({
    balance: { balance: 4, rate: 1.5, rateError: "Unavailable", assignmentsError: "Unavailable" },
    sessions: { sessions: [{ name: "One", endpoint: "one", hardware: "CPU" }] },
  })
  await mountPanel()
  await screen.findByText("4.00 CU")
  expect(screen.getByText("CU rate").textContent).toContain("1.50 CU/hStale")
  expect(screen.getByText("Active").textContent).toContain("—Unavailable")
})

test("many active thresholds share a keyboard-accessible alerts region beside the current data", async () => {
  requests.oauthSignedIn.mockResolvedValueOnce(true)
  requests.refreshPanel.mockResolvedValueOnce({
    balance: {
      balance: 4,
      alerts: Array.from({ length: 40 }, (_, index) => ({
        type: "lowBalance",
        threshold: 5 + index,
      })),
    },
    sessions: { sessions: [{ name: "One", endpoint: "one", hardware: "CPU" }] },
  })
  await mountPanel()
  await screen.findByText("4.00 CU")
  const alerts = screen.getByRole("region", { name: "Alerts" })
  expect(alerts.tabIndex).toBe(0)
  expect(within(alerts).getAllByText(/Balance below/)).toHaveLength(40)
  expect(screen.getByText("One")).toBeTruthy()
  expect(screen.getByRole("button", { name: "Open Dashboard" })).toBeTruthy()
})

test.each([
  ["zh-CN", "授权失效，请重新登录", "登录"],
  ["en", "Authorization expired. Sign in again.", "Sign in"],
] as const)(
  "authorization alerts use stable codes and hide cached data in %s",
  async (language, warning, action) => {
    requests.oauthSignedIn.mockResolvedValueOnce(true)
    requests.deviceSettings.mockResolvedValueOnce({ ...DEFAULT_DEVICE_SETTINGS, language })
    requests.refreshPanel.mockResolvedValueOnce({
      balance: { balance: 4, alerts: [{ type: "lowBalance", threshold: 5 }] },
      sessions: { sessions: [{ name: "Old notebook", endpoint: "old", hardware: "CPU" }] },
    })
    await mountPanel()
    await screen.findByText("Old notebook")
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
    expect(screen.getByRole("button", { name: action })).toBeTruthy()
    expect(screen.queryByText("4.00 CU")).toBeNull()
    expect(screen.queryByText("Old notebook")).toBeNull()
    expect(screen.queryByText(/Changed RPC wording/)).toBeNull()
    expect(screen.queryByText(/5 CU/)).toBeNull()
  },
)

test.each(["cancel", "timeout", "rejection"])(
  "the panel resumes receiving alerts after reauthentication ends with %s",
  async (outcome) => {
    const expired = {
      balance: {
        authState: "required",
        alerts: [{ type: "authorizationInvalid", threshold: null }],
      },
      sessions: { error: "Unauthorized", errorCode: "signInRequired" },
    } as const
    requests.oauthSignedIn.mockResolvedValue(true)
    requests.refreshPanel.mockResolvedValue(expired)
    const login = Promise.withResolvers<object>()
    requests.signIn.mockReturnValueOnce(login.promise)
    await mountPanel()
    await screen.findByText("Authorization expired. Sign in again.")
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
    if (outcome === "cancel") fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    else if (outcome === "timeout") login.resolve({ errorCode: "browserTimeout" })
    else login.reject(new Error("offline"))
    await screen.findByRole("button", { name: "Sign in" })
    expect(screen.getByText("Authorization expired. Sign in again.")).toBeTruthy()
    await waitFor(() => expect(requests.refreshPanel).toHaveBeenNthCalledWith(2, { manual: false }))
    const balance = { balance: 4, alerts: [{ type: "lowBalance" as const, threshold: 5 }] }
    act(() => messages.refreshed({ balance }))
    expect(screen.queryByText("Balance below 5 CU")).toBeNull()
    act(() => messages.refreshed({ balance, sessions: { sessions: [] } }))
    expect(await screen.findByText("Balance below 5 CU")).toBeTruthy()
  },
)

test("a reused panel accepts only the new account's alerts after Dashboard sign-out and sign-in", async () => {
  const old = Promise.withResolvers<DesktopRPC["bun"]["requests"]["refreshPanel"]["response"]>()
  requests.oauthSignedIn.mockResolvedValueOnce(true).mockResolvedValueOnce(true)
  requests.oauthIdentity
    .mockResolvedValueOnce({ id: "a", email: "old@example.com" })
    .mockResolvedValueOnce({ id: "b", email: "new@example.com" })
  requests.refreshPanel.mockReturnValueOnce(old.promise).mockResolvedValueOnce({
    balance: { balance: 8, alerts: [{ type: "lowBalance", threshold: 15 }] },
    sessions: { sessions: [] },
  })
  await mountPanel()
  fireEvent.click(await screen.findByRole("button", { name: "Account" }))
  await screen.findByText("old@example.com")
  const prior = {
    balance: { balance: 1, alerts: [{ type: "lowBalance", threshold: 5 }] },
    sessions: { sessions: [{ name: "Previous", endpoint: "host", hardware: "CPU" }] },
  } satisfies DesktopRPC["bun"]["requests"]["refreshPanel"]["response"]
  act(() => messages.refreshed({ balance: { error: "Changed", errorCode: "signedOut" } }))
  act(() => messages.refreshed(prior))
  expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy()
  expect(screen.queryByText("old@example.com")).toBeNull()
  act(() => messages.accountReset({ preservePage: true }))
  await screen.findByText("Balance below 15 CU")
  await act(async () => old.resolve(prior))
  expect(screen.queryByText("Balance below 5 CU")).toBeNull()
  expect(screen.queryByText("Previous")).toBeNull()
  act(() =>
    messages.refreshed({
      balance: { balance: 18, alerts: [{ type: "highRate", threshold: 10 }] },
    }),
  )
  expect(screen.getByText("Rate above 10 CU/hour")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Account" }))
  expect(await screen.findByText("new@example.com")).toBeTruthy()
})
