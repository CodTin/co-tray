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
  fireEvent.click(await screen.findByRole('button', { name: 'Retry balance' }))
  await waitFor(() => expect(screen.getByText('No active sessions')).toBeTruthy())
  expect(screen.getByText('5.00 CU')).toBeTruthy()
  expect(requests.refreshPanel).toHaveBeenCalledTimes(2)
})
