import { cleanup, fireEvent, render, screen, act } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { SessionBrowser, Sessions } from "../../../src/renderer/sessions"

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})
test("session details reveal the full identity and blank names have a fallback", () => {
  render(
    <Sessions
      updatedAt={null}
      frozenAt={null}
      rows={[
        { name: "   ", endpoint: "long-endpoint-12345678", hardware: "NVIDIA A100-SXM4-80GB" },
      ]}
    />,
  )
  fireEvent.click(screen.getByRole("button", { name: /Details for Unnamed session/ }))
  expect(screen.getByRole("region", { name: "Session details" }).textContent).toContain(
    "long-endpoint-12345678",
  )
  expect(screen.getByRole("region", { name: "Session details" }).textContent).toContain(
    "NVIDIA A100-SXM4-80GB",
  )
  fireEvent.click(screen.getByRole("button", { name: "Close" }))
  expect(screen.queryByRole("region", { name: "Session details" })).toBeNull()
})
test("multiple sessions share one timer and frozen values stay unchanged", async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-01-01T01:00:00Z"))
  const rows = ["one", "two"].map((endpoint) => ({
    name: endpoint,
    endpoint,
    hardware: "GPU",
    createdAt: "2026-01-01T00:00:00Z",
  }))
  const view = render(<Sessions updatedAt={Date.now()} frozenAt={null} rows={rows} />)
  expect(vi.getTimerCount()).toBe(1)
  await act(async () => {
    vi.advanceTimersByTime(1000)
  })
  expect(screen.getAllByText("01:00:01")).toHaveLength(2)
  view.rerender(
    <Sessions updatedAt={Date.now()} frozenAt={Date.parse("2026-01-01T01:00:00Z")} rows={rows} />,
  )
  await act(async () => {
    vi.advanceTimersByTime(1000)
  })
  expect(screen.getAllByText("01:00:00")).toHaveLength(2)
})

test("history keeps same-name IDs separate and shows status and unknown duration", () => {
  render(
    <Sessions
      view="history"
      updatedAt={null}
      frozenAt={null}
      rows={[
        {
          name: "same",
          endpoint: "runtime-one",
          hardware: "A100 80GB",
          firstObservedAt: "2026-01-01T00:00:00Z",
          lastObservedAt: "2026-01-01T01:00:00Z",
          status: "Last seen",
        },
        {
          name: "same",
          endpoint: "runtime-two",
          hardware: "CPU",
          firstObservedAt: "2026-01-01T00:00:00Z",
          lastObservedAt: "2026-01-01T01:00:00Z",
          status: "Ended",
        },
      ]}
    />,
  )
  expect(screen.getByRole("columnheader", { name: "First seen" })).toBeTruthy()
  expect(screen.getByRole("columnheader", { name: "Status" })).toBeTruthy()
  expect(screen.getAllByText("same")).toHaveLength(2)
  expect(screen.getByText("runtime-one")).toBeTruthy()
  expect(screen.getByText("runtime-two")).toBeTruthy()
  expect(screen.getAllByText("Last seen").length).toBeGreaterThanOrEqual(2)
  expect(screen.getByText("Ended")).toBeTruthy()
  expect(screen.getAllByText("Unknown").length).toBeGreaterThanOrEqual(2)
})

test("ended history duration uses only reliable start and end", () => {
  render(
    <Sessions
      view="history"
      updatedAt={null}
      frozenAt={null}
      rows={[
        {
          name: "ended",
          endpoint: "runtime-ended",
          hardware: "T4",
          createdAt: "2026-01-01T00:00:00Z",
          endedAt: "2026-01-01T01:02:03Z",
          status: "Ended",
        },
      ]}
    />,
  )
  expect(screen.getByText("01:02:03")).toBeTruthy()
})
test("session browser combines name, type, model, and observation date filters", () => {
  render(
    <SessionBrowser
      view="history"
      rows={[
        {
          name: "Training A",
          endpoint: "runtime-gpu",
          hardware: "A100",
          firstObservedAt: "2026-01-02T10:00:00Z",
          lastObservedAt: "2026-01-03T10:00:00Z",
          status: "Last seen",
        },
        {
          name: "Training A",
          endpoint: "runtime-cpu",
          hardware: "CPU",
          firstObservedAt: "2026-01-02T10:00:00Z",
          lastObservedAt: "2026-01-03T10:00:00Z",
          status: "Last seen",
        },
        {
          name: "Evaluation",
          endpoint: "runtime-other",
          hardware: "T4",
          firstObservedAt: "2026-01-10T10:00:00Z",
          lastObservedAt: "2026-01-10T11:00:00Z",
          status: "Ended",
        },
      ]}
    />,
  )

  fireEvent.change(document.querySelector('input[data-dashboard-search="true"]')!, {
    target: { value: "training" },
  })
  fireEvent.change(screen.getByLabelText("Type"), { target: { value: "GPU" } })
  fireEvent.change(screen.getByLabelText("Model"), { target: { value: "A100" } })
  fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-01-02" } })
  fireEvent.change(screen.getByLabelText("To date"), { target: { value: "2026-01-03" } })

  expect(screen.getByText("runtime-gpu")).toBeTruthy()
  expect(screen.queryByText("runtime-cpu")).toBeNull()
  expect(screen.queryByText("runtime-other")).toBeNull()
  expect(screen.getByRole("region", { name: "Hardware distribution" }).textContent).toContain(
    "1 distinct endpoint",
  )
  expect(screen.getByRole("region", { name: "Hardware distribution" }).textContent).toContain(
    "Utilization is not estimated",
  )
})

