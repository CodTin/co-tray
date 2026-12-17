import { expect, test } from 'vite-plus/test'
import { createOAuth } from './oauth'

test('concurrent refreshes share one token request', async () => {
  let calls = 0
  let saved = ''
  const oauth = createOAuth({
    clientId: 'client',
    load: async () => 'refresh',
    save: async (value) => {
      saved = value
    },
    request: async () => {
      calls++
      return { access_token: 'access', expires_in: 3600, refresh_token: 'new-refresh' }
    },
  })
  expect(await Promise.all([oauth.token(), oauth.token()])).toEqual(['access', 'access'])
  expect(calls).toBe(1)
  expect(saved).toBe('new-refresh')
})
