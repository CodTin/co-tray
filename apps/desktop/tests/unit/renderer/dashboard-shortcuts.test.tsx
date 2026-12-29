import { cleanup, fireEvent, renderHook } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { useDashboardShortcuts } from "../../../src/renderer/dashboard-shortcuts"

function setup() {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true)
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false)
  const setPage = vi.fn()
  const actions = {
    setPage,
    refresh: vi.fn(),
    refreshing: false,
    closeDashboard: vi.fn(),
    quitApp: vi.fn(),
  }
  const view = renderHook(() => useDashboardShortcuts(actions))
  return { ...view, focus, hidden, setPage }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

test.each(["MetaLeft", "MetaRight"])("shows shortcuts only while %s is held", (code) => {
  const { result, setPage } = setup()
  expect(result.current).toBe(false)
  expect(fireEvent.keyDown(window, { key: "Meta", code, metaKey: true })).toBe(true)
  expect(result.current).toBe(true)
  expect(setPage).not.toHaveBeenCalled()
  expect(fireEvent.keyDown(window, { key: "2", metaKey: true })).toBe(false)
  expect(setPage).toHaveBeenCalledWith("Usage")
  fireEvent.keyUp(window, { key: "2", metaKey: true })
  expect(result.current).toBe(true)
  fireEvent.keyUp(window, { key: "Meta", code })
  expect(result.current).toBe(false)
})

test("losing focus or hiding the dashboard clears the hints without a keyup", () => {
  const { result, focus, hidden } = setup()
  fireEvent.keyDown(window, { key: "Meta" })
  expect(result.current).toBe(true)
  focus.mockReturnValue(false)
  fireEvent.blur(window)
  expect(result.current).toBe(false)
  fireEvent.keyDown(window, { key: "Meta" })
  expect(result.current).toBe(false)
  focus.mockReturnValue(true)
  fireEvent.keyDown(window, { key: "Meta" })
  expect(result.current).toBe(true)
  hidden.mockReturnValue(true)
  fireEvent(document, new Event("visibilitychange"))
  expect(result.current).toBe(false)
  fireEvent.keyDown(window, { key: "Meta" })
  expect(result.current).toBe(false)
})

test("tracks the remaining modifier and recovers from a missed release", () => {
  const { result } = setup()
  fireEvent.keyDown(window, { key: "Meta", code: "MetaLeft", metaKey: true })
  fireEvent.keyDown(window, { key: "Meta", code: "MetaRight", metaKey: true })
  fireEvent.keyUp(window, { key: "Meta", code: "MetaLeft", metaKey: true })
  expect(result.current).toBe(true)
  fireEvent.keyDown(window, { key: "Control", ctrlKey: true })
  expect(result.current).toBe(false)
})
