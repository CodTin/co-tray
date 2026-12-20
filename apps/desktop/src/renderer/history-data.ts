import type { ErrorCode } from "../errors"
import type { HardwareDistribution, HistoryResponse, HistorySample } from "../rpc"

export type HistoryData = Pick<HistoryResponse, "balances" | "samples">

export function normalizeHistoryResponse(value: unknown): HistoryResponse {
  if (!value || typeof value !== "object") return { balances: [], samples: [], sessions: [] }
  const result = value as Partial<HistoryResponse>
  const distribution = result.hardwareDistribution
  const hardwareDistribution: HardwareDistribution | undefined =
    distribution && typeof distribution === "object"
      ? {
          scope: distribution.scope ?? {},
          totalEndpoints: Number.isFinite(distribution.totalEndpoints)
            ? distribution.totalEndpoints
            : 0,
          byType: distribution.byType ?? {},
          byModel: distribution.byModel ?? {},
          ...(Array.isArray(distribution.endpoints)
            ? {
                endpoints: distribution.endpoints.filter(
                  (row) => row && typeof row.endpoint === "string",
                ),
              }
            : {}),
        }
      : undefined
  return {
    balances: Array.isArray(result.balances) ? result.balances : [],
    samples: Array.isArray(result.samples) ? result.samples : [],
    sessions:
      Array.isArray(result.sessions) ||
      (result.sessions !== null &&
        typeof result.sessions === "object" &&
        result.sessions !== undefined &&
        Object.keys(result.sessions).length === 0)
        ? Array.isArray(result.sessions)
          ? result.sessions
          : []
        : [],
    ...(hardwareDistribution ? { hardwareDistribution } : {}),
    ...(result.errorCode ? { errorCode: result.errorCode as ErrorCode } : {}),
  }
}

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
