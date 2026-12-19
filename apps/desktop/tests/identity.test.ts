import { expect, test } from "bun:test"
import { get } from "node:http"

import { createOAuthService } from "../src/bun/oauth-service"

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
