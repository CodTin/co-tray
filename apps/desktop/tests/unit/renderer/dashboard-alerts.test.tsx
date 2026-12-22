import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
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
