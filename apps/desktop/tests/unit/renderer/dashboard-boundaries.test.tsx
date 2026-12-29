import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { ResourcesPage } from "../../../src/renderer/dashboard-resources"
import { UsagePage } from "../../../src/renderer/dashboard-usage"

afterEach(cleanup)

const displayError = (message?: string) => message ?? ""

test("Resources ignores a response from an older account generation", async () => {
  let releaseOld!: (value: { listed: boolean; specs: unknown[] }) => void
  let releaseNew!: (value: { listed: boolean; specs: unknown[] }) => void
  const runtimeSpecs = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<{ listed: boolean; specs: unknown[] }>((resolve) => {
          releaseOld = resolve
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise<{ listed: boolean; specs: unknown[] }>((resolve) => {
          releaseNew = resolve
        }),
    )
  const rpc = { request: { runtimeSpecs } } as unknown as Parameters<typeof ResourcesPage>[0]["rpc"]
  const { rerender } = render(
    <ResourcesPage
      rpc={rpc}
      active
      signedIn
      accountGeneration={1}
      refreshKey={0}
      zh={false}
      displayError={displayError}
    />,
  )
  await waitFor(() => expect(runtimeSpecs).toHaveBeenCalledTimes(1))

  rerender(
    <ResourcesPage
      rpc={rpc}
      active
      signedIn
      accountGeneration={2}
      refreshKey={0}
      zh={false}
      displayError={displayError}
    />,
  )
  await waitFor(() => expect(runtimeSpecs).toHaveBeenCalledTimes(2))

  await act(async () => {
    releaseOld({
      listed: true,
      specs: [{ variant: "VARIANT_GPU", accelerator: "OLD", shape: "SHAPE_STANDARD" }],
    })
  })
  expect(screen.queryByText("OLD")).toBeNull()

  await act(async () => {
    releaseNew({
      listed: true,
      specs: [{ variant: "VARIANT_GPU", accelerator: "NEW", shape: "SHAPE_STANDARD" }],
    })
  })
  expect(screen.getByText("NEW")).toBeTruthy()
})

test("Usage ignores a response from an older account generation", async () => {
  let releaseOld!: (value: unknown) => void
  let releaseNew!: (value: unknown) => void
  const history = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseOld = resolve
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseNew = resolve
        }),
    )
  const rpc = { request: { history } } as unknown as Parameters<typeof UsagePage>[0]["rpc"]
  const props = {
    rpc,
    active: true,
    signedIn: true,
    refreshKey: 0,
    zh: false,
    navigationIntent: null,
    displayError,
  } as const
  const { rerender } = render(<UsagePage {...props} accountGeneration={1} />)
  await waitFor(() => expect(history).toHaveBeenCalledTimes(1))

  rerender(<UsagePage {...props} accountGeneration={2} />)
  await waitFor(() => expect(history).toHaveBeenCalledTimes(2))

  await act(async () => {
    releaseOld({
      balances: [],
      samples: [
        {
          collected_at: "2026-01-01T00:00:00.000Z",
          balance: 1,
          rate: 1,
          balance_valid: 1,
          rate_valid: 1,
          balance_error: null,
          rate_error: null,
        },
      ],
      sessions: [],
    })
  })
  expect(screen.queryByRole("img", { name: "Balance history" })).toBeNull()

  await act(async () => {
    releaseNew({ balances: [], samples: [], sessions: [] })
  })
  expect(await screen.findByText("No history for this date range yet.")).toBeTruthy()
})

test("resource columns sort by displayed values and expose the current direction", async () => {
  const runtimeSpecs = async () => ({
    listed: true,
    specs: ["V10", "V2"].map((accelerator) => ({
      variant: "VARIANT_TPU",
      accelerator,
      shape: "SHAPE_STANDARD",
    })),
  })
  const rpc = { request: { runtimeSpecs } } as unknown as Parameters<typeof ResourcesPage>[0]["rpc"]
  render(
    <ResourcesPage
      active
      signedIn
      rpc={rpc}
      accountGeneration={1}
      refreshKey={0}
      zh
      displayError={displayError}
    />,
  )
  const model = await screen.findByRole("button", { name: "型号" })
  const order = () =>
    screen
      .getAllByRole("row")
      .slice(1)
      .map((row) => row.firstChild?.textContent)
  expect(order()).toEqual(["V10", "V2"])
  fireEvent.click(model)
  expect(order()).toEqual(["V2", "V10"])
  expect(model.closest("th")?.getAttribute("aria-sort")).toBe("ascending")
  fireEvent.click(model)
  expect(order()).toEqual(["V10", "V2"])
  expect(model.closest("th")?.getAttribute("aria-sort")).toBe("descending")
})
