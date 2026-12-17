import { afterEach, expect, test, vi } from "vite-plus/test"

import { createOAuthService } from "../../../src/bun/oauth-service"

afterEach(() => vi.unstubAllGlobals())

test("shares token refresh across independent balance and session queries", async () => {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes("oauth2.googleapis.com"))
      return new Response(
        JSON.stringify({
          access_token: "access",
          expires_in: 3600,
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        }),
      )
    return new Response(
      JSON.stringify(url.includes("ccu-info") ? { currentBalance: 0 } : { assignments: [] }),
    )
  })
  vi.stubGlobal("fetch", fetchMock)
  const service = createOAuthService(
    "client",
    { load: async () => "refresh", save: async () => {}, delete: async () => {} },
    async () => {},
  )
  expect(await Promise.all([service.balance(), service.sessions()])).toEqual([
    { balance: 0 },
    { sessions: [], complete: false },
  ])
  expect(
    fetchMock.mock.calls.filter(([url]) => url.includes("oauth2.googleapis.com")),
  ).toHaveLength(1)
})

test("sign out waits for in-flight writes and discards stale refresh", async () => {
  let release!: () => void
  let started!: () => void
  const began = new Promise<void>((resolve) => {
    started = resolve
  })
  const waiting = new Promise<void>((resolve) => {
    release = resolve
  })
  let saved: string | undefined = "old"
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            access_token: "access",
            expires_in: 3600,
            scope:
              "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
            refresh_token: "new",
          }),
        ),
    ),
  )
  const service = createOAuthService(
    "client",
    {
      load: async () => saved,
      save: async (token) => {
        started()
        await waiting
        saved = token
      },
      delete: async () => {
        saved = undefined
      },
    },
    async () => {},
  )
  const query = service.balance()
  await began
  const logout = service.signOut()
  release()
  await logout
  await query
  expect(saved).toBeUndefined()
  expect(await service.balance()).toEqual({ error: "Sign in required. Please sign in again." })
})

test("changing client ID deletes previous credentials before using the new client", async () => {
  let token: string | undefined = "old"
  const events: string[] = []
  const service = createOAuthService(
    "old-client",
    {
      load: async () => token,
      save: async (value) => {
        token = value
      },
      delete: async () => {
        events.push("delete")
        token = undefined
      },
    },
    async () => {},
  )
  await service.changeClientId("new-client")
  expect(events).toEqual(["delete"])
  expect(await service.balance()).toEqual({ error: "Sign in required. Please sign in again." })
})

test("signing in again replaces the cached access token", async () => {
  let saved = "old-refresh"
  const seen: string[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("oauth2.googleapis.com")) {
        const params = init?.body as URLSearchParams
        if (params.get("grant_type") === "authorization_code")
          return new Response(
            JSON.stringify({
              access_token: "new-access",
              expires_in: 3600,
              scope:
                "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
              refresh_token: "new-refresh",
            }),
          )
        return new Response(
          JSON.stringify({
            access_token:
              params.get("refresh_token") === "old-refresh" ? "old-access" : "new-access",
            expires_in: 3600,
            scope:
              "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
          }),
        )
      }
      seen.push(new Headers(init?.headers).get("Authorization") ?? "")
      return new Response(JSON.stringify({ currentBalance: 1 }))
    }),
  )
  const service = createOAuthService(
    "client",
    {
      load: async () => saved,
      save: async (token) => {
        saved = token
      },
      delete: async () => {
        saved = ""
      },
    },
    async (url) => {
      const { get } = await import("node:http")
      const auth = new URL(url)
      const callback = new URL(auth.searchParams.get("redirect_uri")!)
      callback.searchParams.set("state", auth.searchParams.get("state")!)
      callback.searchParams.set("code", "code")
      await new Promise<void>((resolve, reject) =>
        get(callback, (response) => {
          response.resume()
          response.on("end", resolve)
        }).on("error", reject),
      )
    },
  )
  await service.balance()
  await service.signIn()
  await service.balance()
  expect(seen).toEqual(["Bearer old-access", "Bearer new-access"])
})
