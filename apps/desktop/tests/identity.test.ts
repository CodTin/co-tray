import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { get } from "node:http"
import { tmpdir } from "node:os"
import { join } from "node:path"

import {
  createDesktopAuth,
  initialRefreshPaused,
  initializeClientSecret,
  loadStableRefreshToken,
} from "../src/bun/desktop-auth"
import { createDesktopRefresh } from "../src/bun/desktop-refresh"
import { createOAuthService } from "../src/bun/oauth-service"

test("a failed identity migration keeps the old credential and offline history accessible", async () => {
  let token = "old-token"
  let trust: string | undefined
  let rotate = false
  const store = {
    load: async () => token,
    save: async (value: string) => {
      token = value
    },
    delete: async () => {},
    loadIdentity: async () => trust,
    saveIdentity: async (value: string) => {
      if (rotate) throw new Error("keychain unavailable")
      trust = value
    },
  }
  const original = globalThis.fetch
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : input.toString()
      if (url.includes("oauth2.googleapis.com"))
        return Response.json({
          access_token: "access",
          expires_in: 3600,
          ...(rotate ? { refresh_token: "new-token" } : {}),
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      return Response.json({ sub: "a", email: "a@example.com", email_verified: true })
    },
    { preconnect: original.preconnect },
  )
  let service = createOAuthService("client", store, async () => {})
  try {
    await service.identity()
    service.stop()
    rotate = true
    service = createOAuthService("client", store, async () => {})
    await expect(service.identity()).rejects.toThrow()
    expect(token).toBe("old-token")
    service.stop()
    service = createOAuthService("client", store, async () => {})
    expect(await service.trustedIdentity()).toEqual({ id: "a", email: "a@example.com" })
  } finally {
    service.stop()
    globalThis.fetch = original
  }
})

test("a credential switch during persisted identity migration cannot overwrite or claim the new account", async () => {
  let token = "token-a"
  let trust: string | undefined
  let delay = false
  let release!: () => void
  let started!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const began = new Promise<void>((resolve) => {
    started = resolve
  })
  const store = {
    load: async () => token,
    save: async (value: string) => {
      token = value
    },
    delete: async () => {
      token = ""
    },
    loadIdentity: async () => trust,
    saveIdentity: async (value: string) => {
      if (delay) {
        started()
        await gate
      }
      trust = value
    },
  }
  const original = globalThis.fetch
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : input.toString()
      if (url.includes("oauth2.googleapis.com"))
        return Response.json({
          access_token: "access-a",
          expires_in: 3600,
          ...(delay ? { refresh_token: "rotated-a" } : {}),
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      return Response.json({ sub: "account-a", email: "a@example.com", email_verified: true })
    },
    { preconnect: original.preconnect },
  )
  let service = createOAuthService("client", store, async () => {})
  try {
    await service.identity()
    service.stop()
    service = createOAuthService("client", store, async () => {})
    delay = true
    const pending = service.identity().catch(() => undefined)
    await began
    token = "token-b"
    release()
    await pending
    expect(token).toBe("token-b")
    service.stop()
    service = createOAuthService("client", store, async () => {})
    expect(await service.trustedIdentity()).toBeUndefined()
  } finally {
    release()
    service.stop()
    globalThis.fetch = original
  }
})

test("rotation does not migrate an identity bound to a different credential", async () => {
  let token = "token-a"
  let trust: string | undefined
  let rotate = false
  const store = {
    load: async () => token,
    save: async (value: string) => {
      token = value
    },
    delete: async () => {
      token = ""
    },
    loadIdentity: async () => trust,
    saveIdentity: async (value: string) => {
      trust = value
    },
  }
  const original = globalThis.fetch
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : input.toString()
      if (url.includes("oauth2.googleapis.com"))
        return Response.json({
          access_token: "access",
          expires_in: 3600,
          ...(rotate ? { refresh_token: "rotated-b" } : {}),
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      if (rotate) throw new Error("offline")
      return Response.json({ sub: "account-a", email: "a@example.com", email_verified: true })
    },
    { preconnect: original.preconnect },
  )
  let service = createOAuthService("client", store, async () => {})
  try {
    await service.identity()
    service.stop()
    token = "token-b"
    rotate = true
    service = createOAuthService("client", store, async () => {})
    await service.identity().catch(() => {})
    expect(token).toBe("rotated-b")
    expect(await service.trustedIdentity()).toBeUndefined()
  } finally {
    service.stop()
    globalThis.fetch = original
  }
})

