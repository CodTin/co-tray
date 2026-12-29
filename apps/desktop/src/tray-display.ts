import type { Tray } from "electrobun/main/tray"

import type { TrayDisplayMode } from "./device-settings"
import type { BalanceStatus } from "./rpc"

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

export function trayDisplayImage(mode: TrayDisplayMode): string {
  return mode === "balance-only" ? "" : "views://main/tray.png"
}

export function updateTrayImage(
  tray: Pick<Tray, "image" | "template" | "visible" | "setImage" | "setVisible">,
  mode: TrayDisplayMode,
) {
  const image = trayDisplayImage(mode)
  if (image === tray.image) return
  if (!image || !tray.template || !tray.visible) {
    tray.setImage(image)
    return
  }
  tray.setVisible(false)
  try {
    tray.setImage(image)
  } finally {
    tray.setVisible(true)
  }
}

export function trayDisplayText(mode: TrayDisplayMode, balance?: BalanceStatus): string {
  const metric = (value: number | undefined, suffix: string, stale: boolean) => {
    if (!finite(value)) return "—"
    const text = suffix ? `${value.toFixed(2)} ${suffix}` : String(value)
    return stale ? `${text} !` : text
  }
  switch (mode) {
    case "icon-only":
      return ""
    case "icon+balance":
    case "balance-only":
      return metric(balance?.balance, "CU", !!(balance?.balanceError || balance?.balanceErrorCode))
    case "icon+rate":
      return metric(balance?.rate, "CU/h", !!(balance?.rateError || balance?.rateErrorCode))
    case "icon+assignments":
      return metric(
        balance?.assignmentsCount,
        "",
        !!(balance?.assignmentsError || balance?.assignmentsErrorCode),
      )
  }
}
