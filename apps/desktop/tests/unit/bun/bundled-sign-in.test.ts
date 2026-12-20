import { expect, test, vi } from "vite-plus/test"

import { createBundledSignIn } from "../../../src/bun/bundled-sign-in"

test("sign in uses app configuration without accepting credentials from the panel", async () => {
  const signIn = vi.fn().mockResolvedValue({})
  const login = createBundledSignIn(signIn, { clientId: "app-id", clientSecret: "app-secret" })
  expect(await login()).toEqual({})
  expect(signIn).toHaveBeenCalledWith({ clientId: "app-id", clientSecret: "app-secret" })
})

test("missing configuration does not start sign-in", async () => {
  const signIn = vi.fn()
  const login = createBundledSignIn(signIn, { clientId: "", clientSecret: "" })
  expect(await login()).toMatchObject({ error: "Google sign-in is not configured." })
  expect(signIn).not.toHaveBeenCalled()
})