test("session browser de-duplicates observations by endpoint, shows empty state, and resets", () => {
  render(
    <SessionBrowser
      view="history"
      rows={[
        {
          name: "same",
          endpoint: "runtime-one",
          hardware: "A100",
          firstObservedAt: "2026-01-01T00:00:00Z",
          lastObservedAt: "2026-01-02T00:00:00Z",
          status: "Last seen",
        },
        {
          name: "same",
          endpoint: "runtime-one",
          hardware: "A100",
          firstObservedAt: "2026-01-01T00:00:00Z",
          lastObservedAt: "2026-01-02T00:00:00Z",
          status: "Last seen",
        },
        {
          name: "same",
          endpoint: "runtime-two",
          hardware: "A100",
          firstObservedAt: "2026-01-01T00:00:00Z",
          lastObservedAt: "2026-01-02T00:00:00Z",
          status: "Last seen",
        },
      ]}
    />,
  )

  expect(screen.getAllByText("same")).toHaveLength(2)
  expect(screen.getByRole("region", { name: "Hardware distribution" }).textContent).toContain(
    "2 distinct endpoints",
  )
  const sessionFilterSearch = document.querySelector(
    'input[data-dashboard-search="true"]',
  ) as HTMLInputElement
  fireEvent.change(sessionFilterSearch, {
    target: { value: "missing" },
  })
  expect(screen.getByText("No sessions match these filters.")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Reset filters" }))
  expect(sessionFilterSearch.value).toBe("")
  expect(screen.getAllByText("same")).toHaveLength(2)
})

test("reset clears every session filter", () => {
  render(
    <SessionBrowser
      rows={[
        {
          name: "alpha",
          endpoint: "one",
          hardware: "A100",
          firstObservedAt: "2026-01-01T00:00:00Z",
          lastObservedAt: "2026-01-02T00:00:00Z",
        },
      ]}
    />,
  )
  fireEvent.change(screen.getByLabelText("Search sessions"), { target: { value: "alpha" } })
  fireEvent.change(screen.getByLabelText("Type"), { target: { value: "GPU" } })
  fireEvent.change(screen.getByLabelText("Model"), { target: { value: "A100" } })
  fireEvent.change(screen.getByLabelText("From date"), { target: { value: "2026-01-01" } })
  fireEvent.change(screen.getByLabelText("To date"), { target: { value: "2026-01-02" } })
  fireEvent.click(screen.getByRole("button", { name: "Reset filters" }))
  expect((screen.getByLabelText("Search sessions") as HTMLInputElement).value).toBe("")
  expect((screen.getByLabelText("Type") as HTMLSelectElement).value).toBe("")
  expect((screen.getByLabelText("Model") as HTMLSelectElement).value).toBe("")
  expect((screen.getByLabelText("From date") as HTMLInputElement).value).toBe("")
  expect((screen.getByLabelText("To date") as HTMLInputElement).value).toBe("")
})

test("session browser renders backend distribution for the selected observation range", () => {
  render(
    <SessionBrowser
      view="history"
      rows={[{ name: "alpha", endpoint: "one", hardware: "T4" }]}
      hardwareDistribution={{
        scope: { start: "2026-01-01T00:00:00.000Z" },
        totalEndpoints: 1,
        byType: { CPU: 1 },
        byModel: { CPU: 1 },
        endpoints: [{ endpoint: "one", hardware: "CPU" }],
      }}
    />,
  )
  const region = screen.getByRole("region", { name: "Hardware distribution" })
  expect(region.textContent).toContain("CPU: 1")
  expect(region.textContent).not.toContain("GPU: 1")
})

test("session details show verified runtime metadata and unknown fallback", () => {
  render(
    <Sessions
      updatedAt={null}
      frozenAt={null}
      rows={[
        {
          name: "verified",
          endpoint: "endpoint-a",
          hardware: "T4",
          runtimeId: "runtimes/runtime-a",
          runtimeSpec: { variant: "VARIANT_GPU", accelerator: "T4", shape: "SHAPE_STANDARD" },
          runtimeVersion: "2026.01",
          runtimeMapping: "verified",
        },
        { name: "unknown", endpoint: "endpoint-b", hardware: "CPU" },
      ]}
    />,
  )
  fireEvent.click(screen.getByRole("button", { name: /Details for verified/ }))
  const details = screen.getByRole("region", { name: "Session details" })
  expect(details.textContent).toContain("Runtime ID: runtimes/runtime-a")
  expect(details.textContent).toContain("Specs: VARIANT_GPU / T4 / SHAPE_STANDARD")
  expect(details.textContent).toContain("Version: 2026.01")
  fireEvent.click(screen.getByRole("button", { name: "Close" }))
  fireEvent.click(screen.getByRole("button", { name: /Details for unknown/ }))
  expect(screen.getByRole("region", { name: "Session details" }).textContent).toContain(
    "Runtime ID: Unknown",
  )
  expect(screen.getByRole("region", { name: "Session details" }).textContent).toContain(
    "Specs: Unknown",
  )
  expect(screen.getByRole("region", { name: "Session details" }).textContent).toContain(
    "Version: Unknown",
  )
})

test("closing details keeps search filter and selected row state", () => {
  render(
    <Sessions
      updatedAt={null}
      frozenAt={null}
      rows={[
        { name: "alpha", endpoint: "endpoint-a", hardware: "CPU" },
        { name: "beta", endpoint: "endpoint-b", hardware: "GPU" },
      ]}
    />,
  )
  const search = screen.getByRole("searchbox", { name: "Search sessions" })
  fireEvent.change(search, { target: { value: "alpha" } })
  expect(screen.queryByRole("button", { name: /Details for beta/ })).toBeNull()
  const alpha = screen.getByRole("button", { name: /Details for alpha/ })
  const list = document.querySelector(".sessions") as HTMLDivElement
  list.scrollTop = 37
  fireEvent.click(alpha)
  fireEvent.click(screen.getByRole("button", { name: "Close" }))
  expect(
    (screen.getByRole("searchbox", { name: "Search sessions" }) as HTMLInputElement).value,
  ).toBe("alpha")
  expect(alpha.getAttribute("aria-pressed")).toBe("true")
  expect(list.scrollTop).toBe(37)
})

test("compact sessions localize columns and let users recover metadata and empty filters", () => {
  render(
    <Sessions
      zh
      updatedAt={null}
      frozenAt={null}
      rows={[{ name: "模型", endpoint: "runtime-1234", hardware: "GPU", runtimeVersion: "v1" }]}
    />,
  )
  expect(screen.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual([
    "名称",
    "硬件",
    "时长",
  ])
  expect(screen.getByText("未知")).toBeTruthy()
  const trigger = screen.getByRole("button", { name: /查看详情 模型/ })
  fireEvent.click(trigger)
  const details = screen.getByRole("region", { name: "会话详情" })
  expect(details.textContent).toContain("版本: v1")
  expect(details.textContent).toContain("首次观测: 未知")
  fireEvent.keyDown(window, { key: "Escape" })
  expect(document.activeElement).toBe(trigger)
  fireEvent.change(screen.getByRole("searchbox", { name: "搜索会话" }), {
    target: { value: "missing" },
  })
  expect(screen.getByText("没有符合筛选条件的会话。")).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "重置筛选" }))
  expect(screen.getByText("模型")).toBeTruthy()
})

