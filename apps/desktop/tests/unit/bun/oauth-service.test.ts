import { afterEach, expect, test, vi } from "vite-plus/test"

import { createOAuthService } from "../../../src/bun/oauth-service"

afterEach(() => vi.unstubAllGlobals())

test("userinfo keeps the avatar and getSubscription maps the official tiers", async () => {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes("openidconnect.googleapis.com"))
      return Response.json({
        sub: "user",
        email: "user@example.com",
        email_verified: true,
        picture: "https://example.com/avatar.png",
      })
    if (url.includes("/v1beta/subscription"))
      return Response.json({ name: "subscription", tier: "SUBSCRIPTION_TIER_PRO_PLUS" })
    if (url.includes("oauth2.googleapis.com"))
      return Response.json({
        access_token: "access",
        expires_in: 3600,
        scope:
          "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
      })
    return Response.json({ currentBalance: 0 })
  })
  vi.stubGlobal("fetch", fetchMock)
  const service = createOAuthService(
    "client",
    { load: async () => "refresh", save: async () => {}, delete: async () => {} },
    async () => {},
  )

  await expect(service.identity()).resolves.toEqual({
    id: "user",
    email: "user@example.com",
    picture: "https://example.com/avatar.png",
  })
  await expect(service.subscription()).resolves.toBe("SUBSCRIPTION_TIER_PRO_PLUS")
  expect(fetchMock).toHaveBeenCalledWith(
    "https://colaboratory.googleapis.com/v1beta/subscription",
    expect.objectContaining({
      headers: { Authorization: "Bearer access", Accept: "application/json" },
    }),
  )
  service.stop()
})

test("getSubscription does not infer an unknown tier", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("openidconnect.googleapis.com"))
        return Response.json({ sub: "user", email: "user@example.com", email_verified: true })
      if (url.includes("oauth2.googleapis.com"))
        return Response.json({
          access_token: "access",
          expires_in: 3600,
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      return Response.json({ name: "subscription", tier: "SUBSCRIPTION_TIER_ENTERPRISE" })
    }),
  )
  const service = createOAuthService(
    "client",
    { load: async () => "refresh", save: async () => {}, delete: async () => {} },
    async () => {},
  )

  await expect(service.subscription()).resolves.toBeNull()
  service.stop()
})

test.each([
  "SUBSCRIPTION_TIER_FREE",
  "SUBSCRIPTION_TIER_PRO",
  "SUBSCRIPTION_TIER_PRO_PLUS",
] as const)("getSubscription recognizes %s", async (tier) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("oauth2.googleapis.com"))
        return Response.json({
          access_token: "access",
          expires_in: 3600,
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      return Response.json({ name: "subscription", tier })
    }),
  )
  const service = createOAuthService(
    "client",
    { load: async () => "refresh", save: async () => {}, delete: async () => {} },
    async () => {},
  )

  await expect(service.subscription()).resolves.toBe(tier)
  service.stop()
})

test.each([
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/colaboratory",
])("sign-in recovers after a partial grant: %s", async (partialScope) => {
  let saved: string | undefined
  let attempt = 0
  let consent = false
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("openidconnect.googleapis.com"))
        return Response.json({ sub: "user", email: "user@example.com", email_verified: true })
      if (!url.includes("oauth2.googleapis.com")) return Response.json({ currentBalance: 7 })
      const params = init?.body as URLSearchParams
      if (params.get("grant_type") === "refresh_token")
        return Response.json({
          access_token: "access",
          expires_in: 3600,
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      return Response.json({
        access_token: "access",
        expires_in: 3600,
        scope:
          attempt === 1
            ? partialScope
            : "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        ...(attempt === 1 || consent ? { refresh_token: "refresh" } : {}),
      })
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
        saved = undefined
      },
    },
    async (url) => {
      attempt++
      const auth = new URL(url)
      consent = auth.searchParams.get("prompt")?.split(" ").includes("consent") ?? false
      const callback = new URL(auth.searchParams.get("redirect_uri")!)
      callback.searchParams.set("state", auth.searchParams.get("state")!)
      callback.searchParams.set("code", "code")
      const { get } = await import("node:http")
      await new Promise<void>((resolve, reject) =>
        get(callback, (response) => {
          response.resume()
          response.on("end", resolve)
        }).on("error", reject),
      )
    },
  )
  await expect(service.signIn()).rejects.toThrow("Colab permission not granted")
  expect(saved).toBeUndefined()
  await service.signIn()
  expect(await service.balance()).toEqual({ balance: 7 })
  service.stop()
})

