import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { Dashboard } from "../../../src/renderer/dashboard"

afterEach(cleanup)

const samples = [
  {
    collected_at: "2026-01-01T00:00:00.000Z",
    balance: 4.25,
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
    balance: 8,
    rate: 2.5,
    balance_valid: 1,
    rate_valid: 1,
    balance_error: null,
    rate_error: null,
  },
]

function renderUsage(history = vi.fn().mockResolvedValue({ balances: [], samples, sessions: [] })) {
  const rpc = {
    request: {
      sidebarCollapsed: async () => false,
      oauthSignedIn: async () => true,
      refreshPanel: async () => ({ balance: { balance: 8 }, sessions: { sessions: [] } }),
      history,
    },
  } as unknown as Parameters<typeof Dashboard>[0]["rpc"]
  render(<Dashboard rpc={rpc} subscribe={() => () => {}} />)
  return history
}

test("Usage renders balance and rate charts from real samples", async () => {
  renderUsage()
  fireEvent.click(screen.getByRole("button", { name: "Usage" }))

  expect(await screen.findByRole("img", { name: "Balance history" })).toBeTruthy()
  expect(screen.getByRole("img", { name: "CU rate history" })).toBeTruthy()
  const titles = Array.from(document.querySelectorAll("svg title")).map(
    (title) => title.textContent,
  )
  expect(
    titles.some(
      (title) => title?.includes("4.25 CU") && title.includes("2026-01-01T00:00:00.000Z"),
    ),
  ).toBe(true)
  expect(
    titles.some(
      (title) => title?.includes("2.5 CU/h") && title.includes("2026-01-01T00:02:00.000Z"),
    ),
  ).toBe(true)
  expect(screen.getAllByTestId("usage-history-point")).toHaveLength(4)
  fireEvent.mouseMove(screen.getByRole("img", { name: "Balance history" }), { clientX: 0 })
  expect(
    screen.getByRole("img", { name: "Balance history" }).querySelectorAll("line"),
  ).toHaveLength(2)
  expect(
    screen.getByRole("img", { name: "CU rate history" }).querySelectorAll("line"),
  ).toHaveLength(2)
})

test("Usage shares zoom domain across both charts and restores it", async () => {
  renderUsage()
  fireEvent.click(screen.getByRole("button", { name: "Usage" }))
  const balance = await screen.findByRole("img", { name: "Balance history" })
  const before = balance.getAttribute("data-domain")

  fireEvent.mouseDown(balance, { clientX: 0 })
  fireEvent.mouseMove(balance, { clientX: 500 })
  fireEvent.mouseUp(balance, { clientX: 500 })

  await waitFor(() =>
    expect(
      screen.getByRole("img", { name: "Balance history" }).getAttribute("data-domain"),
    ).not.toBe(before),
  )
  const zoomedBalance = screen.getByRole("img", { name: "Balance history" })
  const zoomedRate = screen.getByRole("img", { name: "CU rate history" })
  expect(zoomedRate.getAttribute("data-domain")).toBe(zoomedBalance.getAttribute("data-domain"))
  expect(screen.getByRole("button", { name: "Reset zoom" })).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }))
  expect(screen.getByRole("img", { name: "Balance history" }).getAttribute("data-domain")).toBe(
    before,
  )
  expect(screen.getByRole("img", { name: "CU rate history" }).getAttribute("data-domain")).toBe(
    before,
  )
})

test("invalid custom range shows validation and does not query a reversed interval", async () => {
  const history = renderUsage()
  fireEvent.click(screen.getByRole("button", { name: "Usage" }))
  await screen.findByRole("img", { name: "Balance history" })
  const callsBefore = history.mock.calls.length
  fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "custom" } })
  fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-01-03" } })
  fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-01-01" } })
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Start date must be before end date.",
  )
  await act(async () => Promise.resolve())
  expect(history).toHaveBeenCalledTimes(callsBefore)
})

test("custom history range sends inclusive UTC boundaries to history RPC", async () => {
  const history = renderUsage()
  fireEvent.click(screen.getByRole("button", { name: "Usage" }))
  await screen.findByRole("img", { name: "Balance history" })
  fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "custom" } })
  fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-01-01" } })
  fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-01-03" } })
  await waitFor(() =>
    expect(history).toHaveBeenLastCalledWith({
      start: "2026-01-01T00:00:00.000Z",
      end: "2026-01-03T23:59:59.999Z",
    }),
  )
})