test.each(["userinfo fails", "interrupted before token write", "interrupted after token write"])(
  "offline history survives first rotation after restart when %s",
  async (scenario) => {
    const dir = mkdtempSync(join(tmpdir(), "co-tray-rotation-restart-"))
    const path = join(dir, "history.sqlite")
    let token = "old-token"
    let trust: string | undefined
    let stage = "initial"
    const store = {
      load: async () => token,
      save: async (value: string) => {
        if (stage === "rotation" && scenario === "interrupted before token write")
          throw new Error("interrupted")
        token = value
        if (stage === "rotation" && scenario === "interrupted after token write")
          throw new Error("interrupted")
      },
      delete: async () => {
        token = ""
      },
      loadIdentity: async () => trust,
      saveIdentity: async (value: string) => {
        trust = value
      },
    }
    const original = globalThis.fetch
    globalThis.fetch = Object.assign(
      async (input: string | URL | Request) => {
        if (stage === "offline") throw new Error("offline")
        const url = input instanceof Request ? input.url : input.toString()
        if (url.includes("oauth2.googleapis.com"))
          return Response.json({
            access_token: "access",
            expires_in: 3600,
            ...(stage === "rotation" ? { refresh_token: "new-token" } : {}),
            scope:
              "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
          })
        if (url.includes("userinfo")) {
          if (stage === "rotation") throw new Error("offline")
          return Response.json({ sub: "a", email: "a@example.com", email_verified: true })
        }
        if (url.includes("ccu-info")) return Response.json({ currentBalance: 7 })
        return Response.json({ assignments: [] })
      },
      { preconnect: original.preconnect },
    )
    let oauth = createOAuthService("client", store, async () => {})
    let desktop = createDesktopRefresh(oauth, path)
    try {
      await desktop.refresh()
      desktop.close()
      oauth.stop()
      stage = "rotation"
      oauth = createOAuthService("client", store, async () => {})
      desktop = createDesktopRefresh(oauth, path)
      await desktop.refresh()
      desktop.close()
      oauth.stop()
      stage = "offline"
      oauth = createOAuthService("client", store, async () => {})
      desktop = createDesktopRefresh(oauth, path)
      expect((await desktop.queryHistory()).balances.map(({ balance }) => balance)).toEqual([7])
    } finally {
      desktop.close()
      oauth.stop()
      globalThis.fetch = original
      rmSync(dir, { recursive: true, force: true })
    }
  },
)

test.each([
  ["sign out", true, false],
  ["sign out", false, true],
  ["sign out", true, true],
  ["change client", true, false],
  ["change client", false, true],
  ["change client", true, true],
])(
  "%s attempts both deletions and blocks restart when deletion fails (token: %s, identity: %s)",
  async (action, tokenFails, identityFails) => {
    const dir = mkdtempSync(join(tmpdir(), "co-tray-delete-"))
    const configFile = join(dir, "client")
    let token: string | undefined = "old-token"
    let identity: string | undefined = "old-identity"
    let failToken = tokenFails
    let failIdentity = identityFails
    let deleteTokenCalls = 0
    let deleteIdentityCalls = 0
    const stableLoad = () => loadStableRefreshToken(configFile, async () => token)
    const store = {
      load: stableLoad,
      save: async (value: string) => {
        token = value
      },
      delete: async () => {
        deleteTokenCalls++
        if (failToken) throw new Error("token delete failed")
        token = undefined
      },
      deleteIdentity: async () => {
        deleteIdentityCalls++
        if (failIdentity) throw new Error("identity delete failed")
        identity = undefined
      },
    }
    const oauth = createOAuthService("old.apps.googleusercontent.com", store, async () => {})
    const refresh = {
      invalidate: () => {},
      refresh: async () => ({ balance: {}, sessions: {} }),
      pause: () => {},
      resume: () => {},
    }
    const auth = createDesktopAuth({
      clientId: "old.apps.googleusercontent.com",
      hasClientSecret: true,
      configDir: dir,
      configFile,
      oauth,
      refresh,
      loadRefreshToken: async () => token,
      saveClientSecret: async () => {},
      deleteClientSecret: async () => {},
      onSignedOut: () => {},
    })
    try {
      if (action === "sign out") await expect(auth.signOut()).rejects.toThrow()
      else
        expect(
          (await auth.signIn({ clientId: "new.apps.googleusercontent.com" })).error,
        ).toBeTruthy()
      expect(deleteTokenCalls).toBe(1)
      expect(deleteIdentityCalls).toBe(1)
      expect(await auth.oauthSignedIn()).toBe(false)
      expect(await initialRefreshPaused(stableLoad)).toBe(true)
      const restarted = createOAuthService("old.apps.googleusercontent.com", store, async () => {})
      expect((await restarted.balance()).error).toContain("Sign in required")
      restarted.stop()
      failToken = false
      failIdentity = false
      await auth.signOut()
      expect(token).toBeUndefined()
      expect(identity).toBeUndefined()
      expect(await auth.oauthSignedIn()).toBe(false)
    } finally {
      oauth.stop()
      rmSync(dir, { recursive: true, force: true })
    }
  },
)