test("sign-in recovers after a refresh token is revoked", async () => {
  let saved: string | undefined = "revoked"
  let consent = false
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("openidconnect.googleapis.com"))
        return Response.json({ sub: "user", email: "user@example.com", email_verified: true })
      if (!url.includes("oauth2.googleapis.com")) return Response.json({ currentBalance: 9 })
      const params = init?.body as URLSearchParams
      if (params.get("refresh_token") === "revoked")
        return Response.json({ error: "invalid_grant" }, { status: 400 })
      return Response.json({
        access_token: "access",
        expires_in: 3600,
        scope:
          "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        ...(params.get("grant_type") === "authorization_code" && consent
          ? { refresh_token: "renewed" }
          : {}),
      })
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
        saved = undefined
      },
    },
    async (url) => {
      const auth = new URL(url)
      consent = auth.searchParams.get("prompt")?.split(" ").includes("consent") ?? false
      const callback = new URL(auth.searchParams.get("redirect_uri")!)
      callback.searchParams.set("state", auth.searchParams.get("state")!)
      callback.searchParams.set("code", "code")
      const { get } = await import("node:http")
      await new Promise<void>((resolve, reject) =>
        get(callback, (response) => {
          response.resume()
          response.on("end", resolve)
        }).on("error", reject),
      )
    },
  )
  expect(await service.balance()).toMatchObject({
    error: "Sign in required. Please sign in again.",
    authState: "required",
    errorCode: "signInRequired",
  })
  await service.signIn()
  expect(await service.balance()).toEqual({ balance: 9 })
  service.stop()
})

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
  expect(await service.balance()).toMatchObject({
    error: "Sign in required. Please sign in again.",
    authState: "required",
  })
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
  expect(await service.balance()).toMatchObject({
    error: "Sign in required. Please sign in again.",
    authState: "required",
  })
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
      if (url.includes("openidconnect.googleapis.com"))
        return Response.json({ sub: "user", email: "user@example.com", email_verified: true })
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

test("temporary token endpoint failure preserves login and a retry recovers", async () => {
  let calls = 0
  let saved: string | undefined = "refresh"
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("oauth2.googleapis.com")) {
        if (calls++ === 0) return new Response("unavailable", { status: 503 })
        return Response.json({
          access_token: "access",
          expires_in: 3600,
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      }
      return Response.json({ currentBalance: 7 })
    }),
  )
  const service = createOAuthService(
    "client",
    {
      load: async () => saved,
      save: async (value) => {
        saved = value
      },
      delete: async () => {
        saved = undefined
      },
    },
    async () => {},
  )
  expect(await service.balance()).toMatchObject({
    error: "Unable to contact the OAuth server. Check your connection and retry.",
    errorCode: "oauthNetwork",
  })
  expect(await service.balance()).toEqual({ balance: 7 })
  expect(saved).toBe("refresh")
})

