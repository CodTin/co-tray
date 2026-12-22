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
  expect(await requests.setAlertRules({ thresholds: [], zeroEnabled: true })).toEqual({
    errorCode: "alertsFailed",
  })
})
