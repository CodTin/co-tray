import type { AlertEvent, AlertKind } from "../rpc"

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

export function panelAlertLabel(
  { type, threshold }: Pick<AlertEvent, "type" | "threshold">,
  zh: boolean,
) {
  const limit = alertValue(type, threshold, zh)
  switch (type) {
    case "highRate":
      return zh ? `费率高于 ${limit}` : `Rate above ${limit}`
    case "lowBalance":
      return zh ? `余额低于 ${limit}` : `Balance below ${limit}`
    case "authorizationInvalid":
      return zh ? "授权失效，请重新登录" : "Authorization expired. Sign in again."
    case "collectionFailure":
      return zh ? `连续 ${threshold} 次采集失败` : `Collection failed ${threshold} times in a row`
    case "zeroBalance":
      return zh ? "余额已耗尽" : alertLabels.zeroBalance[0]
  }
}
