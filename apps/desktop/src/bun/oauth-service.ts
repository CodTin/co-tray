import { createHash } from "node:crypto"

import { CodedError } from "../errors"
import type { SubscriptionTier } from "../rpc"
import { AccountOperationCancelled } from "./account-errors"
import { createColabData } from "./colab-data"
import { fetchGoogle } from "./google-fetch"
import { createOAuth } from "./oauth"
import { oauthLogin } from "./oauth-login"
import { requestOAuthToken } from "./oauth-token"

type Identity = { id: string; email: string; picture?: string }

async function getIdentity(token: string, signal: AbortSignal): Promise<Identity> {
  let response: Response
  try {
    response = await fetchGoogle("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new CodedError("identityNetwork", "Unable to contact Google to verify identity")
  }
  if (response.status === 401)
    throw new CodedError("identityUnauthorized", "Unable to verify Google identity")
  if (!response.ok) throw new Error("Unable to verify Google identity")
  let value: unknown
  try {
    value = await response.json()
  } catch (error) {
    if (signal.aborted || error instanceof SyntaxError) throw error
    throw new CodedError("identityNetwork", "Unable to contact Google to verify identity")
  }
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
  return {
    id: value.sub,
    email: value.email,
    ...("picture" in value && typeof value.picture === "string" && value.picture
      ? { picture: value.picture }
      : {}),
  }
}

async function getSubscription(
  token: string,
  signal: AbortSignal,
): Promise<SubscriptionTier | null> {
  let response: Response
  try {
    response = await fetchGoogle("https://colaboratory.googleapis.com/v1beta/subscription", {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    })
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error("Unable to read Colab subscription")
  }
  if (!response.ok) throw new Error("Unable to read Colab subscription")
  let value: unknown
  try {
    value = await response.json()
  } catch (error) {
    if (signal.aborted || error instanceof SyntaxError) throw error
    throw new Error("Unable to read Colab subscription")
  }
  if (!value || typeof value !== "object" || !("tier" in value) || typeof value.tier !== "string")
    return null
  switch (value.tier) {
    case "SUBSCRIPTION_TIER_FREE":
    case "SUBSCRIPTION_TIER_PRO":
    case "SUBSCRIPTION_TIER_PRO_PLUS":
      return value.tier
    default:
      return null
  }
}

type Store = {
  retry?: () => void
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

function identityForCredential(
  raw: string | undefined,
  clientId: string,
  token: string,
): Identity | undefined {
  if (!raw) return undefined
  try {
    const value: unknown = JSON.parse(raw)
    if (
      !value ||
      typeof value !== "object" ||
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
    const fingerprint = credentialFingerprint(clientId, token)
    const matches =
      ("fingerprint" in value && value.fingerprint === fingerprint) ||
      ("fingerprints" in value &&
        Array.isArray(value.fingerprints) &&
        value.fingerprints.includes(fingerprint))
    return matches
      ? {
          id: value.identity.id,
          email: value.identity.email,
          ...("picture" in value.identity &&
          typeof value.identity.picture === "string" &&
          value.identity.picture
            ? { picture: value.identity.picture }
            : {}),
        }
      : undefined
  } catch {
    return undefined
  }
}

export function createOAuthService(
  initialClientId: string,
  store: Store,
  open: (url: string) => Promise<void>,
  onCredentialChanged?: () => void,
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
  let credentialLocked = false
  let pendingRollback:
    | {
        candidate: string
        token: string | undefined
        identity: string | undefined
        restoring?: Promise<void>
      }
    | undefined
  async function writeIdentity(token: string, identity: Identity) {
    await store.saveIdentity?.(
      JSON.stringify({
        fingerprint: credentialFingerprint(clientId, token),
        identity,
      }),
    )
  }
  async function deleteCredentials() {
    store.retry?.()
    let failure: unknown
    let failed = false
    try {
      await store.delete()
    } catch (error) {
      failure = error
      failed = true
    }
    try {
      await store.deleteIdentity?.()
    } catch (error) {
      if (!failed) failure = error
      failed = true
    }
    if (failed) throw failure
  }
  async function saveVerifiedIdentity(current: number, token: string, identity: Identity) {
    if (!store.saveIdentity) return
    const write = writes.then(async () => {
      if (
        closed ||
        current !== generation ||
        (await store.load()) !== token ||
        current !== generation
      )
        return
      await writeIdentity(token, identity)
    })
    writes = write.catch(() => {})
    await writes
  }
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
    let credential: string | undefined
    async function matchesCredential() {
      if (!credential) return true
      const stored = await store.load()
      return stored === credential
    }
    let identity: Promise<{ account: Identity; token: string }> | undefined
    let knownIdentity: { account: Identity; token: string } | undefined
    const options = {
      clientId,
      get clientSecret() {
        return clientSecret
      },
      load: async () => {
        const token = await store.load()
        if (credential && token !== credential) throw new AccountOperationCancelled()
        credential = token
        return token
      },
      save: (token: string, previousToken: string) => {
        const write = writes.then(async () => {
          if (current !== generation || shutdown.signal.aborted || candidateCommitted)
            throw new Error("Sign in cancelled")
          if (
            (await store.load()) !== previousToken ||
            current !== generation ||
            shutdown.signal.aborted
          )
            throw new Error("Sign in cancelled")
          const persisted = store.loadIdentity ? await store.loadIdentity() : undefined
          const account =
            (knownIdentity?.token === previousToken ? knownIdentity.account : undefined) ??
            identityForCredential(persisted, clientId, previousToken)
          if (
            current !== generation ||
            shutdown.signal.aborted ||
            candidateCommitted ||
            (await store.load()) !== previousToken ||
            current !== generation ||
            shutdown.signal.aborted
          )
            throw new Error("Sign in cancelled")
          if (account && (store.loadIdentity || store.saveIdentity)) {
            if (!store.saveIdentity) throw new Error("Unable to save verified identity")
            await store.saveIdentity(
              JSON.stringify({
                fingerprints: [
                  credentialFingerprint(clientId, previousToken),
                  credentialFingerprint(clientId, token),
                ],
                identity: account,
              }),
            )
            if (
              current !== generation ||
              shutdown.signal.aborted ||
              candidateCommitted ||
              (await store.load()) !== previousToken ||
              current !== generation ||
              shutdown.signal.aborted
            )
              throw new Error("Sign in cancelled")
          }
          await store.save(token)
          credential = token
          if (account && current === generation && !shutdown.signal.aborted) {
            knownIdentity = { account, token }
            identity = undefined
          }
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
    const getCurrentIdentity = () => {
      identity ??= credentials
        .tokenWithContext()
        .then(async ({ accessToken, refreshToken }) => {
          const account = await getIdentity(accessToken, shutdown.signal)
          if (current === generation && !shutdown.signal.aborted)
            knownIdentity = { account, token: refreshToken }
          return { account, token: refreshToken }
        })
        .catch(async (error) => {
          identity = undefined
          if (shutdown.signal.aborted || !(await matchesCredential()))
            throw new AccountOperationCancelled()
          throw error
        })
      return identity
    }
    let subscription: Promise<SubscriptionTier | null> | undefined
    const getCurrentSubscription = () => {
      subscription ??= credentials
        .tokenWithContext()
        .then(({ accessToken }) => getSubscription(accessToken, shutdown.signal))
        .catch((error) => {
          subscription = undefined
          throw error
        })
      return subscription
    }
    return {
      shutdown,
      matchesCredential,
      accountId: () => knownIdentity?.account.id,
      options,
      data,
      identity: getCurrentIdentity,
      subscription: getCurrentSubscription,
    }
  }
  let session = makeSession()
  const invalidate = () => {
    generation++
    pendingRollback = undefined
    invalidateSecretRead()
    secretLoader = undefined
    session.shutdown.abort()
    session.data.stop()
  }
  function restoreLogin() {
    const rollback = pendingRollback
    if (!rollback) return
    if (rollback.restoring) return rollback.restoring
    const restore = writes.then(async () => {
      if (rollback !== pendingRollback) return
      const token = await store.load()
      if (rollback !== pendingRollback) return
      if (token === rollback.candidate) {
        if (rollback.token) await store.save(rollback.token)
        else await store.delete()
      }
      if (rollback !== pendingRollback) return
      const replaced = (await store.load()) !== rollback.token
      if (rollback !== pendingRollback) return
      if (!replaced) {
        if (rollback.identity) await store.saveIdentity?.(rollback.identity)
        else await store.deleteIdentity?.()
      }
      if (rollback !== pendingRollback) return
      pendingRollback = undefined
      session = makeSession()
      credentialLocked = false
      if (replaced) onCredentialChanged?.()
    })
    rollback.restoring = restore
    writes = restore.catch(() => {
      delete rollback.restoring
    })
    return restore
  }
  async function activeSession() {
    if (pendingRollback) await restoreLogin()
    if (closed || credentialLocked) throw new Error("Service unavailable")
    const previous = session
    const matches = await previous.matchesCredential()
    if (closed || credentialLocked) throw new Error("Service unavailable")
    if (!matches && session === previous) {
      if (signingIn) throw new Error("Service unavailable")
      invalidate()
      session = makeSession()
      onCredentialChanged?.()
    }
    return session
  }
  async function trustedIdentity(): Promise<Identity | undefined> {
    const current = generation
    if (!store.loadIdentity || credentialLocked) return undefined
    try {
      await writes
      const [token, raw] = await Promise.all([store.load(), store.loadIdentity()])
      if (!token || !raw || current !== generation || closed || credentialLocked) return undefined
      return identityForCredential(raw, clientId, token)
    } catch {
      return undefined
    }
  }
  return {
    stop: () => {
      closed = true
      invalidate()
    },
    async signOut() {
      if (changing) throw new Error("Service unavailable")
      credentialLocked = true
      invalidate()
      const current = generation
      const deletion = writes.then(deleteCredentials)
      writes = deletion.catch(() => {})
      await deletion
      if (!closed && current === generation) {
        session = makeSession()
        credentialLocked = false
      }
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
      if (closed || changing || signingIn || (credentialLocked && !pendingRollback))
        throw new Error("Service unavailable")
      signingIn = true
      loginAbort = new AbortController()
      let current = generation
      let previousToken: string | undefined
      let previousIdentity: string | undefined
      let verified: { token: string; identity: Identity } | undefined
      try {
        if (pendingRollback) {
          store.retry?.()
          await restoreLogin()
        }
        if (current !== generation || loginAbort.signal.aborted)
          throw new Error("Sign in cancelled")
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
              store.retry?.()
              const previous = await store.load()
              previousToken = previous
              if (previous && store.saveIdentity) previousIdentity = await store.loadIdentity?.()
              if (signal.aborted || current !== generation) throw new Error("Sign in cancelled")
              credentialLocked = true
              await store.save(restored.refresh_token ?? token)
              candidateCommitted = true
              verified = { token: restored.refresh_token ?? token, identity: restoredIdentity }
              if (signal.aborted || current !== generation) throw new Error("Sign in cancelled")
            })
            writes = write.catch(() => {})
            return write
          },
          signal: loginSignal,
        })
        if (current !== generation || closed) throw new Error("Sign in cancelled")
        invalidate()
        current = generation
        session = makeSession()
        credentialLocked = false
        if (verified) await saveVerifiedIdentity(current, verified.token, verified.identity)
        await writes
        if (current !== generation || loginAbort.signal.aborted)
          throw new Error("Sign in cancelled")
      } catch (error) {
        await writes
        if (verified && current === generation) {
          credentialLocked = true
          invalidate()
          pendingRollback = {
            candidate: verified.token,
            token: previousToken,
            identity: previousIdentity,
          }
          await restoreLogin()
        }
        throw error
      } finally {
        if (current === generation && !pendingRollback) credentialLocked = false
        candidateCommitted = false
        signingIn = false
        loginAbort = undefined
      }
    },
    async changeClientId(next: string) {
      if (closed || changing) throw new Error("Service unavailable")
      if (next === clientId) return
      changing = true
      credentialLocked = true
      try {
        invalidate()
        const deletion = writes.then(deleteCredentials)
        writes = deletion.catch(() => {})
        await deletion
        if (closed) throw new Error("Service stopped")
        clientId = next
        session = makeSession()
        credentialLocked = false
      } finally {
        changing = false
      }
    },
    identity: async () => {
      const active = await activeSession()
      const current = generation
      const { account, token } = await active.identity()
      if (active !== session || closed) throw new AccountOperationCancelled()
      await saveVerifiedIdentity(current, token, account)
      if (
        !(await active.matchesCredential()) ||
        current !== generation ||
        closed ||
        credentialLocked ||
        (candidateCommitted && loginAbort?.signal.aborted)
      )
        throw new AccountOperationCancelled()
      return account
    },
    subscription: async () => {
      const active = await activeSession()
      const tier = await active.subscription()
      if (!(await active.matchesCredential()) || active !== session || closed || credentialLocked)
        throw new Error("Service unavailable")
      return tier
    },
    trustedIdentity,
    accountGuard(accountId: string) {
      const active = session
      return async () => {
        try {
          if (session !== active || (await activeSession()) !== active) return false
          const id = active.accountId() ?? (await trustedIdentity())?.id
          return active === session && !closed && !credentialLocked && id === accountId
        } catch {
          return false
        }
      }
    },
    balance: () =>
      changing || credentialLocked
        ? Promise.resolve({ error: "Service unavailable" })
        : session.data.balance(),
    sessions: (names: Record<string, string> = {}) =>
      changing || credentialLocked
        ? Promise.resolve({ error: "Service unavailable" })
        : session.data.sessions(names),
    runtimeSpecs: () =>
      changing || credentialLocked
        ? Promise.resolve({
            listed: false,
            specs: [],
            error: "Service unavailable",
            errorCode: "runtimeSpecsUnavailable" as const,
          })
        : session.data.runtimeSpecs(),
  }
}
