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
  const options = { clientId, ...store, request: requestOAuthToken }
  const credentials = createOAuth(options)
  const data = createColabData(() => credentials.token())
  return {
    signIn: () => oauthLogin({ ...options, open }),
    balance: () => data.balance(),
    sessions: (names: Record<string, string> = {}) => data.sessions(names),
  }
}
