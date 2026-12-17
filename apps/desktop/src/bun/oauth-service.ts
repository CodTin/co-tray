import { createOAuth } from './oauth'
import { createColabData } from './colab-data'
import { oauthLogin } from './oauth-login'
import { requestOAuthToken } from './oauth-token'

type Store = {
  load: () => Promise<string | undefined>
  save: (token: string) => Promise<void>
  delete: () => Promise<void>
}

export function createOAuthService(
  clientId: string,
  store: Store,
  open: (url: string) => Promise<void>,
) {
  let writes = Promise.resolve()
  let generation = 0
  let closed = false
  function makeSession() {
    const current = generation
    const shutdown = new AbortController()
    const options = {
      clientId,
      load: store.load,
      save: (token: string) => {
        const write = writes.then(async () => {
          if (current !== generation || shutdown.signal.aborted)
            throw new Error('Sign in cancelled')
          await store.save(token)
        })
        writes = write.catch(() => {})
        return write
      },
      signal: shutdown.signal,
      request: (params: URLSearchParams) => requestOAuthToken(params, undefined, shutdown.signal),
    }
    const credentials = createOAuth(options)
    const data = createColabData(() => credentials.token())
    return { shutdown, options, data }
  }
  let session = makeSession()
  const invalidate = () => {
    generation++
    session.shutdown.abort()
    session.data.stop()
  }
  return {
    stop: () => {
      closed = true
      invalidate()
    },
    async signOut() {
      invalidate()
      const current = generation
      const deletion = writes.then(() => store.delete())
      writes = deletion.catch(() => {})
      await deletion
      if (!closed && current === generation) session = makeSession()
    },
    signIn: () => {
      if (closed) throw new Error('Service stopped')
      return oauthLogin({ ...session.options, open })
    },
    balance: () => session.data.balance(),
    sessions: (names: Record<string, string> = {}) => session.data.sessions(names),
  }
}
