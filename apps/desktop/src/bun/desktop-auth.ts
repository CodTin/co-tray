import { mkdirSync, writeFileSync } from "node:fs"

import type { DesktopRPC } from "../rpc"
import type { createDesktopRefresh } from "./desktop-refresh"
import type { createOAuthService } from "./oauth-service"

type Options = {
  clientId: string
  hasClientSecret: boolean
  configDir: string
  configFile: string
  oauth: ReturnType<typeof createOAuthService>
  refresh: Pick<ReturnType<typeof createDesktopRefresh>, "invalidate" | "refresh">
  loadRefreshToken: () => Promise<string | undefined>
  saveClientSecret: (value: string) => Promise<void>
  deleteClientSecret: () => Promise<void>
  onSignedOut: () => void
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
  let authGeneration = 0
  return {
    oauthClientId: () => clientId,
    oauthConfigured: () => Boolean(clientId && hasClientSecret),
    oauthSignedIn: async () => Boolean(await loadRefreshToken()),
    signIn: async ({
      clientId: next,
      clientSecret,
    }: DesktopRPC["bun"]["requests"]["signIn"]["params"]) => {
      if (signingIn) return { error: "Sign in is already in progress." }
      signingIn = true
      try {
        const value = next.trim()
        if (!/^[a-zA-Z0-9._-]+\.apps\.googleusercontent\.com$/.test(value))
          throw new Error("Invalid OAuth client ID")
        const current = ++authGeneration
        refresh.invalidate()
        if (value !== clientId) {
          await oauth.changeClientId(value)
          if (current !== authGeneration) return { error: "Sign in cancelled." }
          await deleteClientSecret()
          if (current !== authGeneration) return { error: "Sign in cancelled." }
          oauth.setClientSecret(undefined)
          hasClientSecret = false
          mkdirSync(configDir, { recursive: true })
          writeFileSync(configFile, value, { mode: 0o600 })
          clientId = value
        }
        try {
          if (clientSecret) {
            await saveClientSecret(clientSecret)
            if (current !== authGeneration) return { error: "Sign in cancelled." }
            oauth.setClientSecret(clientSecret)
            hasClientSecret = true
          }
          await oauth.signIn()
          if (current !== authGeneration) return { error: "Sign in cancelled." }
          void refresh.refresh()
          return {}
        } catch (error) {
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
            return { error: "Sign in again and select the Colab access permission on Google." }
          if (message === "Unable to contact the OAuth server")
            return {
              error: "Unable to contact the OAuth server. Check your connection and retry.",
            }
          return { error: "Unable to sign in. Try again." }
        }
      } finally {
        signingIn = false
      }
    },
    signOut: async () => {
      authGeneration++
      refresh.invalidate()
      await oauth.signOut()
      onSignedOut()
    },
  }
}
