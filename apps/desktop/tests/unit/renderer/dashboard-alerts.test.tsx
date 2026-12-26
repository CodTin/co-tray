import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { AlertsPage } from "../../../src/renderer/dashboard-alerts"

afterEach(cleanup)

test("rules can add a threshold and independently disable exhaustion", async () => {
  const initial = {
    thresholds: [
      { value: 20, enabled: true },
      { value: 5, enabled: true },
    ],
    zeroEnabled: true,
  }
  const save = vi.fn(async (rules) => ({ rules }))
  const rpc = {
    request: {
      alertRules: async () => ({ rules: initial }),
      alertEvents: async () => ({ accountId: "a", events: [] }),
      setAlertRules: save,
      refreshPanel: async () => ({}),
    },
  } as unknown as Parameters<typeof AlertsPage>[0]["rpc"]
  render(<AlertsPage rpc={rpc} zh={false} />)
  await screen.findByLabelText("New threshold (CU)")
  fireEvent.change(screen.getByLabelText("New threshold (CU)"), { target: { value: "50" } })
  fireEvent.click(screen.getByRole("button", { name: "Add" }))
  await screen.findByLabelText("50 CU")
  fireEvent.click(screen.getByLabelText("Balance exhausted (0 CU)"))
  await waitFor(() =>
    expect(save).toHaveBeenLastCalledWith({
      thresholds: [...initial.thresholds, { value: 50, enabled: true }],
      zeroEnabled: false,
    }),
  )
})

function alertHistoryRpc(clearHistory: () => Promise<unknown>, currentAccount = () => "a") {
  return {
    request: {
      alertRules: async () => ({ rules: { thresholds: [], zeroEnabled: true } }),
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
    },
  } as unknown as Parameters<typeof AlertsPage>[0]["rpc"]
}

test("history clear requires confirmation and cancel preserves events", async () => {
  const clear = vi.fn(async () => ({ ok: true, removed: 1 }))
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
  const clear = vi.fn()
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
    .fn()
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
  const clear = vi.fn(async () => ({ ok: true, removed: 1 }))
  const rpc = {
    request: {
      alertRules: async () => ({ rules: { thresholds: [], zeroEnabled: true } }),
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
    },
  } as unknown as Parameters<typeof AlertsPage>[0]["rpc"]
  render(<AlertsPage rpc={rpc} zh={false} />)
  await screen.findByText("Unread")
  fireEvent.click(screen.getByRole("button", { name: "Mark all read" }))
  await screen.findByText("Read")
  expect(mark).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole("button", { name: "Clear history" }))
  fireEvent.click(screen.getByRole("button", { name: "Confirm clear" }))
  await screen.findByText("No alerts yet.")
  expect(clear).toHaveBeenCalledWith({ accountId: "a", scope: "alerts" })
})

test("late history from the previous account is discarded", async () => {
  let resolveOld!: (result: {
    accountId: string
    events: {
      id: number
      type: string
      value: number
      threshold: number
      occurredAt: string
      read: boolean
    }[]
  }) => void
  const rules = async () => ({ rules: { thresholds: [], zeroEnabled: true } })
  const oldRpc = {
    request: {
      alertRules: rules,
      alertEvents: () =>
        new Promise((resolve) => {
          resolveOld = resolve
        }),
    },
  } as unknown as Parameters<typeof AlertsPage>[0]["rpc"]
  const newRpc = {
    request: { alertRules: rules, alertEvents: async () => ({ accountId: "b", events: [] }) },
  } as unknown as Parameters<typeof AlertsPage>[0]["rpc"]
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
  const rpc = {
    request: {
      alertRules: async () => ({ rules: { thresholds: [], zeroEnabled: true } }),
      alertEvents: async () => ({
        accountId: "a",
        events: ["highRate", "authorizationInvalid", "collectionFailure"].map((type, id) => ({
          id,
          type,
          value: null,
          threshold: null,
          occurredAt: "2026-01-01T00:00:00.000Z",
          read: false,
        })),
      }),
    },
  } as unknown as Parameters<typeof AlertsPage>[0]["rpc"]
  render(<AlertsPage rpc={rpc} zh={zh} />)
  const history = await screen.findByRole("table")
  for (const label of labels) expect(within(history).getByText(label)).toBeTruthy()
})
