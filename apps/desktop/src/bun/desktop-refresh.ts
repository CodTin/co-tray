import type { DesktopRPC } from "../rpc"
import type { createColabData } from "./colab-data"
import { createHistory } from "./history"
import { createRefresh } from "./refresh"

function identityError(error: unknown) {
  if (error instanceof Error && error.message === "Sign in required")
    return "Sign in required. Please sign in again."
  if (error instanceof Error && error.message === "Colab permission not granted")
    return "Sign in again and select the Colab and email permissions on Google."
  return "Unable to verify Google identity."
}

export function createDesktopRefresh(
  data: Pick<ReturnType<typeof createColabData>, "balance" | "sessions"> & {
    identity: () => Promise<{ id: string; email: string }>
  },
  path: string,
  onUpdate: (value: DesktopRPC["webview"]["messages"]["refreshed"]) => void = () => {},
  initiallyPaused = false,
) {
  const history = createHistory(path)
  let generation = 0
  let closed = false
  let paused = initiallyPaused
  let lastBalance: { balance: number; updatedAt: string } | undefined
  let lastSessions:
    | {
        sessions: NonNullable<Awaited<ReturnType<typeof data.sessions>>["sessions"]>
        updatedAt: number
      }
    | undefined
  async function verifiedIdentity(current: number) {
    try {
      const account = await data.identity()
      return current === generation ? { account } : { error: "Signed out." }
    } catch (error) {
      return { error: current === generation ? identityError(error) : "Signed out." }
    }
  }
  const scheduler = createRefresh(
    async () => {
      const current = generation
      const identity = await verifiedIdentity(current)
      if (!identity.account) return { error: identity.error }
      const result = await data.balance()
      if (current !== generation) return { error: "Signed out." }
      if (
        "balance" in result &&
        typeof result.balance === "number" &&
        Number.isFinite(result.balance)
      ) {
        lastBalance = { balance: result.balance, updatedAt: new Date().toISOString() }
        history.recordBalance(lastBalance.balance, lastBalance.updatedAt, identity.account.id)
        return lastBalance
      }
      return { ...lastBalance, error: "error" in result ? result.error : "Unable to read balance." }
    },
    async () => {
      const current = generation
      const identity = await verifiedIdentity(current)
      if (!identity.account) return { error: identity.error }
      const result = await data.sessions()
      if (current !== generation) return { error: "Signed out." }
      if ("sessions" in result && Array.isArray(result.sessions) && !result.error) {
        lastSessions = { sessions: result.sessions, updatedAt: Date.now() }
        history.recordSessions(
          result.sessions,
          result.complete === true,
          lastSessions.updatedAt,
          identity.account.id,
        )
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
    async queryHistory() {
      if (paused) throw new Error("Sign in required")
      const current = generation
      const account = await data.identity()
      if (closed || current !== generation) throw new Error("History request cancelled")
      return history.query(account.id)
    },
    refresh: (manual = false) =>
      closed
        ? Promise.reject(new Error("Refresh closed"))
        : paused
          ? Promise.resolve({
              balance: { error: "Signed out." },
              sessions: { error: "Signed out." },
            })
          : scheduler.refresh(manual),
    start: () => {
      if (!closed && !paused) scheduler.start()
    },
    pause: () => {
      paused = true
      scheduler.stop()
      scheduler.invalidate()
    },
    resume: () => {
      if (closed) return
      paused = false
      scheduler.start()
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
