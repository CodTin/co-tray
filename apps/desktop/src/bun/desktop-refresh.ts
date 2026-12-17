import type { DesktopRPC } from "../rpc"
import type { createColabData } from "./colab-data"
import { createHistory } from "./history"
import { createRefresh } from "./refresh"

export function createDesktopRefresh(
  data: Pick<ReturnType<typeof createColabData>, "balance" | "sessions">,
  path: string,
  onUpdate: (value: DesktopRPC["webview"]["messages"]["refreshed"]) => void = () => {},
) {
  const history = createHistory(path)
  let generation = 0
  let closed = false
  let lastBalance: { balance: number; updatedAt: string } | undefined
  let lastSessions:
    | {
        sessions: NonNullable<Awaited<ReturnType<typeof data.sessions>>["sessions"]>
        updatedAt: number
      }
    | undefined
  const scheduler = createRefresh(
    async () => {
      const current = generation
      const result = await data.balance()
      if (current !== generation) return { error: "Signed out." }
      if (
        "balance" in result &&
        typeof result.balance === "number" &&
        Number.isFinite(result.balance)
      ) {
        lastBalance = { balance: result.balance, updatedAt: new Date().toISOString() }
        history.recordBalance(lastBalance.balance, lastBalance.updatedAt)
        return lastBalance
      }
      return { ...lastBalance, error: "error" in result ? result.error : "Unable to read balance." }
    },
    async () => {
      const current = generation
      const result = await data.sessions()
      if (current !== generation) return { error: "Signed out." }
      if ("sessions" in result && Array.isArray(result.sessions) && !result.error) {
        lastSessions = { sessions: result.sessions, updatedAt: Date.now() }
        history.recordSessions(result.sessions, result.complete === true, lastSessions.updatedAt)
        return lastSessions
      }
      return { ...lastSessions, error: result.error ?? "Unable to read sessions." }
    },
    onUpdate,
    () => {
      generation++
      lastBalance = undefined
      lastSessions = undefined
    },
  )
  return {
    ...scheduler,
    refresh: (manual = false) =>
      closed ? Promise.reject(new Error("Refresh closed")) : scheduler.refresh(manual),
    start: () => {
      if (!closed) scheduler.start()
    },
    close: () => {
      if (closed) return
      closed = true
      scheduler.stop()
      scheduler.invalidate()
      history.close()
    },
  }
}
