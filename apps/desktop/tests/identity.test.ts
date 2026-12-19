import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { get } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  createDesktopAuth,
  initialRefreshPaused,
  initializeClientSecret,
} from "../src/bun/desktop-auth"
import { createDesktopRefresh } from "../src/bun/desktop-refresh"
import { createOAuthService } from "../src/bun/oauth-service"

test("successful sign-in makes the verified account available after an immediate offline restart", async () => {
  let token: string | undefined
  let trust: string | undefined
  let online = true
  const store = {
    load: async () => token,
    save: async (value: string) => {
      token = value
    },
    delete: async () => {
      token = undefined
    },
    loadIdentity: async () => trust,
    saveIdentity: async (value: string) => {
      trust = value
    },
  }
  const original = globalThis.fetch
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) => {
      if (!online) throw new Error("offline")
      const url = input instanceof Request ? input.url : input.toString()
      if (url.includes("oauth2.googleapis.com"))
        return Response.json({
          access_token: "access",
          refresh_token: "refresh",
          expires_in: 3600,
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      return Response.json({ sub: "account", email: "a@example.com", email_verified: true })
    },
    { preconnect: original.preconnect },
  )
  let service = createOAuthService("client", store, async (url) => {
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
  })
  try {
    await service.signIn()
    service.stop()
    online = false
    service = createOAuthService("client", store, async () => {})
    expect(await service.trustedIdentity()).toEqual({ id: "account", email: "a@example.com" })
  } finally {
    service.stop()
    globalThis.fetch = original
  }
})

test("offline history stays bound to the verified credential across restart, switch and sign out", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-offline-"))
  let token: string | undefined = "token-a"
  let trust: string | undefined
  let online = true
  const store = {
    load: async () => token,
    save: async (value: string) => {
      token = value
    },
    delete: async () => {
      token = undefined
    },
    loadIdentity: async () => trust,
    saveIdentity: async (value: string) => {
      trust = value
    },
    deleteIdentity: async () => {
      trust = undefined
    },
  }
  const original = globalThis.fetch
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) => {
      if (!online) throw new Error("offline")
      const url = input instanceof Request ? input.url : input.toString()
      if (url.includes("oauth2.googleapis.com"))
        return Response.json({
          access_token: "access",
          expires_in: 3600,
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      if (url.includes("userinfo"))
        return Response.json({
          sub: token === "token-b" ? "account-b" : "account-a",
          email: token === "token-b" ? "b@example.com" : "a@example.com",
          email_verified: true,
        })
      if (url.includes("ccu-info"))
        return Response.json({ currentBalance: token === "token-b" ? 42 : 7 })
      return Response.json({ assignments: [] })
    },
    { preconnect: original.preconnect },
  )
  let oauth = createOAuthService("client", store, async () => {})
  let desktop = createDesktopRefresh(oauth, join(dir, "history.sqlite"))
  try {
    await desktop.refresh()
    desktop.close()
    oauth.stop()
    online = false
    oauth = createOAuthService("client", store, async () => {})
    desktop = createDesktopRefresh(oauth, join(dir, "history.sqlite"))
    expect((await desktop.queryHistory()).balances.map(({ balance }) => balance)).toEqual([7])
    await desktop.refresh()
    expect((await desktop.queryHistory()).samples).toHaveLength(2)
    token = "token-b"
    desktop.invalidate()
    await expect(desktop.queryHistory()).rejects.toThrow()
    desktop.close()
    oauth.stop()
    online = true
    oauth = createOAuthService("client", store, async () => {})
    desktop = createDesktopRefresh(oauth, join(dir, "history.sqlite"))
    await desktop.refresh()
    desktop.close()
    oauth.stop()
    online = false
    oauth = createOAuthService("client", store, async () => {})
    desktop = createDesktopRefresh(oauth, join(dir, "history.sqlite"))
    expect((await desktop.queryHistory()).balances.map(({ balance }) => balance)).toEqual([42])
    desktop.pause()
    await oauth.signOut()
    await expect(desktop.queryHistory()).rejects.toThrow()
    desktop.resume()
    await expect(desktop.queryHistory()).rejects.toThrow()
    token = "token-b"
    await expect(desktop.queryHistory()).rejects.toThrow()
  } finally {
    desktop.close()
    oauth.stop()
    globalThis.fetch = original
    rmSync(dir, { recursive: true, force: true })
  }
})

test("cancel sign-in during a Keychain read returns promptly and ignores the late secret", async () => {
  let release!: (value: string) => void
  let start!: () => void
  const began = new Promise<void>((resolve) => {
    start = resolve
  })
  let reads = 0
  let opened = false
  let sentSecret: string | null = null
  const original = globalThis.fetch
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request, init?: RequestInit) => {
      if (
        (input instanceof Request ? input.url : input.toString()).includes("oauth2.googleapis.com")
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
    "example.apps.googleusercontent.com",
    {
      load: async () => "token",
      save: async () => {},
      delete: async () => {},
    },
    async () => {
      opened = true
    },
  )
  const refresh = {
    invalidate: () => {},
    refresh: async () => ({ balance: {}, sessions: {} }),
    pause: () => {},
    resume: () => {},
  }
  const auth = createDesktopAuth({
    clientId: "example.apps.googleusercontent.com",
    hasClientSecret: false,
    configDir: "/unused",
    configFile: "/unused/client",
    oauth,
    refresh,
    loadRefreshToken: async () => "token",
    saveClientSecret: async () => {},
    deleteClientSecret: async () => {},
    onSignedOut: () => {},
  })
  try {
    await initializeClientSecret(oauth, async () => {
      if (++reads === 1) throw new Error("Keychain unavailable")
      if (reads > 2) return "new-secret"
      start()
      return new Promise<string>((resolve) => {
        release = resolve
      })
    })
    const login = auth.signIn({ clientId: "example.apps.googleusercontent.com" })
    await began
    let timeout!: ReturnType<typeof setTimeout>
    const cancelled = await Promise.race([
      auth.cancelSignIn().then(() => true),
      new Promise<false>((resolve) => {
        timeout = setTimeout(() => resolve(false), 1000)
      }),
    ])
    clearTimeout(timeout)
    expect(cancelled).toBe(true)
    expect(await login).toEqual({ error: "Sign in cancelled." })
    expect(opened).toBe(false)
    expect(await oauth.identity()).toEqual({ id: "account", email: "a@example.com" })
    expect(sentSecret).toBe("new-secret")
    release("old-secret")
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    await oauth.signOut()
    expect(await oauth.identity()).toEqual({ id: "account", email: "a@example.com" })
    expect(sentSecret).toBe("new-secret")
  } finally {
    release?.("old-secret")
    oauth.stop()
    globalThis.fetch = original
  }
})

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
