import { randomUUID } from "node:crypto"
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"

import { credentialErrorCode, errorText, type ErrorCode } from "../errors"
import type { createDesktopRefresh } from "./desktop-refresh"
import type { createOAuthService } from "./oauth-service"

function authError(errorCode: ErrorCode) {
  return { error: errorText(errorCode), errorCode }
}

type Options = {
  clientId: string
  hasClientSecret: boolean
  configDir: string
  configFile: string
  oauth: ReturnType<typeof createOAuthService>
  refresh: Pick<
    ReturnType<typeof createDesktopRefresh>,
    "invalidate" | "refresh" | "pause" | "resume"
  > & { pauseAndSettle?: () => Promise<void> }
  loadRefreshToken: () => Promise<string | undefined>
  saveClientSecret: (value: string) => Promise<void>
  deleteClientSecret: () => Promise<void>
  onSignedOut: () => void
  onAccountChanged?: () => void
  onAccountSwitch?: () => void
}

export async function loadStableRefreshToken(
  configFile: string,
  load: () => Promise<string | undefined>,
) {
  if (existsSync(configFile + ".pending")) return undefined
  const token = await load()
  return existsSync(configFile + ".pending") ? undefined : token
}

export async function initialRefreshPaused(load: () => Promise<string | undefined>) {
  try {
    return !(await load())
  } catch {
    return false
  }
}

export async function initializeClientSecret(
  oauth: Pick<ReturnType<typeof createOAuthService>, "setClientSecret" | "retryClientSecret">,
  load: () => Promise<string | undefined>,
) {
  try {
    const secret = await load()
    oauth.setClientSecret(secret)
    return Boolean(secret)
  } catch {
    oauth.retryClientSecret(load)
    return false
  }
}

