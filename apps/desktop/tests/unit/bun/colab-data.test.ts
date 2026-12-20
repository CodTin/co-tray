import { afterEach, expect, test, vi } from "vite-plus/test"

import { createColabData } from "../../../src/bun/colab-data"

afterEach(() => vi.unstubAllGlobals())

test.each([
  [
    "Unable to contact the OAuth server",
    "Unable to contact the OAuth server. Check your connection and retry.",
  ],
  ["Unable to access Keychain", "Unable to access Keychain. Check Keychain access and retry."],
])("reports token acquisition failure: %s", async (cause, message) => {
  const data = createColabData(async () => {
    throw new Error(cause)
  })
  expect(await data.balance()).toMatchObject({ error: message })
})

test("reads zero and sessions without exposing proxy tokens", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(
            url.includes("ccu-info")
              ? { currentBalance: 0 }
              : {
                  assignments: [
                    {
                      endpoint: "a",
                      accelerator: "T4",
                      variant: 1,
                      runtimeProxyInfo: { token: "secret" },
                    },
                  ],
                },
          ),
        ),
    ),
  )
  const api = createColabData(async () => "secret")
  expect(await api.balance()).toEqual({ balance: 0 })
  expect(await api.sessions({ a: "model" })).toEqual({
    sessions: [{ endpoint: "a", name: "model", hardware: "T4" }],
    complete: true,
  })
})

test("treats an empty assignments object as an empty session list", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ assignments: {} })),
  )
  expect(await createColabData(async () => "secret").sessions()).toEqual({
    sessions: [],
    complete: true,
  })
})

test("marks validated assignment arrays and legacy empty objects complete", async () => {
  const fetchMock = vi.fn(async (url: string) =>
    Response.json(url.includes("assignments") ? { assignments: {} } : { runtimes: [] }),
  )
  vi.stubGlobal("fetch", fetchMock)
  expect(await createColabData(async () => "secret").sessions()).toMatchObject({
    sessions: [],
    complete: true,
  })
  fetchMock.mockImplementation(async (url: string) =>
    Response.json(
      url.includes("assignments")
        ? { assignments: [{ endpoint: "one", accelerator: "T4", variant: 1 }] }
        : { runtimes: [] },
    ),
  )
  expect(await createColabData(async () => "secret").sessions()).toMatchObject({
    sessions: [{ endpoint: "one" }],
    complete: true,
  })
  fetchMock.mockImplementation(async (url: string) =>
    Response.json(
      url.includes("assignments") ? { assignments: [], nextPageToken: "next" } : { runtimes: [] },
    ),
  )
  expect(await createColabData(async () => "secret").sessions()).toMatchObject({
    sessions: [],
    complete: false,
  })
})

test("verifies runtime metadata by endpoint without exposing proxy credentials", async () => {
  const calls: { url: string; method: string }[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET" })
      if (url.includes("/tun/m/assignments"))
        return Response.json({
          assignments: [{ endpoint: "endpoint-a", accelerator: "T4", variant: 1 }],
        })
      if (url.endsWith("/v1beta/runtimes"))
        return Response.json({
          runtimes: [
            {
              name: "runtimes/runtime-a",
              runtimeSpec: { variant: "VARIANT_GPU", accelerator: "T4", shape: "SHAPE_STANDARD" },
              version: "2026.01",
              connectionInfo: {
                endpoint: "endpoint-a",
                token: "proxy-secret",
                url: "https://proxy.example/secret",
              },
            },
          ],
        })
      if (url.endsWith("/v1beta/runtimes/runtime-a"))
        return Response.json({
          name: "runtimes/runtime-a",
          runtimeSpec: { variant: "VARIANT_GPU", accelerator: "T4", shape: "SHAPE_STANDARD" },
          version: "2026.01",
          connectionInfo: {
            endpoint: "endpoint-a",
            token: "proxy-secret",
            url: "https://proxy.example/secret",
          },
        })
      throw new Error(`unexpected URL: ${url}`)
    }),
  )

  const result = await createColabData(async () => "oauth-token").sessions()
  expect(result).toEqual({
    sessions: [
      {
        endpoint: "endpoint-a",
        name: "?",
        hardware: "T4",
        runtimeId: "runtimes/runtime-a",
        runtimeSpec: { variant: "VARIANT_GPU", accelerator: "T4", shape: "SHAPE_STANDARD" },
        runtimeVersion: "2026.01",
        runtimeMapping: "verified",
      },
    ],
    complete: true,
  })
  expect(JSON.stringify(result)).not.toContain("proxy-secret")
  expect(JSON.stringify(result)).not.toContain("proxy.example")
  expect(calls.map(({ method }) => method)).toEqual(["GET", "GET", "GET"])
})

