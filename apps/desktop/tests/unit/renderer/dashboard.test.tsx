import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { DEFAULT_DEVICE_SETTINGS, type DeviceSettings } from "../../../src/device-settings"
import { Dashboard } from "../../../src/renderer/dashboard"
import { usePanelState } from "../../../src/renderer/panel-state"
import type {
  AlertEvent,
  DesktopRPC,
  HistoryCleanupResponse,
  HistoryRetentionResponse,
  NotificationSettings,
  RuntimeSpecsResult,
  SubscriptionTier,
} from "../../../src/rpc"

afterEach(cleanup)

type DashboardRPC = Parameters<typeof Dashboard>[0]["rpc"]
type Requests = DashboardRPC["request"]
type RefreshResponse = DesktopRPC["bun"]["requests"]["refreshPanel"]["response"]
type SwitchResponse = DesktopRPC["bun"]["requests"]["switchAccount"]["response"]

function openPage(name: string) {
  const sidebar = within(screen.getByRole("complementary"))
  fireEvent.click(sidebar.getByRole("button", { name }))
}

function dashboardRpc(overrides: Partial<Requests> = {}) {
  const request: Partial<Requests> = {
    sidebarCollapsed: async () => false,
    setSidebarCollapsed: async () => {},
    deviceSettings: async () => DEFAULT_DEVICE_SETTINGS,
    oauthSignedIn: async () => true,
    refreshPanel: async () => ({
      balance: { balance: 1 },
      sessions: { complete: true, sessions: [] },
    }),
    ...overrides,
  }
  return { request } as DashboardRPC
}

test("automatic refresh reloads the visible overview history once", async () => {
  let push: ((value: DesktopRPC["webview"]["messages"]["refreshed"]) => void) | undefined
  const history = vi
    .fn<Requests["history"]>()
    .mockResolvedValue({ balances: [], samples: [], sessions: [] })
  const rpc = dashboardRpc({ history })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(update) => {
        push = update
        return () => {}
      }}
    />,
  )
  await waitFor(() => expect(history).toHaveBeenCalledTimes(1))
  act(() => {
    push?.({ refreshing: true })
    push?.({ refreshing: false })
  })
  await waitFor(() => expect(history).toHaveBeenCalledTimes(2))
})

test.each(["Usage", "Sessions"])("automatic refresh reloads %s history once", async (page) => {
  let push: ((value: DesktopRPC["webview"]["messages"]["refreshed"]) => void) | undefined
  const history = vi
    .fn<Requests["history"]>()
    .mockResolvedValue({ balances: [], samples: [], sessions: [] })
  const rpc = dashboardRpc({ history })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(update) => {
        push = update
        return () => {}
      }}
    />,
  )
  await waitFor(() => expect(history).toHaveBeenCalledTimes(1))
  fireEvent.click(screen.getByRole("button", { name: page }))
  await waitFor(() => expect(history).toHaveBeenCalledTimes(2))
  act(() => {
    push?.({ refreshing: true })
    push?.({ refreshing: false })
  })
  await waitFor(() => expect(history).toHaveBeenCalledTimes(3))
})

test("overview keeps the account summary in the sidebar only, even when collapsed", async () => {
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({
      id: "user",
      email: "user@example.com",
      picture: "https://example.com/avatar.png",
    }),
    oauthSubscription: async () => "SUBSCRIPTION_TIER_PRO_PLUS",
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)

  const sidebar = screen.getByRole("complementary")
  const avatar = () => screen.getByRole("img", { name: "user@example.com avatar" })
  expect(sidebar.contains(await screen.findByText("user@example.com"))).toBe(true)
  expect(sidebar.contains(await screen.findByText("Pro+"))).toBe(true)
  expect(within(sidebar).getByTitle("user@example.com").contains(avatar())).toBe(true)

  fireEvent.click(within(sidebar).getByRole("button", { name: "Collapse sidebar" }))
  expect(screen.queryByText("user@example.com")).toBeNull()
  expect(screen.queryByText("Pro+")).toBeNull()
  expect(within(sidebar).getByTitle("user@example.com · Pro+").contains(avatar())).toBe(true)
})

test("Account settings shows subscription failure without blocking sign out", async () => {
  const signOut = vi.fn<Requests["signOut"]>().mockResolvedValue(undefined)
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "user", email: "user@example.com" }),
    oauthSubscription: () => Promise.reject(new Error("offline")),
    signOut,
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  await screen.findAllByText("user@example.com")
  const account = await screen.findByRole("region", { name: "Account" })
  expect(within(account).getByText("user@example.com")).toBeTruthy()
  expect(within(account).getByText("Unknown")).toBeTruthy()
  fireEvent.click(within(account).getByRole("button", { name: "Sign out" }))
  await waitFor(() => expect(signOut).toHaveBeenCalledOnce())
  expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull()
})

test("Data settings confirms shortening retention and keeps the choice when cancelled", async () => {
  const setHistoryRetention = vi
    .fn<Requests["setHistoryRetention"]>()
    .mockResolvedValue({ days: 30 })
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false)
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "a", email: "a@example.com" }),
    historyRetention: async ({ accountId }) => ({
      days: accountId === "a" ? 180 : 0,
    }),
    setHistoryRetention,
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const data = await screen.findByRole("region", { name: "Data" })
  const retention = within(data).getByRole("combobox", { name: "History retention" })
  await waitFor(() => expect((retention as HTMLSelectElement).value).toBe("180"))

  fireEvent.change(retention, { target: { value: "30" } })
  expect(confirm).toHaveBeenCalledOnce()
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("a@example.com"))
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining("30 days"))
  expect(setHistoryRetention).not.toHaveBeenCalled()
  expect((retention as HTMLSelectElement).value).toBe("180")

  confirm.mockReturnValue(true)
  fireEvent.change(retention, { target: { value: "30" } })
  await waitFor(() => expect((retention as HTMLSelectElement).value).toBe("30"))
  expect(setHistoryRetention).toHaveBeenCalledWith({ accountId: "a", days: 30 })
  confirm.mockRestore()
})

test("failed retention change keeps the previous value and shows a localized error", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true)
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "a", email: "a@example.com" }),
    historyRetention: async () => ({ days: 180 }),
    setHistoryRetention: async () => ({ errorCode: "settingsSaveFailed" }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const data = await screen.findByRole("region", { name: "Data" })
  const retention = within(data).getByRole("combobox", {
    name: "History retention",
  }) as HTMLSelectElement
  await waitFor(() => expect(retention.value).toBe("180"))
  fireEvent.change(retention, { target: { value: "30" } })
  expect((await within(data).findByRole("alert")).textContent).toContain("Unable to save settings")
  expect(retention.value).toBe("180")
  confirm.mockRestore()
})

test("a pending retention change cannot overwrite the next account’s selection", async () => {
  let saved!: (result: HistoryRetentionResponse) => void
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false)
  const rpc = dashboardRpc({
    oauthIdentity: vi
      .fn<Requests["oauthIdentity"]>()
      .mockResolvedValueOnce({ id: "a", email: "a@example.com" })
      .mockResolvedValue({ id: "b", email: "b@example.com" }),
    historyRetention: async ({ accountId }) => ({
      days: accountId === "a" ? 30 : 0,
    }),
    setHistoryRetention: () =>
      new Promise<HistoryRetentionResponse>((resolve) => {
        saved = resolve
      }),
    switchAccount: async () => ({}),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const first = screen.getByRole("combobox", { name: "History retention" }) as HTMLSelectElement
  await waitFor(() => expect(first.value).toBe("30"))
  fireEvent.change(first, { target: { value: "90" } })
  expect(confirm).not.toHaveBeenCalled()
  expect(first.disabled).toBe(true)
  fireEvent.click(screen.getByRole("button", { name: "Switch account" }))
  await screen.findAllByText("b@example.com")
  const second = screen.getByRole("combobox", { name: "History retention" }) as HTMLSelectElement
  await waitFor(() => expect(second.value).toBe("0"))
  await act(async () => saved({ days: 90 }))
  expect(second.value).toBe("0")
  expect(second.disabled).toBe(false)
  confirm.mockRestore()
})

test("reopening Settings retries a failed retention read before enabling changes", async () => {
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "a", email: "a@example.com" }),
    historyRetention: vi
      .fn<Requests["historyRetention"]>()
      .mockResolvedValueOnce({ errorCode: "historyFailed" })
      .mockResolvedValue({ days: 90 }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const data = screen.getByRole("region", { name: "Data" })
  const control = within(data).getByRole("combobox", {
    name: "History retention",
  }) as HTMLSelectElement
  expect((await within(data).findByRole("alert")).textContent).toContain("Unable to load history")
  expect(control.disabled).toBe(true)
  openPage("Overview")
  openPage("Settings")
  await waitFor(() => expect(control.value).toBe("90"))
  expect(control.disabled).toBe(false)
  expect(within(data).queryByRole("alert")).toBeNull()
})

test("shorter retention hides expired sessions while history reloads", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(true)
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "a", email: "a@example.com" }),
    historyRetention: async () => ({ days: 0 }),
    setHistoryRetention: async () => ({ days: 30 }),
    history: vi
      .fn<Requests["history"]>()
      .mockResolvedValueOnce({
        balances: [],
        samples: [],
        sessions: [
          {
            endpoint: "runtime-old",
            name: "old",
            hardware: "CPU",
            created_at: null,
            created_at_source: null,
            first_observed_at: "2020-01-01T00:00:00.000Z",
            last_observed_at: "2020-01-01T01:00:00.000Z",
            active: 0,
            ended_at: "2020-01-01T01:00:00.000Z",
            status: "Ended",
          },
        ],
      })
      .mockImplementation(() => new Promise(() => {})),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Sessions")
  fireEvent.click(await screen.findByRole("tab", { name: "History" }))
  await screen.findByText("old")
  openPage("Settings")
  const retention = screen.getByRole("combobox", { name: "History retention" }) as HTMLSelectElement
  await waitFor(() => expect(retention.value).toBe("0"))
  fireEvent.change(retention, { target: { value: "30" } })
  await waitFor(() => expect(retention.value).toBe("30"))
  openPage("Sessions")
  expect(screen.queryByText("old")).toBeNull()
  expect(screen.getByText("Loading session history…")).toBeTruthy()
  confirm.mockRestore()
})

test("clearing session history removes observation times from active rows", async () => {
  const observed = "2020-01-01T00:00:00.000Z"
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "a", email: "a@example.com" }),
    refreshPanel: async () => ({
      balance: { balance: 1 },
      sessions: {
        complete: true,
        sessions: [
          {
            endpoint: "one",
            name: "one",
            hardware: "CPU",
            firstObservedAt: observed,
            lastObservedAt: observed,
          },
        ],
      },
    }),
    clearHistory: async () => ({ ok: true, removed: 1 }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Sessions")
  expect(await screen.findAllByText(new Date(observed).toLocaleString())).toHaveLength(2)
  openPage("Settings")
  await screen.findAllByText("a@example.com")
  fireEvent.click(
    within(screen.getByRole("region", { name: "Data" })).getByRole("button", {
      name: "Clear session history",
    }),
  )
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Confirm clear history" })).getByRole("button", {
      name: "Confirm",
    }),
  )
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  openPage("Sessions")
  expect(screen.queryByText(new Date(observed).toLocaleString())).toBeNull()
  expect(screen.getAllByText("one")).toHaveLength(2)
})

test("cleanup ignores an older refresh response without signing out", async () => {
  let finish!: (value: RefreshResponse) => void
  const refreshPanel = vi
    .fn<Requests["refreshPanel"]>()
    .mockResolvedValueOnce({ balance: { balance: 1 }, sessions: { complete: true, sessions: [] } })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    )
  const rpc = dashboardRpc({
    refreshPanel,
    oauthIdentity: async () => ({ id: "a", email: "a@example.com" }),
    clearHistory: async () => ({ ok: true, removed: 1 }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByText("1.00 CU")
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  openPage("Settings")
  await screen.findAllByText("a@example.com")
  fireEvent.click(
    within(screen.getByRole("region", { name: "Data" })).getByRole("button", {
      name: "Clear session history",
    }),
  )
  fireEvent.click(
    within(screen.getByRole("dialog", { name: "Confirm clear history" })).getByRole("button", {
      name: "Confirm",
    }),
  )
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  await act(async () =>
    finish({
      balance: { errorCode: "signedOut", authState: "signedOut" },
      sessions: { error: "Signed out." },
    }),
  )
  expect(screen.getAllByText("a@example.com").length).toBeGreaterThan(0)
})

test("cancelling account switch keeps the original dashboard identity", async () => {
  let finishSwitch!: (value: SwitchResponse) => void
  const cancelSignIn = vi.fn<Requests["cancelSignIn"]>().mockResolvedValue(undefined)
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "a", email: "a@example.com" }),
    oauthSubscription: async () => "SUBSCRIPTION_TIER_FREE",
    switchAccount: () =>
      new Promise((resolve) => {
        finishSwitch = resolve
      }),
    cancelSignIn,
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  await screen.findAllByText("a@example.com")
  const account = await screen.findByRole("region", { name: "Account" })
  expect(within(account).getByText("a@example.com")).toBeTruthy()
  fireEvent.click(within(account).getByRole("button", { name: "Switch account" }))
  expect(await within(account).findByText(/Switching account/)).toBeTruthy()
  fireEvent.click(within(account).getByRole("button", { name: "Cancel" }))
  await waitFor(() => expect(cancelSignIn).toHaveBeenCalledOnce())
  expect(within(account).getByText("a@example.com")).toBeTruthy()
  finishSwitch({ error: "Sign in cancelled.", errorCode: "signInCancelled" })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(within(account).getByText("a@example.com")).toBeTruthy()
  expect(within(account).queryByText("b@example.com")).toBeNull()
})

