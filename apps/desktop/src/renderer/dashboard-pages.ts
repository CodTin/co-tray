export const pages = ["Overview", "Usage", "Sessions", "Resources", "Alerts"] as const
export type Page = (typeof pages)[number] | "Settings"
