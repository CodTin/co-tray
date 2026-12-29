import { CodedError } from "../errors"
import { fetchGoogle } from "./google-fetch"

export async function requestOAuthToken(
  params: URLSearchParams,
  send: (url: string, init: RequestInit) => Promise<Response> = fetchGoogle,
  signal?: AbortSignal,
) {
  let response: Response
  try {
    response = await send("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(10_000)])
        : AbortSignal.timeout(10_000),
    })
  } catch {
    throw new CodedError("oauthNetwork", "Unable to contact the OAuth server")
  }
  if (!response.ok) {
    if (response.status >= 500 || response.status === 429)
      throw new CodedError("oauthNetwork", "Unable to contact the OAuth server")
    const error: unknown = await response.json().catch(() => undefined)
    if (
      params.get("grant_type") === "refresh_token" &&
      response.status === 400 &&
      error &&
      typeof error === "object" &&
      "error" in error &&
      error.error === "invalid_grant"
    )
      throw new CodedError("signInRequired", "Sign in required")
    throw new CodedError("tokenExchange", "OAuth token request failed")
  }
  let value: unknown
  try {
    value = await response.json()
  } catch {
    throw new CodedError("tokenExchange", "Invalid OAuth token response")
  }
  if (
    !value ||
    typeof value !== "object" ||
    !("access_token" in value) ||
    typeof value.access_token !== "string" ||
    !value.access_token ||
    !("expires_in" in value) ||
    typeof value.expires_in !== "number" ||
    !Number.isFinite(value.expires_in) ||
    value.expires_in <= 0 ||
    ("refresh_token" in value && typeof value.refresh_token !== "string")
  )
    throw new CodedError("tokenExchange", "Invalid OAuth token response")
  if (
    !("scope" in value) ||
    typeof value.scope !== "string" ||
    !value.scope.split(" ").includes("https://www.googleapis.com/auth/colaboratory") ||
    !value.scope.split(" ").includes("https://www.googleapis.com/auth/userinfo.email")
  )
    throw new CodedError("permissionDenied", "Colab permission not granted")
  return {
    access_token: value.access_token,
    expires_in: value.expires_in,
    ...("refresh_token" in value ? { refresh_token: value.refresh_token as string } : {}),
  }
}
