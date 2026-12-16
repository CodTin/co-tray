import { fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vite-plus/test'

const { requests } = vi.hoisted(() => ({
  requests: {
    refreshPanel: vi.fn(),
    platform: vi.fn().mockResolvedValue('test'),
    smoke: vi.fn().mockResolvedValue(false),
  },
}))
vi.mock('electrobun/view', () => ({
  Electroview: class {
    static defineRPC() {
      return { request: requests, send: { ready: vi.fn() } }
    }
  },
}))

test('retry refreshes sessions after balance clears the authentication gate', async () => {
  requests.refreshPanel.mockImplementation(async ({ manual }: { manual: boolean }) =>
    manual
      ? { balance: { balance: 5 }, sessions: { sessions: [] } }
      : {
          balance: { error: 'Colab authentication is required.' },
          sessions: { error: 'Sign in first' },
        },
  )
  document.body.innerHTML = '<div id="root"></div>'
  await import('./main')
  expect(await screen.findByText('Balance unknown.')).toBeTruthy()
  expect(screen.getByText(/authentication is required/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  await waitFor(() => expect(screen.getByText('No active sessions')).toBeTruthy())
  expect(screen.getByText('5.00 CU')).toBeTruthy()
  expect(requests.refreshPanel).toHaveBeenCalledTimes(2)
})

test('keeps the last successful balance and time through failures and recovers independently', async () => {
  requests.refreshPanel
    .mockResolvedValueOnce({
      balance: { balance: 12.5, updatedAt: '2026-01-01T12:00:00.000Z' },
      sessions: { sessions: [] },
    })
    .mockResolvedValueOnce({
      balance: { balance: 12.5, updatedAt: '2026-01-01T12:00:00.000Z', error: 'Offline' },
      sessions: { sessions: [] },
    })
    .mockResolvedValueOnce({
      balance: { balance: 7, updatedAt: '2026-01-01T12:01:00.000Z' },
      sessions: { error: 'Sessions unavailable' },
    })
  document.body.innerHTML = '<div id="root"></div>'
  vi.resetModules()
  await import('./main')
  expect(await screen.findByText('12.50 CU')).toBeTruthy()
  const time = screen.getByText(/Last updated/).textContent
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByText(/Offline/)).toBeTruthy()
  expect(screen.getByText('12.50 CU')).toBeTruthy()
  expect(screen.getByText(/Last updated/).textContent).toBe(time)
  expect(screen.getByText(/Stale/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
  expect(await screen.findByText('7.00 CU')).toBeTruthy()
  expect(screen.queryByText(/Offline/)).toBeNull()
  expect(screen.getByText(/Sessions unavailable/)).toBeTruthy()
  expect(screen.getByText(/Last updated/).textContent).not.toBe(time)
})
