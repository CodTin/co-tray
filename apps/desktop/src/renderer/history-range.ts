export type DateRangeSelection = "1" | "7" | "30" | "all" | "custom"
export type HistoryQueryRange = { start?: string; end?: string }

export function isDateRangeSelection(value: string): value is DateRangeSelection {
  return value === "1" || value === "7" || value === "30" || value === "all" || value === "custom"
}

function parseDateInput(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T00:00:00.000Z`)
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return null
  return date
}

export function historyQueryRange(
  selection: DateRangeSelection,
  startDate = "",
  endDate = "",
  now = Date.now(),
): HistoryQueryRange | null | undefined {
  if (selection === "all") return undefined
  if (selection === "custom") {
    const start = parseDateInput(startDate)
    const end = parseDateInput(endDate)
    if (!start || !end || start > end) return null
    return {
      start: start.toISOString(),
      end: new Date(`${endDate}T23:59:59.999Z`).toISOString(),
    }
  }
  const days = Number(selection)
  if (![1, 7, 30].includes(days)) return null
  return { start: new Date(now - days * 86400000).toISOString() }
}
