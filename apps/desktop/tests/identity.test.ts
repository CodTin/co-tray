import { expect, test } from "bun:test"
import { get } from "node:http"

import { initialRefreshPaused, initializeClientSecret } from "../src/bun/desktop-auth"
import { createOAuthService } from "../src/bun/oauth-service"

test("refresh recovers when both startup Keychain reads fail", async () => {
  let tokenReads = 0
  let secretReads = 0
  const loadToken = async () => {
    if (++tokenReads === 1) throw new Error("Unable to access Keychain")
    return "refresh-token"
  }
  const loadSecret = async () => {
    if (++secretReads === 1) throw new Error("Unable to access Keychain")
    return "client-secret"
  }
  const original = globalThis.fetch
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request, init?: RequestInit) => {
      if (
        (input instanceof Request ? input.url : input.toString()).includes("oauth2.googleapis.com")
      ) {
        if (new URLSearchParams(init?.body as string).get("client_secret") !== "client-secret")
          return new Response("missing secret", { status: 400 })
        return Response.json({
          access_token: "access",
          expires_in: 3600,
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      }
      return Response.json({ sub: "account", email: "a@example.com", email_verified: true })
    },
    { preconnect: original.preconnect },
  )
  const oauth = createOAuthService(
    "client",
    { load: loadToken, save: async () => {}, delete: async () => {} },
    async () => {},
  )
  try {
    await initializeClientSecret(oauth, loadSecret)
    expect(await initialRefreshPaused(loadToken)).toBe(false)
    expect(await oauth.identity()).toEqual({ id: "account", email: "a@example.com" })
  } finally {
    oauth.stop()
    globalThis.fetch = original
  }
})

test.each(["sign out", "change client", "replace secret"])(
  "%s discards a late secret read",
  async (action) => {
    let release!: (value: string) => void
    let started!: () => void
    const began = new Promise<void>((resolve) => {
      started = resolve
    })
    let reads = 0
    let token: string | undefined = "old-token"
    let sentSecret: string | null | undefined
    const original = globalThis.fetch
    globalThis.fetch = Object.assign(
      async (input: string | URL | Request, init?: RequestInit) => {
        if (
          (input instanceof Request ? input.url : input.toString()).includes(
            "oauth2.googleapis.com",
          )
        ) {
          sentSecret = new URLSearchParams(init?.body as string).get("client_secret")
          return Response.json({
            access_token: "access",
            expires_in: 3600,
            scope:
              "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
          })
        }
        return Response.json({ sub: "account", email: "a@example.com", email_verified: true })
      },
      { preconnect: original.preconnect },
    )
    const oauth = createOAuthService(
      "old",
      {
        load: async () => token,
        save: async (value) => {
          token = value
        },
        delete: async () => {
          token = undefined
        },
      },
      async () => {},
    )
    try {
      await initializeClientSecret(oauth, async () => {
        if (++reads === 1) throw new Error("Keychain unavailable")
        started()
        return new Promise<string>((resolve) => {
          release = resolve
        })
      })
      const old = oauth.identity().catch(() => null)
      await began
      if (action === "sign out") await oauth.signOut()
      else if (action === "change client") await oauth.changeClientId("new")
      else oauth.setClientSecret("new-secret")
      release("old-secret")
      expect(await old).toBeNull()
      token = "new-token"
      expect(await oauth.identity()).toEqual({ id: "account", email: "a@example.com" })
      expect(sentSecret).toBe(action === "replace secret" ? "new-secret" : null)
    } finally {
      oauth.stop()
      globalThis.fetch = original
    }
  },
)

test("unverified userinfo cannot replace existing credentials", async () => {
  let saved = "old"
  const original = globalThis.fetch
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : input.toString()
      if (url.includes("oauth2.googleapis.com"))
        return Response.json({
          access_token: "new-access",
          expires_in: 3600,
          refresh_token: "new",
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      return Response.json({ sub: "new-id", email: "new@example.com", email_verified: false })
    },
    { preconnect: original.preconnect },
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
  try {
    await expect(service.signIn()).rejects.toThrow()
    expect(saved).toBe("old")
  } finally {
    service.stop()
    globalThis.fetch = original
  }
})
