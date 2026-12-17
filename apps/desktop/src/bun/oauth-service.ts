import { createOAuth } from './oauth'
import { createColabData } from './colab-data'
import { oauthLogin } from './oauth-login'
import { requestOAuthToken } from './oauth-token'

type Store = {
  load: () => Promise<string | undefined>
  save: (token: string) => Promise<void>
}

export function createOAuthService(
  clientId: string,
  store: Store,
  open: (url: string) => Promise<void>,
) {
  const shutdown = new AbortController()
  const options = {
    clientId,
    ...store,
    signal: shutdown.signal,
    request: (params: URLSearchParams) => requestOAuthToken(params, undefined, shutdown.signal),
  }
  const credentials = createOAuth(options)
  const data = createColabData(() => credentials.token())
  return {
    stop: () => {
      shutdown.abort()
      data.stop()
    },
    signIn: () => oauthLogin({ ...options, open }),
    balance: () => data.balance(),
    sessions: (names: Record<string, string> = {}) => data.sessions(names),
  }
}