test("cancel failure clears switching controls and preserves the original account", async () => {
  const cancelSignIn = vi
    .fn<Requests["cancelSignIn"]>()
    .mockRejectedValue(new Error("cancel failed"))
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "a", email: "a@example.com" }),
    oauthSubscription: async () => "SUBSCRIPTION_TIER_FREE",
    switchAccount: () => new Promise(() => {}),
    cancelSignIn,
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const account = await screen.findByRole("region", { name: "Account" })
  fireEvent.click(within(account).getByRole("button", { name: "Switch account" }))
  expect(await within(account).findByText(/Switching account/)).toBeTruthy()
  fireEvent.click(within(account).getByRole("button", { name: "Cancel" }))
  await screen.findAllByText("Unable to cancel sign-in. Try again.")
  expect(within(account).getByText("a@example.com")).toBeTruthy()
  expect(within(account).queryByText(/Switching account/)).toBeNull()
  expect(within(account).getByRole("button", { name: "Switch account" })).toBeTruthy()
})

test("sign-out failure uses the localized stable error code", async () => {
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "a", email: "a@example.com" }),
    signOut: () => Promise.reject(new Error("changed wording")),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const account = await screen.findByRole("region", { name: "Account" })
  fireEvent.click(within(account).getByRole("button", { name: "Sign out" }))
  expect((await screen.findAllByText("Unable to sign out. Try again.")).length).toBeGreaterThan(0)
})

test("Data settings confirms account and scope before clearing history", async () => {
  const clearHistory = vi.fn<Requests["clearHistory"]>().mockResolvedValue({ ok: true, removed: 2 })
  const historyUsage = vi
    .fn<Requests["historyUsage"]>()
    .mockResolvedValueOnce({ bytes: 2048 })
    .mockResolvedValue({ bytes: 3072 })
  const history = vi
    .fn<Requests["history"]>()
    .mockResolvedValue({ balances: [], samples: [], sessions: [] })
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "account-a", email: "a@example.com" }),
    historyUsage,
    clearHistory,
    history,
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const data = await screen.findByRole("region", { name: "Data" })
  expect(await within(data).findByText("2 KB")).toBeTruthy()
  expect(within(data).getByText("Database size (all accounts)")).toBeTruthy()
  expect(within(data).getByText(/Clearing history only affects the current account/)).toBeTruthy()
  await screen.findAllByText("a@example.com")
  fireEvent.click(within(data).getByRole("button", { name: "Clear balance and CU rate history" }))
  const dialog = await screen.findByRole("dialog", { name: "Confirm clear history" })
  expect(within(dialog).getByText("a@example.com")).toBeTruthy()
  expect(within(dialog).getByText("Balance and CU rate history")).toBeTruthy()
  expect(clearHistory).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }))
  await waitFor(() =>
    expect(clearHistory).toHaveBeenCalledWith({ accountId: "account-a", scope: "balanceRate" }),
  )
  expect(await within(data).findByText("3 KB")).toBeTruthy()
  expect(history).not.toHaveBeenCalled()
})

test.each([
  ["Clear alert history", "Alert history", "alerts"],
  ["Clear all history", "All history", "all"],
])("Data confirms %s for the current account", async (button, scopeLabel, scope) => {
  const clearHistory = vi.fn<Requests["clearHistory"]>().mockResolvedValue({ ok: true, removed: 1 })
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "account-a", email: "a@example.com" }),
    historyUsage: async () => ({ bytes: 1024 }),
    clearHistory,
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const data = await screen.findByRole("region", { name: "Data" })
  await screen.findAllByText("a@example.com")
  fireEvent.click(within(data).getByRole("button", { name: button }))
  const dialog = await screen.findByRole("dialog", { name: "Confirm clear history" })
  expect(within(dialog).getByText("a@example.com")).toBeTruthy()
  expect(within(dialog).getByText(scopeLabel)).toBeTruthy()
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
  expect(clearHistory).not.toHaveBeenCalled()
  fireEvent.click(within(data).getByRole("button", { name: button }))
  fireEvent.click(
    within(await screen.findByRole("dialog", { name: "Confirm clear history" })).getByRole(
      "button",
      { name: "Confirm" },
    ),
  )
  await waitFor(() => expect(clearHistory).toHaveBeenCalledWith({ accountId: "account-a", scope }))
})

test.each(["Clear alert history", "Clear all history"])(
  "%s refreshes Alerts and ignores a late database size from before cleanup",
  async (button) => {
    let resolveSize!: (result: { bytes: number }) => void
    const oldSize = new Promise<{ bytes: number }>((resolve) => {
      resolveSize = resolve
    })
    let cleared = false
    const rpc = dashboardRpc({
      oauthIdentity: async () => ({ id: "a", email: "a@example.com" }),
      historyUsage: async () => (cleared ? { bytes: 2048 } : oldSize),
      alertRules: async () => ({ accountId: "a", rules: { thresholds: [], zeroEnabled: true } }),
      alertEvents: async () => ({
        accountId: "a",
        events: cleared
          ? []
          : [
              {
                id: 1,
                type: "lowBalance",
                value: 4,
                threshold: 5,
                occurredAt: "2026-01-01T00:00:00.000Z",
                read: false,
              },
            ],
      }),
      clearHistory: async () => {
        cleared = true
        return { ok: true, removed: 1 }
      },
    })
    render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
    openPage("Alerts")
    await screen.findByText("4 CU")
    openPage("Settings")
    const data = screen.getByRole("region", { name: "Data" })
    fireEvent.click(within(data).getByRole("button", { name: button }))
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Confirm" }))
    await within(data).findByText("2 KB")
    await act(async () => resolveSize({ bytes: 1024 }))
    expect(within(data).getByText("2 KB")).toBeTruthy()
    openPage("Alerts")
    expect(await screen.findByText("No alerts yet.")).toBeTruthy()
  },
)

test("Data settings cancel does not clear and cleanup failure stays visible", async () => {
  const clearHistory = vi
    .fn<Requests["clearHistory"]>()
    .mockResolvedValue({ ok: false, errorCode: "historyCleanupFailed" })
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "account-a", email: "a@example.com" }),
    historyUsage: async () => ({ bytes: 1024 }),
    clearHistory,
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const data = await screen.findByRole("region", { name: "Data" })
  await screen.findAllByText("a@example.com")
  fireEvent.click(within(data).getByRole("button", { name: "Clear session history" }))
  const dialog = await screen.findByRole("dialog", { name: "Confirm clear history" })
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
  expect(clearHistory).not.toHaveBeenCalled()
  fireEvent.click(within(data).getByRole("button", { name: "Clear session history" }))
  fireEvent.click(
    await within(await screen.findByRole("dialog", { name: "Confirm clear history" })).findByRole(
      "button",
      { name: "Confirm" },
    ),
  )
  expect(
    await within(screen.getByRole("dialog")).findByText("Unable to clear history."),
  ).toBeTruthy()
})

test("account switch closes an open cleanup confirmation", async () => {
  let finishSwitch!: (value: SwitchResponse) => void
  const clearHistory = vi.fn<Requests["clearHistory"]>().mockResolvedValue({ ok: true, removed: 1 })
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "account-a", email: "a@example.com" }),
    historyUsage: async () => ({ bytes: 1024 }),
    clearHistory,
    switchAccount: () =>
      new Promise((resolve) => {
        finishSwitch = resolve
      }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const data = await screen.findByRole("region", { name: "Data" })
  await screen.findAllByText("a@example.com")
  fireEvent.click(within(data).getByRole("button", { name: "Clear session history" }))
  expect(await screen.findByRole("dialog", { name: "Confirm clear history" })).toBeTruthy()
  const account = await screen.findByRole("region", { name: "Account" })
  fireEvent.click(within(account).getByRole("button", { name: "Switch account" }))
  expect(screen.queryByRole("dialog", { name: "Confirm clear history" })).toBeNull()
  expect(clearHistory).not.toHaveBeenCalled()
  finishSwitch({ error: "Sign in cancelled.", errorCode: "signInCancelled" })
  await waitFor(() =>
    expect(within(account).getByRole("button", { name: "Switch account" })).toBeTruthy(),
  )
})

