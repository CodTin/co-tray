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
  expect(await requests.clearHistory({ accountId: "user", scope: "alerts" })).toEqual({
    ok: true,
    removed: 3,
  })
  expect(await requests.clearHistory({ accountId: "user", scope: "all" })).toEqual({
    ok: true,
    removed: 3,
  })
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

test("alert rule failures return a stable RPC error code", async () => {
  const requests = accountRequests(
    { identity: async () => ({ id: "a", email: "a@example.com" }), subscription: async () => null },
    {
      queryHistory: async () => ({ balances: [], samples: [], sessions: [] }),
      alertRules: async () => {
        throw new Error("database unavailable")
      },
      setAlertRules: async () => {
        throw new Error("invalid")
      },
    },
  )
  expect(await requests.alertRules()).toEqual({ errorCode: "alertsFailed" })
  expect(
    await requests.setAlertRules({ accountId: "a", rules: { thresholds: [], zeroEnabled: true } }),
  ).toEqual({
    errorCode: "alertsFailed",
  })
})

test("alert history operations return stable error codes on failure", async () => {
  const fail = async () => {
    throw new Error("database unavailable")
  }
  const requests = accountRequests(
    { identity: async () => ({ id: "a", email: "a@example.com" }), subscription: async () => null },
    {
      queryHistory: async () => ({ balances: [], samples: [], sessions: [] }),
      alertEvents: fail,
      markAlertHistoryRead: fail,
      clearHistory: fail,
    },
  )
  expect(await requests.alertEvents()).toEqual({ errorCode: "alertsFailed" })
  expect(await requests.markAlertHistoryRead({ accountId: "a" })).toEqual({
    errorCode: "alertsFailed",
  })
  expect(await requests.clearHistory({ accountId: "a", scope: "alerts" })).toEqual({
    ok: false,
    errorCode: "historyCleanupFailed",
  })
})
