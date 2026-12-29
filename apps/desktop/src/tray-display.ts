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
  switch (mode) {
    case "icon-only":
      return ""
    case "icon+balance":
    case "balance-only":
      return finite(balance?.balance) ? `${balance.balance.toFixed(2)} CU` : "—"
    case "icon+rate":
      return finite(balance?.rate) ? `${balance.rate.toFixed(2)} CU/h` : "—"
    case "icon+assignments":
      return finite(balance?.assignmentsCount) ? String(balance.assignmentsCount) : "—"
  }
}
