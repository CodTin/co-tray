import { expect, test, vi } from 'vite-plus/test'
import { createRefresh } from './refresh'

test('refreshes every minute until stopped and merges concurrent requests', async () => {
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
  expect(onUpdate).toHaveBeenCalledWith({ balance: 1, sessions: [] })
  expect(balance).toHaveBeenCalledTimes(2)
  expect(sessions).toHaveBeenCalledTimes(2)
  scheduler.stop()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(balance).toHaveBeenCalledTimes(2)
  vi.useRealTimers()
})
