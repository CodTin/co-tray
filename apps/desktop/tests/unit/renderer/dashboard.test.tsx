import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { Dashboard } from "../../../src/renderer/dashboard"
import type { DesktopRPC } from "../../../src/rpc"

afterEach(cleanup)

test("dashboard shows shared metrics and clears the previous account on switch and sign out", async () => {
  type Update = DesktopRPC["webview"]["messages"]["refreshed"]
  let push: ((value: Update) => void) | undefined
  let reset: (() => void) | undefined
  const rpc = {
    request: {
      oauthSignedIn: vi.fn().mockResolvedValue(true),
      refreshPanel: vi.fn().mockResolvedValue({
        balance: {
          balance: 0,
          rate: 1.5,
          assignmentsCount: 2,
          updatedAt: "2026-01-01T12:00:00Z",
          rateUpdatedAt: "2026-01-01T12:01:00Z",
          assignmentsUpdatedAt: "2026-01-01T12:02:00Z",
        },
        sessions: { sessions: [] },
      }),
    },
  } as unknown as Parameters<typeof Dashboard>[0]["rpc"]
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
  expect(screen.getAllByText(/Last updated/)).toHaveLength(3)
  act(() => reset?.())
  expect(screen.queryByText("0.00 CU")).toBeNull()
  act(() => push?.({ balance: { balance: 9 } }))
  expect(screen.getByText("9.00 CU")).toBeTruthy()
  act(() => reset?.())
  expect(screen.queryByText("9.00 CU")).toBeNull()
})
