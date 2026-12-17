import { expect, test, vi } from "vite-plus/test"

import { createDesktopAuth } from "../../../src/bun/desktop-auth"
import type { createOAuthService } from "../../../src/bun/oauth-service"

function setup(configDir = "/unused") {
  const oauth = {
    signIn: vi.fn().mockResolvedValue(undefined),
    signOut: vi.fn().mockResolvedValue(undefined),
    changeClientId: vi.fn().mockResolvedValue(undefined),
    setClientSecret: vi.fn(),
  }
  const refresh = { invalidate: vi.fn(), refresh: vi.fn().mockResolvedValue(undefined) }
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
  expect(onSignedOut).toHaveBeenCalledOnce()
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
  expect(await pending).toEqual({ error: "Sign in cancelled." })
  expect(refresh.refresh).not.toHaveBeenCalled()
})
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
