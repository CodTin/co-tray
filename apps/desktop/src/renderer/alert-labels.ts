import type { AlertKind } from "../rpc"

export const alertLabels = {
  lowBalance: ["Low balance", "低余额"],
  zeroBalance: ["Balance exhausted", "余额耗尽"],
  highRate: ["High rate", "高费率"],
  authorizationInvalid: ["Authorization invalid", "授权失效"],
  collectionFailure: ["Collection failure", "采集失败"],
} as const satisfies Record<AlertKind, [string, string]>

export function alertValue(type: AlertKind, value: number | null, zh: boolean) {
  if (value == null) return "—"
  if (type === "highRate") return `${value} ${zh ? "CU/小时" : "CU/hour"}`
  if (type === "lowBalance" || type === "zeroBalance") return `${value} CU`
  if (type === "collectionFailure") return zh ? `${value} 次` : `${value} failures`
  return String(value)
}
