export type HardwareEndpoint = { endpoint: string; hardware: string }

export function sessionHardwareType(hardware: string) {
  const value = hardware.trim().toUpperCase()
  if (value === "CPU" || value.startsWith("CPU ")) return "CPU"
  if (value === "TPU" || value.startsWith("TPU ")) return "TPU"
  if (!value || value === "?") return "Unknown"
  return "GPU"
}

export function hardwareDistribution(rows: HardwareEndpoint[]) {
  const unique = new Map<string, HardwareEndpoint>()
  for (const row of rows) unique.set(row.endpoint, row)
  const byType: Record<string, number> = {}
  const byModel: Record<string, number> = {}
  for (const row of unique.values()) {
    const type = sessionHardwareType(row.hardware)
    byType[type] = (byType[type] ?? 0) + 1
    const model = row.hardware.trim() || "Unknown"
    byModel[model] = (byModel[model] ?? 0) + 1
  }
  return {
    totalEndpoints: unique.size,
    byType,
    byModel,
    endpoints: [...unique.values()],
  }
}