test("a stale cleanup result cannot close a new confirmation after a cancelled switch", async () => {
  let finishCleanup!: (value: HistoryCleanupResponse) => void
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "account-a", email: "a@example.com" }),
    historyUsage: async () => ({ bytes: 1024 }),
    clearHistory: () =>
      new Promise((resolve) => {
        finishCleanup = resolve
      }),
    switchAccount: async () => ({ errorCode: "signInCancelled" }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const data = await screen.findByRole("region", { name: "Data" })
  await screen.findAllByText("a@example.com")
  fireEvent.click(within(data).getByRole("button", { name: "Clear all history" }))
  fireEvent.click(
    within(await screen.findByRole("dialog", { name: "Confirm clear history" })).getByRole(
      "button",
      { name: "Confirm" },
    ),
  )
  const account = screen.getByRole("region", { name: "Account" })
  fireEvent.click(within(account).getByRole("button", { name: "Switch account" }))
  await waitFor(() =>
    expect(
      (within(account).getByRole("button", { name: "Switch account" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  )
  fireEvent.click(within(data).getByRole("button", { name: "Clear alert history" }))
  expect(await screen.findByText("Alert history")).toBeTruthy()
  finishCleanup({ ok: true, removed: 1 })
  await waitFor(() =>
    expect(screen.getByRole("dialog", { name: "Confirm clear history" })).toBeTruthy(),
  )
})

test("successful account switch refreshes identity and subscription", async () => {
  const identity = vi
    .fn<Requests["oauthIdentity"]>()
    .mockResolvedValueOnce({ id: "a", email: "a@example.com" })
    .mockResolvedValue({ id: "b", email: "b@example.com" })
  const subscription = vi
    .fn<Requests["oauthSubscription"]>()
    .mockResolvedValueOnce("SUBSCRIPTION_TIER_FREE")
    .mockResolvedValue("SUBSCRIPTION_TIER_PRO_PLUS")
  const rpc = dashboardRpc({
    oauthIdentity: identity,
    oauthSubscription: subscription,
    switchAccount: async () => ({}),
  })
  const refreshPanel = vi.spyOn(rpc.request, "refreshPanel")
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  await screen.findAllByText("a@example.com")
  const account = await screen.findByRole("region", { name: "Account" })
  expect(within(account).getByText("a@example.com")).toBeTruthy()
  fireEvent.click(within(account).getByRole("button", { name: "Switch account" }))
  expect(await screen.findAllByText("b@example.com")).not.toHaveLength(0)
  expect(refreshPanel).toHaveBeenNthCalledWith(2, { manual: false })
  expect(within(screen.getByRole("region", { name: "Account" })).getByText("Pro+")).toBeTruthy()
  expect(screen.queryAllByText("a@example.com")).toHaveLength(0)
})

test("Resources renders every returned spec by category, shape, and eligibility", async () => {
  const specs = (
    [
      ["VARIANT_CPU", "NONE", "SHAPE_STANDARD", true],
      ["VARIANT_CPU", "NONE", "SHAPE_HIGHMEM", true],
      ["VARIANT_GPU", "T4", "SHAPE_STANDARD", true],
      ["VARIANT_GPU", "T4", "SHAPE_HIGHMEM", false],
      ["VARIANT_GPU", "L4", "SHAPE_STANDARD", undefined],
      ["VARIANT_GPU", "A100", "SHAPE_STANDARD", true],
      ["VARIANT_GPU", "A100", "SHAPE_HIGHMEM", true],
      ["VARIANT_GPU", "H100", "SHAPE_STANDARD", false],
      ["VARIANT_TPU", "V5E", "SHAPE_STANDARD", true],
      ["VARIANT_TPU", "V5E", "SHAPE_HIGHMEM", true],
      ["VARIANT_TPU", "V6E", "SHAPE_STANDARD", undefined],
    ] as const
  ).map(([variant, accelerator, shape, eligible]) => ({
    variant,
    accelerator,
    shape,
    ...(eligible === undefined ? {} : { eligible }),
  }))
  const rpc = dashboardRpc({
    runtimeSpecs: async () => ({ listed: true, specs }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByText("1.00 CU")
  openPage("Resources")

  expect(await screen.findByRole("region", { name: "CPU resources" })).toBeTruthy()
  expect(screen.getByRole("region", { name: "GPU resources" })).toBeTruthy()
  expect(screen.getByRole("region", { name: "TPU resources" })).toBeTruthy()
  expect(document.querySelectorAll("[data-resource-row]").length).toBe(11)
  expect(
    document.querySelectorAll('[data-resource-row][data-eligibility="eligible"]'),
  ).toHaveLength(7)
  expect(
    document.querySelectorAll('[data-resource-row][data-eligibility="ineligible"]'),
  ).toHaveLength(2)
  expect(document.querySelectorAll('[data-resource-row][data-eligibility="unknown"]')).toHaveLength(
    2,
  )
  expect(screen.getAllByText("T4")).toHaveLength(2)
  expect(screen.getAllByText("High memory")).toHaveLength(4)
  expect(screen.getByText("Qualification does not guarantee real-time inventory.")).toBeTruthy()
})

test("Resources localizes category labels in Chinese", async () => {
  const rpc = dashboardRpc({
    deviceSettings: async () => ({ ...DEFAULT_DEVICE_SETTINGS, language: "zh-CN" }),
    runtimeSpecs: async () => ({
      listed: true,
      specs: [
        { variant: "VARIANT_CPU", accelerator: "NONE", shape: "SHAPE_STANDARD" },
        { variant: "VARIANT_GPU", accelerator: "T4", shape: "SHAPE_STANDARD" },
        { variant: "VARIANT_TPU", accelerator: "V5E", shape: "SHAPE_STANDARD" },
      ],
    }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByRole("button", { name: "资源" })
  await screen.findByText("1.00 CU")
  openPage("资源")

  expect(await screen.findByRole("region", { name: "CPU 资源" })).toBeTruthy()
  expect(screen.getByRole("region", { name: "GPU 资源" })).toBeTruthy()
  expect(screen.getByRole("region", { name: "TPU 资源" })).toBeTruthy()
})

test("Resources marks source conflicts as unknown with an explanation", async () => {
  const rpc = dashboardRpc({
    runtimeSpecs: async () => ({
      listed: true,
      specs: [
        {
          variant: "VARIANT_GPU",
          accelerator: "T4",
          shape: "SHAPE_STANDARD",
          eligibilityConflict: true,
        },
      ],
    }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByText("1.00 CU")
  openPage("Resources")

  const row = await screen.findByRole("row", { name: /T4/ })
  expect(row.getAttribute("data-eligibility")).toBe("unknown")
  expect(screen.getByText("Sources conflict; eligibility is unknown.")).toBeTruthy()
})

test.each([1, 3, 7])("Resources adapts to %s returned specs", async (count) => {
  const specs = Array.from({ length: count }, (_, index) => ({
    variant: "VARIANT_GPU",
    accelerator: `GPU-${index}`,
    shape: index % 2 ? "SHAPE_HIGHMEM" : "SHAPE_STANDARD",
    eligible: index % 3 !== 0,
  }))
  const rpc = dashboardRpc({ runtimeSpecs: async () => ({ listed: true, specs }) })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByText("1.00 CU")
  openPage("Resources")
  await screen.findByRole("region", { name: "GPU resources" })
  expect(document.querySelectorAll("[data-resource-row]")).toHaveLength(count)
})

test.each([
  ["empty", { listed: true, specs: [] }, "No runtime specs were returned."],
  ["unlisted", { listed: false, specs: [] }, "Runtime specs were not listed by Colab."],
  [
    "failure",
    { listed: false, specs: [], errorCode: "runtimeSpecsFailed" },
    "Unable to load runtime specs.",
  ],
] satisfies [string, RuntimeSpecsResult, string][])(
  "Resources distinguishes %s runtime spec state",
  async (_name, result, message) => {
    const rpc = dashboardRpc({ runtimeSpecs: async () => result })
    render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
    await screen.findByText("1.00 CU")
    openPage("Resources")
    expect(await screen.findByText(message)).toBeTruthy()
    expect(document.querySelector("[data-resource-inventory-note]")?.textContent).toContain(
      "Qualification does not guarantee real-time inventory.",
    )
  },
)

test("Resources ignores a late response after account switching", async () => {
  let reset: (() => void) | undefined
  let release!: (value: RuntimeSpecsResult) => void
  const rpc = dashboardRpc({
    runtimeSpecs: () =>
      new Promise<RuntimeSpecsResult>((resolve) => {
        release = resolve
      }),
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(_update, clear) => {
        reset = clear
        return () => {}
      }}
    />,
  )
  await screen.findByText("1.00 CU")
  openPage("Resources")
  expect(await screen.findByText("Loading runtime specs…")).toBeTruthy()
  act(() => reset?.())
  await act(async () => {
    release({
      listed: true,
      specs: [{ variant: "VARIANT_GPU", accelerator: "OLD", shape: "SHAPE_STANDARD" }],
    })
  })
  expect(screen.queryByText("OLD")).toBeNull()
})

test("dashboard keeps legacy subscription aliases compatible at the display boundary", async () => {
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "user", email: "user@example.com" }),
    oauthSubscription: async () => "PRO_PLUS" as SubscriptionTier,
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)

  expect(await screen.findByText("user@example.com")).toBeTruthy()
  expect(await screen.findByText("Pro+")).toBeTruthy()
})

test("dashboard leaves an unknown subscription tier unresolved", async () => {
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "user", email: "user@example.com" }),
    oauthSubscription: async () => "SUBSCRIPTION_TIER_ENTERPRISE" as SubscriptionTier,
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)

  expect(await screen.findByText("user@example.com")).toBeTruthy()
  expect(await screen.findByText("Unknown")).toBeTruthy()
  expect(screen.queryByText("Free")).toBeNull()
  expect(screen.queryByText("Pro")).toBeNull()
  expect(screen.queryByText("Pro+")).toBeNull()
})

test("subscription failure keeps account identity and does not default the tier", async () => {
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "user", email: "user@example.com" }),
    oauthSubscription: () => Promise.reject(new Error("offline")),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)

  expect(await screen.findByText("user@example.com")).toBeTruthy()
  expect(await screen.findByText("Unknown")).toBeTruthy()
  expect(screen.queryByText("Free")).toBeNull()
})

test("account reset clears account profile and ignores late profile responses", async () => {
  let reset: (() => void) | undefined
  let finishIdentity!: (value: { id: string; email: string }) => void
  let finishSubscription!: (value: "SUBSCRIPTION_TIER_FREE") => void
  const rpc = dashboardRpc({
    oauthIdentity: () =>
      new Promise((resolve) => {
        finishIdentity = resolve
      }),
    oauthSubscription: () =>
      new Promise((resolve) => {
        finishSubscription = resolve
      }),
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(_update, clear) => {
        reset = clear
        return () => {}
      }}
    />,
  )
  await screen.findByText("1.00 CU")
  act(() => reset?.())
  expect(screen.queryByText("Free")).toBeNull()
  await act(async () => {
    finishIdentity({ id: "old", email: "old@example.com" })
    finishSubscription("SUBSCRIPTION_TIER_FREE")
  })
  expect(screen.queryByText("old@example.com")).toBeNull()
  expect(screen.queryByText("Free")).toBeNull()
})

test("dashboard shows shared metrics and clears the previous account on switch and sign out", async () => {
  type Update = DesktopRPC["webview"]["messages"]["refreshed"]
  let push: ((value: Update) => void) | undefined
  let reset: (() => void) | undefined
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: {
        balance: 0,
        rate: 1.5,
        assignmentsCount: 2,
        updatedAt: "2026-01-01T12:00:00Z",
        rateUpdatedAt: "2026-01-01T12:01:00Z",
        assignmentsUpdatedAt: "2026-01-01T12:02:00Z",
      },
      sessions: { complete: true, sessions: [] },
    }),
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(update, clear) => {
        push = update
        reset = clear
        return () => {}
      }}
    />,
  )
  await screen.findByText("0.00 CU")
  expect(screen.getByText("1.50 CU/h")).toBeTruthy()
  expect(screen.getByText("2")).toBeTruthy()
  expect(screen.getAllByText(/Last updated/)).toHaveLength(4)
  act(() => reset?.())
  expect(screen.queryByText("0.00 CU")).toBeNull()
  act(() => push?.({ balance: { balance: 9 } }))
  expect(screen.getByText("9.00 CU")).toBeTruthy()
  act(() => reset?.())
  expect(screen.queryByText("9.00 CU")).toBeNull()
})

test("Overview shows active session summaries with independent allocation count", async () => {
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: { assignmentsCount: 4, updatedAt: "2026-01-01T12:00:00Z" },
      sessions: {
        complete: true,
        sessions: [
          {
            name: "Notebook",
            endpoint: "session-one",
            hardware: "NVIDIA A100-SXM4-80GB",
          },
        ],
        updatedAt: Date.parse("2026-01-01T12:01:00Z"),
      },
    }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  expect(await screen.findByText("Notebook")).toBeTruthy()
  expect(screen.getByText("A100 80GB")).toBeTruthy()
  expect(screen.getAllByText("Unknown").length).toBeGreaterThan(0)
  expect(screen.getByText("4")).toBeTruthy()
  expect(screen.getByRole("region", { name: "Active sessions" })).toBeTruthy()
})

test("Overview shows an empty state when there are no active sessions", async () => {
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: { assignmentsCount: 0 },
      sessions: { complete: true, sessions: [], updatedAt: Date.parse("2026-01-01T12:00:00Z") },
    }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  expect(await screen.findByText("No active sessions")).toBeTruthy()
})

test("Overview retains sessions and their cached time after validation fails", async () => {
  const cachedAt = Date.parse("2026-01-01T12:00:00Z")
  const rpc = dashboardRpc({
    refreshPanel: vi
      .fn<Requests["refreshPanel"]>()
      .mockResolvedValueOnce({
        balance: { assignmentsCount: 1 },
        sessions: {
          complete: true,
          sessions: [{ name: "Cached", endpoint: "session-one", hardware: "GPU" }],
          updatedAt: cachedAt,
        },
      })
      .mockResolvedValueOnce({
        balance: { assignmentsCount: 1 },
        sessions: { error: "Unable to verify Google identity." },
      }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  expect(await screen.findByText("Cached")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  expect(await screen.findByText(/Unable to verify Google identity\./)).toBeTruthy()
  expect(screen.getByText("Cached")).toBeTruthy()
  expect(screen.getAllByText(/Stale/).length).toBeGreaterThan(0)
  expect(screen.getByTitle(new Date(cachedAt).toLocaleString())).toBeTruthy()
})

test("Overview clears active sessions on account reset", async () => {
  let reset: (() => void) | undefined
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: { assignmentsCount: 1 },
      sessions: {
        complete: true,
        sessions: [{ name: "Old account", endpoint: "session-one", hardware: "GPU" }],
        updatedAt: Date.parse("2026-01-01T12:00:00Z"),
      },
    }),
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(_update, clear) => {
        reset = clear
        return () => {}
      }}
    />,
  )
  expect(await screen.findByText("Old account")).toBeTruthy()
  act(() => reset?.())
  expect(screen.queryByText("Old account")).toBeNull()
  expect(screen.getByText("Sign in to view account metrics.")).toBeTruthy()
})

test("dashboard offers ordered navigation and remembers the sidebar size on reopening", async () => {
  let saved = false
  const rpc = dashboardRpc({
    oauthSignedIn: () => Promise.resolve(false),
    sidebarCollapsed: async () => saved,
    setSidebarCollapsed: async ({ collapsed }) => {
      saved = collapsed
    },
  })
  const subscribe = () => () => {}
  const view = render(<Dashboard rpc={rpc} subscribe={subscribe} />)
  const nav = screen.getByRole("navigation", { name: "Dashboard" })
  expect(
    Array.from(nav.querySelectorAll("button")).map((button) => button.getAttribute("aria-label")),
  ).toEqual(["Overview", "Usage", "Sessions", "Resources", "Alerts"])
  expect(screen.getByRole("button", { name: "Settings" })).toBeTruthy()
  expect(screen.getByLabelText("Sidebar").style.width).toBe("200px")
  fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }))
  expect(screen.getByLabelText("Sidebar").style.width).toBe("60px")
  view.unmount()
  render(<Dashboard rpc={rpc} subscribe={subscribe} />)
  await waitFor(() => expect(screen.getByLabelText("Sidebar").style.width).toBe("60px"))
})

test("switching pages preserves each page state until an account reset, while a new window opens Overview", () => {
  let reset: (() => void) | undefined
  const rpc = dashboardRpc({
    oauthSignedIn: () => Promise.resolve(false),
  })
  const subscribe: Parameters<typeof Dashboard>[0]["subscribe"] = (_update, clear) => {
    reset = clear
    return () => {}
  }
  const content = {
    Sessions: (
      <>
        <label>
          Filter <input />
        </label>
        <label>
          Selection{" "}
          <select defaultValue="first">
            <option value="first">First</option>
            <option value="second">Second</option>
          </select>
        </label>
      </>
    ),
  }
  const view = render(<Dashboard rpc={rpc} subscribe={subscribe} pageContent={content} />)
  openPage("Sessions")
  fireEvent.change(screen.getByLabelText("Filter"), { target: { value: "GPU" } })
  fireEvent.change(screen.getByLabelText("Selection"), { target: { value: "second" } })
  const sessions = screen.getByRole("region", { name: "Sessions page" })
  sessions.scrollTop = 120
  openPage("Usage")
  openPage("Sessions")
  expect((screen.getByLabelText("Filter") as HTMLInputElement).value).toBe("GPU")
  expect((screen.getByLabelText("Selection") as HTMLSelectElement).value).toBe("second")
  expect(sessions.scrollTop).toBe(120)
  act(() => reset?.())
  expect(screen.getByRole("button", { name: "Overview" }).getAttribute("aria-current")).toBe("page")
  openPage("Sessions")
  expect((screen.getByLabelText("Filter") as HTMLInputElement).value).toBe("")
  expect((screen.getByLabelText("Selection") as HTMLSelectElement).value).toBe("first")
  expect(screen.getByRole("region", { name: "Sessions page" }).scrollTop).toBe(0)
  view.unmount()
  render(<Dashboard rpc={rpc} subscribe={subscribe} pageContent={content} />)
  expect(screen.getByRole("button", { name: "Overview" }).getAttribute("aria-current")).toBe("page")
})

