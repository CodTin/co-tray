import {
  DEFAULT_DEVICE_SETTINGS,
  normalizeHistoryRetentionDays,
  type HistoryRetentionDays,
} from "../device-settings"
import { causeCode, credentialErrorCode, errorText, type ErrorCode } from "../errors"
import { DEFAULT_REFRESH_INTERVAL, type RefreshInterval } from "../refresh-interval"
import {
  normalizeSessions,
  type BalanceStatus,
  type DesktopRPC,
  type HistoryCleanupScope,
  type RuntimeSpecsResult,
  type Session,
} from "../rpc"
import type { createColabData } from "./colab-data"
import { createHistory, type HistoryRange } from "./history"
import { HistoryCleanupCancelled } from "./history-errors"
import { assignmentCount, finiteMetric } from "./metrics"
import { createRefresh } from "./refresh"

function identityErrorCode(error: unknown): ErrorCode {
  return credentialErrorCode(error) ?? "identityFailed"
}

export function createDesktopRefresh(
  data: Pick<ReturnType<typeof createColabData>, "sessions"> & {
    runtimeSpecs?: () => Promise<RuntimeSpecsResult>
    balance: () => Promise<BalanceStatus>
    identity: () => Promise<{ id: string; email: string }>
    trustedIdentity?: () => Promise<{ id: string; email: string } | undefined>
  },
  path: string,
  onUpdate: (value: DesktopRPC["webview"]["messages"]["refreshed"]) => void = () => {},
  initiallyPaused = false,
  refreshInterval: RefreshInterval = DEFAULT_REFRESH_INTERVAL,
  historyRetentionDays: HistoryRetentionDays = DEFAULT_DEVICE_SETTINGS.historyRetentionDays,
) {
  const history = createHistory(path)
  let retentionDays = normalizeHistoryRetentionDays(historyRetentionDays)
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
        sessions: Session[]
        updatedAt: number
      }
    | undefined
  async function verifiedIdentity(current: number) {
    try {
      const account = await data.identity()
      if (current === generation) verifiedAccountId = account.id
      return current === generation
        ? { account }
        : { error: "Signed out.", errorCode: "signedOut" as const, authState: "signedOut" as const }
    } catch (error) {
      const errorCode = current === generation ? identityErrorCode(error) : "signedOut"
      return {
        error: errorText(errorCode),
        errorCode,
        ...(errorCode === "signedOut"
          ? { authState: "signedOut" as const }
          : errorCode === "signInRequired" ||
              errorCode === "permissionDenied" ||
              causeCode(error) === "identityUnauthorized"
            ? { authState: "required" as const }
            : {}),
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
        if (current === generation && accountId) {
          history.cleanupExpired(accountId, retentionDays)
          history.recordSample(
            undefined,
            undefined,
            new Date().toISOString(),
            accountId,
            identity.error,
          )
        }
        if (current !== generation)
          return {
            error: "Signed out.",
            errorCode: "signedOut" as const,
            authState: "signedOut" as const,
          }
        if (!accountId)
          return {
            error: identity.error,
            errorCode: identity.errorCode,
            ...("authState" in identity && identity.authState
              ? { authState: identity.authState }
              : {}),
          }
        const cached = { ...cachedBalance(accountId) }
        delete cached.authState
        lastBalance = {
          ...cached,
          error: identity.error,
          errorCode: identity.errorCode,
          balanceErrorCode: identity.errorCode,
          rateErrorCode: identity.errorCode,
          assignmentsErrorCode: identity.errorCode,
          ...("authState" in identity && identity.authState
            ? { authState: identity.authState }
            : {}),
          balanceError: identity.error,
          rateError: identity.error,
          assignmentsError: identity.error,
        }
        return lastBalance
      }
      const result = await data.balance()
      if (current !== generation)
        return {
          error: "Signed out.",
          errorCode: "signedOut" as const,
          authState: "signedOut" as const,
        }
      const now = new Date().toISOString()
      history.cleanupExpired(identity.account.id, retentionDays, Date.parse(now))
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
      delete next.errorCode
      delete next.httpStatus
      if ("errorCode" in result && result.errorCode) next.errorCode = result.errorCode
      if ("httpStatus" in result && result.httpStatus !== undefined)
        next.httpStatus = result.httpStatus
      delete next.authState
      if ("authState" in result && result.authState) next.authState = result.authState
      if (error) next.error = error
      if (balance !== undefined) {
        next.balance = balance
        next.updatedAt = now
        delete next.balanceError
        delete next.balanceErrorCode
      } else {
        next.balanceError = error ?? "Balance unavailable."
        if (next.errorCode) next.balanceErrorCode = next.errorCode
        else if (!error) next.balanceErrorCode = "balanceUnavailable"
        else delete next.balanceErrorCode
      }
      if (rate !== undefined) {
        next.rate = rate
        next.rateUpdatedAt = now
        delete next.rateError
        delete next.rateErrorCode
      } else {
        next.rateError = error ?? "CU rate unavailable."
        if (next.errorCode) next.rateErrorCode = next.errorCode
        else if (!error) next.rateErrorCode = "rateUnavailable"
        else delete next.rateErrorCode
      }
      if (count !== undefined) {
        next.assignmentsCount = count
        next.assignmentsUpdatedAt = now
        delete next.assignmentsError
        delete next.assignmentsErrorCode
      } else {
        next.assignmentsError = error ?? "Assignment count unavailable."
        if (next.errorCode) next.assignmentsErrorCode = next.errorCode
        else if (!error) next.assignmentsErrorCode = "assignmentsUnavailable"
        else delete next.assignmentsErrorCode
      }
      lastBalance = next
      return lastBalance
    },
    async () => {
      const current = generation
      const identity = await verifiedIdentity(current)
      if (!identity.account) return { error: identity.error, errorCode: identity.errorCode }
      history.cleanupExpired(identity.account.id, retentionDays)
      const result = await data.sessions()
      if (current !== generation)
        return {
          error: "Signed out.",
          errorCode: "signedOut" as const,
          authState: "signedOut" as const,
        }
      const sessions = "sessions" in result ? normalizeSessions(result.sessions) : null
      if (sessions && (!("error" in result) || !result.error)) {
        const updatedAt = Date.now()
        const recorded = history.recordSessions(
          sessions,
          result.complete === true || sessions.length === 0,
          updatedAt,
          identity.account.id,
        )
        lastSessions = { sessions: recorded ?? sessions, updatedAt }
        return lastSessions
      }
      return {
        ...lastSessions,
        error: ("error" in result ? result.error : undefined) ?? "Unable to read sessions.",
        ...("errorCode" in result && result.errorCode ? { errorCode: result.errorCode } : {}),
      }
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
    refreshInterval,
  )
  return {
    refresh: (manual = false) =>
      closed
        ? Promise.reject(new Error("Refresh closed"))
        : paused
          ? Promise.resolve({
              balance: {
                error: "Signed out.",
                errorCode: "signedOut" as const,
                authState: "signedOut" as const,
              },
              sessions: { error: "Signed out." },
            })
          : scheduler.refresh(manual),
    invalidate: () => scheduler.invalidate(),
    settle: () => scheduler.settle(),
    start: () => {
      if (!closed && !paused) scheduler.start()
    },
    stop: () => scheduler.stop(),
    setRefreshInterval: (interval: RefreshInterval) => scheduler.setRefreshInterval(interval),
    setHistoryRetentionDays: (days: HistoryRetentionDays) => {
      retentionDays = normalizeHistoryRetentionDays(days)
      if (verifiedAccountId) history.cleanupExpired(verifiedAccountId, retentionDays)
      return retentionDays
    },
    get refreshInterval() {
      return scheduler.refreshInterval
    },
    get historyRetentionDays() {
      return retentionDays
    },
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
      history.cleanupExpired(account.id, retentionDays)
      return history.query(account.id, range)
    },
    queryHistoryUsage() {
      if (closed) throw new Error("History storage is closed")
      return history.databaseSize()
    },
    async clearHistory(accountId: string, scope: HistoryCleanupScope) {
      if (paused || closed || !accountId) throw new HistoryCleanupCancelled()
      const current = generation
      let account: { id: string; email: string }
      try {
        account = await data.identity()
      } catch {
        throw new HistoryCleanupCancelled()
      }
      if (closed || paused || current !== generation || account.id !== accountId)
        throw new HistoryCleanupCancelled()
      const removed = history.clear(account.id, scope)
      if (closed || paused || current !== generation) throw new HistoryCleanupCancelled()
      return removed
    },
    async queryRuntimeSpecs(): Promise<RuntimeSpecsResult> {
      if (paused) throw new Error("Sign in required")
      const current = generation
      let account: { id: string; email: string } | undefined
      try {
        account = await data.identity()
      } catch (error) {
        account = await data.trustedIdentity?.()
        if (!account) throw error
      }
      if (closed || current !== generation) throw new Error("Runtime specs request cancelled")
      if (!data.runtimeSpecs)
        return {
          listed: false,
          specs: [],
          error: "Runtime specs are unavailable.",
          errorCode: "runtimeSpecsUnavailable",
        }
      const result = await data.runtimeSpecs()
      if (closed || current !== generation)
        return {
          listed: false,
          specs: [],
          error: "Signed out.",
          errorCode: "signedOut",
        }
      return result
    },
    pause: () => {
      paused = true
      scheduler.stop()
      scheduler.invalidate()
    },
    pauseAndSettle: async () => {
      paused = true
      scheduler.stop()
      scheduler.invalidate()
      await scheduler.settle()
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
