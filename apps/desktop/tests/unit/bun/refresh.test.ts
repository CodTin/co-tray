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

test("changing refresh interval reschedules one active timer immediately", async () => {
  vi.useFakeTimers()
  const balance = vi.fn(async () => 1)
  const scheduler = createRefresh(balance, async () => [])
  scheduler.start()
  await vi.advanceTimersByTimeAsync(10_000)

  scheduler.setRefreshInterval(30_000)
  await vi.advanceTimersByTimeAsync(29_999)
  expect(balance).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(balance).toHaveBeenCalledOnce()

  await vi.advanceTimersByTimeAsync(20_000)
  expect(balance).toHaveBeenCalledOnce()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(balance).toHaveBeenCalledTimes(2)

  scheduler.setRefreshInterval(60_000)
  await vi.advanceTimersByTimeAsync(59_999)
  expect(balance).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1)
  expect(balance).toHaveBeenCalledTimes(3)
  scheduler.stop()
  vi.useRealTimers()
})

test("manual refresh passes retry through one balance query", async () => {
  const balance = vi.fn(async (_manual: boolean) => 1)
  const scheduler = createRefresh(balance, async () => [])
  await scheduler.refresh(true)
  expect(balance).toHaveBeenCalledTimes(1)
  expect(balance.mock.calls[0]?.[0]).toBe(true)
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

test("manual and automatic refreshes share an in-flight request", async () => {
  let release!: (value: number) => void
  const balance = vi.fn(
    () =>
      new Promise<number>((resolve) => {
        release = resolve
      }),
  )
  const scheduler = createRefresh(balance, async () => [])
  const automatic = scheduler.refresh()
  const manual = scheduler.refresh(true)
  expect(manual).toBe(automatic)
  release(1)
  await Promise.all([automatic, manual])
  expect(balance).toHaveBeenCalledOnce()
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

test("invalidating exposes settlement for account transitions", async () => {
  let release!: (value: number) => void
  const scheduler = createRefresh(
    () =>
      new Promise<number>((resolve) => {
        release = resolve
      }),
    async () => [],
  )
  const old = scheduler.refresh()
  let settled = false
  scheduler.invalidate()
  const transition = scheduler.settle().then(() => {
    settled = true
  })
  expect(settled).toBe(false)
  release(4)
  await Promise.all([old, transition])
  expect(settled).toBe(true)
})
