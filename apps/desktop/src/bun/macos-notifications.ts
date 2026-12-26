import { dlopen, JSCallback } from "bun:ffi"
import { dirname, join } from "node:path"

import type { NotificationCenter, NotificationMessage } from "./notifications"

function openBridge() {
  if (process.platform !== "darwin") throw new Error("macOS required")
  const path = join(dirname(process.execPath), "../Resources/app/native/notifications.dylib")
  const { symbols } = dlopen(path, {
    notificationPermission: { args: ["u32", "bool", "function"], returns: "void" },
    postNotification: { args: ["u32", "buffer", "buffer", "function"], returns: "void" },
  })
  let token = 0
  const pending = new Map<number, (value: number) => void>()
  const complete = new JSCallback((id: number, value: number) => pending.get(id)?.(value), {
    args: ["u32", "i32"],
    returns: "void",
    threadsafe: true,
  })
  return async (action: "status" | "request" | NotificationMessage) => {
    const id = ++token
    const { promise, resolve } = Promise.withResolvers<number>()
    const timer = setTimeout(() => resolve(-1), action === "request" ? 120_000 : 5_000)
    pending.set(id, resolve)
    try {
      if (typeof action === "string") {
        symbols.notificationPermission(id, action === "request", complete.ptr)
      } else {
        symbols.postNotification(
          id,
          Buffer.from(action.title + "\0"),
          Buffer.from(action.body + "\0"),
          complete.ptr,
        )
      }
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

export const macOSNotificationCenter: Required<NotificationCenter> = {
  async status() {
    const call = (bridge ??= openBridge())
    const status = statuses[await call("status")]
    if (!status) throw new Error("Unknown notification status")
    return status
  },
  async request() {
    const call = (bridge ??= openBridge())
    await call("request")
  },
  async send(message) {
    const call = (bridge ??= openBridge())
    await call(message)
  },
}
