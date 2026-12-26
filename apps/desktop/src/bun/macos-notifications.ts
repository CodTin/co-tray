import { dirname, join } from "node:path"

import type { NotificationCenter } from "./notifications"

async function openBridge() {
  if (process.platform !== "darwin") throw new Error("macOS required")
  const { dlopen, JSCallback } = await import("bun:ffi")
  const path = join(dirname(process.execPath), "../Resources/app/native/notifications.dylib")
  const { symbols } = dlopen(path, {
    notificationPermission: { args: ["u32", "bool", "function"], returns: "void" },
  })
  let token = 0
  const pending = new Map<number, (value: number) => void>()
  const complete = new JSCallback((id: number, value: number) => pending.get(id)?.(value), {
    args: ["u32", "i32"],
    returns: "void",
    threadsafe: true,
  })
  return async (request: boolean) => {
    const id = ++token
    const { promise, resolve } = Promise.withResolvers<number>()
    const timer = setTimeout(() => resolve(-1), request ? 120_000 : 5_000)
    pending.set(id, resolve)
    try {
      symbols.notificationPermission(id, request, complete.ptr)
      const result = await promise
      if (result < 0) throw new Error("Notification operation failed")
      return result
    } finally {
      clearTimeout(timer)
      pending.delete(id)
    }
  }
}

let bridge: ReturnType<typeof openBridge> | undefined
const statuses = ["notDetermined", "denied", "authorized", "provisional"] as const

export const macOSNotificationCenter: NotificationCenter = {
  async status() {
    const call = await (bridge ??= openBridge())
    const status = statuses[await call(false)]
    if (!status) throw new Error("Unknown notification status")
    return status
  },
  async request() {
    const call = await (bridge ??= openBridge())
    await call(true)
  },
}
