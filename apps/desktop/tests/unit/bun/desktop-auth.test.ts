import { afterEach, expect, test, vi } from "vite-plus/test"

import {
  createDesktopAuth,
  initialRefreshPaused,
  loadStableRefreshToken,
} from "../../../src/bun/desktop-auth"

test("a temporary Keychain failure does not permanently pause refresh", async () => {
  expect(
    await initialRefreshPaused(async () => {
      throw new Error("Keychain unavailable")
    }),
  ).toBe(false)
  expect(await initialRefreshPaused(async () => undefined)).toBe(true)
  expect(await initialRefreshPaused(async () => "token")).toBe(false)
})
import { createOAuthService } from "../../../src/bun/oauth-service"

const temporaryDirs: string[] = []
afterEach(() => {
  for (const dir of temporaryDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function idleRefresh() {
  return {
    invalidate: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
    pause: vi.fn(),
    pauseAndSettle: vi.fn<() => Promise<void> | undefined>(),
    resume: vi.fn(),
  }
}

function setup(configDir?: string) {
  if (!configDir) {
    configDir = mkdtempSync(join(tmpdir(), "co-tray-auth-test-"))
    temporaryDirs.push(configDir)
  }
  const oauth = {
    signIn: vi.fn().mockResolvedValue(undefined),
    signOut: vi.fn().mockResolvedValue(undefined),
    cancelSignIn: vi.fn(),
    changeClientId: vi.fn().mockResolvedValue(undefined),
    setClientSecret: vi.fn(),
  }
  const refresh = idleRefresh()
  const onSignedOut = vi.fn()
  const saveClientSecret = vi.fn().mockResolvedValue(undefined)
  const deleteClientSecret = vi.fn().mockResolvedValue(undefined)
  const auth = createDesktopAuth({
    clientId: "example.apps.googleusercontent.com",
    hasClientSecret: true,
    configDir,
    configFile: join(configDir, "client"),
    oauth: oauth as unknown as ReturnType<typeof createOAuthService>,
    refresh,
    loadRefreshToken: vi.fn().mockResolvedValue("stored"),
    saveClientSecret,
    deleteClientSecret,
    onSignedOut,
  })
  return { auth, oauth, refresh, onSignedOut, saveClientSecret, deleteClientSecret }
}

test("sign in refreshes the panel and sign out invalidates it", async () => {
  const { auth, oauth, refresh, onSignedOut } = setup()
  expect(auth.oauthConfigured()).toBe(true)
  expect(await auth.oauthSignedIn()).toBe(true)
  expect(await auth.signIn({ clientId: "example.apps.googleusercontent.com" })).toEqual({})
  expect(oauth.signIn).toHaveBeenCalledOnce()
  expect(refresh.refresh).toHaveBeenCalledOnce()
  await auth.signOut()
  expect(oauth.signOut).toHaveBeenCalledOnce()
  expect(refresh.invalidate).toHaveBeenCalledTimes(2)
  expect(refresh.pause).toHaveBeenCalledOnce()
  expect(onSignedOut).toHaveBeenCalledOnce()
})

test.each([
  ["OAuth login timed out", "Browser authorization timed out. Sign in and complete it again."],
  ["OAuth authorization failed", "Browser authorization was not completed. Sign in and try again."],
  ["Unable to open browser", "Unable to start browser sign-in. Check your system and retry."],
])("reports actionable sign-in failure: %s", async (cause, message) => {
  const { auth, oauth } = setup()
  oauth.signIn.mockRejectedValueOnce(new Error(cause))
  expect(await auth.signIn({ clientId: "example.apps.googleusercontent.com" })).toMatchObject({
    error: message,
  })
})

test("changing clients replaces the old secret and keeps the new secret out of the config file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-auth-"))
  try {
    const { auth, oauth, saveClientSecret, deleteClientSecret } = setup(dir)
    expect(
      await auth.signIn({ clientId: "other.apps.googleusercontent.com", clientSecret: "secret" }),
    ).toEqual({})
    expect(oauth.changeClientId).toHaveBeenCalledWith("other.apps.googleusercontent.com")
    expect(deleteClientSecret).toHaveBeenCalledOnce()
    expect(saveClientSecret).toHaveBeenCalledWith("secret")
    expect(readFileSync(join(dir, "client"), "utf8")).toBe("other.apps.googleusercontent.com")
    expect(auth.oauthConfigured()).toBe(true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("sign out cancels an in-flight sign in without refreshing", async () => {
  const { auth, oauth, refresh } = setup()
  let finish!: () => void
  oauth.signIn.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  const pending = auth.signIn({ clientId: "example.apps.googleusercontent.com" })
  await auth.signOut()
  finish()
  expect(await pending).toMatchObject({ error: "Sign in cancelled." })
  expect(refresh.refresh).not.toHaveBeenCalled()
})
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

test("bundled configuration retains the same client's login across restarts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-upgrade-"))
  try {
    writeFileSync(join(dir, "client"), "example.apps.googleusercontent.com")
    const first = setup(dir)
    await first.auth.initializeBundled({
      clientId: "example.apps.googleusercontent.com",
      clientSecret: "bundled",
    })
    expect(await first.auth.oauthSignedIn()).toBe(true)
    expect(first.oauth.signOut).not.toHaveBeenCalled()
    expect(first.oauth.changeClientId).not.toHaveBeenCalled()
    expect(first.oauth.setClientSecret).toHaveBeenCalledWith("bundled")
    await first.auth.signIn({
      clientId: "example.apps.googleusercontent.com",
      clientSecret: "bundled",
    })
    expect(first.oauth.signOut).not.toHaveBeenCalled()
    expect(first.saveClientSecret).not.toHaveBeenCalled()
    const restarted = setup(dir)
    await restarted.auth.initializeBundled({
      clientId: "example.apps.googleusercontent.com",
      clientSecret: "bundled",
    })
    expect(await restarted.auth.oauthSignedIn()).toBe(true)
    expect(restarted.oauth.signOut).not.toHaveBeenCalled()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("upgrade to another client requires sign-in and preserves history across restarts", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-upgrade-client-"))
  let token: string | undefined = "old-refresh"
  let deletes = 0
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  const start = async () => {
    const clientId = readFileSync(join(dir, "client"), "utf8")
    const oauth = createOAuthService(
      clientId,
      {
        load: async () => token,
        save: async (value) => {
          token = value
        },
        delete: async () => {
          deletes++
          token = undefined
        },
      },
      async () => {},
    )
    const auth = createDesktopAuth({
      clientId,
      hasClientSecret: true,
      configDir: dir,
      configFile: join(dir, "client"),
      oauth,
      refresh: idleRefresh(),
      loadRefreshToken: async () => token,
      saveClientSecret: vi.fn(),
      deleteClientSecret: vi.fn(),
      onSignedOut: vi.fn(),
    })
    await auth.initializeBundled({
      clientId: "new.apps.googleusercontent.com",
      clientSecret: "new-secret",
    })
    return { auth, oauth }
  }
  try {
    writeFileSync(join(dir, "client"), "old.apps.googleusercontent.com")
    writeFileSync(join(dir, "history.sqlite"), "history")
    const first = await start()
    expect(await first.auth.oauthSignedIn()).toBe(false)
    expect(await first.oauth.balance()).toMatchObject({
      error: "Sign in required. Please sign in again.",
      authState: "required",
    })
    expect(fetch).not.toHaveBeenCalled()
    first.oauth.stop()
    const restarted = await start()
    expect(await restarted.auth.oauthSignedIn()).toBe(false)
    expect(deletes).toBe(1)
    expect(readFileSync(join(dir, "history.sqlite"), "utf8")).toBe("history")
    restarted.oauth.stop()
  } finally {
    vi.unstubAllGlobals()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("interrupted upgrade blocks old credentials until migration succeeds", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-upgrade-retry-"))
  try {
    const first = setup(dir)
    first.deleteClientSecret.mockRejectedValueOnce(new Error("Keychain unavailable"))
    await expect(
      first.auth.initializeBundled({
        clientId: "other.apps.googleusercontent.com",
        clientSecret: "bundled",
      }),
    ).rejects.toThrow()
    expect(await first.auth.oauthSignedIn()).toBe(false)
    const restarted = setup(dir)
    expect(await restarted.auth.oauthSignedIn()).toBe(false)
    await restarted.auth.initializeBundled({
      clientId: "other.apps.googleusercontent.com",
      clientSecret: "bundled",
    })
    expect(readFileSync(join(dir, "client"), "utf8")).toBe("other.apps.googleusercontent.com")
    expect(restarted.oauth.changeClientId).toHaveBeenCalledWith("other.apps.googleusercontent.com")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("same-client upgrade refreshes with bundled credentials after each restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-upgrade-refresh-"))
  const requests: URLSearchParams[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes("oauth2.googleapis.com")) {
        requests.push(init?.body as URLSearchParams)
        return new Response(
          JSON.stringify({
            access_token: "access",
            expires_in: 3600,
            scope:
              "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
          }),
        )
      }
      return new Response(JSON.stringify({ currentBalance: 7 }))
    }),
  )
  try {
    writeFileSync(join(dir, "client"), "example.apps.googleusercontent.com")
    writeFileSync(join(dir, "history.sqlite"), "history")
    for (let i = 0; i < 2; i++) {
      const oauth = createOAuthService(
        "example.apps.googleusercontent.com",
        { load: async () => "old-refresh", save: vi.fn(), delete: vi.fn() },
        async () => {},
      )
      const auth = createDesktopAuth({
        clientId: "example.apps.googleusercontent.com",
        hasClientSecret: false,
        configDir: dir,
        configFile: join(dir, "client"),
        oauth,
        refresh: idleRefresh(),
        loadRefreshToken: async () => "old-refresh",
        saveClientSecret: vi.fn(),
        deleteClientSecret: vi.fn(),
        onSignedOut: vi.fn(),
      })
      await auth.initializeBundled({
        clientId: "example.apps.googleusercontent.com",
        clientSecret: "bundled",
      })
      expect(await oauth.balance()).toEqual({ balance: 7 })
      oauth.stop()
    }
    expect(requests).toHaveLength(2)
    for (const request of requests) {
      expect(request.get("client_id")).toBe("example.apps.googleusercontent.com")
      expect(request.get("client_secret")).toBe("bundled")
      expect(request.get("refresh_token")).toBe("old-refresh")
    }
    expect(readFileSync(join(dir, "history.sqlite"), "utf8")).toBe("history")
  } finally {
    vi.unstubAllGlobals()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("sign out waits for a client switch to finish before cancelling login", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-auth-race-"))
  try {
    const { auth, oauth, refresh, deleteClientSecret } = setup(dir)
    let release!: () => void
    let start!: () => void
    const started = new Promise<void>((resolve) => {
      start = resolve
    })
    oauth.changeClientId.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
          start()
        }),
    )
    const login = auth.signIn({ clientId: "other.apps.googleusercontent.com" })
    await started
    const logout = auth.signOut()
    expect(oauth.signOut).not.toHaveBeenCalled()
    release()
    expect(await login).toMatchObject({ error: "Sign in cancelled." })
    await logout
    expect(auth.oauthClientId()).toBe("other.apps.googleusercontent.com")
    expect(auth.oauthConfigured()).toBe(false)
    expect(readFileSync(join(dir, "client"), "utf8")).toBe("other.apps.googleusercontent.com")
    expect(deleteClientSecret).toHaveBeenCalledOnce()
    expect(oauth.signIn).not.toHaveBeenCalled()
    expect(refresh.refresh).not.toHaveBeenCalled()
    expect(oauth.signOut).toHaveBeenCalledOnce()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("client switch and concurrent sign out keep OAuth, config and credentials consistent", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-auth-integration-"))
  let release!: () => void
  let started!: () => void
  const began = new Promise<void>((resolve) => {
    started = resolve
  })
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let token: string | undefined = "old-token"
  let secret: string | undefined = "old-secret"
  let deletions = 0
  const oauth = createOAuthService(
    "old.apps.googleusercontent.com",
    {
      load: async () => token,
      save: async (value) => {
        token = value
      },
      delete: async () => {
        if (++deletions === 1) {
          started()
          await gate
        }
        token = undefined
      },
    },
    async () => {},
  )
  const refresh = idleRefresh()
  const auth = createDesktopAuth({
    clientId: "old.apps.googleusercontent.com",
    hasClientSecret: true,
    configDir: dir,
    configFile: join(dir, "client"),
    oauth,
    refresh,
    loadRefreshToken: async () => token,
    saveClientSecret: async (value) => {
      secret = value
    },
    deleteClientSecret: async () => {
      secret = undefined
    },
    onSignedOut: vi.fn(),
  })
  try {
    const login = auth.signIn({ clientId: "new.apps.googleusercontent.com" })
    await began
    const logout = auth.signOut()
    release()
    expect(await login).toMatchObject({ error: "Sign in cancelled." })
    await expect(logout).resolves.toBeUndefined()
    expect(auth.oauthClientId()).toBe("new.apps.googleusercontent.com")
    expect(readFileSync(join(dir, "client"), "utf8")).toBe(auth.oauthClientId())
    expect(auth.oauthConfigured()).toBe(false)
    expect(secret).toBeUndefined()
    expect(token).toBeUndefined()
    expect(await oauth.balance()).toMatchObject({
      error: "Sign in required. Please sign in again.",
      authState: "required",
    })
    expect(refresh.refresh).not.toHaveBeenCalled()
  } finally {
    oauth.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test("sign out waits for a pending client secret write", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-auth-secret-"))
  try {
    const { auth, oauth, saveClientSecret } = setup(dir)
    let release!: () => void
    let started!: () => void
    const began = new Promise<void>((resolve) => {
      started = resolve
    })
    saveClientSecret.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
          started()
        }),
    )
    const login = auth.signIn({
      clientId: "example.apps.googleusercontent.com",
      clientSecret: "new-secret",
    })
    await began
    const logout = auth.signOut()
    expect(oauth.signOut).toHaveBeenCalledTimes(1)
    release()
    expect(await login).toMatchObject({ error: "Sign in cancelled." })
    await logout
    expect(oauth.setClientSecret).toHaveBeenCalledWith("new-secret")
    expect(oauth.signIn).not.toHaveBeenCalled()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("failed client secret deletion blocks credentials until the switch is safely recovered", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-auth-recover-"))
  try {
    const { auth, oauth, deleteClientSecret } = setup(dir)
    deleteClientSecret.mockRejectedValueOnce(new Error("Keychain unavailable"))
    expect(await auth.signIn({ clientId: "other.apps.googleusercontent.com" })).toMatchObject({
      error: "Unable to update credentials. Check Keychain and storage access, then retry.",
    })
    expect(await auth.oauthSignedIn()).toBe(false)
    expect(auth.oauthConfigured()).toBe(false)
    expect(oauth.signIn).not.toHaveBeenCalled()
    expect(
      await auth.signIn({
        clientId: "other.apps.googleusercontent.com",
        clientSecret: "new-secret",
      }),
    ).toEqual({})
    expect(auth.oauthClientId()).toBe("other.apps.googleusercontent.com")
    expect(auth.oauthConfigured()).toBe(true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("unfinished switch survives restart and never reports old credentials as signed in", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-auth-restart-"))
  try {
    const first = setup(dir)
    first.deleteClientSecret.mockRejectedValueOnce(new Error("Keychain unavailable"))
    await first.auth.signIn({ clientId: "other.apps.googleusercontent.com" })
    const restarted = setup(dir)
    expect(await restarted.auth.oauthSignedIn()).toBe(false)
    expect(restarted.auth.oauthConfigured()).toBe(false)
    expect(await restarted.auth.signIn({ clientId: "other.apps.googleusercontent.com" })).toEqual(
      {},
    )
    expect(restarted.oauth.signOut).toHaveBeenCalledOnce()
    expect(restarted.deleteClientSecret).toHaveBeenCalled()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("a token read started before an interrupted switch cannot escape the guard", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-auth-read-"))
  let release!: (token: string) => void
  try {
    const path = join(dir, "client")
    const result = loadStableRefreshToken(
      path,
      () =>
        new Promise((resolve) => {
          release = resolve
        }),
    )
    writeFileSync(path + ".pending", "")
    release("old-token")
    expect(await result).toBeUndefined()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("config replacement failure retains the recovery marker and succeeds after retry", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-auth-config-"))
  try {
    mkdirSync(join(dir, "client"))
    const { auth } = setup(dir)
    expect(await auth.signIn({ clientId: "other.apps.googleusercontent.com" })).toMatchObject({
      error: "Unable to update credentials. Check Keychain and storage access, then retry.",
    })
    expect(await auth.oauthSignedIn()).toBe(false)
    expect(auth.oauthConfigured()).toBe(false)
    rmSync(join(dir, "client"), { recursive: true })
    expect(await auth.signIn({ clientId: "other.apps.googleusercontent.com" })).toEqual({})
    expect(readFileSync(join(dir, "client"), "utf8")).toBe("other.apps.googleusercontent.com")
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("failed secret update is left blocked and can be recovered", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-auth-save-"))
  try {
    const { auth, oauth, saveClientSecret } = setup(dir)
    saveClientSecret.mockRejectedValueOnce(new Error("Keychain unavailable"))
    expect(
      await auth.signIn({ clientId: "example.apps.googleusercontent.com", clientSecret: "new" }),
    ).toMatchObject({
      error: "Unable to update credentials. Check Keychain and storage access, then retry.",
    })
    expect(await auth.oauthSignedIn()).toBe(false)
    expect(auth.oauthConfigured()).toBe(false)
    expect(oauth.signIn).not.toHaveBeenCalled()
    expect(
      await auth.signIn({ clientId: "example.apps.googleusercontent.com", clientSecret: "new" }),
    ).toEqual({})
    expect(auth.oauthConfigured()).toBe(true)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("failed refresh token deletion leaves credential updates blocked", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-auth-token-delete-"))
  try {
    const { auth, oauth, saveClientSecret } = setup(dir)
    oauth.signOut.mockRejectedValueOnce(new Error("Keychain unavailable"))
    expect(
      await auth.signIn({ clientId: "example.apps.googleusercontent.com", clientSecret: "new" }),
    ).toMatchObject({
      error: "Unable to update credentials. Check Keychain and storage access, then retry.",
    })
    expect(auth.oauthConfigured()).toBe(false)
    expect(await auth.oauthSignedIn()).toBe(false)
    expect(saveClientSecret).not.toHaveBeenCalled()
    expect(oauth.signIn).not.toHaveBeenCalled()
    expect(
      await auth.signIn({ clientId: "example.apps.googleusercontent.com", clientSecret: "new" }),
    ).toEqual({})
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("cancelled sign-in ignores a late result and permits retry", async () => {
  const { auth, oauth, refresh } = setup()
  let finish!: () => void
  oauth.signIn.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  const login = auth.signIn({ clientId: "example.apps.googleusercontent.com" })
  const cancelled = auth.cancelSignIn()
  finish()
  await cancelled
  expect(await login).toMatchObject({ error: "Sign in cancelled." })
  expect(refresh.refresh).not.toHaveBeenCalled()
  expect(await auth.signIn({ clientId: "example.apps.googleusercontent.com" })).toEqual({})
})

test("cancelled account switch resumes the old account without refreshing it as new", async () => {
  const { auth, oauth, refresh } = setup()
  let finish!: () => void
  oauth.signIn.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  refresh.pauseAndSettle.mockResolvedValueOnce(undefined)
  const switching = auth.switchAccount()
  await Promise.resolve()
  const cancelling = auth.cancelSignIn()
  finish()
  await cancelling
  expect(await switching).toMatchObject({ error: "Sign in cancelled." })
  expect(refresh.resume).toHaveBeenCalledOnce()
  expect(refresh.refresh).toHaveBeenCalledOnce()
  expect(oauth.signOut).not.toHaveBeenCalled()
})

test("sign in cannot restart collection while sign out is deleting credentials", async () => {
  const { auth, oauth, refresh } = setup()
  let release!: () => void
  oauth.signOut.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        release = resolve
      }),
  )
  const logout = auth.signOut()
  expect(await auth.signIn({ clientId: "example.apps.googleusercontent.com" })).toMatchObject({
    error: "Sign out is in progress.",
  })
  expect(refresh.refresh).not.toHaveBeenCalled()
  release()
  await logout
})

test("sign-in after a denied sign-out restores the bundled secret without writing it to Keychain", async () => {
  const { auth, oauth, saveClientSecret } = setup()
  const bundled = { clientId: "example.apps.googleusercontent.com", clientSecret: "bundled" }
  await auth.initializeBundled(bundled)
  oauth.signOut.mockRejectedValueOnce(new Error("Unable to access Keychain"))
  await expect(auth.signOut()).rejects.toThrow()
  expect(auth.oauthConfigured()).toBe(false)
  let secretAtLogin: unknown
  oauth.signIn.mockImplementationOnce(async () => {
    secretAtLogin = oauth.setClientSecret.mock.lastCall?.[0]
  })
  expect(await auth.signIn(bundled)).toEqual({})
  expect(secretAtLogin).toBe(bundled.clientSecret)
  expect(auth.oauthConfigured()).toBe(true)
  expect(saveClientSecret).not.toHaveBeenCalled()
})

test("sign out removes stored credentials across restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-signed-out-"))
  let token: string | undefined = "stored"
  const create = () => {
    const oauth = createOAuthService(
      "example.apps.googleusercontent.com",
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
    const auth = createDesktopAuth({
      clientId: "example.apps.googleusercontent.com",
      hasClientSecret: true,
      configDir: dir,
      configFile: join(dir, "client"),
      oauth,
      refresh: idleRefresh(),
      loadRefreshToken: async () => token,
      saveClientSecret: async () => {},
      deleteClientSecret: async () => {},
      onSignedOut: () => {},
    })
    return { auth, oauth }
  }
  const first = create()
  try {
    expect(await first.auth.oauthSignedIn()).toBe(true)
    await first.auth.signOut()
    first.oauth.stop()
    const restarted = create()
    try {
      expect(await restarted.auth.oauthSignedIn()).toBe(false)
    } finally {
      restarted.oauth.stop()
    }
  } finally {
    first.oauth.stop()
    rmSync(dir, { recursive: true, force: true })
  }
})

test.each([
  ["OAuth token request failed", "tokenExchange"],
  ["Unable to save token in Keychain", "keychainSave"],
  ["Unable to access Keychain", "keychainAccess"],
])("sign-in preserves credential failure code for %s", async (message, code) => {
  const { auth, oauth } = setup()
  oauth.signIn.mockRejectedValueOnce(new Error(message))
  expect(await auth.signIn({ clientId: "example.apps.googleusercontent.com" })).toMatchObject({
    errorCode: code,
  })
})
