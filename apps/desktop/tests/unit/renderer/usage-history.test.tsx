import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { Dashboard } from "../../../src/renderer/dashboard"
import { UsageCharts } from "../../../src/renderer/usage-history"
import type { HistorySample } from "../../../src/rpc"

afterEach(cleanup)

const samples: HistorySample[] = [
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

function renderUsage(
  historySamples = samples,
  history = vi.fn().mockResolvedValue({ balances: [], samples: historySamples, sessions: [] }),
) {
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
  expect(screen.getByRole("button", { name: "Balance history. Drag to zoom" })).toBeTruthy()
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

test("Usage breaks each metric line after an invalid sample", async () => {
  renderUsage(samples)
  fireEvent.click(screen.getByRole("button", { name: "Usage" }))

  const balance = await screen.findByRole("img", { name: "Balance history" })
  const rate = screen.getByRole("img", { name: "CU rate history" })
  expect(balance.querySelectorAll("path")).toHaveLength(2)
  expect(rate.querySelectorAll("path")).toHaveLength(2)
})

test("Usage disconnects points exactly two minutes apart", async () => {
  renderUsage([
    { ...samples[0]!, collected_at: "2026-01-01T00:00:00.000Z" },
    { ...samples[2]!, collected_at: "2026-01-01T00:02:00.000Z" },
  ])
  fireEvent.click(screen.getByRole("button", { name: "Usage" }))

  const balance = await screen.findByRole("img", { name: "Balance history" })
  expect(balance.querySelectorAll("path")).toHaveLength(2)
})

test("Usage uses one shared timestamp for both crosshair vertical lines", async () => {
  renderUsage([
    { ...samples[0]!, collected_at: "2026-01-01T00:00:00.000Z" },
    {
      ...samples[0]!,
      collected_at: "2026-01-01T00:01:00.000Z",
      balance: null,
      balance_valid: 0,
      balance_error: "Balance unavailable.",
    },
    { ...samples[2]!, collected_at: "2026-01-01T00:02:00.000Z", rate: 2.5 },
  ])
  fireEvent.click(screen.getByRole("button", { name: "Usage" }))

  const balance = await screen.findByRole("img", { name: "Balance history" })
  const rate = screen.getByRole("img", { name: "CU rate history" })
  fireEvent.mouseMove(balance, { clientX: 320 })

  const vertical = (chart: HTMLElement) =>
    Array.from(chart.querySelectorAll("line")).find(
      (line) => line.getAttribute("x1") === line.getAttribute("x2"),
    )
  expect(vertical(balance)?.getAttribute("x1")).toBe("320")
  expect(vertical(rate)?.getAttribute("x1")).toBe("320")
})

function renderBalanceChart(points: HistorySample[]) {
  render(<UsageCharts zh={false} result={{ balances: [], samples: points, sessions: [] }} />)
  return screen.getByRole("button", { name: "Balance history. Drag to zoom" })
}

test("keyboard inspection reports real values, skips gaps and restores the latest sample", () => {
  const chart = renderBalanceChart([{ ...samples[0]!, balance: 4.2579 }, samples[1]!, samples[2]!])
  const balance = document.getElementById("usage-balance-history-reading")!
  const rate = document.getElementById("usage-rate-history-reading")!
  expect(balance.querySelector("time")?.dateTime).toBe(samples[2]!.collected_at)
  fireEvent.keyDown(chart, { key: "ArrowLeft" })
  expect(balance.textContent).toContain("4.2579 CU")
  expect(balance.querySelector("time")?.dateTime).toBe(samples[0]!.collected_at)
  expect(rate.querySelector("time")?.dateTime).toBe(samples[0]!.collected_at)
  fireEvent.keyDown(chart, { key: "ArrowRight" })
  expect(balance.querySelector("time")?.dateTime).toBe(samples[2]!.collected_at)
  fireEvent.keyDown(chart, { key: "Home" })
  expect(balance.querySelector("time")?.dateTime).toBe(samples[0]!.collected_at)
  fireEvent.keyDown(chart, { key: "Escape" })
  expect(balance.querySelector("time")?.dateTime).toBe(samples[2]!.collected_at)
  expect(chart.querySelectorAll("line")).toHaveLength(0)
})

test("dense charts keep individual samples available without rendering every marker", () => {
  const dense = Array.from({ length: 120 }, (_, index) => ({
    ...samples[0]!,
    collected_at: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString(),
    balance: 120 - index,
  }))
  const chart = renderBalanceChart(dense)
  expect(chart.querySelectorAll("circle")).toHaveLength(0)
  fireEvent.mouseMove(chart, { clientX: 320 })
  expect(
    document.querySelector("#usage-balance-history-reading time")?.getAttribute("datetime"),
  ).toBe(dense[59]!.collected_at)
  fireEvent.keyDown(chart, { key: "ArrowRight" })
  expect(
    document.querySelector("#usage-balance-history-reading time")?.getAttribute("datetime"),
  ).toBe(dense[60]!.collected_at)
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

test("Usage keyboard zoom selects the middle half of the current domain", async () => {
  renderUsage([
    samples[0]!,
    {
      ...samples[0]!,
      collected_at: "2026-01-01T00:01:00.000Z",
      balance: 6,
      rate: 1.5,
    },
    samples[2]!,
    {
      ...samples[2]!,
      collected_at: "2026-01-01T00:03:00.000Z",
      balance: 10,
      rate: 3.5,
    },
  ])
  fireEvent.click(screen.getByRole("button", { name: "Usage" }))
  const balance = await screen.findByRole("img", { name: "Balance history" })
  const chart = screen.getByRole("button", { name: "Balance history. Drag to zoom" })
  const before = balance.getAttribute("data-domain")!
  const [startText, endText] = before.split("..")
  const start = Date.parse(startText!)
  const end = Date.parse(endText!)
  const expected = `${new Date(start + (end - start) / 4).toISOString()}..${new Date(
    end - (end - start) / 4,
  ).toISOString()}`

  fireEvent.keyDown(chart, { key: "Enter" })
  await waitFor(() =>
    expect(screen.getByRole("img", { name: "Balance history" }).getAttribute("data-domain")).toBe(
      expected,
    ),
  )

  fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }))
  fireEvent.keyDown(chart, { key: " " })
  await waitFor(() =>
    expect(screen.getByRole("img", { name: "Balance history" }).getAttribute("data-domain")).toBe(
      expected,
    ),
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

test("incomplete custom history range shows required-date guidance", async () => {
  const history = renderUsage()
  fireEvent.click(screen.getByRole("button", { name: "Usage" }))
  await screen.findByRole("img", { name: "Balance history" })
  const callsBefore = history.mock.calls.length

  fireEvent.change(screen.getByLabelText("Date range"), { target: { value: "custom" } })
  fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-01-01" } })

  expect(await screen.findByText("Choose both a start and end date to load history.")).toBeTruthy()
  expect(screen.queryByText("Loading history…")).toBeNull()
  expect(history).toHaveBeenCalledTimes(callsBefore)
})