export function createDesktopAuth(options: Options) {
  let { clientId, hasClientSecret } = options
  const {
    configDir,
    configFile,
    oauth,
    refresh,
    loadRefreshToken,
    saveClientSecret,
    deleteClientSecret,
    onSignedOut,
    onAccountChanged,
    onAccountSwitch,
  } = options
  let signingIn = false
  let signingOut = false
  let loginDone: Promise<void> | undefined
  let bundledSecret: string | undefined
  let authGeneration = 0
  let switchGeneration = 0
  let credentialTransition: Promise<void> | undefined
  const pendingFile = configFile + ".pending"
  const pending = () => existsSync(pendingFile)
  function markPending() {
    mkdirSync(configDir, { recursive: true, mode: 0o700 })
    const fd = openSync(pendingFile, "w", 0o600)
    try {
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
  }
  function writeClientId(value: string) {
    const temporary = configFile + "." + randomUUID() + ".tmp"
    try {
      writeFileSync(temporary, value, { mode: 0o600, flag: "wx", flush: true })
      renameSync(temporary, configFile)
    } finally {
      rmSync(temporary, { force: true })
    }
  }
  const auth = {
    initializeBundled: async (credentials: { clientId: string; clientSecret: string }) => {
      if (!credentials.clientId || !credentials.clientSecret)
        throw new Error("Google sign-in is not configured")
      if (pending() || credentials.clientId !== clientId) {
        const wasPending = pending()
        markPending()
        if (wasPending && credentials.clientId === clientId) await oauth.signOut()
        else await oauth.changeClientId(credentials.clientId)
        await deleteClientSecret()
        writeClientId(credentials.clientId)
        clientId = credentials.clientId
        rmSync(pendingFile, { force: true })
      }
      oauth.setClientSecret(credentials.clientSecret)
      bundledSecret = credentials.clientSecret
      hasClientSecret = true
    },
    oauthClientId: () => clientId,
    oauthConfigured: () =>
      !pending() && Boolean(clientId && (hasClientSecret || oauth.hasClientSecret?.())),
    oauthSignedIn: async () => Boolean(await loadStableRefreshToken(configFile, loadRefreshToken)),
    signIn: async ({
      clientId: next,
      clientSecret,
    }: {
      clientId: string
      clientSecret?: string
    }) => {
      if (signingIn) return authError("signInInProgress")
      if (signingOut) return authError("signOutInProgress")
      signingIn = true
      let finishLogin!: () => void
      loginDone = new Promise<void>((resolve) => {
        finishLogin = resolve
      })
      try {
        const value = next.trim()
        if (!/^[a-zA-Z0-9._-]+\.apps\.googleusercontent\.com$/.test(value))
          throw new Error("Invalid OAuth client ID")
        const current = ++authGeneration
        try {
          if (pending()) {
            credentialTransition = (async () => {
              await oauth.signOut()
              await deleteClientSecret()
              oauth.setClientSecret(undefined)
              hasClientSecret = false
              await oauth.changeClientId(clientId)
              rmSync(pendingFile, { force: true })
            })()
            try {
              await credentialTransition
            } finally {
              credentialTransition = undefined
            }
            if (current !== authGeneration) return authError("signInCancelled")
          }
          if (value !== clientId) {
            credentialTransition = (async () => {
              markPending()
              await oauth.changeClientId(value)
              await deleteClientSecret()
              oauth.setClientSecret(undefined)
              hasClientSecret = false
              writeClientId(value)
              clientId = value
              rmSync(pendingFile, { force: true })
            })()
            try {
              await credentialTransition
            } finally {
              credentialTransition = undefined
            }
            if (current !== authGeneration) return authError("signInCancelled")
          }
          if (clientSecret && clientSecret !== bundledSecret) {
            credentialTransition = (async () => {
              markPending()
              await oauth.signOut()
              await saveClientSecret(clientSecret)
              oauth.setClientSecret(clientSecret)
              hasClientSecret = true
              rmSync(pendingFile, { force: true })
            })()
            try {
              await credentialTransition
            } finally {
              credentialTransition = undefined
            }
            if (current !== authGeneration) return authError("signInCancelled")
          }
          await oauth.signIn()
          if (current !== authGeneration) return authError("signInCancelled")
          refresh.invalidate()
          onAccountChanged?.()
          refresh.resume()
          void refresh.refresh()
          return {}
        } catch (error) {
          if (pending()) return authError("credentialsUpdate")
          if (current !== authGeneration) return authError("signInCancelled")
          const code = credentialErrorCode(error)
          if (code) return authError(code)
          return authError("signInFailed")
        }
      } finally {
        signingIn = false
        finishLogin()
      }
    },
    switchAccount: async () => {
      if (signingIn) return authError("signInInProgress")
      if (signingOut) return authError("signOutInProgress")
      const current = authGeneration
      const attempt = ++switchGeneration
      onAccountSwitch?.()
      if (refresh.pauseAndSettle) await refresh.pauseAndSettle()
      else refresh.pause()
      let switched = false
      try {
        if (attempt !== switchGeneration || current !== authGeneration)
          return authError("signInCancelled")
        const result = await auth.signIn({ clientId })
        switched = !("error" in result || "errorCode" in result)
        return result
      } finally {
        if (!switched && attempt === switchGeneration) {
          refresh.resume()
          void refresh.refresh()
        }
      }
    },
    cancelSignIn: async () => {
      authGeneration++
      await credentialTransition?.catch(() => {})
      oauth.cancelSignIn()
      await loginDone
    },
    signOut: async () => {
      if (signingOut) throw new Error("Sign out is in progress")
      signingOut = true
      try {
        authGeneration++
        switchGeneration++
        refresh.pause()
        onSignedOut()
        refresh.invalidate()
        await credentialTransition?.catch(() => {})
        let markerError: unknown
        try {
          markPending()
        } catch (error) {
          markerError = error
        }
        await oauth.signOut()
        if (markerError) throw markerError
        rmSync(pendingFile, { force: true })
      } finally {
        signingOut = false
      }
    },
  }
  return auth
}
