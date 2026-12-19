import { CodedError } from "../errors"

type TokenResponse = { access_token: string; expires_in: number; refresh_token?: string }

type OAuthOptions = {
  clientId: string
  clientSecret?: string | undefined
  signal?: AbortSignal
  load: () => Promise<string | undefined>
  save: (refreshToken: string, previousToken: string) => Promise<void>
  request: (params: URLSearchParams) => Promise<TokenResponse>
}

export function createOAuth(options: OAuthOptions) {
  let accessToken: string | undefined
  let accessCredential: string | undefined
  let expiresAt = 0
  let pending: Promise<{ accessToken: string; refreshToken: string }> | undefined
  function tokenWithContext(): Promise<{ accessToken: string; refreshToken: string }> {
    if (accessToken && accessCredential && Date.now() < expiresAt)
      return Promise.resolve({ accessToken, refreshToken: accessCredential })
    if (pending) return pending
    pending = (async () => {
      options.signal?.throwIfAborted()
      const refreshToken = await options.load()
      options.signal?.throwIfAborted()
      if (!refreshToken) throw new CodedError("signInRequired", "Sign in required")
      const response = await options.request(
        new URLSearchParams({
          client_id: options.clientId,
          ...(options.clientSecret ? { client_secret: options.clientSecret } : {}),
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
      )
      if (
        !response.access_token ||
        !Number.isFinite(response.expires_in) ||
        response.expires_in <= 0
      )
        throw new Error("Invalid token response")
      options.signal?.throwIfAborted()
      if (response.refresh_token) await options.save(response.refresh_token, refreshToken)
      options.signal?.throwIfAborted()
      accessToken = response.access_token
      accessCredential = response.refresh_token ?? refreshToken
      expiresAt = Date.now() + Math.max(0, response.expires_in - 60) * 1000
      return { accessToken, refreshToken: accessCredential }
    })().finally(() => {
      pending = undefined
    })
    return pending
  }
  return {
    token(): Promise<string> {
      return tokenWithContext().then((value) => value.accessToken)
    },
    tokenWithContext,
  }
}