test("a rotated refresh token retains the verified account after an offline restart", async () => {
  let token: string | undefined = "old"
  let trust: string | undefined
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
      const url = input instanceof Request ? input.url : input.toString()
      if (url.includes("oauth2.googleapis.com"))
        return Response.json({
          access_token: "access",
          refresh_token: "rotated",
          expires_in: 3600,
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      return Response.json({ sub: "account-a", email: "a@example.com", email_verified: true })
    },
    { preconnect: original.preconnect },
  )
  let service = createOAuthService("client", store, async () => {})
  try {
    expect(await service.identity()).toEqual({ id: "account-a", email: "a@example.com" })
    expect(token).toBe("rotated")
    service.stop()
    service = createOAuthService("client", store, async () => {})
    expect(await service.trustedIdentity()).toEqual({ id: "account-a", email: "a@example.com" })
    token = "other-account"
    expect(await service.trustedIdentity()).toBeUndefined()
  } finally {
    service.stop()
    globalThis.fetch = original
  }
})

test("rotation during a later metrics request retains the verified account offline", async () => {
  let token = "old"
  let trust: string | undefined
  let exchanges = 0
  const store = {
    load: async () => token,
    save: async (value: string) => {
      token = value
    },
    delete: async () => {},
    loadIdentity: async () => trust,
    saveIdentity: async (value: string) => {
      trust = value
    },
  }
  const original = globalThis.fetch
  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : input.toString()
      if (url.includes("oauth2.googleapis.com"))
        return Response.json({
          access_token: "access",
          expires_in: 1,
          ...(++exchanges === 2 ? { refresh_token: "rotated" } : {}),
          scope:
            "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
        })
      if (url.includes("userinfo"))
        return Response.json({ sub: "account-a", email: "a@example.com", email_verified: true })
      return Response.json({ currentBalance: 7 })
    },
    { preconnect: original.preconnect },
  )
  let service = createOAuthService("client", store, async () => {})
  try {
    await service.identity()
    await service.balance()
    expect(token).toBe("rotated")
    service.stop()
    service = createOAuthService("client", store, async () => {})
    expect(await service.trustedIdentity()).toEqual({ id: "account-a", email: "a@example.com" })
  } finally {
    service.stop()
    globalThis.fetch = original
  }
})

test.each(["token exchange", "identity verification"])(
  "%s cannot bind an old account to a replaced credential",
  async (phase) => {
    let token = "account-a"
    let trust: string | undefined
    let release!: () => void
    let started!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const began = new Promise<void>((resolve) => {
      started = resolve
    })
    const original = globalThis.fetch
    globalThis.fetch = Object.assign(
      async (input: string | URL | Request) => {
        const url = input instanceof Request ? input.url : input.toString()
        const tokenRequest = url.includes("oauth2.googleapis.com")
        if ((phase === "token exchange") === tokenRequest) {
          started()
          await gate
        }
        if (tokenRequest)
          return Response.json({
            access_token: "access-a",
            refresh_token: "rotated-a",
            expires_in: 3600,
            scope:
              "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
          })
        return Response.json({ sub: "account-a", email: "a@example.com", email_verified: true })
      },
      { preconnect: original.preconnect },
    )
    const service = createOAuthService(
      "client",
      {
        load: async () => token,
        save: async (value) => {
          token = value
        },
        delete: async () => {},
        loadIdentity: async () => trust,
        saveIdentity: async (value) => {
          trust = value
        },
      },
      async () => {},
    )
    try {
      const pending = service.identity().catch(() => undefined)
      await began
      token = "account-b"
      release()
      await pending
      expect(token).toBe("account-b")
      expect(await service.trustedIdentity()).toBeUndefined()
    } finally {
      release()
      service.stop()
      globalThis.fetch = original
    }
  },
)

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
    expect(await login).toMatchObject({ error: "Sign in cancelled." })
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

