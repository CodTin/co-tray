import type { BalanceStatus, DesktopRPC } from "../rpc"
import type { createColabData } from "./colab-data"
import { createHistory, type HistoryRange } from "./history"
import { assignmentCount, finiteMetric } from "./metrics"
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
    trustedIdentity?: () => Promise<{ id: string; email: string } | undefined>
  },
  path: string,
  onUpdate: (value: DesktopRPC["webview"]["messages"]["refreshed"]) => void = () => {},
  initiallyPaused = false,
) {
  const history = createHistory(path)
  let generation = 0
  let closed = false
  let paused = initiallyPaused
  let verifiedAccountId: string | undefined
  let lastBalance: BalanceStatus | undefined
  let balanceAccountId: string | undefined
  function cachedBalance(accountId: string) {
    if (balanceAccountId !== accountId) {
      lastBalance = history.latestMetrics(accountId)
      balanceAccountId = accountId
    }
    return lastBalance ?? {}
  }
  let lastSessions:
    | {
        sessions: NonNullable<Awaited<ReturnType<typeof data.sessions>>["sessions"]>
        updatedAt: number
      }
    | undefined
  async function verifiedIdentity(current: number) {
    try {
      const account = await data.identity()
      if (current === generation) verifiedAccountId = account.id
      return current === generation
        ? { account }
        : { error: "Signed out.", authState: "signedOut" as const }
    } catch (error) {
      return {
        error: current === generation ? identityError(error) : "Signed out.",
        authState:
          current !== generation
            ? ("signedOut" as const)
            : error instanceof Error &&
                (error.message === "Sign in required" ||
                  error.message === "Colab permission not granted")
              ? ("required" as const)
              : undefined,
      }
    }
  }
  const scheduler = createRefresh(
    async () => {
      const current = generation
      const identity = await verifiedIdentity(current)
      if (!identity.account) {
        const trusted = data.trustedIdentity ? await data.trustedIdentity() : undefined
        const accountId = data.trustedIdentity ? trusted?.id : verifiedAccountId
        if (current === generation && accountId)
          history.recordSample(
            undefined,
            undefined,
            new Date().toISOString(),
            accountId,
            identity.error,
          )
        if (current !== generation) return { error: "Signed out.", authState: "signedOut" as const }
        if (!accountId)
          return {
            error: identity.error,
            ...(identity.authState ? { authState: identity.authState } : {}),
          }
        const cached = { ...cachedBalance(accountId) }
        delete cached.authState
        lastBalance = {
          ...cached,
          error: identity.error,
          ...(identity.authState ? { authState: identity.authState } : {}),
          balanceError: identity.error,
          rateError: identity.error,
          assignmentsError: identity.error,
        }
        return lastBalance
      }
      const result = await data.balance()
      if (current !== generation) return { error: "Signed out.", authState: "signedOut" as const }
      const now = new Date().toISOString()
      const previous = cachedBalance(identity.account.id)
      const error = "error" in result ? result.error : undefined
      const balance = finiteMetric("balance" in result ? result.balance : undefined)
      const rate = finiteMetric("rate" in result ? result.rate : undefined)
      const count = assignmentCount(
        "assignmentsCount" in result ? result.assignmentsCount : undefined,
      )
      if (balance !== undefined) history.recordBalance(balance, now, identity.account.id)
      history.recordSample(balance, rate, now, identity.account.id, error)
      const next: BalanceStatus = { ...previous }
      delete next.error
      delete next.authState
      if ("authState" in result && result.authState) next.authState = result.authState
      if (error) next.error = error
      if (balance !== undefined) {
        next.balance = balance
        next.updatedAt = now
        delete next.balanceError
      } else next.balanceError = error ?? "Balance unavailable."
      if (rate !== undefined) {
        next.rate = rate
        next.rateUpdatedAt = now
        delete next.rateError
      } else next.rateError = error ?? "CU rate unavailable."
      if (count !== undefined) {
        next.assignmentsCount = count
        next.assignmentsUpdatedAt = now
        delete next.assignmentsError
      } else next.assignmentsError = error ?? "Assignment count unavailable."
      lastBalance = next
      return lastBalance
    },
    async () => {
      const current = generation
      const identity = await verifiedIdentity(current)
      if (!identity.account) return { error: identity.error }
      const result = await data.sessions()
      if (current !== generation) return { error: "Signed out.", authState: "signedOut" as const }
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
      verifiedAccountId = undefined
      lastBalance = undefined
      balanceAccountId = undefined
      lastSessions = undefined
    },
    (refreshing) => onUpdate({ refreshing }),
  )
  return {
    ...scheduler,
    async queryHistory(range?: HistoryRange) {
      if (paused) throw new Error("Sign in required")
      const current = generation
      let account: { id: string; email: string } | undefined
      try {
        account = await data.identity()
      } catch (error) {
        account = await data.trustedIdentity?.()
        if (!account) throw error
      }
      if (closed || current !== generation) throw new Error("History request cancelled")
      return history.query(account.id, range)
    },
    refresh: (manual = false) =>
      closed
        ? Promise.reject(new Error("Refresh closed"))
        : paused
          ? Promise.resolve({
              balance: { error: "Signed out.", authState: "signedOut" as const },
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
