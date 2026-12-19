import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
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
      sidebarCollapsed: async () => false,
      setSidebarCollapsed: async () => {},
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

test("dashboard offers ordered navigation and remembers the sidebar size on reopening", async () => {
  let saved = false
  const rpc = {
    request: {
      oauthSignedIn: () => Promise.resolve(false),
      sidebarCollapsed: async () => saved,
      setSidebarCollapsed: async ({ collapsed }: { collapsed: boolean }) => {
        saved = collapsed
      },
    },
  } as unknown as Parameters<typeof Dashboard>[0]["rpc"]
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
  const rpc = {
    request: {
      oauthSignedIn: () => Promise.resolve(false),
      sidebarCollapsed: async () => false,
      setSidebarCollapsed: async () => {},
    },
  } as unknown as Parameters<typeof Dashboard>[0]["rpc"]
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
  fireEvent.click(screen.getByRole("button", { name: "Sessions" }))
  fireEvent.change(screen.getByLabelText("Filter"), { target: { value: "GPU" } })
  fireEvent.change(screen.getByLabelText("Selection"), { target: { value: "second" } })
  const sessions = screen.getByRole("region", { name: "Sessions page" })
  sessions.scrollTop = 120
  fireEvent.click(screen.getByRole("button", { name: "Usage" }))
  fireEvent.click(screen.getByRole("button", { name: "Sessions" }))
  expect((screen.getByLabelText("Filter") as HTMLInputElement).value).toBe("GPU")
  expect((screen.getByLabelText("Selection") as HTMLSelectElement).value).toBe("second")
  expect(sessions.scrollTop).toBe(120)
  act(() => reset?.())
  expect((screen.getByLabelText("Filter") as HTMLInputElement).value).toBe("")
  expect((screen.getByLabelText("Selection") as HTMLSelectElement).value).toBe("first")
  expect(screen.getByRole("region", { name: "Sessions page" }).scrollTop).toBe(0)
  view.unmount()
  render(<Dashboard rpc={rpc} subscribe={subscribe} pageContent={content} />)
  expect(screen.getByRole("button", { name: "Overview" }).getAttribute("aria-current")).toBe("page")
})
