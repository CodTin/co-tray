import { createHash } from "node:crypto"

import { createColabData } from "./colab-data"
import { createOAuth } from "./oauth"
import { oauthLogin } from "./oauth-login"
import { requestOAuthToken } from "./oauth-token"

type Identity = { id: string; email: string }

async function getIdentity(token: string, signal: AbortSignal): Promise<Identity> {
  const response = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  })
  if (!response.ok) throw new Error("Unable to verify Google identity")
  const value: unknown = await response.json()
  if (
    !value ||
    typeof value !== "object" ||
    !("sub" in value) ||
    typeof value.sub !== "string" ||
    !value.sub ||
    !("email" in value) ||
    typeof value.email !== "string" ||
    !value.email ||
    !("email_verified" in value) ||
    value.email_verified !== true
  )
    throw new Error("Unable to verify Google identity")
  return { id: value.sub, email: value.email }
}

type Store = {
  load: () => Promise<string | undefined>
  save: (token: string) => Promise<void>
  delete: () => Promise<void>
  loadIdentity?: () => Promise<string | undefined>
  saveIdentity?: (value: string) => Promise<void>
  deleteIdentity?: () => Promise<void>
}

function credentialFingerprint(clientId: string, token: string) {
  return createHash("sha256")
    .update(JSON.stringify([clientId, token]))
    .digest("hex")
}

