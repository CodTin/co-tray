import { expect, test, vi } from "vite-plus/test"

import { createRefresh } from "../../../src/bun/refresh"

test("refreshes every minute until stopped and merges concurrent requests", async () => {
  vi.useFakeTimers()
  const balance = vi.fn(async () => 1)
  const sessions = vi.fn(async () => [])
  const onUpdate = vi.fn()
  const scheduler = createRefresh(balance, sessions, onUpdate)
  scheduler.start()
  const first = scheduler.refresh()
  expect(scheduler.refresh()).toBe(first)
  await first
  await vi.advanceTimersByTimeAsync(60_000)
  expect(onUpdate).toHaveBeenCalledWith({ balance: 1 })
  expect(onUpdate).toHaveBeenCalledWith({ sessions: [] })
  expect(balance).toHaveBeenCalledTimes(2)
  expect(sessions).toHaveBeenCalledTimes(2)
  scheduler.stop()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(balance).toHaveBeenCalledTimes(2)
  vi.useRealTimers()
})

test("manual refresh passes retry through one balance query", async () => {
  const balance = vi.fn(async (_manual: boolean) => 1)
  const scheduler = createRefresh(balance, async () => [])
  await scheduler.refresh(true)
  expect(balance).toHaveBeenCalledTimes(1)
  expect(balance).toHaveBeenCalledWith(true)
})

test("repeated manual refresh shares the in-flight request", async () => {
  let release!: (value: number) => void
  const balance = vi.fn(
    () =>
      new Promise<number>((resolve) => {
        release = resolve
      }),
  )
  const scheduler = createRefresh(balance, async () => [])
  const first = scheduler.refresh(true)
  expect(scheduler.refresh(true)).toBe(first)
  release(1)
  await first
  expect(balance).toHaveBeenCalledTimes(1)
})

test("publishes partial results and preserves overlapping manual retry", async () => {
  let release!: (value: number) => void
  const balance = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          release = resolve
        }),
    )
    .mockResolvedValue(2)
  const updates = vi.fn()
  const scheduler = createRefresh(balance, async () => ["ready"], updates)
  const first = scheduler.refresh()
  const retry = scheduler.refresh(true)
  await Promise.resolve()
  expect(updates).toHaveBeenCalledWith({ sessions: ["ready"] })
  release(1)
  await first
  await retry
  expect(balance).toHaveBeenLastCalledWith(true)
})

test("invalidating clears cached state and ignores old results", async () => {
  let release!: (value: number) => void
  const update = vi.fn()
  const reset = vi.fn()
  const scheduler = createRefresh(
    () =>
      new Promise<number>((resolve) => {
        release = resolve
      }),
    async () => [],
    update,
    reset,
  )
  const old = scheduler.refresh()
  scheduler.invalidate()
  expect(reset).toHaveBeenCalledOnce()
  release(3)
  await old
  expect(update).not.toHaveBeenCalled()
})
