import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test"

import { createOAuthService } from "../../../src/bun/oauth-service"
import { requestOAuthToken } from "../../../src/bun/oauth-token"

const systemProxy = vi.hoisted(() => vi.fn<(url: string) => string | undefined>())
vi.mock("../../../src/bun/macos-proxy", () => ({ systemProxy }))

const proxy = "http://127.0.0.1:8080"
const proxyVariables = ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"]
const token = {
  access_token: "access",
  refresh_token: "refresh",
  expires_in: 3600,
  scope:
    "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
}

beforeEach(() => {
  for (const name of proxyVariables) vi.stubEnv(name, undefined)
  systemProxy.mockReset()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

test("sign-in and account requests work when only the macOS system proxy reaches Google", async () => {
  systemProxy.mockReturnValue(proxy)
  const callbackFetch = fetch
  vi.stubGlobal("fetch", async (url: string, init: BunFetchRequestInit) => {
    if (init.proxy !== proxy) throw new Error("Direct connection timed out")
    if (url.includes("oauth2.googleapis.com")) return Response.json(token)
    if (url.includes("openidconnect.googleapis.com"))
      return Response.json({ sub: "user", email: "user@example.com", email_verified: true })
    if (url.includes("/subscription")) return Response.json({ tier: "SUBSCRIPTION_TIER_FREE" })
    return Response.json({ currentBalance: 7 })
  })
  let saved: string | undefined
  const service = createOAuthService(
    "client",
    {
      load: async () => saved,
      save: async (value) => {
        saved = value
      },
      delete: async () => {},
    },
    async (url) => {
      const { searchParams } = new URL(url)
      const callback = new URL(searchParams.get("redirect_uri")!)
      callback.searchParams.set("state", searchParams.get("state")!)
      callback.searchParams.set("code", "code")
      expect((await callbackFetch(callback)).status).toBe(200)
    },
  )
  try {
    await service.signIn()
    expect(saved).toBe("refresh")
    await expect(service.identity()).resolves.toMatchObject({ id: "user" })
    await expect(service.subscription()).resolves.toBe("SUBSCRIPTION_TIER_FREE")
    await expect(service.balance()).resolves.toEqual({ balance: 7 })
  } finally {
    service.stop()
  }
})

test.each(proxyVariables)("leaves %s in control of HTTPS requests", async (name) => {
  vi.stubEnv(name, "http://proxy.example:8000")
  systemProxy.mockReturnValue(proxy)
  const send = vi.fn(async () => Response.json(token))
  vi.stubGlobal("fetch", send)
  await requestOAuthToken(new URLSearchParams())
  expect(systemProxy).not.toHaveBeenCalled()
  expect(send).toHaveBeenCalledWith(expect.any(String), expect.not.objectContaining({ proxy }))
})

test("resolves the proxy for each URL and returns to direct access when disabled", async () => {
  systemProxy.mockReturnValueOnce(proxy).mockReturnValueOnce(undefined)
  const send = vi.fn(async (_url: string, _init: BunFetchRequestInit) => Response.json(token))
  vi.stubGlobal("fetch", send)
  await requestOAuthToken(new URLSearchParams())
  await requestOAuthToken(new URLSearchParams())
  expect(systemProxy).toHaveBeenCalledWith("https://oauth2.googleapis.com/token")
  expect(send.mock.calls.map(([, init]) => init.proxy)).toEqual([proxy, undefined])
})
