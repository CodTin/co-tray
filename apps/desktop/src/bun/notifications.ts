import type { NotificationSettings } from "../rpc"

export type NotificationCenter = {
  status: () => Promise<Exclude<NotificationSettings["permission"], "unavailable" | "unsupported">>
  request: () => Promise<void>
}

type Options = {
  enabled: () => boolean
  save: (enabled: boolean) => void
  center: NotificationCenter | undefined
}

export function notificationRequests({ enabled, save, center }: Options) {
  let revision = 0
  let authorization: Promise<void> | undefined
  async function notificationSettings(): Promise<NotificationSettings> {
    if (!center) return { enabled: enabled(), permission: "unsupported" }
    try {
      const permission = await center.status()
      return { enabled: enabled(), permission }
    } catch {
      return { enabled: enabled(), permission: "unavailable" }
    }
  }
  async function setNotificationsEnabled(change: {
    enabled: boolean
  }): Promise<NotificationSettings> {
    const next = change?.enabled
    if (typeof next !== "boolean") return notificationSettings()
    const id = ++revision
    if (next === enabled() || (next && !center)) return notificationSettings()
    const current = next ? await notificationSettings() : undefined
    if (id !== revision) return notificationSettings()
    if (current?.permission === "unavailable") return current
    try {
      save(next)
    } catch {
      return { ...(await notificationSettings()), errorCode: "settingsSaveFailed" }
    }
    if (center && current?.permission === "notDetermined") {
      try {
        authorization ??= center.request().finally(() => {
          authorization = undefined
        })
        await authorization
      } catch {
        return { ...(await notificationSettings()), errorCode: "notificationRequestFailed" }
      }
    }
    return notificationSettings()
  }
  return { notificationSettings, setNotificationsEnabled }
}
