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

import type { createDesktopRefresh } from "./desktop-refresh"
import type { createOAuthService } from "./oauth-service"

type Options = {
  clientId: string
  hasClientSecret: boolean
  configDir: string
  configFile: string
  oauth: ReturnType<typeof createOAuthService>
  refresh: Pick<
    ReturnType<typeof createDesktopRefresh>,
    "invalidate" | "refresh" | "pause" | "resume"
  >
  loadRefreshToken: () => Promise<string | undefined>
  saveClientSecret: (value: string) => Promise<void>
  deleteClientSecret: () => Promise<void>
  onSignedOut: () => void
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
  } = options
  let signingIn = false
  let signingOut = false
  let loginDone: Promise<void> | undefined
  let bundledSecret: string | undefined
  let authGeneration = 0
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
      if (signingIn) return { error: "Sign in is already in progress." }
      if (signingOut) return { error: "Sign out is in progress." }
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
        refresh.invalidate()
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
            if (current !== authGeneration) return { error: "Sign in cancelled." }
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
            if (current !== authGeneration) return { error: "Sign in cancelled." }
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
            if (current !== authGeneration) return { error: "Sign in cancelled." }
          }
          await oauth.signIn()
          if (current !== authGeneration) return { error: "Sign in cancelled." }
          refresh.invalidate()
          refresh.resume()
          void refresh.refresh()
          return {}
        } catch (error) {
          if (pending())
            return {
              error: "Unable to update credentials. Check Keychain and storage access, then retry.",
            }
          if (current !== authGeneration) return { error: "Sign in cancelled." }
          const message = error instanceof Error ? error.message : ""
          if (
            message === "Unable to save token in Keychain" ||
            message === "Unable to access Keychain"
          )
            return {
              error: "Unable to save credentials in Keychain. Check Keychain access and retry.",
            }
          if (
            message === "OAuth token request failed" ||
            message === "Invalid OAuth token response" ||
            message === "OAuth response missing refresh token"
          )
            return {
              error:
                "Google authorization succeeded, but token exchange failed. Check your OAuth client configuration and retry.",
            }
          if (message === "Colab permission not granted")
            return { error: "Sign in again and select the Colab and email permissions on Google." }
          if (message === "Unable to contact the OAuth server")
            return {
              error: "Unable to contact the OAuth server. Check your connection and retry.",
            }
          if (message === "OAuth login timed out")
            return { error: "Browser authorization timed out. Sign in and complete it again." }
          if (message === "OAuth authorization failed")
            return { error: "Browser authorization was not completed. Sign in and try again." }
          if (message === "Unable to open browser" || message === "Unable to start OAuth callback")
            return { error: "Unable to start browser sign-in. Check your system and retry." }
          return { error: "Unable to sign in. Try again." }
        }
      } finally {
        signingIn = false
        finishLogin()
      }
    },
    switchAccount: () => auth.signIn({ clientId }),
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
        refresh.pause()
        onSignedOut()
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