test("Overview entries expose stable navigation intents and reach provided destinations", async () => {
  let reset: (() => void) | undefined
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: { balance: 10, rate: 2.5, assignmentsCount: 3 },
      sessions: { complete: true, sessions: [] },
    }),
  })
  const content: Parameters<typeof Dashboard>[0]["pageContent"] = {
    Usage: (intent) => <output data-testid="usage-intent">{intent?.intent ?? "none"}</output>,
    Sessions: (intent) => <output data-testid="sessions-intent">{intent?.intent ?? "none"}</output>,
  }
  render(
    <Dashboard
      rpc={rpc}
      pageContent={content}
      subscribe={(_update, clear) => {
        reset = clear
        return () => {}
      }}
    />,
  )
  await screen.findByText("10.00 CU")

  const clickFromOverview = (navigation: string, page: string, intent: string) => {
    fireEvent.click(document.querySelector(`[data-dashboard-navigation="${navigation}"]`)!)
    const destination = document.querySelector(`[data-dashboard-page="${page}"]`)
    expect(destination?.hasAttribute("hidden")).toBe(false)
    expect(destination?.getAttribute("data-dashboard-intent")).toBe(intent)
    expect(screen.getByTestId(`${page}-intent`).textContent).toBe(intent)
    fireEvent.click(document.querySelector('[data-dashboard-page-link="overview"]')!)
  }

  clickFromOverview("usage:balance", "usage", "balance")
  clickFromOverview("usage:rate", "usage", "rate")
  clickFromOverview("sessions:active", "sessions", "Active")
  const sessionEntries = document.querySelectorAll('[data-dashboard-navigation="sessions:active"]')
  expect(sessionEntries).toHaveLength(2)
  fireEvent.click(sessionEntries[1]!)
  expect(document.querySelector('[data-dashboard-page="sessions"]')?.hasAttribute("hidden")).toBe(
    false,
  )
  fireEvent.click(document.querySelector('[data-dashboard-page-link="overview"]')!)

  fireEvent.click(document.querySelector('[data-dashboard-navigation="sessions:active"]')!)
  act(() => reset?.())
  expect(document.querySelector('[data-dashboard-page="overview"]')?.hasAttribute("hidden")).toBe(
    false,
  )
  expect(
    document
      .querySelector('[data-dashboard-page="sessions"]')
      ?.getAttribute("data-dashboard-intent"),
  ).toBe(null)
})

test("Overview navigation remains safe when target page content is unavailable", async () => {
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: { balance: 10, rate: 2.5, assignmentsCount: 3 },
      sessions: { complete: true, sessions: [] },
    }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByText("10.00 CU")
  fireEvent.click(document.querySelector('[data-dashboard-navigation="usage:rate"]')!)
  const usage = document.querySelector('[data-dashboard-page="usage"]')
  expect(usage?.hasAttribute("hidden")).toBe(false)
  expect(usage?.getAttribute("data-dashboard-intent")).toBe("rate")
})

function sessionsNavigationRpc() {
  return dashboardRpc({
    refreshPanel: async () => ({
      balance: { balance: 1, assignmentsCount: 2 },
      sessions: {
        complete: true,
        sessions: [{ name: "live", endpoint: "runtime-live", hardware: "T4" }],
      },
    }),
    history: async () => ({
      balances: [],
      samples: [],
      sessions: [
        {
          endpoint: "runtime-old",
          name: "old",
          hardware: "CPU",
          created_at: null,
          created_at_source: null,
          first_observed_at: "2026-01-01T00:00:00.000Z",
          last_observed_at: "2026-01-01T01:00:00.000Z",
          active: 0,
          ended_at: "2026-01-01T01:00:00.000Z",
          status: "Ended",
        },
      ],
    }),
  })
}

test("Sessions page defaults to Active and switches to persisted History", async () => {
  render(<Dashboard rpc={sessionsNavigationRpc()} subscribe={() => () => {}} />)
  await screen.findByText("1.00 CU")
  openPage("Sessions")
  expect(screen.getByRole("tab", { name: "Active" }).getAttribute("aria-selected")).toBe("true")
  expect(screen.getByText("live")).toBeTruthy()
  fireEvent.click(screen.getByRole("tab", { name: "History" }))
  expect(screen.getByRole("tab", { name: "History" }).getAttribute("aria-selected")).toBe("true")
  expect(await screen.findByText("old")).toBeTruthy()
  expect(screen.getByText("Ended")).toBeTruthy()
})

test.each([/^Active\s*2$/, /View all/])(
  "Overview %s opens Active at the top after browsing filtered History",
  async (entry) => {
    render(<Dashboard rpc={sessionsNavigationRpc()} subscribe={() => () => {}} />)
    await screen.findByText("1.00 CU")
    openPage("Sessions")
    fireEvent.click(screen.getByRole("tab", { name: "History" }))
    const page = screen.getByRole("region", { name: "Sessions page" })
    const search = await within(page).findByRole("searchbox", { name: "Search sessions" })
    fireEvent.change(search, { target: { value: "old run" } })
    page.scrollTop = 130
    openPage("Overview")
    fireEvent.click(screen.getByRole("button", { name: entry }))
    const active = screen.getByRole("tab", { name: "Active" })
    expect(active.getAttribute("aria-selected")).toBe("true")
    expect(within(page).getByText("live")).toBeTruthy()
    expect(page.scrollTop).toBe(0)
    expect(document.activeElement).toBe(active)
  },
)

test("session history failure uses the stable translated error boundary", async () => {
  const rpc = dashboardRpc({
    deviceSettings: async () => ({ ...DEFAULT_DEVICE_SETTINGS, language: "zh-CN" }),
    history: async () => ({ balances: [], samples: [], sessions: [], errorCode: "historyFailed" }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByRole("button", { name: "会话" })
  await screen.findByText("1.00 CU")
  openPage("会话")
  fireEvent.click(screen.getByRole("tab", { name: "历史" }))
  expect(await screen.findByText("无法加载历史记录。"))
  expect(screen.queryByText("Unable to load session history.")).toBeNull()
})

test("toolbar refresh keeps existing content visible while requesting a manual refresh", async () => {
  let finish: ((value: RefreshResponse) => void) | undefined
  const rpc = dashboardRpc({
    refreshPanel: vi
      .fn<Requests["refreshPanel"]>()
      .mockResolvedValueOnce({
        balance: { balance: 5, updatedAt: "2026-01-01T12:00:00Z" },
        sessions: { complete: true, sessions: [] },
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      ),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByText("5.00 CU")
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  expect(screen.getByText("5.00 CU")).toBeTruthy()
  expect(screen.getByRole("status")).toBeTruthy()
  expect(rpc.request.refreshPanel).toHaveBeenLastCalledWith({ manual: true })
  await act(async () =>
    finish?.({
      balance: { balance: 7, updatedAt: "2026-01-01T12:01:00Z" },
      sessions: { complete: true, sessions: [] },
    }),
  )
  expect(screen.getByText("7.00 CU")).toBeTruthy()
})

test("first load shows a skeleton until the first response", async () => {
  let finish: ((value: RefreshResponse) => void) | undefined
  const rpc = dashboardRpc({
    refreshPanel: () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  expect(screen.getByRole("status", { name: "Loading dashboard" })).toBeTruthy()
  await waitFor(() => expect(finish).toBeDefined())
  await act(async () =>
    finish?.({ balance: { balance: 4 }, sessions: { complete: true, sessions: [] } }),
  )
  expect(screen.queryByRole("status", { name: "Loading dashboard" })).toBeNull()
  expect(screen.getByText("4.00 CU")).toBeTruthy()
})

test("first sign-in can be cancelled and a late browser result cannot restore the account", async () => {
  const first = Promise.withResolvers<SwitchResponse>()
  const signIn = vi
    .fn<Requests["signIn"]>()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue({})
  const cancelSignIn = vi.fn<Requests["cancelSignIn"]>().mockResolvedValue(undefined)
  const refreshPanel = vi.fn<Requests["refreshPanel"]>().mockResolvedValue({
    balance: { balance: 8 },
    sessions: { sessions: [] },
  })
  const rpc = dashboardRpc({ oauthSignedIn: async () => false, signIn, cancelSignIn, refreshPanel })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }))
  expect(screen.getByRole("status").textContent).toMatch(/Complete authorization/)
  openPage("Settings")
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  await screen.findByRole("button", { name: "Sign in" })
  expect(cancelSignIn).toHaveBeenCalledOnce()
  await act(async () => first.resolve({}))
  expect(refreshPanel).not.toHaveBeenCalled()
  openPage("Overview")
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
  expect(await screen.findByText("8.00 CU")).toBeTruthy()
})

test("Keychain denial keeps sign-in and an explicit retry available without starting Google sign-in", async () => {
  const signIn = vi.fn<Requests["signIn"]>()
  const refreshPanel = vi.fn<Requests["refreshPanel"]>().mockResolvedValue({
    balance: { balance: 5 },
    sessions: { sessions: [] },
  })
  const rpc = dashboardRpc({
    oauthSignedIn: async () => {
      throw new Error("Keychain denied")
    },
    signIn,
    refreshPanel,
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByText(/Unable to access Keychain/)
  expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy()
  expect(refreshPanel).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  await screen.findByText("5.00 CU")
  expect(refreshPanel).toHaveBeenCalledWith({ manual: true })
  expect(signIn).not.toHaveBeenCalled()
  expect(screen.queryByText(/Unable to access Keychain/)).toBeNull()
  expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull()
})

test("expired session authorization clears old data and blocks delayed updates while login is cancelled", async () => {
  let push!: (value: DesktopRPC["webview"]["messages"]["refreshed"]) => void
  const rpc = dashboardRpc({
    signIn: () => new Promise(() => {}),
    cancelSignIn: async () => {},
    refreshPanel: async () => ({
      balance: { balance: 17 },
      sessions: { sessions: [{ name: "Old notebook", endpoint: "one", hardware: "GPU" }] },
    }),
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(update) => {
        push = update
        return () => {}
      }}
    />,
  )
  await screen.findByText("Old notebook")
  act(() => push({ sessions: { error: "changed", errorCode: "permissionDenied" } }))
  expect(screen.queryByText("Old notebook")).toBeNull()
  expect(screen.queryByText("17.00 CU")).toBeNull()
  expect(screen.getByText(/Colab and email permissions/)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Sign in again" }))
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  await screen.findByRole("button", { name: "Sign in again" })
  act(() => push({ balance: { balance: 17 } }))
  expect(screen.queryByText("17.00 CU")).toBeNull()
  expect(screen.getByRole("button", { name: "Sign in again" })).toBeTruthy()
})

test("expired authorization offers sign in and recovers after login", async () => {
  const refreshPanel = vi
    .fn<Requests["refreshPanel"]>()
    .mockResolvedValueOnce({
      balance: { error: "Sign in required. Please sign in again." },
      sessions: { error: "Sign in required. Please sign in again." },
    })
    .mockResolvedValueOnce({ balance: { balance: 8 }, sessions: { complete: true, sessions: [] } })
  const signIn = vi.fn<Requests["signIn"]>().mockResolvedValue({})
  const rpc = dashboardRpc({
    refreshPanel,
    signIn,
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  fireEvent.click(await screen.findByRole("button", { name: "Sign in again" }))
  expect(await screen.findByText("8.00 CU")).toBeTruthy()
  expect(signIn).toHaveBeenCalled()
  expect(refreshPanel).toHaveBeenNthCalledWith(2, { manual: false })
})

test("history pages offer a date filter and explain when history is empty", async () => {
  const history = vi
    .fn<Requests["history"]>()
    .mockResolvedValue({ balances: [], samples: [], sessions: [] })
  const rpc = dashboardRpc({ history })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Usage")
  expect(screen.getByLabelText("Date range")).toBeTruthy()
  expect(await screen.findByText("No history for this date range yet.")).toBeTruthy()
  fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "all" } })
  await waitFor(() => expect(history).toHaveBeenLastCalledWith(undefined))
  openPage("Settings")
  expect(screen.queryByRole("combobox", { name: "Date range" })).toBeNull()
})

test("Usage shows daily, weekly, and monthly balance net changes from actual first and last samples", async () => {
  const history = vi.fn<Requests["history"]>().mockResolvedValue({
    balances: [],
    samples: [
      {
        collected_at: "2026-01-31T23:00:00.000Z",
        balance: 10,
        rate: null,
        balance_valid: 1,
        rate_valid: 0,
        balance_error: null,
        rate_error: null,
      },
      {
        collected_at: "2026-02-01T01:00:00.000Z",
        balance: 8,
        rate: null,
        balance_valid: 1,
        rate_valid: 0,
        balance_error: null,
        rate_error: null,
      },
      {
        collected_at: "2026-02-01T02:00:00.000Z",
        balance: 12,
        rate: null,
        balance_valid: 1,
        rate_valid: 0,
        balance_error: null,
        rate_error: null,
      },
      {
        collected_at: "2026-02-07T02:00:00.000Z",
        balance: 13,
        rate: null,
        balance_valid: 1,
        rate_valid: 0,
        balance_error: null,
        rate_error: null,
      },
      {
        collected_at: "2026-02-08T02:00:00.000Z",
        balance: 14,
        rate: null,
        balance_valid: 1,
        rate_valid: 0,
        balance_error: null,
        rate_error: null,
      },
      {
        collected_at: "2026-02-28T03:00:00.000Z",
        balance: 13,
        rate: null,
        balance_valid: 1,
        rate_valid: 0,
        balance_error: null,
        rate_error: null,
      },
      {
        collected_at: "2026-03-01T03:00:00.000Z",
        balance: 16,
        rate: null,
        balance_valid: 1,
        rate_valid: 0,
        balance_error: null,
        rate_error: null,
      },
    ],
    sessions: [],
  })
  const rpc = dashboardRpc({ history })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)

  openPage("Usage")
  expect(await screen.findByText("Balance net change")).toBeTruthy()
  expect(screen.getByRole("heading", { name: "Daily" })).toBeTruthy()
  expect(screen.getByRole("heading", { name: "Weekly" })).toBeTruthy()
  expect(screen.getByRole("heading", { name: "Monthly" })).toBeTruthy()
  expect(screen.getByText("+4.00 CU")).toBeTruthy()
  expect(screen.getByText("+1.00 CU")).toBeTruthy()
  expect(screen.getByText("+5.00 CU")).toBeTruthy()
  expect(screen.getByText("+2.00 CU")).toBeTruthy()
  expect(screen.getAllByText(/Actual coverage:/).length).toBeGreaterThanOrEqual(3)
  expect(
    screen.getAllByText(/positive change may include grants or purchases/).length,
  ).toBeGreaterThan(0)
  expect(screen.getAllByText(/Actual coverage:/)[0]!.textContent).toContain(
    new Date("2026-01-31T23:00:00.000Z").toLocaleString("en", { timeZone: "UTC" }),
  )
  expect(screen.queryByText(/actual consumption/i)).toBeNull()
})

test("Usage does not calculate a change from one sample time or repeated sample times", async () => {
  const history = vi.fn<Requests["history"]>().mockResolvedValue({
    balances: [],
    samples: [
      {
        collected_at: "2026-02-01T01:00:00.000Z",
        balance: 8,
        rate: null,
        balance_valid: 1,
        rate_valid: 0,
        balance_error: null,
        rate_error: null,
      },
      {
        collected_at: "2026-02-01T01:00:00.000Z",
        balance: 12,
        rate: null,
        balance_valid: 1,
        rate_valid: 0,
        balance_error: null,
        rate_error: null,
      },
    ],
    sessions: [],
  })
  const rpc = dashboardRpc({ history })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)

  openPage("Usage")
  expect(await screen.findByText("Balance net change")).toBeTruthy()
  expect(screen.getAllByText("Not calculated: fewer than two distinct sample times.")).toHaveLength(
    3,
  )
  expect(screen.queryByText("+4.00 CU")).toBeNull()
})

test("Usage renders independent balance and rate charts with zero values and disconnected gaps", async () => {
  const history = vi.fn<Requests["history"]>().mockResolvedValue({
    balances: [],
    samples: [
      {
        collected_at: "2026-01-01T00:00:00.000Z",
        balance: 0,
        rate: 1,
        balance_valid: 1,
        rate_valid: 1,
        balance_error: null,
        rate_error: null,
      },
      {
        collected_at: "2026-01-01T00:01:00.000Z",
        balance: null,
        rate: 2,
        balance_valid: 0,
        rate_valid: 1,
        balance_error: "Balance unavailable.",
        rate_error: null,
      },
      {
        collected_at: "2026-01-01T00:05:00.000Z",
        balance: 4.25,
        rate: null,
        balance_valid: 1,
        rate_valid: 0,
        balance_error: null,
        rate_error: "CU rate unavailable.",
      },
    ],
    sessions: [],
  })
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: { balance: 0 },
      sessions: { complete: true, sessions: [] },
    }),
    history,
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Usage")

  const balanceChart = await screen.findByRole("img", { name: "Balance history" })
  const rateChart = screen.getByRole("img", { name: "CU rate history" })
  expect(balanceChart.querySelectorAll("path")).toHaveLength(2)
  expect(rateChart.querySelectorAll("path")).toHaveLength(1)
  expect(
    Array.from(balanceChart.querySelectorAll("title")).some((title) =>
      title.textContent?.includes("0.00 CU"),
    ),
  ).toBe(true)
  expect(
    Array.from(rateChart.querySelectorAll("title")).some((title) =>
      title.textContent?.includes("2.00 CU/h"),
    ),
  ).toBe(true)
  expect(screen.getAllByText("Collection gap").length).toBeGreaterThan(0)
  expect(history).toHaveBeenCalledWith({ start: expect.any(String) })
})

test("Usage distinguishes missing rate from balance history and query failure", async () => {
  const history = vi.fn<Requests["history"]>().mockResolvedValue({
    balances: [],
    samples: [
      {
        collected_at: "2026-01-01T00:00:00.000Z",
        balance: 0,
        rate: null,
        balance_valid: 1,
        rate_valid: 0,
        balance_error: null,
        rate_error: "CU rate unavailable.",
      },
    ],
    sessions: [],
  })
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: { balance: 0 },
      sessions: { complete: true, sessions: [] },
    }),
    history,
  })
  const view = render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Usage")
  expect(await screen.findByRole("img", { name: "Balance history" })).toBeTruthy()
  expect(screen.getByText("No CU rate was recorded in this range.")).toBeTruthy()
  expect(screen.queryByText("No CU rate history yet.")).toBeNull()

  history.mockRejectedValueOnce(new Error("offline"))
  openPage("Overview")
  openPage("Usage")
  expect(await screen.findByText("Unable to load history.")).toBeTruthy()
  expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy()
  view.unmount()
})

