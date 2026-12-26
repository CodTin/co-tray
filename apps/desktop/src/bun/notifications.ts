import { alertSummary } from "../alert-labels"
import { usesChinese, type DeviceLanguage } from "../device-settings"
import type { AlertEvent, NotificationSettings } from "../rpc"

export type NotificationMessage = { title: string; body: string }

export type NotificationCenter = {
  status: () => Promise<Exclude<NotificationSettings["permission"], "unavailable" | "unsupported">>
  request: () => Promise<void>
  send?: (message: NotificationMessage) => Promise<void>
}

type Options = {
  enabled: () => boolean
  save: (enabled: boolean) => void
  language?: () => DeviceLanguage
  center: NotificationCenter | undefined
}

export function notificationRequests({ enabled, save, language, center }: Options) {
  let revision = 0
  let deliveryRevision = 0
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
      deliveryRevision++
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
        const result = await notificationSettings()
        return result.permission === "notDetermined" || result.permission === "unavailable"
          ? { ...result, errorCode: "notificationRequestFailed" }
          : result
      }
    }
    return notificationSettings()
  }
  function deliverAlert(
    { type, threshold }: AlertEvent,
    isCurrent: () => boolean,
    verifyAccount?: () => Promise<boolean>,
  ) {
    if (!center?.send || !enabled()) return
    if (threshold !== null && !Number.isFinite(threshold)) return
    const current = deliveryRevision
    void notificationSettings()
      .then(async ({ permission }) => {
        if (permission !== "authorized" && permission !== "provisional") return
        if (verifyAccount && (!isCurrent() || !(await verifyAccount()))) return
        const zh = usesChinese(language?.() ?? "system")
        const body = alertSummary({ type, threshold }, zh)
        if (!body || current !== deliveryRevision || !enabled() || !isCurrent()) return
        return center.send?.({ title: "CoTray", body })
      })
      .catch(() => {})
  }
  return { notificationSettings, setNotificationsEnabled, deliverAlert }
}