test("does not map a runtime by its name when endpoint evidence is absent", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("/tun/m/assignments"))
        return Response.json({
          assignments: [{ endpoint: "runtime-a", accelerator: "T4", variant: 1 }],
        })
      if (url.endsWith("/v1beta/runtimes"))
        return Response.json({
          runtimes: [
            {
              name: "runtimes/runtime-a",
              runtimeSpec: { variant: "VARIANT_GPU", accelerator: "T4", shape: "SHAPE_STANDARD" },
              version: "2026.01",
              connectionInfo: { token: "proxy-secret", url: "https://proxy.example/secret" },
            },
          ],
        })
      if (url.endsWith("/v1beta/runtimes/runtime-a"))
        return Response.json({
          name: "runtimes/runtime-a",
          runtimeSpec: { variant: "VARIANT_GPU", accelerator: "T4", shape: "SHAPE_STANDARD" },
          version: "2026.01",
          connectionInfo: { token: "proxy-secret", url: "https://proxy.example/secret" },
        })
      throw new Error(`unexpected URL: ${url}`)
    }),
  )

  const result = await createColabData(async () => "oauth-token").sessions()
  expect(result.sessions).toEqual([
    {
      endpoint: "runtime-a",
      name: "?",
      hardware: "T4",
      runtimeMapping: "unverified",
    },
  ])
  expect(JSON.stringify(result)).not.toContain("proxy-secret")
  expect(JSON.stringify(result)).not.toContain("proxy.example")
})

test("returns a sanitized error for failed responses", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("secret", { status: 401 })),
  )
  expect(await createColabData(async () => "secret").balance()).toMatchObject({
    error: "Sign in required. Please sign in again.",
    authState: "required",
    errorCode: "signInRequired",
  })
})

test("a timed out balance request does not delay sessions", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: RequestInit) => {
      if (url.includes("assignments")) return Promise.resolve(new Response('{"assignments":[]}'))
      return new Promise<Response>((_resolve, reject) =>
        init.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
      )
    }),
  )
  const api = createColabData(async () => "secret", 20)
  const pending = api.balance()
  expect(await api.sessions()).toEqual({ sessions: [], complete: true })
  expect(await pending).toMatchObject({ error: "Balance request timed out." })
})

test("reports safe status, invalid response and network failures without response content", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("private", { status: 403 })),
  )
  const api = createColabData(async () => "secret")
  expect(await api.balance()).toMatchObject({
    error: "Balance request failed (Colab API HTTP 403).",
    errorCode: "balanceHttp",
    httpStatus: 403,
  })
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("private")),
  )
  expect(await api.sessions()).toMatchObject({
    error: "Unable to read sessions: invalid server response.",
  })
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("secret")
    }),
  )
  expect(await api.balance()).toMatchObject({
    error: "Unable to contact Colab for balance. Check your network.",
  })
})

test("bounds token acquisition and stops subsequent requests", async () => {
  const fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
  const api = createColabData(() => new Promise(() => {}), 20)
  expect(await api.balance()).toMatchObject({ error: "Balance request timed out." })
  const pending = api.sessions()
  api.stop()
  expect(await pending).toMatchObject({ error: "Unable to read sessions." })
  expect(await api.balance()).toMatchObject({ error: "Unable to read balance." })
  expect(fetchMock).not.toHaveBeenCalled()
})

test("reads all reported account metrics, including zero", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ currentBalance: 0, consumptionRateHourly: 0, assignmentsCount: 0 }),
    ),
  )
  expect(await createColabData(async () => "token").balance()).toEqual({
    balance: 0,
    rate: 0,
    assignmentsCount: 0,
  })
})

test("reads and sanitizes runtime specs without turning omitted eligibility into denial", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("ccu-info")) return Response.json({})
      expect(url).toBe("https://colaboratory.googleapis.com/v1beta/runtimespecs")
      return Response.json({
        runtimeSpecs: [
          {
            key: { variant: "VARIANT_GPU", accelerator: "T4", shape: "SHAPE_STANDARD" },
            eligible: true,
          },
          { key: { variant: "VARIANT_GPU", accelerator: "H100", shape: "SHAPE_STANDARD" } },
        ],
      })
    }),
  )

  expect(await createColabData(async () => "token").runtimeSpecs()).toEqual({
    listed: true,
    specs: [
      {
        variant: "VARIANT_GPU",
        accelerator: "T4",
        shape: "SHAPE_STANDARD",
        eligible: true,
      },
      { variant: "VARIANT_GPU", accelerator: "H100", shape: "SHAPE_STANDARD" },
    ],
  })
})

test("keeps omitted eligibility unknown and explains a conflicting model source", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("runtimespecs"))
        return Response.json({
          runtimeSpecs: [
            { key: { variant: "VARIANT_GPU", accelerator: "H100", shape: "SHAPE_STANDARD" } },
            {
              key: { variant: "VARIANT_GPU", accelerator: "T4", shape: "SHAPE_STANDARD" },
              eligible: true,
            },
          ],
        })
      return Response.json({ ineligibleGpus: ["H100", "T4"] })
    }),
  )

  expect(await createColabData(async () => "token").runtimeSpecs()).toEqual({
    listed: true,
    specs: [
      {
        variant: "VARIANT_GPU",
        accelerator: "H100",
        shape: "SHAPE_STANDARD",
      },
      {
        variant: "VARIANT_GPU",
        accelerator: "T4",
        shape: "SHAPE_STANDARD",
        eligibilityConflict: true,
      },
    ],
  })
})