function usageNavigationRpc() {
  const history = vi.fn<Requests["history"]>().mockResolvedValue({
    balances: [],
    samples: [
      {
        collected_at: "2026-01-01T00:00:00.000Z",
        balance: 1,
        rate: 2,
        balance_valid: 1,
        rate_valid: 1,
        balance_error: null,
        rate_error: null,
      },
    ],
    sessions: [],
  })
  return dashboardRpc({
    refreshPanel: async () => ({
      balance: { balance: 1, rate: 2 },
      sessions: { complete: true, sessions: [] },
    }),
    history,
  })
}

async function followUsageShortcut(metric: string) {
  openPage("Overview")
  fireEvent.click(document.querySelector(`button[data-dashboard-navigation="usage:${metric}"]`)!)
  await waitFor(() =>
    expect(document.activeElement?.getAttribute("data-dashboard-chart")).toBe(metric),
  )
}

test("Overview metric navigation lands on its matching Usage chart", async () => {
  const rpc = usageNavigationRpc()
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByText("1.00 CU")
  fireEvent.click(document.querySelector('[data-dashboard-navigation="usage:rate"]')!)
  expect(await screen.findByRole("img", { name: "CU rate history" })).toBeTruthy()
  expect(document.querySelector('[data-dashboard-chart="rate"]')).toBe(document.activeElement)
})

test.each([
  ["balance", ""],
  ["rate", "2026-01-01"],
])("Overview opens the %s chart despite an unusable custom range", async (metric, end) => {
  render(<Dashboard rpc={usageNavigationRpc()} subscribe={() => () => {}} />)
  await screen.findByText("1.00 CU")
  openPage("Usage")
  fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "custom" } })
  fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-01-02" } })
  if (end) fireEvent.change(screen.getByLabelText("End date"), { target: { value: end } })
  await followUsageShortcut(metric)
  expect((screen.getByLabelText("Date range") as HTMLSelectElement).value).toBe("7")
})

test.each(["balance", "rate"])(
  "Overview reaches %s when a previous Usage query was empty or failed",
  async (metric) => {
    const rpc = usageNavigationRpc()
    render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
    await screen.findByText("1.00 CU")
    const history = vi.mocked(rpc.request.history)
    history.mockResolvedValueOnce({ balances: [], samples: [], sessions: [] })
    openPage("Usage")
    await screen.findByText("No history for this date range yet.")
    await followUsageShortcut(metric)
    history.mockRejectedValueOnce(new Error("offline"))
    fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "30" } })
    await screen.findByText("Unable to load history.")
    await followUsageShortcut(metric)
  },
)

test("Overview keeps a valid Usage filter and focuses the chart only once per visit", async () => {
  let push: ((value: DesktopRPC["webview"]["messages"]["refreshed"]) => void) | undefined
  render(
    <Dashboard
      rpc={usageNavigationRpc()}
      subscribe={(update) => {
        push = update
        return () => {}
      }}
    />,
  )
  await screen.findByText("1.00 CU")
  openPage("Usage")
  const range = screen.getByLabelText("Date range") as HTMLSelectElement
  fireEvent.change(range, { target: { value: "30" } })
  await screen.findByRole("img", { name: "CU rate history" })
  for (const metric of ["rate", "balance", "balance"]) {
    await followUsageShortcut(metric)
    expect(range.value).toBe("30")
    range.focus()
    act(() => {
      push?.({ refreshing: true })
      push?.({ refreshing: false })
    })
    await screen.findByRole("img", { name: "CU rate history" })
    expect(document.activeElement).toBe(range)
  }
})

test("a delayed Usage response leaves focus on the date controls when the user starts editing", async () => {
  const rpc = usageNavigationRpc()
  const pending = Promise.withResolvers<void>()
  const history = rpc.request.history
  rpc.request.history = async (range) => {
    await pending.promise
    return history(range)
  }
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByText("1.00 CU")
  fireEvent.click(document.querySelector('[data-dashboard-navigation="usage:balance"]')!)
  const range = screen.getByLabelText("Date range")
  range.focus()
  pending.resolve()
  await screen.findByRole("img", { name: "Balance history" })
  expect(document.activeElement).toBe(range)
})

test("Overview shows a seven-day balance trend with zero values and disconnected collection gaps", async () => {
  const history = vi.fn<Requests["history"]>().mockResolvedValue({
    balances: [],
    samples: [
      {
        collected_at: "2026-01-01T00:00:00.000Z",
        balance: 0,
        rate: 1,
        balance_valid: 1,
        rate_valid: 1,
        balance_error: null,
        rate_error: null,
      },
      {
        collected_at: "2026-01-01T00:01:00.000Z",
        balance: null,
        rate: null,
        balance_valid: 0,
        rate_valid: 0,
        balance_error: "Balance unavailable.",
        rate_error: "CU rate unavailable.",
      },
      {
        collected_at: "2026-01-01T00:02:00.000Z",
        balance: 4.25,
        rate: 1,
        balance_valid: 1,
        rate_valid: 1,
        balance_error: null,
        rate_error: null,
      },
    ],
    sessions: [],
  })
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: {
        balance: 0,
        rate: 0,
        assignmentsCount: 0,
        updatedAt: "2026-01-01T00:02:00.000Z",
        rateUpdatedAt: "2026-01-01T00:02:00.000Z",
        assignmentsUpdatedAt: "2026-01-01T00:02:00.000Z",
      },
      sessions: { complete: true, sessions: [] },
    }),
    history,
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  expect(await screen.findByText("0.00 CU")).toBeTruthy()
  expect(screen.getByText("CU rate")).toBeTruthy()
  expect(screen.getByText("0.00 CU/h")).toBeTruthy()
  expect(await screen.findByText("Balance trend")).toBeTruthy()
  const titles = Array.from(screen.getByRole("img").querySelectorAll("title")).map(
    (title) => title.textContent,
  )
  expect(titles.some((title) => title?.includes("0.00 CU"))).toBe(true)
  expect(titles.some((title) => title?.includes("4.25 CU"))).toBe(true)
  expect(screen.getByText("Collection gap")).toBeTruthy()
  expect(screen.getByRole("img", { name: "Balance trend" })).toBeTruthy()
  expect(history).toHaveBeenCalledWith({ start: expect.any(String) })
})

test("Overview distinguishes zero values from missing source metrics and keeps each update time", async () => {
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: {
        balance: 0,
        assignmentsCount: 0,
        updatedAt: "2026-01-01T12:00:00Z",
        rateError: "Rate source offline",
        assignmentsError: "Assignment source offline",
        rateErrorCode: "rateUnavailable" as const,
        assignmentsErrorCode: "assignmentsUnavailable" as const,
        assignmentsUpdatedAt: "2026-01-01T12:00:02Z",
      },
      sessions: { complete: true, sessions: [] },
    }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  expect(await screen.findByText("0.00 CU")).toBeTruthy()
  expect(screen.getByText("0")).toBeTruthy()
  expect(screen.getByText(/CU rate unavailable/)).toBeTruthy()
  expect(screen.getByText(/Assignment count unavailable/)).toBeTruthy()
  expect(screen.getAllByText("—")).toHaveLength(1)
  expect(screen.getByTitle(new Date("2026-01-01T12:00:00Z").toLocaleString())).toBeTruthy()
  expect(screen.getByTitle(new Date("2026-01-01T12:00:02Z").toLocaleString())).toBeTruthy()
})

test("menu bar and Overview consume the same RPC snapshot", async () => {
  const snapshot = {
    balance: {
      balance: 0,
      rate: 0,
      assignmentsCount: 0,
      updatedAt: "2026-01-01T12:00:00Z",
      rateUpdatedAt: "2026-01-01T12:00:00Z",
      assignmentsUpdatedAt: "2026-01-01T12:00:00Z",
    },
    sessions: { complete: true, sessions: [] },
  }
  const refreshPanel = vi.fn<Requests["refreshPanel"]>().mockResolvedValue(snapshot)
  const rpc = dashboardRpc({
    oauthIdentity: async () => ({ id: "user", email: "user@example.com" }),
    refreshPanel,
  })
  const panel = renderHook(() => usePanelState(rpc, () => {}))
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByText("0.00 CU")
  await waitFor(() => expect(panel.result.current.balance).toBe(snapshot.balance))
  expect(screen.getByText("0.00 CU/h")).toBeTruthy()
  expect(screen.getByText("0")).toBeTruthy()
  expect(refreshPanel).toHaveBeenCalled()
})

test("Overview explains when no balance history exists and when every sample is missing", async () => {
  const history = vi
    .fn<Requests["history"]>()
    .mockResolvedValueOnce({ balances: [], samples: [], sessions: [] })
    .mockResolvedValueOnce({
      balances: [],
      samples: [
        {
          collected_at: "2026-01-01T00:00:00.000Z",
          balance: null,
          rate: null,
          balance_valid: 0,
          rate_valid: 0,
          balance_error: "offline",
          rate_error: "offline",
        },
      ],
      sessions: [],
    })
  const rpc = dashboardRpc({ history })
  const view = render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  expect(await screen.findByText("No balance history yet.")).toBeTruthy()
  view.unmount()
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  expect(await screen.findByText("No valid balance samples. Collection gap.")).toBeTruthy()
})

