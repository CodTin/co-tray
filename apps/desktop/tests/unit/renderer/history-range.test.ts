import { expect, test } from "vite-plus/test"

import { historyQueryRange } from "../../../src/renderer/history-range"

test("history range keeps custom date boundaries inclusive", () => {
  expect(historyQueryRange("custom", "2026-01-01", "2026-01-03")).toEqual({
    start: "2026-01-01T00:00:00.000Z",
    end: "2026-01-03T23:59:59.999Z",
  })
})

test("history range rejects invalid custom dates", () => {
  expect(historyQueryRange("custom", "2026-02-30", "2026-03-01")).toBeNull()
  expect(historyQueryRange("custom", "2026-03-02", "2026-03-01")).toBeNull()
})

test("history range uses a rolling window for presets", () => {
  expect(historyQueryRange("1", "", "", Date.parse("2026-01-08T12:00:00.000Z"))).toEqual({
    start: "2026-01-07T12:00:00.000Z",
  })
  expect(historyQueryRange("all")).toBeUndefined()
})