export function createOAuthService(
  initialClientId: string,
  store: Store,
  open: (url: string) => Promise<void>,
) {
  let clientId = initialClientId
  let clientSecret: string | undefined
  let secretLoader: (() => Promise<string | undefined>) | undefined
  let secretPending: Promise<void> | undefined
  let secretGeneration = 0
  let changing = false
  let signingIn = false
  let candidateCommitted = false
  let loginAbort: AbortController | undefined
  let writes = Promise.resolve()
  let generation = 0
  let closed = false
  function invalidateSecretRead() {
    secretGeneration++
    secretPending = undefined
  }
  async function ensureClientSecret(current: number, signal: AbortSignal) {
    signal.throwIfAborted()
    if (!secretLoader) return
    const load = secretLoader
    if (!secretPending) {
      const secretCurrent = secretGeneration
      const operation = (async () => {
        const value = await load()
        if (
          closed ||
          current !== generation ||
          secretCurrent !== secretGeneration ||
          secretLoader !== load
        )
          throw new Error("Service unavailable")
        clientSecret = value
        secretLoader = undefined
      })().finally(() => {
        if (secretPending === operation) secretPending = undefined
      })
      secretPending = operation
    }
    const pending = secretPending
    await new Promise<void>((resolve, reject) => {
      const abort = () => reject(signal.reason)
      signal.addEventListener("abort", abort, { once: true })
      pending.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort))
      if (signal.aborted) abort()
    })
    if (closed || current !== generation || signal.aborted) throw new Error("Service unavailable")
  }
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
          if (current !== generation || shutdown.signal.aborted || candidateCommitted)
            throw new Error("Sign in cancelled")
          await store.save(token)
        })
        writes = write.catch(() => {})
        return write
      },
      signal: shutdown.signal,
      request: async (params: URLSearchParams) => {
        await ensureClientSecret(current, shutdown.signal)
        if (clientSecret && !params.has("client_secret")) params.set("client_secret", clientSecret)
        return requestOAuthToken(params, undefined, shutdown.signal)
      },
    }
    const credentials = createOAuth(options)
    const data = createColabData(() => credentials.token())
    let identity: Promise<Identity> | undefined
    const getCurrentIdentity = () => {
      identity ??= credentials
        .token()
        .then((token) => getIdentity(token, shutdown.signal))
        .catch((error) => {
          identity = undefined
          throw error
        })
      return identity
    }
    return { shutdown, options, data, identity: getCurrentIdentity }
  }
  let session = makeSession()
  const invalidate = () => {
    generation++
    invalidateSecretRead()
    secretLoader = undefined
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
      const deletion = writes.then(async () => {
        await store.deleteIdentity?.()
        await store.delete()
      })
      writes = deletion.catch(() => {})
      await deletion
      if (!closed && current === generation) session = makeSession()
    },
    setClientSecret: (value: string | undefined) => {
      invalidateSecretRead()
      secretLoader = undefined
      clientSecret = value
    },
    hasClientSecret: () => Boolean(clientSecret),
    retryClientSecret: (load: () => Promise<string | undefined>) => {
      invalidateSecretRead()
      secretLoader = load
    },
    cancelSignIn: () => {
      if (loginAbort) {
        invalidateSecretRead()
        loginAbort.abort()
      }
    },
    signIn: async () => {
      if (closed || changing || signingIn) throw new Error("Service unavailable")
      signingIn = true
      loginAbort = new AbortController()
      const current = generation
      let previousToken: string | undefined
      let verified: { token: string; identity: Identity } | undefined
      try {
        const loginSignal = AbortSignal.any([session.shutdown.signal, loginAbort.signal])
        await ensureClientSecret(current, loginSignal)
        await oauthLogin({
          ...session.options,
          open,
          save: async (token, signal, accessToken) => {
            if (!accessToken) throw new Error("Unable to verify Google identity")
            const candidate = await getIdentity(accessToken, signal)
            const restored = await requestOAuthToken(
              new URLSearchParams({
                client_id: clientId,
                ...(clientSecret ? { client_secret: clientSecret } : {}),
                grant_type: "refresh_token",
                refresh_token: token,
              }),
              undefined,
              signal,
            )
            const restoredIdentity = await getIdentity(restored.access_token, signal)
            if (candidate.id !== restoredIdentity.id)
              throw new Error("Unable to verify Google identity")
            const write = writes.then(async () => {
              if (signal.aborted || current !== generation) throw new Error("Sign in cancelled")
              const previous = await store.load()
              previousToken = previous
              if (signal.aborted || current !== generation) throw new Error("Sign in cancelled")
              await store.save(restored.refresh_token ?? token)
              if (signal.aborted || current !== generation) {
                if (previous) await store.save(previous)
                else await store.delete()
                throw new Error("Sign in cancelled")
              }
              candidateCommitted = true
              verified = { token: restored.refresh_token ?? token, identity: restoredIdentity }
            })
            writes = write.catch(() => {})
            return write
          },
          signal: loginSignal,
        })
        if (current !== generation || closed) throw new Error("Sign in cancelled")
        invalidate()
        session = makeSession()
        const next = generation
        if (verified && store.saveIdentity) {
          const committed = verified
          const write = writes.then(async () => {
            if (closed || next !== generation || (await store.load()) !== committed.token) return
            await store.saveIdentity!(
              JSON.stringify({
                fingerprint: credentialFingerprint(clientId, committed.token),
                identity: committed.identity,
              }),
            )
          })
          writes = write.catch(() => {})
          await writes
        }
      } finally {
        try {
          await writes
          if (candidateCommitted && current === generation) {
            const rollback = writes.then(async () => {
              if (current !== generation) return
              if (previousToken) await store.save(previousToken)
              else await store.delete()
            })
            writes = rollback.catch(() => {})
            await rollback
          }
        } finally {
          candidateCommitted = false
          signingIn = false
          loginAbort = undefined
        }
      }
    },
    async changeClientId(next: string) {
      if (closed || changing) throw new Error("Service unavailable")
      if (next === clientId) return
      changing = true
      try {
        invalidate()
        const deletion = writes.then(async () => {
          await store.deleteIdentity?.()
          await store.delete()
        })
        writes = deletion.catch(() => {})
        await deletion
        if (closed) throw new Error("Service stopped")
        clientId = next
        session = makeSession()
      } finally {
        changing = false
      }
    },
    identity: async () => {
      const current = generation
      const before = await store.load().catch(() => undefined)
      const identity = await session.identity()
      if (current !== generation || closed) throw new Error("Service unavailable")
      if (before && store.saveIdentity) {
        const write = writes.then(async () => {
          if (current !== generation || closed || (await store.load()) !== before) return
          await store.saveIdentity!(
            JSON.stringify({
              fingerprint: credentialFingerprint(clientId, before),
              identity,
            }),
          )
        })
        writes = write.catch(() => {})
        await writes
      }
      if (current !== generation || closed) throw new Error("Service unavailable")
      return identity
    },
    trustedIdentity: async (): Promise<Identity | undefined> => {
      const current = generation
      if (!store.loadIdentity) return undefined
      try {
        await writes
        const [token, raw] = await Promise.all([store.load(), store.loadIdentity()])
        if (!token || !raw || current !== generation || closed) return undefined
        const value: unknown = JSON.parse(raw)
        if (
          !value ||
          typeof value !== "object" ||
          !("fingerprint" in value) ||
          value.fingerprint !== credentialFingerprint(clientId, token) ||
          !("identity" in value) ||
          !value.identity ||
          typeof value.identity !== "object" ||
          !("id" in value.identity) ||
          typeof value.identity.id !== "string" ||
          !value.identity.id ||
          !("email" in value.identity) ||
          typeof value.identity.email !== "string" ||
          !value.identity.email
        )
          return undefined
        return { id: value.identity.id, email: value.identity.email }
      } catch {
        return undefined
      }
    },
    balance: () =>
      changing ? Promise.resolve({ error: "Service unavailable" }) : session.data.balance(),
    sessions: (names: Record<string, string> = {}) =>
      changing ? Promise.resolve({ error: "Service unavailable" }) : session.data.sessions(names),
  }
}
