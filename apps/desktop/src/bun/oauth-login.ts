import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { createServer } from "node:http"

import { CodedError } from "../errors"

type LoginOptions = {
  clientId: string
  clientSecret?: string | undefined
  open: (url: string) => Promise<void>
  request: (params: URLSearchParams) => Promise<{ refresh_token?: string; access_token?: string }>
  save: (token: string, signal: AbortSignal, accessToken: string | undefined) => Promise<void>
  signal?: AbortSignal
  timeoutMs?: number
}

export async function oauthLogin(options: LoginOptions): Promise<void> {
  if (!options.clientId) throw new Error("OAuth client ID is required")
  if (options.signal?.aborted) throw new Error("OAuth login cancelled")
  const state = randomBytes(32).toString("base64url")
  const verifier = randomBytes(32).toString("base64url")
  const challenge = createHash("sha256").update(verifier).digest("base64url")
  let complete: (code: string) => void = () => {}
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1")
    const received = Buffer.from(url.searchParams.get("state") ?? "")
    const expected = Buffer.from(state)
    if (
      req.method !== "GET" ||
      url.pathname !== "/callback" ||
      received.length !== expected.length ||
      !timingSafeEqual(received, expected)
    ) {
      res.writeHead(400).end("Invalid authorization response")
      return
    }
    const code = url.searchParams.get("code")
    res
      .writeHead(code ? 200 : 400, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      })
      .end(
        code
          ? "Authorization received. Return to CoTray to check sign-in status."
          : "Authorization failed.",
      )
    complete(code ?? "")
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => resolve())
  })
  const address = server.address()
  if (!address || typeof address === "string") {
    server.close()
    throw new CodedError("browserStart", "Unable to start OAuth callback")
  }
  const redirectUri = `http://127.0.0.1:${address.port}/callback`
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth")
  url.search = new URLSearchParams({
    client_id: options.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope:
      "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
    access_type: "offline",
    prompt: "select_account consent",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  }).toString()
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  let active = true
  const loginAbort = new AbortController()
  try {
    const codePromise = new Promise<string>((resolve, reject) => {
      complete = (code) =>
        code
          ? resolve(code)
          : reject(new CodedError("browserIncomplete", "OAuth authorization failed"))
    })
    const interrupted = new Promise<never>((_, reject) => {
      abort = () => {
        loginAbort.abort()
        reject(new Error("OAuth login cancelled"))
      }
      options.signal?.addEventListener("abort", abort, { once: true })
      if (options.signal?.aborted) abort()
      timer = setTimeout(() => {
        loginAbort.abort()
        reject(new CodedError("browserTimeout", "OAuth login timed out"))
      }, options.timeoutMs ?? 120_000)
    })
    await Promise.race([
      interrupted,
      Promise.all([options.open(url.toString()), codePromise]).then(async ([, code]) => {
        const token = await options.request(
          new URLSearchParams({
            client_id: options.clientId,
            ...(options.clientSecret ? { client_secret: options.clientSecret } : {}),
            code,
            code_verifier: verifier,
            grant_type: "authorization_code",
            redirect_uri: redirectUri,
          }),
        )
        if (!active || options.signal?.aborted) throw new Error("OAuth login cancelled")
        if (!token.refresh_token)
          throw new CodedError("tokenExchange", "OAuth response missing refresh token")
        await options.save(token.refresh_token, loginAbort.signal, token.access_token)
      }),
    ])
  } finally {
    active = false
    if (timer) clearTimeout(timer)
    if (abort) options.signal?.removeEventListener("abort", abort)
    server.close()
  }
}
