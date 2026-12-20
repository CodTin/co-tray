export const pages = ["Overview", "Usage", "Sessions", "Resources", "Alerts"] as const
export type Page = (typeof pages)[number] | "Settings"

export type DashboardNavigationIntent =
  | { page: "Usage"; intent: "balance" | "rate" }
  | { page: "Sessions"; intent: "Active" }

export const overviewNavigation = {
  balance: { page: "Usage", intent: "balance" },
  rate: { page: "Usage", intent: "rate" },
  active: { page: "Sessions", intent: "Active" },
  viewAll: { page: "Sessions", intent: "Active" },
} as const satisfies Record<"balance" | "rate" | "active" | "viewAll", DashboardNavigationIntent>

export function navigationIntentKey(intent: DashboardNavigationIntent) {
  return `${intent.page.toLowerCase()}:${intent.intent.toLowerCase()}`
}
