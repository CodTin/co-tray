import { cleanup, fireEvent, render, screen, act } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { Sessions } from "../../../src/renderer/sessions"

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
