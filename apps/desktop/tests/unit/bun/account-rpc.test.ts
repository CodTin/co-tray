import { expect, test } from "vite-plus/test"

import { accountRequests } from "../../../src/bun/account-rpc"

test("subscription RPC failure keeps identity available", async () => {
  const requests = accountRequests(
    {
      identity: async () => ({ id: "user", email: "user@example.com" }),
      subscription: async () => {
        throw new Error("subscription unavailable")
      },
    },
    { queryHistory: async () => ({ balances: [], samples: [], sessions: [] }) },
  )

  expect(await requests.oauthIdentity()).toEqual({ id: "user", email: "user@example.com" })
  expect(await requests.oauthSubscription()).toBeNull()
})