test("partial failures retain cached values and offer retry in the affected metric", async () => {
  let push: ((value: DesktopRPC["webview"]["messages"]["refreshed"]) => void) | undefined
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: {
        balance: 6,
        rate: 2,
        updatedAt: "2026-01-01T12:00:00Z",
        rateUpdatedAt: "2026-01-01T12:00:00Z",
      },
      sessions: { complete: true, sessions: [] },
    }),
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(update) => {
        push = update
        return () => {}
      }}
    />,
  )
  await screen.findByText("6.00 CU")
  act(() =>
    push?.({
      balance: {
        balance: 6,
        rate: 2,
        updatedAt: "2026-01-01T12:00:00Z",
        rateUpdatedAt: "2026-01-01T12:00:00Z",
        rateError: "Rate unavailable.",
      },
    }),
  )
  expect(screen.getByText("2.00 CU/h")).toBeTruthy()
  expect(screen.getByText(/Rate unavailable\./)).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Retry CU rate" }))
  await waitFor(() => expect(screen.queryByText(/Rate unavailable\./)).toBeNull())
})

test("offline refresh preserves the last successful values and their time", async () => {
  const rpc = dashboardRpc({
    refreshPanel: vi
      .fn<Requests["refreshPanel"]>()
      .mockResolvedValueOnce({
        balance: { balance: 6, updatedAt: "2026-01-01T12:00:00Z" },
        sessions: { complete: true, sessions: [] },
      })
      .mockResolvedValueOnce({
        balance: { error: "Unable to verify Google identity." },
        sessions: { error: "Unable to verify Google identity." },
      }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByText("6.00 CU")
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  await screen.findByText("Unable to verify Google identity.")
  expect(screen.getByText("6.00 CU")).toBeTruthy()
  expect(screen.getAllByText(/Stale/).length).toBeGreaterThan(0)
  expect(screen.getByText(/Last updated/)).toBeTruthy()
})

test("custom history range sends the selected dates to history RPC", async () => {
  const history = vi
    .fn<Requests["history"]>()
    .mockResolvedValue({ balances: [], samples: [], sessions: [] })
  const rpc = dashboardRpc({ history })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Usage")
  fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "custom" } })
  fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-01-01" } })
  fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-01-03" } })
  await waitFor(() =>
    expect(history).toHaveBeenLastCalledWith({
      start: expect.any(String),
      end: expect.any(String),
    }),
  )
})

test("account reset discards a pending manual refresh", async () => {
  let reset: (() => void) | undefined
  let finish: ((value: RefreshResponse) => void) | undefined
  const rpc = dashboardRpc({
    refreshPanel: vi
      .fn<Requests["refreshPanel"]>()
      .mockResolvedValueOnce({
        balance: { balance: 1 },
        sessions: { complete: true, sessions: [] },
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      ),
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(_update, clear) => {
        reset = clear
        return () => {}
      }}
    />,
  )
  await screen.findByText("1.00 CU")
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  act(() => reset?.())
  await act(async () =>
    finish?.({ balance: { balance: 9 }, sessions: { complete: true, sessions: [] } }),
  )
  expect(screen.queryByText("9.00 CU")).toBeNull()
  expect(screen.getByRole("button", { name: "Refresh" }).hasAttribute("disabled")).toBe(false)
})

test("authorization recovery remains available on other pages", async () => {
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: { error: "Sign in required. Please sign in again." },
      sessions: { error: "Sign in required. Please sign in again." },
    }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByRole("button", { name: "Sign in again" })
  openPage("Settings")
  expect(screen.getByRole("button", { name: "Sign in again" })).toBeTruthy()
})

test("a signed-out refresh clears cached account data", async () => {
  const rpc = dashboardRpc({
    refreshPanel: vi
      .fn<Requests["refreshPanel"]>()
      .mockResolvedValueOnce({
        balance: { balance: 6 },
        sessions: { complete: true, sessions: [] },
      })
      .mockResolvedValueOnce({
        balance: { error: "Signed out." },
        sessions: { error: "Signed out." },
      }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByText("6.00 CU")
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  await screen.findByText("Sign in to view account metrics.")
  expect(screen.queryByText("6.00 CU")).toBeNull()
})

test("background refresh shows progress while preserving content until completion", async () => {
  let push: ((value: DesktopRPC["webview"]["messages"]["refreshed"]) => void) | undefined
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: { balance: 6 },
      sessions: { complete: true, sessions: [] },
    }),
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(update) => {
        push = update
        return () => {}
      }}
    />,
  )
  await screen.findByText("6.00 CU")
  act(() => push?.({ refreshing: true }))
  expect(screen.getByRole("status").textContent).toBe("Refreshing…")
  expect(screen.getByText("6.00 CU")).toBeTruthy()
  act(() => push?.({ refreshing: false, balance: { balance: 7 } }))
  expect(screen.queryByRole("status")).toBeNull()
  expect(screen.getByText("7.00 CU")).toBeTruthy()
})

test("language preference switches navigation and status between Chinese, English, and system", async () => {
  const rpc = dashboardRpc({ oauthSignedIn: async () => false })
  const view = render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  fireEvent.change(screen.getByLabelText("Language"), { target: { value: "zh-CN" } })
  expect(screen.getByRole("button", { name: "总览" })).toBeTruthy()
  expect(screen.getAllByText("尚未更新")[0]).toBeTruthy()
  fireEvent.change(screen.getByLabelText("语言"), { target: { value: "en" } })
  expect(screen.getByRole("button", { name: "Overview" })).toBeTruthy()
  fireEvent.change(screen.getByLabelText("Language"), { target: { value: "system" } })
  view.unmount()
})

test("Settings exposes device sections, updates refresh interval, and shows About metadata", async () => {
  const refreshInterval = vi.fn<Requests["refreshInterval"]>().mockResolvedValue(60_000)
  const setRefreshInterval = vi.fn<Requests["setRefreshInterval"]>().mockResolvedValue(300_000)
  const quitApp = vi.fn<Requests["quitApp"]>().mockResolvedValue(undefined)
  const rpc = dashboardRpc({
    quitApp,
    refreshInterval,
    setRefreshInterval,
    appInfo: async () => ({
      version: "0.0.1-test",
      projectUrl: "https://github.com/CodTin/co-tray",
    }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)

  openPage("Settings")
  expect(
    Array.from(document.querySelectorAll("[data-dashboard-settings-section]")).map((section) =>
      section.getAttribute("data-dashboard-settings-section"),
    ),
  ).toEqual(["general", "account", "appearance", "notifications", "data", "about"])
  expect(refreshInterval).toHaveBeenCalledOnce()
  expect(await screen.findByText("0.0.1-test")).toBeTruthy()
  expect(screen.getByRole("link", { name: "https://github.com/CodTin/co-tray" })).toBeTruthy()

  fireEvent.change(screen.getByRole("combobox", { name: "Refresh frequency" }), {
    target: { value: "300000" },
  })
  await waitFor(() => expect(setRefreshInterval).toHaveBeenCalledWith({ milliseconds: 300_000 }))
  expect(
    (screen.getByRole("combobox", { name: "Refresh frequency" }) as HTMLSelectElement).value,
  ).toBe("300000")
  const about = screen.getByRole("region", { name: "About" })
  fireEvent.click(within(about).getByRole("button", { name: "Quit CoTray" }))
  expect(quitApp).toHaveBeenCalledOnce()
})

test("device settings render and synchronize language and theme immediately", async () => {
  const settings: DeviceSettings = {
    ...DEFAULT_DEVICE_SETTINGS,
    refreshInterval: 60_000,
    language: "zh-CN",
    theme: "dark",
    trayDisplayMode: "icon+rate",
  }
  const setDeviceSettings = vi.fn<Requests["setDeviceSettings"]>().mockResolvedValue(settings)
  let pushSettings: ((value: typeof settings) => void) | undefined
  const rpc = dashboardRpc({
    deviceSettings: async () => settings,
    setDeviceSettings,
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(_update, _reset, updateSettings) => {
        pushSettings = updateSettings
        return () => {}
      }}
    />,
  )
  await screen.findByText("1.00 CU")
  await waitFor(() => expect(document.documentElement.dataset.theme).toBe("dark"))
  openPage("设置")
  expect((screen.getByRole("combobox", { name: "主题" }) as HTMLSelectElement).value).toBe("dark")
  expect((screen.getByRole("combobox", { name: "菜单栏显示" }) as HTMLSelectElement).value).toBe(
    "icon+rate",
  )
  fireEvent.change(screen.getByRole("combobox", { name: "主题" }), {
    target: { value: "light" },
  })
  await waitFor(() => expect(setDeviceSettings).toHaveBeenCalledWith({ theme: "light" }))
  act(() =>
    pushSettings?.({
      ...settings,
      language: "en",
      theme: "light",
      trayDisplayMode: "balance-only",
    }),
  )
  expect(document.documentElement.dataset.theme).toBe("light")
  expect(screen.getByRole("button", { name: "Overview" })).toBeTruthy()
  expect(
    (screen.getByRole("combobox", { name: "Menu bar display" }) as HTMLSelectElement).value,
  ).toBe("balance-only")
})

test("Settings reflects and changes the actual launch-at-login state", async () => {
  const launchAtLogin = vi
    .fn<Requests["launchAtLogin"]>()
    .mockResolvedValue({ enabled: false, supported: true })
  const setLaunchAtLogin = vi
    .fn<Requests["setLaunchAtLogin"]>()
    .mockResolvedValue({ enabled: true, supported: true })
  const rpc = dashboardRpc({ launchAtLogin, setLaunchAtLogin })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)

  openPage("Settings")
  const control = await screen.findByRole("checkbox", { name: "Launch at login" })
  expect((control as HTMLInputElement).checked).toBe(false)
  expect(launchAtLogin).toHaveBeenCalledOnce()
  fireEvent.click(control)
  await waitFor(() => expect(setLaunchAtLogin).toHaveBeenCalledWith({ enabled: true }))
  expect((control as HTMLInputElement).checked).toBe(true)
})

test("Settings rolls back launch-at-login control when macOS refuses the change", async () => {
  const launchAtLogin = vi
    .fn<Requests["launchAtLogin"]>()
    .mockResolvedValueOnce({ enabled: true, supported: true })
    .mockResolvedValueOnce({ enabled: true, supported: true })
  const setLaunchAtLogin = vi
    .fn<Requests["setLaunchAtLogin"]>()
    .mockRejectedValue(new Error("Operation not permitted"))
  const rpc = dashboardRpc({ launchAtLogin, setLaunchAtLogin })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)

  openPage("Settings")
  const control = await screen.findByRole("checkbox", { name: "Launch at login" })
  expect((control as HTMLInputElement).checked).toBe(true)
  fireEvent.click(control)
  await waitFor(() => expect(setLaunchAtLogin).toHaveBeenCalledWith({ enabled: false }))
  expect((await screen.findByRole("alert")).textContent).toContain("Unable to save settings.")
  expect((control as HTMLInputElement).checked).toBe(true)
})

test("keyboard shortcuts work only in the focused dashboard", async () => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true)
  const refreshPanel = vi
    .fn<Requests["refreshPanel"]>()
    .mockResolvedValue({ balance: {}, sessions: { complete: true, sessions: [] } })
  const closeDashboard = vi.fn<Requests["closeDashboard"]>().mockResolvedValue(undefined)
  const quitApp = vi.fn<Requests["quitApp"]>().mockResolvedValue(undefined)
  const rpc = dashboardRpc({
    oauthSignedIn: async () => false,
    refreshPanel,
    closeDashboard,
    quitApp,
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={() => () => {}}
      pageContent={{ Sessions: <input aria-label="Search sessions" data-dashboard-search /> }}
    />,
  )
  fireEvent.keyDown(window, { key: "3", metaKey: true })
  expect(screen.getByRole("button", { name: "Sessions" }).getAttribute("aria-current")).toBe("page")
  fireEvent.keyDown(window, { key: "f", metaKey: true })
  expect(document.activeElement).toBe(screen.getByLabelText("Search sessions"))
  fireEvent.keyDown(window, { key: ",", metaKey: true })
  expect(screen.getByRole("button", { name: "Settings" }).getAttribute("aria-current")).toBe("page")
  fireEvent.keyDown(window, { key: "r", metaKey: true })
  await waitFor(() => expect(refreshPanel).toHaveBeenCalledWith({ manual: true }))
  fireEvent.keyDown(window, { key: "w", metaKey: true })
  fireEvent.keyDown(window, { key: "q", metaKey: true })
  expect(closeDashboard).toHaveBeenCalledOnce()
  expect(quitApp).toHaveBeenCalledOnce()
  focus.mockReturnValue(false)
  fireEvent.keyDown(window, { key: "1", metaKey: true })
  expect(screen.getByRole("button", { name: "Settings" }).getAttribute("aria-current")).toBe("page")
  focus.mockRestore()
})

test("system language and saved preference survive reopening", async () => {
  const language = vi.spyOn(navigator, "language", "get").mockReturnValue("zh-CN")
  let settings: DeviceSettings = { ...DEFAULT_DEVICE_SETTINGS }
  const rpc = dashboardRpc({
    oauthSignedIn: async () => false,
    deviceSettings: async () => settings,
    setDeviceSettings: async (patch) => {
      settings = { ...settings, ...patch }
      return settings
    },
  })
  const subscribe = () => () => {}
  const view = render(<Dashboard rpc={rpc} subscribe={subscribe} />)
  expect(screen.getByRole("button", { name: "总览" })).toBeTruthy()
  openPage("设置")
  fireEvent.change(screen.getByLabelText("语言"), { target: { value: "en" } })
  view.unmount()
  render(<Dashboard rpc={rpc} subscribe={subscribe} />)
  expect(await screen.findByRole("button", { name: "Overview" })).toBeTruthy()
  language.mockRestore()
})

test("search shortcut is not consumed when the current page has no registered search", () => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true)
  const rpc = dashboardRpc({ oauthSignedIn: async () => false })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={() => () => {}}
      pageContent={{ Sessions: <input data-dashboard-search /> }}
    />,
  )
  const event = new KeyboardEvent("keydown", { key: "f", metaKey: true, cancelable: true })
  window.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(false)
  focus.mockRestore()
})

