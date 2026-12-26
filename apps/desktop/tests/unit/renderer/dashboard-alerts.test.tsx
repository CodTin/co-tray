import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { AlertsPage } from "../../../src/renderer/dashboard-alerts"

type RPC = Parameters<typeof AlertsPage>[0]["rpc"]
type Requests = RPC["request"]

function alertsRpc(overrides: Partial<Requests>): RPC {
  return {
    request: {
      alertRules: async () => ({ accountId: "a", rules: { thresholds: [], zeroEnabled: true } }),
      alertEvents: async () => ({ accountId: "a", events: [] }),
      refreshPanel: async () => ({ balance: {}, sessions: { sessions: [], complete: true } }),
      setAlertRules: async ({ rules }) => ({ rules }),
      markAlertHistoryRead: async () => ({}),
      clearHistory: async () => ({ ok: true, removed: 0 }),
      ...overrides,
    },
  }
}

afterEach(cleanup)

test("a refresh after a cancelled account switch restores both sections without losing edits", async () => {
  let switching = true
  const rpc = alertsRpc({
    alertRules: async () =>
      switching
        ? { errorCode: "alertsFailed" }
        : {
            accountId: "a",
            rules: { thresholds: [], zeroEnabled: true, rateLimit: 7 },
          },
    alertEvents: async () =>
      switching ? { errorCode: "alertsFailed" } : { accountId: "a", events: [] },
  })
  const view = render(<AlertsPage rpc={rpc} zh={false} />)
  expect(screen.getByLabelText("Loading alert rules")).toBeTruthy()
  await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2))
  expect(screen.queryByLabelText("Loading alert rules")).toBeNull()
  expect(screen.queryByLabelText("Loading alert history")).toBeNull()
  switching = false
  view.rerender(<AlertsPage rpc={rpc} zh={false} refreshKey={1} />)
  await screen.findByText("No alerts yet.")
  const limit = await screen.findByDisplayValue("7")
  expect(screen.queryByRole("alert")).toBeNull()
  fireEvent.change(limit, { target: { value: "11" } })
  view.rerender(<AlertsPage rpc={rpc} zh={false} refreshKey={2} />)
  await screen.findByText("No alerts yet.")
  expect(screen.getByDisplayValue("11")).toBeTruthy()
})

test("rules can add a threshold and independently disable exhaustion", async () => {
  const initial = {
    thresholds: [
      { value: 20, enabled: true },
      { value: 5, enabled: true },
    ],
    zeroEnabled: true,
  }
  const save = vi.fn<Requests["setAlertRules"]>(async ({ rules }) => ({ rules }))
  const rpc = alertsRpc({
    alertRules: async () => ({ accountId: "a", rules: initial }),
    setAlertRules: save,
  })
  render(<AlertsPage rpc={rpc} zh={false} />)
  await screen.findByLabelText("New threshold (CU)")
  fireEvent.change(screen.getByLabelText("New threshold (CU)"), { target: { value: "50" } })
  fireEvent.click(screen.getByRole("button", { name: "Add" }))
  await screen.findByLabelText("50 CU")
  fireEvent.click(screen.getByLabelText("Balance exhausted (0 CU)"))
  await waitFor(() =>
    expect(save).toHaveBeenLastCalledWith({
      accountId: "a",
      rules: {
        thresholds: [...initial.thresholds, { value: 50, enabled: true }],
        zeroEnabled: false,
      },
    }),
  )
})

function alertHistoryRpc(clearHistory: Requests["clearHistory"], currentAccount = () => "a") {
  return alertsRpc({
    alertEvents: async () => ({
      accountId: currentAccount(),
      events: [
        {
          id: 1,
          type: "lowBalance",
          value: currentAccount() === "a" ? 4 : 3,
          threshold: 5,
          occurredAt: "2026-01-01T00:00:00.000Z",
          read: false,
        },
      ],
    }),
    clearHistory,
  })
}

