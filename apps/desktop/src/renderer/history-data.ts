import type { HistoryResponse, HistorySample } from "../rpc"

export type HistoryData = Pick<HistoryResponse, "balances" | "samples">

export function normalizeHistorySamples(result: HistoryData): HistorySample[] {
  if (result.samples.length) return result.samples
  return result.balances.map(({ collected_at, balance }) => ({
    collected_at,
    balance,
    rate: null,
    balance_valid: 1,
    rate_valid: 0,
    balance_error: null,
    rate_error: "CU rate unavailable.",
  }))
}

export function hasHistoryRecords(result: HistoryData) {
  return normalizeHistorySamples(result).length > 0
}
