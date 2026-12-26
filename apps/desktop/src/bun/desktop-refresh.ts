import type { HistoryRetentionDays } from "../device-settings"
import { causeCode, credentialErrorCode, errorText, type ErrorCode } from "../errors"
import { DEFAULT_REFRESH_INTERVAL, type RefreshInterval } from "../refresh-interval"
import {
  normalizeSessions,
  refreshCancelled,
  type BalanceStatus,
  type AlertEvent,
  type AlertRules,
  type DesktopRPC,
  type HistoryCleanupScope,
  type RuntimeSpecsResult,
  type Session,
} from "../rpc"
import { AccountOperationCancelled } from "./account-errors"
import { createAlerts } from "./alerts"
import type { createColabData } from "./colab-data"
import { createHistory, type HistoryRange } from "./history"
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
    accountGuard?: (accountId: string) => () => Promise<boolean>
    keychain?: { readonly denied: boolean; retry: () => void }
  },
  path: string,
  onUpdate: (value: DesktopRPC["webview"]["messages"]["refreshed"]) => void = () => {},
  initiallyPaused = false,
  refreshInterval: RefreshInterval = DEFAULT_REFRESH_INTERVAL,
  onAlert?: (
    event: AlertEvent,
    isCurrent: () => boolean,
    verifyAccount?: () => Promise<boolean>,
  ) => void,
) {
  const history = createHistory(path)
  let alerts: ReturnType<typeof createAlerts> | undefined
  try {
    alerts = createAlerts(path)
  } catch {
    console.error("Unable to initialize alert storage.")
  }
  let generation = 0
  let collectionGeneration = 0
  let closed = false
  let paused: "signedOut" | "switching" | undefined = initiallyPaused ? "signedOut" : undefined
  let verifiedAccountId: string | undefined
  let delivery: { accountId: string; unsubscribe: () => void } | undefined
  function bindDelivery(accountId: string | undefined) {
    if (delivery?.accountId === accountId) return
    delivery?.unsubscribe()
    delivery = undefined
    if (!accountId || !alerts || !onAlert) return
    const unsubscribe = alerts.subscribe(accountId, (event) => {
      const current = generation
      onAlert(
        event,
        () => !closed && !paused && current === generation && delivery?.unsubscribe === unsubscribe,
        data.accountGuard?.(accountId),
      )
    })
    delivery = { accountId, unsubscribe }
  }
  const balanceOutcomes = new WeakMap<
    object,
    { accountId: string; outcome: "success" | "failure" | "authInvalid" }
  >()
  const sessionAccounts = new WeakMap<object, string>()
  function sessionForAccount<T extends object>(result: T, accountId: string): T {
    sessionAccounts.set(result, accountId)
    return result
  }
  let lastBalance: BalanceStatus | undefined
  function updatePanelAlerts(accountId: string, snapshot: BalanceStatus) {
    delete snapshot.alerts
    try {
      if (alerts) snapshot.alerts = alerts.active(accountId, snapshot.balance)
    } catch {
      console.error("Unable to load active alerts.")
    }
  }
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
      if (current === generation && verifiedAccountId !== account.id) {
        lastSessions = undefined
        verifiedAccountId = account.id
      }
      return current === generation
        ? { account }
        : { error: "Signed out.", errorCode: "signedOut" as const, authState: "signedOut" as const }
    } catch (error) {
      if (error instanceof AccountOperationCancelled)
        return { error: errorText("refreshCancelled"), errorCode: "refreshCancelled" as const }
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
  function expireOnce(accountId: string, collectedAccounts: Set<string>) {
    if (collectedAccounts.has(accountId)) return
    collectedAccounts.add(accountId)
    try {
      history.cleanupExpired(accountId)
    } catch {
      console.error("Unable to expire history during collection.")
    }
    try {
      alerts?.prune(accountId)
    } catch {
      console.error("Unable to expire alerts during collection.")
    }
  }
  async function localIdentity() {
    try {
      return await data.identity()
    } catch (error) {
      if (error instanceof AccountOperationCancelled) throw error
      const account = await data.trustedIdentity?.()
      if (!account) throw error
      return account
    }
  }
  async function withVerifiedAccount<T>(
    accountId: string,
    action: () => T,
    identity: () => Promise<{ id: string }> = () => data.identity(),
  ) {
    if (paused || closed || typeof accountId !== "string" || !accountId)
      throw new AccountOperationCancelled()
    const current = generation
    let account: { id: string }
    try {
      account = await identity()
    } catch {
      throw new AccountOperationCancelled()
    }
    if (closed || paused || current !== generation || account.id !== accountId)
      throw new AccountOperationCancelled()
    return action()
  }
  function collectionCancelled(current: number, collection: number) {
    return current !== generation || collection !== collectionGeneration
  }
  function cancelledRefresh(
    current: number,
    collection: number,
  ): {
    error: string
    errorCode: ErrorCode
    authState?: "signedOut" | "required"
  } {
    if (
      collection === collectionGeneration &&
      (paused === "signedOut" || (current !== generation && paused !== "switching"))
    )
      return { error: errorText("signedOut"), errorCode: "signedOut", authState: "signedOut" }
    return { error: errorText("refreshCancelled"), errorCode: "refreshCancelled" }
  }
  const scheduler = createRefresh(
    async (_manual, collectedAccounts) => {
      const current = generation
      const collection = collectionGeneration
      const identity = await verifiedIdentity(current)
      if (collectionCancelled(current, collection)) return cancelledRefresh(current, collection)
      if (!identity.account) {
        if (identity.errorCode === "refreshCancelled") return cancelledRefresh(current, collection)
        const trusted = data.trustedIdentity ? await data.trustedIdentity() : undefined
        const accountId = data.trustedIdentity ? trusted?.id : verifiedAccountId
        const verifyAccount = accountId && data.accountGuard?.(accountId)
        if ((verifyAccount && !(await verifyAccount())) || collectionCancelled(current, collection))
          return cancelledRefresh(current, collection)
        bindDelivery(accountId)
        if (!accountId)
          return {
            error: identity.error,
            errorCode: identity.errorCode,
            ...("authState" in identity && identity.authState
              ? { authState: identity.authState }
              : {}),
          }
        expireOnce(accountId, collectedAccounts)
        history.recordSample(
          undefined,
          undefined,
          new Date().toISOString(),
          accountId,
          identity.error,
        )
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
        balanceOutcomes.set(lastBalance, {
          accountId,
          outcome:
            "authState" in identity && identity.authState === "required"
              ? "authInvalid"
              : "failure",
        })
        updatePanelAlerts(accountId, lastBalance)
        return lastBalance
      }
      bindDelivery(identity.account.id)
      const verifyAccount = data.accountGuard?.(identity.account.id)
      const result = await data.balance()
      if ((verifyAccount && !(await verifyAccount())) || collectionCancelled(current, collection))
        return cancelledRefresh(current, collection)
      const now = new Date().toISOString()
      expireOnce(identity.account.id, collectedAccounts)
      const previous = cachedBalance(identity.account.id)
      const error = "error" in result ? result.error : undefined
      const balance = finiteMetric("balance" in result ? result.balance : undefined)
      const rate = finiteMetric("rate" in result ? result.rate : undefined)
      const count = assignmentCount(
        "assignmentsCount" in result ? result.assignmentsCount : undefined,
      )
      if (balance !== undefined) history.recordBalance(balance, now, identity.account.id)
      try {
        if (!error) alerts?.observeBalance(identity.account.id, balance, now)
        if (!error) alerts?.observeRate(identity.account.id, rate, now)
      } catch {
        console.error("Unable to save balance alert.")
      }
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
      updatePanelAlerts(identity.account.id, next)
      lastBalance = next
      balanceOutcomes.set(next, {
        accountId: identity.account.id,
        outcome:
          result.authState === "required"
            ? "authInvalid"
            : error || (balance === undefined && rate === undefined && count === undefined)
              ? "failure"
              : "success",
      })
      return lastBalance
    },
    async (collectedAccounts) => {
      const current = generation
      const collection = collectionGeneration
      const identity = await verifiedIdentity(current)
      if (collectionCancelled(current, collection)) return cancelledRefresh(current, collection)
      if (!identity.account)
        return {
          error: identity.error,
          errorCode: identity.errorCode,
          ...("authState" in identity && identity.authState
            ? { authState: identity.authState }
            : {}),
        }
      expireOnce(identity.account.id, collectedAccounts)
      const verifyAccount = data.accountGuard?.(identity.account.id)
      const result = await data.sessions()
      if ((verifyAccount && !(await verifyAccount())) || collectionCancelled(current, collection))
        return cancelledRefresh(current, collection)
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
        return sessionForAccount(lastSessions, identity.account.id)
      }
      return sessionForAccount(
        {
          ...lastSessions,
          error: ("error" in result ? result.error : undefined) ?? "Unable to read sessions.",
          ...("errorCode" in result && result.errorCode ? { errorCode: result.errorCode } : {}),
        },
        identity.account.id,
      )
    },
    onUpdate,
    () => {
      generation++
      bindDelivery(undefined)
      verifiedAccountId = undefined
      lastBalance = undefined
      balanceAccountId = undefined
      lastSessions = undefined
    },
    (refreshing) => {
      if (!refreshing && data.keychain?.denied) scheduler.stop()
      onUpdate({ refreshing })
    },
    refreshInterval,
    ({ balance, sessions }) => {
      const metrics = balanceOutcomes.get(balance)
      const sessionAccount = sessionAccounts.get(sessions)
      if (
        !metrics ||
        refreshCancelled({ balance, sessions }) ||
        (sessionAccount && sessionAccount !== metrics.accountId)
      )
        return { balance, sessions }
      const sessionError = "error" in sessions && !!sessions.error
      const sessionAuth =
        ("authState" in sessions && sessions.authState === "required") ||
        ("errorCode" in sessions &&
          (sessions.errorCode === "signInRequired" || sessions.errorCode === "permissionDenied"))
      const outcome =
        metrics.outcome === "authInvalid" || sessionAuth
          ? "authInvalid"
          : metrics.outcome === "failure" || sessionError
            ? "failure"
            : "success"
      const updated: BalanceStatus = { ...balance }
      if (sessionAuth) updated.authState = "required"
      try {
        alerts?.observeCollection(metrics.accountId, outcome, new Date().toISOString())
      } catch {
        console.error("Unable to save collection alert.")
      }
      updatePanelAlerts(metrics.accountId, updated)
      lastBalance = updated
      const snapshot = { balance: updated, sessions }
      onUpdate(snapshot)
      return snapshot
    },
  )
  return {
    refresh: (manual = false) => {
      if (closed) return Promise.reject(new Error("Refresh closed"))
      if (!paused && data.keychain?.denied) {
        if (!manual) {
          const failure = {
            error: errorText("keychainAccess"),
            errorCode: "keychainAccess" as const,
          }
          return Promise.resolve({ balance: failure, sessions: failure })
        }
        data.keychain.retry()
        scheduler.start()
      }
      if (!paused) return scheduler.refresh(manual)
      const result = cancelledRefresh(generation, collectionGeneration)
      return Promise.resolve({ balance: result, sessions: result })
    },
    invalidate: () => scheduler.invalidate(),
    settle: () => scheduler.settle(),
    start: () => {
      if (!closed && !paused && !data.keychain?.denied) scheduler.start()
    },
    stop: () => scheduler.stop(),
    setRefreshInterval: (interval: RefreshInterval) => scheduler.setRefreshInterval(interval),
    historyRetention(accountId: string) {
      return withVerifiedAccount(accountId, () => history.retentionDays(accountId))
    },
    setHistoryRetention(accountId: string, days: HistoryRetentionDays) {
      return withVerifiedAccount(accountId, () => history.setRetentionDays(accountId, days))
    },
    get refreshInterval() {
      return scheduler.refreshInterval
    },
    async queryHistory(range?: HistoryRange) {
      if (paused) throw new Error("Sign in required")
      const current = generation
      const account = await localIdentity()
      if (closed || current !== generation) throw new Error("History request cancelled")
      history.cleanupExpired(account.id)
      return history.query(account.id, range)
    },
    queryHistoryUsage() {
      if (closed) throw new Error("History storage is closed")
      return history.databaseSize()
    },
    clearHistory(accountId: string, scope: HistoryCleanupScope) {
      return withVerifiedAccount(
        accountId,
        () => {
          if ((scope === "alerts" || scope === "all") && !alerts)
            throw new Error("Alert storage unavailable")
          const removed = history.clear(accountId, scope)
          collectionGeneration++
          scheduler.invalidate(false)
          lastSessions = lastSessions && {
            ...lastSessions,
            sessions: lastSessions.sessions.map((session) => {
              if (scope !== "sessions" && scope !== "all") return session
              const {
                firstObservedAt: _firstObservedAt,
                lastObservedAt: _lastObservedAt,
                ...rest
              } = session
              return rest
            }),
          }
          try {
            onUpdate({ refreshing: false })
          } catch {
            console.error("Unable to notify windows after history cleanup.")
          }
          return removed
        },
        scope === "alerts" ? localIdentity : undefined,
      )
    },
    async alertAccount() {
      if (paused || closed) throw new Error("Sign in required")
      const current = generation
      const account = await localIdentity()
      if (closed || current !== generation || !account.id)
        throw new Error("Alert request cancelled")
      return account.id
    },
    async alertRules() {
      const current = generation
      const id = await this.alertAccount()
      if (current !== generation || closed) throw new Error("Alert request cancelled")
      if (!alerts) throw new Error("Alert storage unavailable")
      return { accountId: id, rules: alerts.rules(id) }
    },
    setAlertRules(accountId: string, rules: AlertRules) {
      return withVerifiedAccount(
        accountId,
        () => {
          if (!alerts) throw new Error("Alert storage unavailable")
          alerts.setRules(accountId, rules)
          return rules
        },
        localIdentity,
      )
    },
    async alertEvents() {
      const current = generation
      const id = await this.alertAccount()
      if (current !== generation || closed || !alerts) throw new Error("Alert request cancelled")
      return { accountId: id, events: alerts.events(id) }
    },
    markAlertHistoryRead(accountId: string) {
      return withVerifiedAccount(
        accountId,
        () => {
          if (!alerts) throw new Error("Alert storage unavailable")
          alerts.markAllRead(accountId)
        },
        localIdentity,
      )
    },
    async queryRuntimeSpecs(): Promise<RuntimeSpecsResult> {
      if (paused) throw new Error("Sign in required")
      const current = generation
      const account = await localIdentity()
      if (closed || current !== generation) throw new Error("Runtime specs request cancelled")
      if (!data.runtimeSpecs)
        return {
          listed: false,
          specs: [],
          error: "Runtime specs are unavailable.",
          errorCode: "runtimeSpecsUnavailable",
        }
      const verifyAccount = data.accountGuard?.(account.id)
      const result = await data.runtimeSpecs()
      if (verifyAccount && !(await verifyAccount())) throw new AccountOperationCancelled()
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
      paused = "signedOut"
      scheduler.stop()
      scheduler.invalidate()
    },
    pauseAndSettle: () => {
      if (closed || paused) return
      paused = "switching"
      scheduler.stop()
      generation++
      scheduler.invalidate(false)
      return scheduler.settle()
    },
    resume: () => {
      if (closed) return
      paused = undefined
      if (!data.keychain?.denied) scheduler.start()
    },
    close: () => {
      if (closed) return
      closed = true
      scheduler.stop()
      scheduler.invalidate()
      history.close()
      alerts?.close()
    },
  }
}