test("cancelling during credential storage restores the previous login", async () => {
  let saved: string | undefined = "old"
  let release!: () => void
  let started!: () => void
  const began = new Promise<void>((resolve) => {
    started = resolve
  })
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.includes("openidconnect.googleapis.com")
        ? Response.json({ sub: "user", email: "user@example.com", email_verified: true })
        : Response.json({
            access_token: "access",
            expires_in: 3600,
            refresh_token: "new",
            scope:
              "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
          }),
    ),
  )
  const service = createOAuthService(
    "client",
    {
      load: async () => saved,
      save: async (token) => {
        if (token === "new") {
          started()
          await gate
        }
        saved = token
      },
      delete: async () => {
        saved = undefined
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
  const login = service.signIn()
  const result = expect(login).rejects.toThrow("cancelled")
  await began
  service.cancelSignIn()
  release()
  await result
  expect(saved).toBe("old")
})

test("switch rejects credentials whose restored identity differs from the candidate", async () => {
  let saved = "old-refresh"
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("oauth2.googleapis.com")) {
        const params = init?.body as URLSearchParams
        return Response.json({
          access_token:
            params.get("grant_type") === "authorization_code" ? "candidate" : "old-access",
          expires_in: 3600,
          refresh_token:
            params.get("grant_type") === "authorization_code" ? "new-refresh" : undefined,
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      }
      if (url.includes("openidconnect.googleapis.com")) {
        const token = new Headers(init?.headers).get("Authorization")
        return Response.json({
          sub: token === "Bearer candidate" ? "b" : "a",
          email: "user@example.com",
          email_verified: true,
        })
      }
      return Response.json({ currentBalance: 10 })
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
  await expect(service.signIn()).rejects.toThrow("Unable to verify Google identity")
  expect(await service.identity()).toEqual({ id: "a", email: "user@example.com" })
  expect(await service.balance()).toEqual({ balance: 10 })
  expect(saved).toBe("old-refresh")
  service.stop()
})

test("switch keeps the old account after identity or storage failure and restores the new account after restart", async () => {
  let saved = "a-refresh"
  let failIdentity = true
  let failSave = false
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("oauth2.googleapis.com")) {
        const params = init?.body as URLSearchParams
        const account =
          params.get("grant_type") === "authorization_code" ||
          params.get("refresh_token") === "b-refresh"
            ? "b"
            : "a"
        return Response.json({
          access_token: account,
          expires_in: 3600,
          ...(params.get("grant_type") === "authorization_code"
            ? { refresh_token: "b-refresh" }
            : {}),
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      }
      if (url.includes("openidconnect.googleapis.com")) {
        const account = new Headers(init?.headers).get("Authorization") === "Bearer b" ? "b" : "a"
        if (account === "b" && failIdentity) return new Response("unavailable", { status: 503 })
        return Response.json({
          sub: account,
          email: `${account}@example.com`,
          email_verified: true,
        })
      }
      return Response.json({
        currentBalance: new Headers(init?.headers).get("Authorization") === "Bearer b" ? 20 : 10,
      })
    }),
  )
  const store = {
    load: async () => saved,
    save: async (token: string) => {
      if (failSave) throw new Error("Unable to save token in Keychain")
      saved = token
    },
    delete: async () => {
      saved = ""
    },
  }
  const open = async (url: string) => {
    const { get } = await import("node:http")
    const auth = new URL(url)
    expect(auth.searchParams.get("prompt")).toContain("select_account")
    const callback = new URL(auth.searchParams.get("redirect_uri")!)
    callback.searchParams.set("state", auth.searchParams.get("state")!)
    callback.searchParams.set("code", "code")
    await new Promise<void>((resolve, reject) =>
      get(callback, (response) => {
        response.resume()
        response.on("end", resolve)
      }).on("error", reject),
    )
  }
  const service = createOAuthService("client", store, open)
  await expect(service.signIn()).rejects.toThrow()
  expect(await service.identity()).toEqual({ id: "a", email: "a@example.com" })
  expect(await service.balance()).toEqual({ balance: 10 })
  failIdentity = false
  failSave = true
  await expect(service.signIn()).rejects.toThrow("Unable to save token in Keychain")
  expect(await service.balance()).toEqual({ balance: 10 })
  failSave = false
  await service.signIn()
  expect(await service.identity()).toEqual({ id: "b", email: "b@example.com" })
  expect(await service.balance()).toEqual({ balance: 20 })
  service.stop()
  const restarted = createOAuthService("client", store, open)
  expect(await restarted.identity()).toEqual({ id: "b", email: "b@example.com" })
  expect(await restarted.balance()).toEqual({ balance: 20 })
  restarted.stop()
})
