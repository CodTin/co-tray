import { expect, test } from "vite-plus/test"

import { requestOAuthToken } from "../../../src/bun/oauth-token"

test("exchanges tokens in the request body", async () => {
  const send = async (url: string, init: RequestInit) => {
    expect(url).toBe("https://oauth2.googleapis.com/token")
    expect(init?.method).toBe("POST")
    expect(init?.body).toBeInstanceOf(URLSearchParams)
    return Response.json({
      access_token: "access",
      expires_in: 3600,
      refresh_token: "refresh",
      scope:
        "https://www.googleapis.com/auth/colaboratory https://www.googleapis.com/auth/userinfo.email",
    })
  }
  await expect(requestOAuthToken(new URLSearchParams({ code: "code" }), send)).resolves.toEqual({
    access_token: "access",
    expires_in: 3600,
    refresh_token: "refresh",
  })
})

test("rejects malformed and failed responses without exposing server content", async () => {
  await expect(
    requestOAuthToken(new URLSearchParams(), async () => Response.json({ access_token: "x" })),
  ).rejects.toThrow("Invalid OAuth token response")
  await expect(
    requestOAuthToken(new URLSearchParams(), async () => new Response("secret", { status: 400 })),
  ).rejects.toThrow("OAuth token request failed")
  await expect(
    requestOAuthToken(new URLSearchParams(), async () => {
      throw new Error("secret")
    }),
  ).rejects.toThrow("Unable to contact the OAuth server")
})

test("rejects tokens without the Colab permission", async () => {
  await expect(
    requestOAuthToken(new URLSearchParams(), async () =>
      Response.json({
        access_token: "access",
        expires_in: 3600,
        scope: "openid https://www.googleapis.com/auth/userinfo.email",
      }),
    ),
  ).rejects.toThrow("Colab permission not granted")
})
