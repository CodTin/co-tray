import { createHash } from "node:crypto"

import { expect, test } from "vite-plus/test"

import { oauthLogin } from "../../../src/bun/oauth-login"

test("uses PKCE and rejects invalid callback state before exchanging the code", async () => {
  let saved = ""
  let challenge = ""
  await oauthLogin({
    clientId: "client",
    clientSecret: "secret",
    open: async (address) => {
      const url = new URL(address)
      expect(url.searchParams.get("scope")).toContain(
        "https://www.googleapis.com/auth/colaboratory ",
      )
      challenge = url.searchParams.get("code_challenge")!
      const callback = new URL(url.searchParams.get("redirect_uri")!)
      callback.searchParams.set("code", "code")
      callback.searchParams.set("state", "wrong")
      expect((await fetch(callback)).status).toBe(400)
      callback.searchParams.set("state", url.searchParams.get("state")!)
      const response = await fetch(callback)
      expect(response.status).toBe(200)
      expect(await response.text()).toContain("Return to CoTray to check sign-in status")
    },
    request: async (params) => {
      expect(params.get("code")).toBe("code")
      expect(params.get("client_secret")).toBe("secret")
      expect(createHash("sha256").update(params.get("code_verifier")!).digest("base64url")).toBe(
        challenge,
      )
      return { refresh_token: "refresh" }
    },
    save: async (token) => {
      saved = token
    },
  })
  expect(saved).toBe("refresh")
})

test("cancels an outstanding login", async () => {
  const controller = new AbortController()
  await expect(
    oauthLogin({
      clientId: "client",
      open: async () => controller.abort(),
      request: async () => ({}),
      save: async () => {},
      signal: controller.signal,
    }),
  ).rejects.toThrow("cancelled")
})

test("cancellation during token exchange prevents a late login", async () => {
  const controller = new AbortController()
  let finish!: (value: { refresh_token: string }) => void
  let started!: () => void
  const exchanging = new Promise<void>((resolve) => {
    started = resolve
  })
  let saved = false
  const login = oauthLogin({
    clientId: "client",
    signal: controller.signal,
    open: async (address) => {
      const url = new URL(address)
      const callback = new URL(url.searchParams.get("redirect_uri")!)
      callback.searchParams.set("state", url.searchParams.get("state")!)
      callback.searchParams.set("code", "code")
      await fetch(callback)
    },
    request: () => {
      started()
      return new Promise((resolve) => {
        finish = resolve
      })
    },
    save: async () => {
      saved = true
    },
  })
  await exchanging
  controller.abort()
  finish({ refresh_token: "late" })
  await expect(login).rejects.toThrow("cancelled")
  expect(saved).toBe(false)
})

test("timeout during token exchange prevents a late login", async () => {
  let finish!: (value: { refresh_token: string }) => void
  let saved = false
  const login = oauthLogin({
    clientId: "client",
    timeoutMs: 30,
    open: async (address) => {
      const url = new URL(address)
      const callback = new URL(url.searchParams.get("redirect_uri")!)
      callback.searchParams.set("state", url.searchParams.get("state")!)
      callback.searchParams.set("code", "code")
      await fetch(callback)
    },
    request: () =>
      new Promise((resolve) => {
        finish = resolve
      }),
    save: async () => {
      saved = true
    },
  })
  await expect(login).rejects.toThrow("timed out")
  finish({ refresh_token: "late" })
  await Promise.resolve()
  expect(saved).toBe(false)
})
