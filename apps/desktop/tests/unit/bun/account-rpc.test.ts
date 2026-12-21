import { expect, test, vi } from "vite-plus/test"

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

test("runtime specs RPC stays account scoped", async () => {
  const requests = accountRequests(
    {
      identity: async () => ({ id: "user", email: "user@example.com" }),
      subscription: async () => null,
    },
    {
      queryHistory: async () => ({ balances: [], samples: [], sessions: [] }),
      queryRuntimeSpecs: async () => ({
        listed: true,
        specs: [
          {
            variant: "VARIANT_CPU",
            accelerator: "NONE",
            shape: "SHAPE_STANDARD",
            eligible: true,
          },
        ],
      }),
    },
  )

  expect(await requests.runtimeSpecs()).toEqual({
    listed: true,
    specs: [
      {
        variant: "VARIANT_CPU",
        accelerator: "NONE",
        shape: "SHAPE_STANDARD",
        eligible: true,
      },
    ],
  })
})

test("history usage and cleanup RPC expose typed results", async () => {
  const clearHistory = vi.fn().mockResolvedValue(3)
  const requests = accountRequests(
    {
      identity: async () => ({ id: "user", email: "user@example.com" }),
      subscription: async () => null,
    },
    {
      queryHistory: async () => ({ balances: [], samples: [], sessions: [] }),
      queryHistoryUsage: () => 4096,
      clearHistory,
    },
  )

  expect(await requests.historyUsage()).toEqual({ bytes: 4096 })
  expect(await requests.clearHistory({ accountId: "user", scope: "balanceRate" })).toEqual({
    ok: true,
    removed: 3,
  })
  expect(clearHistory).toHaveBeenCalledWith("user", "balanceRate")
})

test("history cleanup RPC turns storage failure into a stable error code", async () => {
  const requests = accountRequests(
    {
      identity: async () => ({ id: "user", email: "user@example.com" }),
      subscription: async () => null,
    },
    {
      queryHistory: async () => ({ balances: [], samples: [], sessions: [] }),
      clearHistory: async () => {
        throw new Error("disk failure")
      },
    },
  )

  expect(await requests.clearHistory({ accountId: "user", scope: "sessions" })).toEqual({
    ok: false,
    errorCode: "historyCleanupFailed",
  })
})