test.each([
  [false, "Threshold", "CU/hour"],
  [true, "阈值", "CU/小时"],
] as const)(
  "history distinguishes simultaneous thresholds and measured rates (zh=%s)",
  async (zh, heading, unit) => {
    const event = { occurredAt: "2026-01-01T00:00:00.000Z", read: false }
    const rpc = alertsRpc({
      alertEvents: async () => ({
        accountId: "a",
        events: [
          { ...event, id: 1, type: "lowBalance", value: 4, threshold: 20 },
          { ...event, id: 2, type: "lowBalance", value: 4, threshold: 5 },
          { ...event, id: 3, type: "highRate", value: 6, threshold: 5.5 },
          { ...event, id: 4, type: "authorizationInvalid", value: null, threshold: null },
        ],
      }),
    })
    render(<AlertsPage rpc={rpc} zh={zh} />)
    const table = within(await screen.findByRole("table"))
    expect(table.getByRole("columnheader", { name: heading })).toBeTruthy()
    for (const threshold of ["20 CU", "5 CU"]) {
      const row = table.getByRole("row", { name: new RegExp(` ${threshold} `) })
      expect(within(row).getByRole("cell", { name: "4 CU" })).toBeTruthy()
    }
    const rate = table.getByRole("row", { name: /5\.5 CU/ })
    expect(within(rate).getByRole("cell", { name: `5.5 ${unit}` })).toBeTruthy()
    expect(within(rate).getByRole("cell", { name: `6 ${unit}` })).toBeTruthy()
    expect(table.getAllByRole("cell", { name: "—" })).toHaveLength(2)
  },
)

test("history clear requires confirmation and cancel preserves events", async () => {
  const clear = vi.fn<Requests["clearHistory"]>(async () => ({ ok: true, removed: 1 }))
  const rpc = alertHistoryRpc(clear)
  render(<AlertsPage rpc={rpc} zh={false} />)
  await screen.findByText("4 CU")
  fireEvent.click(screen.getByRole("button", { name: "Clear history" }))
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  expect(clear).not.toHaveBeenCalled()
  expect(screen.getByText("4 CU")).toBeTruthy()
})

test("a change of alert account dismisses the old confirmation permanently", async () => {
  let accountId = "a"
  const clear = vi.fn<Requests["clearHistory"]>()
  const rpc = alertHistoryRpc(clear, () => accountId)
  const view = render(<AlertsPage rpc={rpc} zh={false} />)
  fireEvent.click(await screen.findByRole("button", { name: "Clear history" }))
  expect(screen.getByRole("dialog")).toBeTruthy()
  accountId = "b"
  view.rerender(<AlertsPage rpc={rpc} zh={false} refreshKey={1} />)
  await screen.findByText("3 CU")
  expect(screen.queryByRole("dialog", { hidden: true })).toBeNull()
  accountId = "a"
  view.rerender(<AlertsPage rpc={rpc} zh={false} refreshKey={2} />)
  await screen.findByText("4 CU")
  expect(screen.queryByRole("dialog", { hidden: true })).toBeNull()
  expect(clear).not.toHaveBeenCalled()
})

test("a failed clear keeps the alert and offers a retry inside the confirmation", async () => {
  const clear = vi
    .fn<Requests["clearHistory"]>()
    .mockResolvedValueOnce({ ok: false, errorCode: "historyCleanupFailed" })
    .mockResolvedValueOnce({ ok: true, removed: 1 })
  const rpc = alertHistoryRpc(clear)
  render(<AlertsPage rpc={rpc} zh={false} />)
  fireEvent.click(await screen.findByRole("button", { name: "Clear history" }))
  const dialog = within(screen.getByRole("dialog"))
  fireEvent.click(dialog.getByRole("button", { name: "Confirm clear" }))
  expect((await dialog.findByRole("alert")).textContent).toBe("Unable to clear history.")
  expect(screen.getByText("4 CU")).toBeTruthy()
  fireEvent.click(dialog.getByRole("button", { name: "Confirm clear" }))
  await screen.findByText("No alerts yet.")
  expect(screen.queryByRole("dialog")).toBeNull()
  expect(screen.queryByRole("alert")).toBeNull()
})