test("keeps an explicit denial when ccu-info has no matching model evidence", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("runtimespecs"))
        return Response.json({
          runtimeSpecs: [
            {
              key: { variant: "VARIANT_GPU", accelerator: "T4", shape: "SHAPE_HIGHMEM" },
              eligible: false,
            },
          ],
        })
      return Response.json({ eligibleGpus: ["L4"] })
    }),
  )

  expect(await createColabData(async () => "token").runtimeSpecs()).toEqual({
    listed: true,
    specs: [
      {
        variant: "VARIANT_GPU",
        accelerator: "T4",
        shape: "SHAPE_HIGHMEM",
        eligible: false,
      },
    ],
  })
})

test("does not cross variants when matching ccu-info model evidence", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("runtimespecs"))
        return Response.json({
          runtimeSpecs: [
            {
              key: { variant: "VARIANT_TPU", accelerator: "T4", shape: "SHAPE_STANDARD" },
              eligible: true,
            },
          ],
        })
      return Response.json({ ineligibleGpus: ["T4"] })
    }),
  )

  expect(await createColabData(async () => "token").runtimeSpecs()).toEqual({
    listed: true,
    specs: [
      {
        variant: "VARIANT_TPU",
        accelerator: "T4",
        shape: "SHAPE_STANDARD",
        eligible: true,
      },
    ],
  })
})

test("preserves runtime specs when the auxiliary ccu-info request fails", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("runtimespecs"))
        return Response.json({
          runtimeSpecs: [
            {
              key: { variant: "VARIANT_GPU", accelerator: "T4", shape: "SHAPE_STANDARD" },
              eligible: true,
            },
            { key: { variant: "VARIANT_GPU", accelerator: "H100", shape: "SHAPE_STANDARD" } },
          ],
        })
      throw new Error("ccu-info unavailable")
    }),
  )

  expect(await createColabData(async () => "token").runtimeSpecs()).toEqual({
    listed: true,
    specs: [
      {
        variant: "VARIANT_GPU",
        accelerator: "T4",
        shape: "SHAPE_STANDARD",
        eligible: true,
      },
      { variant: "VARIANT_GPU", accelerator: "H100", shape: "SHAPE_STANDARD" },
    ],
  })
})

test("distinguishes empty and unlisted runtime spec responses", async () => {
  const fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
  fetchMock.mockResolvedValueOnce(Response.json({ runtimeSpecs: [] }))
  expect(await createColabData(async () => "token").runtimeSpecs()).toEqual({
    listed: true,
    specs: [],
  })
  fetchMock.mockResolvedValueOnce(Response.json({}))
  expect(await createColabData(async () => "token").runtimeSpecs()).toEqual({
    listed: false,
    specs: [],
  })
})

test("reports malformed runtime specs as a request failure", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ runtimeSpecs: [{ key: { accelerator: "secret" } }] })),
  )
  expect(await createColabData(async () => "token").runtimeSpecs()).toMatchObject({
    listed: false,
    specs: [],
    errorCode: "runtimeSpecsInvalid",
    error: "Unable to read runtime specs: invalid server response.",
  })
})

test("keeps scoped runtime specs failure codes for network, HTTP, and timeout errors", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("private")
    }),
  )
  expect(await createColabData(async () => "token").runtimeSpecs()).toMatchObject({
    listed: false,
    errorCode: "runtimeSpecsNetwork",
  })

  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("private", { status: 503 })),
  )
  expect(await createColabData(async () => "token").runtimeSpecs()).toMatchObject({
    listed: false,
    errorCode: "runtimeSpecsHttp",
    httpStatus: 503,
  })

  vi.stubGlobal(
    "fetch",
    vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) =>
          init.signal?.addEventListener("abort", () => reject(new Error("aborted")), {
            once: true,
          }),
        ),
    ),
  )
  expect(await createColabData(async () => "token", 20).runtimeSpecs()).toMatchObject({
    listed: false,
    errorCode: "runtimeSpecsTimeout",
  })
})

test("validates metrics independently when balance or count is invalid", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ currentBalance: null, consumptionRateHourly: 2.5, assignmentsCount: -1 }),
    ),
  )
  expect(await createColabData(async () => "token").balance()).toEqual({ rate: 2.5 })
})

test.each([-1, 1.5, "2", null, 9007199254740992])(
  "rejects invalid assignment count %s without discarding other fields",
  async (assignmentsCount) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ currentBalance: 4, consumptionRateHourly: 3, assignmentsCount }),
      ),
    )
    expect(await createColabData(async () => "token").balance()).toEqual({ balance: 4, rate: 3 })
  },
)