test.each([
  ["tokenNetwork", "oauthNetwork"],
  ["userinfoNetwork", "identityNetwork"],
  ["keychain", "keychainAccess"],
  ["keychainLoad", "keychainAccess"],
  ["identity", "identityFailed"],
  ["tokenExchange", "tokenExchange"],
  ["keychainSave", "keychainSave"],
] as const)(
  "refresh RPC distinguishes %s and restores cached metrics on recovery",
  async (failure, expectedCode) => {
    const dir = mkdtempSync(join(tmpdir(), "co-tray-identity-errors-"))
    let trust: string | undefined
    let mode: string = "ok"
    let tokenCalls = 0
    const store = {
      load: async () => {
        if (mode === "keychainLoad") throw new Error("Unable to access Keychain")
        return "token"
      },
      save: async () => {
        if (mode === "keychainSave") throw new Error("Unable to save token in Keychain")
      },
      delete: async () => {},
      loadIdentity: async () => trust,
      saveIdentity: async (value: string) => {
        trust = value
      },
    }
    const original = globalThis.fetch
    globalThis.fetch = Object.assign(
      async (input: string | URL | Request) => {
        const url = input instanceof Request ? input.url : input.toString()
        if (url.includes("oauth2.googleapis.com")) {
          tokenCalls++
          if (mode === "tokenNetwork") throw new Error("offline")
          if (mode === "tokenExchange")
            return Response.json({ error: "invalid_client" }, { status: 400 })
          return Response.json({
            access_token: "access",
            ...(mode === "keychainSave" ? { refresh_token: "new-token" } : {}),
            expires_in: 3600,
            scope:
              "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
          })
        }
        if (url.includes("userinfo")) {
          if (mode === "userinfoNetwork") throw new Error("offline")
          return Response.json({
            sub: "account",
            email: "a@example.com",
            email_verified: mode !== "identity",
          })
        }
        if (url.includes("ccu-info"))
          return Response.json({ currentBalance: 7, consumptionRateHourly: 2, assignmentsCount: 1 })
        return Response.json({ assignments: [] })
      },
      { preconnect: original.preconnect },
    )
    let oauth = createOAuthService("client", store, async () => {})
    let desktop = createDesktopRefresh(oauth, join(dir, "history.sqlite"))
    try {
      const first = (await desktop.refresh()).balance
      expect(first.balance).toBe(7)
      expect(first.updatedAt).toBeDefined()
      desktop.close()
      oauth.stop()
      mode = failure
      oauth = createOAuthService("client", store, async () => {})
      if (failure === "keychain")
        oauth.retryClientSecret(async () => {
          throw new Error("Unable to access Keychain")
        })
      desktop = createDesktopRefresh(oauth, join(dir, "history.sqlite"))
      const failedResult = await desktop.refresh()
      const failed = failedResult.balance
      expect(failedResult.sessions).toMatchObject({ errorCode: expectedCode })
      expect(failed.errorCode).toBe(expectedCode)
      if (failure === "keychainLoad") {
        expect(failed.balance).toBeUndefined()
        expect(failed.updatedAt).toBeUndefined()
      } else {
        expect(failed).toMatchObject({
          balanceErrorCode: expectedCode,
          balance: 7,
          updatedAt: first.updatedAt,
          rateUpdatedAt: first.rateUpdatedAt,
        })
      }
      const callsAfterFailure = tokenCalls
      mode = "ok"
      if (failure === "keychain") oauth.retryClientSecret(async () => "secret")
      const recovered = (await desktop.refresh()).balance
      expect(recovered).toMatchObject({ balance: 7, rate: 2, assignmentsCount: 1 })
      expect(recovered.errorCode).toBeUndefined()
      expect(recovered.balanceErrorCode).toBeUndefined()
      if (failure === "userinfoNetwork") expect(tokenCalls).toBe(callsAfterFailure)
    } finally {
      desktop.close()
      oauth.stop()
      globalThis.fetch = original
      rmSync(dir, { recursive: true, force: true })
    }
  },
)
