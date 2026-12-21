import type { TrayDisplayMode } from "./device-settings"
import type { BalanceStatus } from "./rpc"

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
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
