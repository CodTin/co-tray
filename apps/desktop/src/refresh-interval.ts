export const refreshIntervals = [30_000, 60_000, 300_000, 600_000] as const
export type RefreshInterval = (typeof refreshIntervals)[number]

export const DEFAULT_REFRESH_INTERVAL: RefreshInterval = 60_000

export function normalizeRefreshInterval(value: unknown): RefreshInterval {
  if (typeof value === "number" && refreshIntervals.some((interval) => interval === value))
    return value as RefreshInterval
  return DEFAULT_REFRESH_INTERVAL
}
