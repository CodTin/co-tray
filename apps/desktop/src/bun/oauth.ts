type TokenResponse = { access_token: string; expires_in: number; refresh_token?: string }

type OAuthOptions = {
  clientId: string
  clientSecret?: string | undefined
  signal?: AbortSignal
  load: () => Promise<string | undefined>
  save: (refreshToken: string) => Promise<void>
  request: (params: URLSearchParams) => Promise<TokenResponse>
}

export function createOAuth(options: OAuthOptions) {
  let accessToken: string | undefined
  let expiresAt = 0
  let pending: Promise<string> | undefined
  return {
    token(): Promise<string> {
      if (accessToken && Date.now() < expiresAt) return Promise.resolve(accessToken)
      if (pending) return pending
      pending = (async () => {
        options.signal?.throwIfAborted()
        const refreshToken = await options.load()
        options.signal?.throwIfAborted()
        if (!refreshToken) throw new Error("Sign in required")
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
        if (response.refresh_token) await options.save(response.refresh_token)
        accessToken = response.access_token
        expiresAt = Date.now() + Math.max(0, response.expires_in - 60) * 1000
        return accessToken
      })().finally(() => {
        pending = undefined
      })
      return pending
    },
  }
}