test("Escape closes only the topmost open dashboard dialog", () => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true)
  const rpc = dashboardRpc({ oauthSignedIn: async () => false })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={() => () => {}}
      pageContent={{
        Overview: (
          <>
            <dialog open aria-label="First" />
            <dialog open aria-label="Second" />
          </>
        ),
      }}
    />,
  )
  const first = screen.getByRole("dialog", { name: "First" }) as HTMLDialogElement
  const second = screen.getByRole("dialog", { name: "Second" }) as HTMLDialogElement
  second.close = () => second.removeAttribute("open")
  fireEvent.keyDown(window, { key: "Escape" })
  expect(first.hasAttribute("open")).toBe(true)
  expect(second.hasAttribute("open")).toBe(false)
  focus.mockRestore()
})

test("account reset restores usage date controls and page scroll", async () => {
  let reset: (() => void) | undefined
  const history = vi
    .fn<Requests["history"]>()
    .mockResolvedValue({ balances: [], samples: [], sessions: [] })
  const rpc = dashboardRpc({
    history,
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(_update, clear) => {
        reset = clear
        return () => {}
      }}
    />,
  )
  await screen.findByText("1.00 CU")
  openPage("Usage")
  fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "custom" } })
  fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-01-01" } })
  fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-01-03" } })
  screen.getByRole("region", { name: "Usage page" }).scrollTop = 120
  act(() => reset?.())
  expect(screen.getByRole("button", { name: "Overview" }).getAttribute("aria-current")).toBe("page")
  openPage("Usage")
  expect((screen.getByLabelText("Date range") as HTMLSelectElement).value).toBe("7")
  expect(screen.getByRole("region", { name: "Usage page" }).scrollTop).toBe(0)
  fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "custom" } })
  expect((screen.getByLabelText("Start date") as HTMLInputElement).value).toBe("")
  expect((screen.getByLabelText("End date") as HTMLInputElement).value).toBe("")
})

test("history load failure is translated in Chinese", async () => {
  const history = vi
    .fn<Requests["history"]>()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({ balances: [], samples: [], sessions: [] })
  const rpc = dashboardRpc({
    deviceSettings: async () => ({ ...DEFAULT_DEVICE_SETTINGS, language: "zh-CN" }),
    history,
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByRole("button", { name: "用量" })
  await screen.findByText("1.00 CU")
  openPage("用量")
  expect(await screen.findByText(/无法加载历史记录。/)).toBeTruthy()
})

test("authentication status from RPC controls recovery independent of error wording", async () => {
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: { error: "Authorization expired.", authState: "required" },
      sessions: { complete: true, sessions: [] },
    }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  expect(await screen.findByRole("button", { name: "Sign in again" })).toBeTruthy()
})

test("error codes select localized messages even when RPC wording changes", async () => {
  let push: ((value: DesktopRPC["webview"]["messages"]["refreshed"]) => void) | undefined
  const rpc = dashboardRpc({
    deviceSettings: async () => ({ ...DEFAULT_DEVICE_SETTINGS, language: "zh-CN" }),
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(update) => {
        push = update
        return () => {}
      }}
    />,
  )
  await screen.findByRole("button", { name: "总览" })
  await screen.findByText("1.00 CU")
  act(() => push?.({ balance: { errorCode: "oauthNetwork" } }))
  expect(screen.getByText("无法连接 OAuth 服务器，请检查网络后重试。")).toBeTruthy()
  act(() =>
    push?.({
      balance: {
        error: "changed authorization wording",
        errorCode: "permissionDenied",
        authState: "required",
      },
    }),
  )
  expect(screen.getByRole("button", { name: "重新登录" })).toBeTruthy()
  expect(
    screen.getByText("请重新登录并在 Google 中选择 Colab 和电子邮件权限。 ".trim()),
  ).toBeTruthy()
})

test("sign-in failure uses semantic code in both languages", async () => {
  const rpc = dashboardRpc({
    oauthSignedIn: async () => false,
    signIn: async () => ({ error: "changed wording", errorCode: "browserTimeout" }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }))
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Browser authorization timed out. Sign in and complete it again.",
  )
  openPage("Settings")
  fireEvent.change(screen.getByLabelText("Language"), { target: { value: "zh-CN" } })
  expect(screen.getByRole("alert").textContent).toBe("浏览器授权超时，请重新登录并完成授权。")
})

test("legacy RPC errors still localize and prompt for authorization", async () => {
  const rpc = dashboardRpc({
    deviceSettings: async () => ({ ...DEFAULT_DEVICE_SETTINGS, language: "zh-CN" }),
    refreshPanel: async () => ({
      balance: { error: "Sign in required. Please sign in again." },
      sessions: { complete: true, sessions: [] },
    }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByRole("button", { name: "总览" })
  expect(await screen.findByRole("button", { name: "重新登录" })).toBeTruthy()
  expect(screen.getByText("需要登录，请重新登录。")).toBeTruthy()
})

test("coded HTTP failures and legacy unknown errors keep useful messages", async () => {
  let push: ((value: DesktopRPC["webview"]["messages"]["refreshed"]) => void) | undefined
  const rpc = dashboardRpc({
    deviceSettings: async () => ({ ...DEFAULT_DEVICE_SETTINGS, language: "zh-CN" }),
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(update) => {
        push = update
        return () => {}
      }}
    />,
  )
  await screen.findByRole("button", { name: "总览" })
  await screen.findByText("1.00 CU")
  act(() => push?.({ balance: { error: "changed", errorCode: "balanceHttp", httpStatus: 403 } }))
  expect(screen.getByText("余额请求失败（Colab API HTTP 403）。")).toBeTruthy()
  act(() => push?.({ balance: { error: "unrecognized legacy error" } }))
  expect(screen.getByText("unrecognized legacy error")).toBeTruthy()
})

test("signed-out code clears cached account even if message changes", async () => {
  let push: ((value: DesktopRPC["webview"]["messages"]["refreshed"]) => void) | undefined
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: { balance: 9 },
      sessions: { complete: true, sessions: [] },
    }),
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(update) => {
        push = update
        return () => {}
      }}
    />,
  )
  await screen.findByText("9.00 CU")
  act(() => push?.({ balance: { error: "wording changed", errorCode: "signedOut" } }))
  expect(screen.queryByText("9.00 CU")).toBeNull()
  expect(screen.getByText("Sign in to view account metrics.")).toBeTruthy()
})

test.each([
  [
    "oauthNetwork",
    "Unable to contact the OAuth server. Check your connection and retry.",
    "无法连接 OAuth 服务器，请检查网络后重试。",
  ],
  [
    "identityNetwork",
    "Unable to contact Google to verify identity. Check your connection and retry.",
    "无法连接 Google 验证身份，请检查网络后重试。",
  ],
  [
    "keychainAccess",
    "Unable to access Keychain. Check Keychain access and retry.",
    "无法访问钥匙串，请检查访问权限后重试。",
  ],
  ["identityFailed", "Unable to verify Google identity.", "无法验证 Google 身份。"],
  [
    "tokenExchange",
    "Unable to exchange OAuth token. Check your OAuth client configuration and retry.",
    "无法交换 OAuth 令牌，请检查客户端配置后重试。",
  ],
  [
    "keychainSave",
    "Unable to save credentials in Keychain. Check Keychain access and retry.",
    "无法将凭据保存到钥匙串，请检查访问权限后重试。",
  ],
] as const)(
  "dashboard shows %s in both languages and restores metrics",
  async (errorCode, english, chinese) => {
    let push: ((value: DesktopRPC["webview"]["messages"]["refreshed"]) => void) | undefined
    const updatedAt = "2026-01-01T12:00:00Z"
    const rpc = dashboardRpc({
      refreshPanel: async () => ({
        balance: { balance: 7, updatedAt },
        sessions: { complete: true, sessions: [] },
      }),
    })
    render(
      <Dashboard
        rpc={rpc}
        subscribe={(update) => {
          push = update
          return () => {}
        }}
      />,
    )
    await screen.findByText("7.00 CU")
    act(() =>
      push?.({
        balance: {
          balance: 7,
          updatedAt,
          errorCode,
          error: english,
          balanceErrorCode: errorCode,
          balanceError: english,
        },
      }),
    )
    expect(screen.getByText(english)).toBeTruthy()
    expect(screen.getByText("7.00 CU")).toBeTruthy()
    expect(screen.getByTitle(new Date(updatedAt).toLocaleString())).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Sign in again" })).toBeNull()
    openPage("Settings")
    fireEvent.change(screen.getByLabelText("Language"), { target: { value: "zh-CN" } })
    openPage("总览")
    expect(screen.getByText(chinese)).toBeTruthy()
    act(() => push?.({ balance: { balance: 8, updatedAt } }))
    expect(screen.getByText("8.00 CU")).toBeTruthy()
    expect(screen.queryByText(chinese)).toBeNull()
  },
)

test("clearing Alerts discards a manual refresh that finishes after a newer refresh", async () => {
  let push!: (value: DesktopRPC["webview"]["messages"]["refreshed"]) => void
  const old = Promise.withResolvers<RefreshResponse>()
  const rpc = dashboardRpc({
    refreshPanel: async ({ manual }) =>
      manual ? old.promise : { balance: { balance: 10 }, sessions: { sessions: [] } },
    alertRules: async () => ({ accountId: "a", rules: { thresholds: [], zeroEnabled: true } }),
    alertEvents: async () => ({
      accountId: "a",
      events: [
        {
          id: 1,
          type: "lowBalance",
          value: 4,
          threshold: 5,
          occurredAt: "2026-01-01T00:00:00.000Z",
          read: false,
        },
      ],
    }),
    clearHistory: async () => ({ ok: true, removed: 1 }),
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(update) => {
        push = update
        return () => {}
      }}
    />,
  )
  await screen.findByText("10.00 CU")
  openPage("Alerts")
  await screen.findByText("4 CU")
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
  act(() => push({ refreshing: true, balance: { balance: 9 } }))
  fireEvent.click(screen.getByRole("button", { name: "Clear history" }))
  fireEvent.click(screen.getByRole("button", { name: "Confirm clear" }))
  await screen.findByText("No alerts yet.")
  openPage("Overview")
  act(() => {
    push({ refreshing: false })
    push({ refreshing: true })
    push({ balance: { balance: 8 }, sessions: { sessions: [] } })
    push({ refreshing: false })
  })
  await act(async () =>
    old.resolve({
      balance: { balance: 9 },
      sessions: { error: "Refresh cancelled.", errorCode: "refreshCancelled" },
    }),
  )
  expect(screen.getByText("8.00 CU")).toBeTruthy()
  expect(screen.queryByText("Refresh cancelled.")).toBeNull()
})

test("a cancelled startup refresh cannot replace a newer account snapshot", async () => {
  let push!: (value: DesktopRPC["webview"]["messages"]["refreshed"]) => void
  const pending = Promise.withResolvers<RefreshResponse>()
  const started = Promise.withResolvers<void>()
  const rpc = dashboardRpc({
    refreshPanel: () => {
      started.resolve()
      return pending.promise
    },
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(update) => {
        push = update
        return () => {}
      }}
    />,
  )
  await act(() => started.promise)
  expect(screen.getByLabelText("Loading dashboard")).toBeTruthy()
  act(() => push({ balance: { balance: 8 }, sessions: { sessions: [] } }))
  await act(async () =>
    pending.resolve({
      balance: { balance: 1 },
      sessions: { error: "Changed wording", errorCode: "refreshCancelled" },
    }),
  )
  expect(screen.getByText("8.00 CU")).toBeTruthy()
  expect(screen.queryByText(/Changed wording/)).toBeNull()
})

test("signed-out Alerts explains how to access rules and history", async () => {
  const rpc = dashboardRpc({ oauthSignedIn: async () => false })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Alerts")
  expect(await screen.findByText("Sign in to view alert rules and history.")).toBeTruthy()
})

test("Alerts receives events when Dashboard joins a refresh already in progress", async () => {
  let push!: (value: DesktopRPC["webview"]["messages"]["refreshed"]) => void
  const pending = Promise.withResolvers<RefreshResponse>()
  let events: AlertEvent[] = []
  const rpc = dashboardRpc({
    refreshPanel: () => pending.promise,
    alertRules: async () => ({ accountId: "a", rules: { thresholds: [], zeroEnabled: true } }),
    alertEvents: async () => ({ accountId: "a", events }),
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(update) => {
        push = update
        return () => {}
      }}
    />,
  )
  openPage("Alerts")
  await screen.findByText("No alerts yet.")
  events = [
    {
      id: 1,
      type: "zeroBalance",
      threshold: 0,
      value: 0,
      read: false,
      occurredAt: "2026-01-01T00:00:00Z",
    },
  ]
  const result = { balance: { balance: 0 }, sessions: { sessions: [] } }
  await act(async () => {
    push(result)
    push({ refreshing: false })
    pending.resolve(result)
  })
  expect(screen.getByRole("cell", { name: "Balance exhausted" })).toBeTruthy()
})

test("scheduled refresh updates the visible alert history", async () => {
  let push: ((value: DesktopRPC["webview"]["messages"]["refreshed"]) => void) | undefined
  let events: AlertEvent[] = []
  const rpc = dashboardRpc({
    deviceSettings: async () => ({ ...DEFAULT_DEVICE_SETTINGS, language: "en" }),
    alertRules: async () => ({ accountId: "a", rules: { thresholds: [], zeroEnabled: true } }),
    alertEvents: async () => ({ accountId: "a", events }),
  })
  render(
    <Dashboard
      rpc={rpc}
      subscribe={(update) => {
        push = update
        return () => {}
      }}
    />,
  )
  await screen.findByText("1.00 CU")
  openPage("Alerts")
  await screen.findByText("No alerts yet.")
  events = [
    {
      id: 1,
      type: "lowBalance",
      value: 4,
      threshold: 5,
      occurredAt: "2026-01-01T00:00:00.000Z",
      read: false,
    },
  ]
  act(() => {
    push?.({ refreshing: true })
    push?.({ refreshing: false })
  })
  await screen.findByText("4 CU")
})

