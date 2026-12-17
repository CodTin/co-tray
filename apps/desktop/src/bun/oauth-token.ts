export async function requestOAuthToken(
  params: URLSearchParams,
  send: (url: string, init: RequestInit) => Promise<Response> = (url, init) => fetch(url, init),
  signal?: AbortSignal,
) {
  let response: Response
  try {
    response = await send('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params,
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(10_000)])
        : AbortSignal.timeout(10_000),
    })
  } catch {
    throw new Error('Unable to contact the OAuth server')
  }
  if (!response.ok) throw new Error('OAuth token request failed')
  let value: unknown
  try {
    value = await response.json()
  } catch {
    throw new Error('Invalid OAuth token response')
  }
  if (
    !value ||
    typeof value !== 'object' ||
    !('access_token' in value) ||
    typeof value.access_token !== 'string' ||
    !value.access_token ||
    !('expires_in' in value) ||
    typeof value.expires_in !== 'number' ||
    !Number.isFinite(value.expires_in) ||
    value.expires_in <= 0 ||
    ('refresh_token' in value && typeof value.refresh_token !== 'string')
  )
    throw new Error('Invalid OAuth token response')
  if (
    !('scope' in value) ||
    typeof value.scope !== 'string' ||
    !value.scope.split(' ').includes('https://www.googleapis.com/auth/colaboratory') ||
    !value.scope.split(' ').includes('https://www.googleapis.com/auth/userinfo.email')
  )
    throw new Error('Colab permission not granted')
  return {
    access_token: value.access_token,
    expires_in: value.expires_in,
    ...('refresh_token' in value ? { refresh_token: value.refresh_token as string } : {}),
  }
}