test("mark all read and confirmed clear update history", async () => {
  const mark = vi.fn(async () => ({}))
  const clear = vi.fn<Requests["clearHistory"]>(async () => ({ ok: true, removed: 1 }))
  const rpc = alertsRpc({
    alertEvents: async () => ({
      accountId: "a",
      events: [
        {
          id: 1,
          type: "zeroBalance",
          value: 0,
          threshold: 0,
          occurredAt: "2026-01-01T00:00:00.000Z",
          read: false,
        },
      ],
    }),
    markAlertHistoryRead: mark,
    clearHistory: clear,
  })
  render(<AlertsPage rpc={rpc} zh={false} />)
  await screen.findByText("Unread")
  fireEvent.click(screen.getByRole("button", { name: "Mark all read" }))
  await screen.findByText("Read")
  expect(mark).toHaveBeenCalledWith({ accountId: "a" })
  fireEvent.click(screen.getByRole("button", { name: "Clear history" }))
  fireEvent.click(screen.getByRole("button", { name: "Confirm clear" }))
  await screen.findByText("No alerts yet.")
  expect(clear).toHaveBeenCalledWith({ accountId: "a", scope: "alerts" })
})

test("late history from the previous account is discarded", async () => {
  let resolveOld!: (result: Awaited<ReturnType<Requests["alertEvents"]>>) => void
  const oldRpc = alertsRpc({
    alertEvents: () =>
      new Promise((resolve) => {
        resolveOld = resolve
      }),
  })
  const newRpc = alertsRpc({ alertEvents: async () => ({ accountId: "b", events: [] }) })
  const view = render(<AlertsPage key="a" rpc={oldRpc} zh={false} />)
  view.rerender(<AlertsPage key="b" rpc={newRpc} zh={false} />)
  await screen.findByText("No alerts yet.")
  resolveOld({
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
  })
  await waitFor(() => expect(screen.queryByText("4 CU")).toBeNull())
})

test.each([
  [false, ["High rate", "Authorization invalid", "Collection failure"]],
  [true, ["高费率", "授权失效", "采集失败"]],
])("history localizes all alert types (zh=%s)", async (zh, labels) => {
  const rpc = alertsRpc({
    alertEvents: async () => ({
      accountId: "a",
      events: (["highRate", "authorizationInvalid", "collectionFailure"] as const).map(
        (type, id) => ({
          id,
          type,
          value: null,
          threshold: null,
          occurredAt: "2026-01-01T00:00:00.000Z",
          read: false,
        }),
      ),
    }),
  })
  render(<AlertsPage rpc={rpc} zh={zh} />)
  const history = await screen.findByRole("table")
  for (const label of labels) expect(within(history).getByText(label)).toBeTruthy()
})

test("rejected writes keep displayed rules and unread events with a localized retry message", async () => {
  const rpc = alertHistoryRpc(vi.fn<Requests["clearHistory"]>())
  rpc.request.markAlertHistoryRead = async () => ({ errorCode: "alertsCancelled" })
  rpc.request.setAlertRules = async () => ({ errorCode: "alertsCancelled" })
  render(<AlertsPage rpc={rpc} zh />)
  const message = "无法核实当前账号，请重新打开提醒页面后重试。"
  fireEvent.click(await screen.findByRole("button", { name: "全部标记已读" }))
  expect((await screen.findByRole("alert")).textContent).toBe(message)
  expect(screen.getByText("未读")).toBeTruthy()
  const checkbox = screen.getByRole<HTMLInputElement>("checkbox", { name: "余额耗尽 (0 CU)" })
  fireEvent.click(checkbox)
  await waitFor(() => expect(screen.getAllByText(message)).toHaveLength(2))
  expect(checkbox.checked).toBe(true)
})