test("Settings shows the device notification switch separately from a denied permission", async () => {
  let enabled = false
  const rpc = dashboardRpc({
    notificationSettings: async () => ({ enabled, permission: "notDetermined" }),
    setNotificationsEnabled: async (change) => {
      enabled = change.enabled
      return { enabled, permission: "denied" }
    },
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const section = within(screen.getByRole("region", { name: "Notifications" }))
  await section.findByText("Not requested")
  const toggle = section.getByRole("checkbox", { name: "System notifications" }) as HTMLInputElement
  expect(toggle.checked).toBe(false)
  fireEvent.click(toggle)
  expect(toggle.getAttribute("aria-disabled")).toBe("true")
  expect(section.getByText("Checking…")).toBeTruthy()
  await section.findByText("Denied")
  expect(toggle.checked).toBe(true)
  expect(section.getByText(/System Settings/)).toBeTruthy()
  fireEvent.click(toggle)
  await waitFor(() => expect(toggle.checked).toBe(false))
  expect(section.getByText("Denied")).toBeTruthy()
})

test.each(["System notifications", "Menu bar display"])(
  "a pending notification save blocks repeated toggles and keeps focus on %s",
  async (target) => {
    const pending = Promise.withResolvers<NotificationSettings>()
    const save = vi.fn<Requests["setNotificationsEnabled"]>().mockReturnValue(pending.promise)
    const rpc = dashboardRpc({
      notificationSettings: async () => ({ enabled: false, permission: "notDetermined" }),
      setNotificationsEnabled: save,
    })
    render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
    openPage("Settings")
    await screen.findByText("Not requested")
    const toggle = screen.getByRole<HTMLInputElement>("checkbox", { name: "System notifications" })
    toggle.focus()
    fireEvent.click(toggle)
    expect(toggle.disabled).toBe(false)
    expect(document.activeElement).toBe(toggle)
    fireEvent.click(toggle)
    expect(save).toHaveBeenCalledOnce()
    const focused = screen.getByLabelText(target)
    if (focused !== toggle) focused.focus()
    await act(async () => pending.resolve({ enabled: true, permission: "authorized" }))
    expect(document.activeElement).toBe(focused)
    expect(toggle.checked).toBe(true)
    expect(toggle.getAttribute("aria-disabled")).not.toBe("true")
  },
)

test("macOS notification permission updates on return to Settings without changing the switch", async () => {
  let permission: "authorized" | "denied" = "authorized"
  const rpc = dashboardRpc({
    deviceSettings: async () => ({ ...DEFAULT_DEVICE_SETTINGS, language: "zh-CN" }),
    notificationSettings: async () => ({ enabled: true, permission }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByRole("button", { name: "设置" })
  openPage("设置")
  const section = within(screen.getByRole("region", { name: "通知" }))
  await section.findByText("已允许")
  permission = "denied"
  fireEvent.focus(window)
  await section.findByText("已拒绝")
  expect((section.getByRole("checkbox", { name: "系统通知" }) as HTMLInputElement).checked).toBe(
    true,
  )
  permission = "authorized"
  openPage("总览")
  openPage("设置")
  expect(await screen.findByText("已允许")).toBeTruthy()
})

test("a late permission read cannot undo a newly authorized notification switch", async () => {
  const previous = Promise.withResolvers<{ enabled: boolean; permission: "notDetermined" }>()
  let refreshing = false
  const rpc = dashboardRpc({
    notificationSettings: async () =>
      refreshing ? previous.promise : { enabled: false, permission: "notDetermined" },
    setNotificationsEnabled: async () => ({ enabled: true, permission: "authorized" }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const section = within(screen.getByRole("region", { name: "Notifications" }))
  await section.findByText("Not requested")
  refreshing = true
  fireEvent.focus(window)
  const toggle = section.getByRole("checkbox", { name: "System notifications" }) as HTMLInputElement
  fireEvent.click(toggle)
  await section.findByText("Allowed")
  await act(async () => previous.resolve({ enabled: false, permission: "notDetermined" }))
  expect(toggle.checked).toBe(true)
  expect(section.getByText("Allowed")).toBeTruthy()
})

test("a failed first read leaves the notification switch unresolved until Settings confirms it", async () => {
  let offline = true
  const rpc = dashboardRpc({
    deviceSettings: async () => {
      throw new Error("offline")
    },
    notificationSettings: async () => {
      if (offline) throw new Error("offline")
      return { enabled: true, permission: "authorized" }
    },
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const section = within(screen.getByRole("region", { name: "Notifications" }))
  await section.findByText("Unavailable")
  const toggle = section.getByRole<HTMLInputElement>("checkbox", { name: "System notifications" })
  expect(toggle.disabled).toBe(true)
  expect(toggle.indeterminate).toBe(true)
  offline = false
  fireEvent.focus(window)
  await section.findByText("Allowed")
  expect(toggle.indeterminate).toBe(false)
  expect(toggle.checked).toBe(true)
  offline = true
  fireEvent.focus(window)
  await section.findByText("Unavailable")
  expect(toggle.indeterminate).toBe(false)
  expect(toggle.checked).toBe(true)
})

test("notification failures stay local, preserve confirmed settings and allow recovery", async () => {
  let unavailable = true
  const rpc = dashboardRpc({
    notificationSettings: async () => {
      if (unavailable) throw new Error("private native error")
      return { enabled: false, permission: "authorized" }
    },
    setNotificationsEnabled: async () => ({
      enabled: false,
      permission: "authorized",
      errorCode: "settingsSaveFailed",
    }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  openPage("Settings")
  const section = within(screen.getByRole("region", { name: "Notifications" }))
  await section.findByText("Unavailable")
  const toggle = section.getByRole("checkbox", { name: "System notifications" }) as HTMLInputElement
  expect(toggle.disabled).toBe(true)
  unavailable = false
  fireEvent.focus(window)
  await section.findByText("Allowed")
  fireEvent.click(toggle)
  expect((await section.findByRole("alert")).textContent).toContain("Unable to save settings")
  expect(toggle.checked).toBe(false)
  expect(document.body.textContent).not.toContain("private native error")
})

test("session tabs keep keyboard focus and selection together", async () => {
  const rpc = dashboardRpc({ history: async () => ({ samples: [], balances: [], sessions: [] }) })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByText("1.00 CU")
  openPage("Sessions")
  const active = screen.getByRole("tab", { name: "Active" })
  const history = screen.getByRole("tab", { name: "History" })
  active.focus()
  fireEvent.keyDown(active, { key: "ArrowRight" })
  expect(document.activeElement).toBe(history)
  expect(history.getAttribute("aria-selected")).toBe("true")
  expect(active.tabIndex).toBe(-1)
  fireEvent.keyDown(history, { key: "Home" })
  expect(document.activeElement).toBe(active)
  expect(active.tabIndex).toBe(0)
})

test("the menu bar preview reflects the selected metric and any stale value", async () => {
  const rpc = dashboardRpc({
    refreshPanel: async () => ({
      balance: { balance: 0, rate: 2, rateError: "offline" },
      sessions: { sessions: [], complete: true },
    }),
  })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findByText("0.00 CU")
  openPage("Settings")
  const appearance = within(screen.getByRole("region", { name: "Appearance" }))
  const control = appearance.getByLabelText("Menu bar display")
  fireEvent.change(control, { target: { value: "icon+rate" } })
  expect(appearance.getByText("2.00 CU/h !")).toBeTruthy()
  fireEvent.change(control, { target: { value: "balance-only" } })
  expect(appearance.getByText("0.00 CU").querySelector("img")).toBeNull()
})

test("page shortcuts leave a cleanup confirmation in place until dismissed", async () => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true)
  const rpc = dashboardRpc({ oauthIdentity: async () => ({ id: "a", email: "a@example.com" }) })
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  await screen.findAllByText("a@example.com")
  openPage("Settings")
  fireEvent.click(screen.getByRole("button", { name: "Clear all history" }))
  fireEvent.keyDown(window, { key: "1", metaKey: true })
  expect(screen.getByRole("dialog", { name: "Confirm clear history" })).toBeTruthy()
  fireEvent.keyDown(window, { key: "Escape" })
  expect(screen.queryByRole("dialog")).toBeNull()
  fireEvent.keyDown(window, { key: "1", metaKey: true })
  expect(screen.getByRole("region", { name: "Overview page" })).toBeTruthy()
  focus.mockRestore()
})

test("the sidebar discloses shortcuts only while Command is held in both sidebar sizes", async ({
  onTestFinished,
}) => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true)
  onTestFinished(() => {
    focus.mockRestore()
  })
  render(
    <Dashboard
      rpc={dashboardRpc({ oauthSignedIn: async () => false })}
      subscribe={() => () => {}}
    />,
  )
  const sidebar = screen.getByRole("complementary")
  const hints = () => Array.from(sidebar.querySelectorAll("kbd"), (kbd) => kbd.textContent)
  const overview = within(sidebar).getByRole("button", { name: "Overview" })
  expect(overview.getAttribute("aria-keyshortcuts")).toBe("Meta+1")
  expect(hints()).toEqual([])
  expect(sidebar.querySelector('[title*="⌘"]')).toBeNull()
  expect(screen.queryByRole("group", { name: "Window controls" })).toBeNull()
  const shortcuts = ["⌘1", "⌘2", "⌘3", "⌘4", "⌘5", "⌘,"]
  fireEvent.keyDown(window, { key: "Meta", metaKey: true })
  expect(hints()).toEqual(shortcuts)
  fireEvent.keyDown(window, { key: "2", metaKey: true })
  expect(within(sidebar).getByRole("button", { name: "Usage" }).getAttribute("aria-current")).toBe(
    "page",
  )
  fireEvent.keyUp(window, { key: "Meta" })
  expect(hints()).toEqual([])
  fireEvent.click(within(sidebar).getByRole("button", { name: "Collapse sidebar" }))
  expect(overview.title).toBe("Overview")
  fireEvent.keyDown(window, { key: "Meta", metaKey: true })
  expect(hints()).toEqual(shortcuts)
  fireEvent.blur(window)
  expect(hints()).toEqual([])
  await screen.findByRole("button", { name: "Expand sidebar" })
})

test("the custom title bar keeps controls separate from the draggable header and follows native zoom", async () => {
  let maximized = false
  const toggleDashboardMaximize = vi.fn(async () => {
    maximized = !maximized
  })
  const closeDashboard = vi.fn(async () => {})
  const minimizeDashboard = vi.fn(async () => {})
  const rpc = dashboardRpc({
    oauthSignedIn: async () => false,
    dashboardMaximized: async () => maximized,
    toggleDashboardMaximize,
    minimizeDashboard,
    closeDashboard,
  })
  render(<Dashboard rpc={rpc} customTitleBar subscribe={() => () => {}} />)
  const group = screen.getByRole("group", { name: "Window controls" })
  expect(group.classList.contains("electrobun-webkit-app-region-no-drag")).toBe(true)
  expect(group.closest(".electrobun-webkit-app-region-drag")).toBeTruthy()
  const refresh = screen.getByRole("button", { name: "Refresh" })
  expect(refresh.closest(".electrobun-webkit-app-region-no-drag")).toBeTruthy()
  expect(refresh.closest(".electrobun-webkit-app-region-drag")).toBeTruthy()
  const controls = within(group)
  fireEvent.click(controls.getByRole("button", { name: "Maximize window" }))
  expect(toggleDashboardMaximize).toHaveBeenCalledOnce()
  fireEvent.resize(window)
  fireEvent.click(await controls.findByRole("button", { name: "Restore window" }))
  expect(toggleDashboardMaximize).toHaveBeenCalledTimes(2)
  fireEvent.resize(window)
  await controls.findByRole("button", { name: "Maximize window" })
  fireEvent.click(controls.getByRole("button", { name: "Minimize window" }))
  expect(minimizeDashboard).toHaveBeenCalledOnce()
  fireEvent.blur(window)
  expect(group.dataset.active).toBe("false")
  fireEvent.focus(window)
  expect(group.dataset.active).toBe("true")
  fireEvent.click(controls.getByRole("button", { name: "Close window" }))
  expect(closeDashboard).toHaveBeenCalledOnce()
})

test("custom window controls follow the device language and expose Command-M", async ({
  onTestFinished,
}) => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true)
  onTestFinished(() => {
    focus.mockRestore()
  })
  const minimizeDashboard = vi.fn(async () => {})
  const rpc = dashboardRpc({
    oauthSignedIn: async () => false,
    deviceSettings: async () => ({ ...DEFAULT_DEVICE_SETTINGS, language: "zh-CN" }),
    dashboardMaximized: async () => false,
    minimizeDashboard,
  })
  render(<Dashboard rpc={rpc} customTitleBar subscribe={() => () => {}} />)
  const controls = within(await screen.findByRole("group", { name: "窗口控制" }))
  expect(controls.getByRole("button", { name: "关闭窗口" }).getAttribute("aria-keyshortcuts")).toBe(
    "Meta+w",
  )
  expect(
    controls.getByRole("button", { name: "最小化窗口" }).getAttribute("aria-keyshortcuts"),
  ).toBe("Meta+m")
  expect(controls.getByRole("button", { name: "放大窗口" })).toBeTruthy()
  fireEvent.keyDown(window, { key: "m", metaKey: true })
  expect(minimizeDashboard).toHaveBeenCalledOnce()
  focus.mockReturnValue(false)
  fireEvent.keyDown(window, { key: "m", metaKey: true })
  expect(minimizeDashboard).toHaveBeenCalledOnce()
})