test("session history sorts by the displayed observation or reliable duration, keeping unknowns last", () => {
  render(
    <SessionBrowser
      view="history"
      rows={[
        {
          name: "Short",
          endpoint: "a",
          hardware: "CPU",
          lastObservedAt: "2026-01-01T01:00:00Z",
          createdAt: "2026-01-01T00:00:00Z",
          endedAt: "2026-01-01T01:00:00Z",
        },
        {
          name: "Long",
          endpoint: "b",
          hardware: "GPU",
          lastObservedAt: "2026-01-02T02:00:00Z",
          createdAt: "2026-01-02T00:00:00Z",
          endedAt: "2026-01-02T02:00:00Z",
        },
        { name: "Unconfirmed", endpoint: "c", hardware: "GPU", createdAt: "2025-12-31T00:00:00Z" },
      ]}
    />,
  )
  const rows = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.querySelector("b")?.textContent)
  expect(rows()).toEqual(["Long", "Short", "Unconfirmed"])
  fireEvent.click(screen.getByRole("button", { name: "Last seen" }))
  expect(rows()).toEqual(["Short", "Long", "Unconfirmed"])
  const duration = screen.getByRole("button", { name: "Duration" })
  fireEvent.click(duration)
  expect(rows()).toEqual(["Short", "Long", "Unconfirmed"])
  fireEvent.click(duration)
  expect(rows()).toEqual(["Long", "Short", "Unconfirmed"])
  expect(screen.getByRole("columnheader", { name: "Duration" }).getAttribute("aria-sort")).toBe(
    "descending",
  )
})
