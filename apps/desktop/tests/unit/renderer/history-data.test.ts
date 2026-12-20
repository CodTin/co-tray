import { expect, test } from "vite-plus/test"

import { normalizeHistoryResponse } from "../../../src/renderer/history-data"

test("history normalization preserves backend hardware distribution and error code", () => {
  const result = normalizeHistoryResponse({
    balances: [],
    samples: [],
    sessions: [],
    errorCode: "historyFailed",
    hardwareDistribution: {
      scope: { start: "2026-01-01T00:00:00.000Z" },
      totalEndpoints: 1,
      byType: { GPU: 1 },
      byModel: { A100: 1 },
      endpoints: [{ endpoint: "runtime-a", hardware: "A100" }],
    },
  })
  expect(result.errorCode).toBe("historyFailed")
  expect(result.hardwareDistribution).toMatchObject({
    totalEndpoints: 1,
    byType: { GPU: 1 },
    endpoints: [{ endpoint: "runtime-a", hardware: "A100" }],
  })
})
