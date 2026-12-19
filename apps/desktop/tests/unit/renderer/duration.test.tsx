import { render, screen, act, cleanup } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { Duration } from "../../../src/renderer/duration"

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

test("duration ticks for reliable times and hides estimates", () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date("2026-01-01T01:00:00Z"))
  render(
    <>
      <Duration createdAt="2026-01-01T00:00:01Z" estimated />
      <Duration createdAt="2026-01-01T00:00:01Z" />
      <Duration />
    </>,
  )
  expect(screen.getByText("00:59:59")).toBeTruthy()
  expect(screen.getAllByText("Unknown")).toHaveLength(2)
  act(() => {
    vi.advanceTimersByTime(1000)
  })
  expect(screen.getByText("01:00:00")).toBeTruthy()
})
