import { createColabData } from "./colab-data"
import { createOAuth } from "./oauth"
import { oauthLogin } from "./oauth-login"
import { requestOAuthToken } from "./oauth-token"

type Store = {
  load: () => Promise<string | undefined>
  save: (token: string) => Promise<void>
  delete: () => Promise<void>
}

export function createOAuthService(
  initialClientId: string,
  store: Store,
  open: (url: string) => Promise<void>,
) {
  let clientId = initialClientId
  let clientSecret: string | undefined
  let changing = false
  let signingIn = false
  let loginAbort: AbortController | undefined
  let writes = Promise.resolve()
  let generation = 0
  let closed = false
  function makeSession() {
    const current = generation
    const shutdown = new AbortController()
    const options = {
      clientId,
      get clientSecret() {
        return clientSecret
      },
      load: store.load,
      save: (token: string) => {
        const write = writes.then(async () => {
          if (current !== generation || shutdown.signal.aborted)
            throw new Error("Sign in cancelled")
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
      if (changing) throw new Error("Service unavailable")
      invalidate()
      const current = generation
      const deletion = writes.then(() => store.delete())
      writes = deletion.catch(() => {})
      await deletion
      if (!closed && current === generation) session = makeSession()
    },
    setClientSecret: (value: string | undefined) => {
      clientSecret = value
    },
    cancelSignIn: () => loginAbort?.abort(),
    signIn: async () => {
      if (closed || changing || signingIn) throw new Error("Service unavailable")
      signingIn = true
      loginAbort = new AbortController()
      try {
        const current = generation
        await oauthLogin({
          ...session.options,
          open,
          save: (token, signal) => {
            const write = writes.then(async () => {
              if (signal.aborted || current !== generation) throw new Error("Sign in cancelled")
              const previous = await store.load()
              if (signal.aborted || current !== generation) throw new Error("Sign in cancelled")
              await store.save(token)
              if (signal.aborted || current !== generation) {
                if (previous) await store.save(previous)
                else await store.delete()
                throw new Error("Sign in cancelled")
              }
            })
            writes = write.catch(() => {})
            return write
          },
          signal: AbortSignal.any([session.shutdown.signal, loginAbort.signal]),
        })
        if (current !== generation || closed) throw new Error("Sign in cancelled")
        invalidate()
        session = makeSession()
      } finally {
        await writes
        signingIn = false
        loginAbort = undefined
      }
    },
    async changeClientId(next: string) {
      if (closed || changing) throw new Error("Service unavailable")
      if (next === clientId) return
      changing = true
      try {
        invalidate()
        const deletion = writes.then(() => store.delete())
        writes = deletion.catch(() => {})
        await deletion
        if (closed) throw new Error("Service stopped")
        clientId = next
        session = makeSession()
      } finally {
        changing = false
      }
    },
    balance: () =>
      changing ? Promise.resolve({ error: "Service unavailable" }) : session.data.balance(),
    sessions: (names: Record<string, string> = {}) =>
      changing ? Promise.resolve({ error: "Service unavailable" }) : session.data.sessions(names),
  }
}
