import { fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vite-plus/test'

const { requests } = vi.hoisted(() => ({
  requests: {
    balance: vi.fn(),
    retryBalance: vi.fn(),
    sessions: vi.fn(),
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
  let authenticated = false
  requests.balance.mockResolvedValue({ error: 'Colab authentication is required.' })
  requests.retryBalance.mockImplementation(async () => {
    authenticated = true
    return { balance: 5 }
  })
  requests.sessions.mockImplementation(async () =>
    authenticated ? { sessions: [] } : { error: 'Sign in first' },
  )
  document.body.innerHTML = '<div id="root"></div>'
  await import('./main')
  fireEvent.click(await screen.findByRole('button', { name: 'Retry balance' }))
  await waitFor(() => expect(screen.getByText('No active sessions')).toBeTruthy())
  expect(screen.getByText('5.00 CU')).toBeTruthy()
  expect(requests.sessions).toHaveBeenCalledTimes(2)
})
