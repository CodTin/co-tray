import type { Electroview } from "electrobun/view"
import { useEffect, useState } from "react"

import { authState, errorText, legacyErrorCode, type ErrorCode } from "../errors"
import {
  normalizeSessions,
  refreshCancelled,
  type BalanceStatus,
  type DesktopRPC,
  type SessionResult,
} from "../rpc"

type PanelRPC = ReturnType<typeof Electroview.defineRPC<DesktopRPC>>
type Refreshed = DesktopRPC["webview"]["messages"]["refreshed"]
type PanelSessions = {
  list: Extract<SessionResult, { sessions: unknown }> | null
  updatedAt: number | null
  error: string | null
}
const emptySessions: PanelSessions = { list: null, updatedAt: null, error: null }

function hasFreshMetrics(value?: BalanceStatus) {
  if (!value || value.error || value.errorCode) return false
  return (
    (Number.isFinite(value.balance) && !value.balanceError && !value.balanceErrorCode) ||
    (Number.isFinite(value.rate) && !value.rateError && !value.rateErrorCode) ||
    (Number.isFinite(value.assignmentsCount) &&
      !value.assignmentsError &&
      !value.assignmentsErrorCode)
  )
}

export function usePanelState(
  rpc: PanelRPC,
  setRefreshed: (handler: ((value: Refreshed) => void) | undefined) => void,
) {
  const [balance, setBalance] = useState<BalanceStatus | null>(null)
  const [sessions, setSessions] = useState(emptySessions)
  const [refreshing, setRefreshing] = useState(true)
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  const [authErrorCode, setAuthErrorCode] = useState<ErrorCode>()

  useEffect(() => {
    let active = true
    let initialAuth: "pending" | "verified" | "settled" = "pending"
    let authorizationRequired = false
    let receivedBalance = false
    let receivedSessions = false

    function signedOut() {
      active = false
      setSignedIn(false)
      setAuthErrorCode(undefined)
      setRefreshing(false)
      setBalance(null)
      setSessions(emptySessions)
    }

    function apply(value: Refreshed) {
      if (!active || refreshCancelled(value)) return
      if (value.refreshing !== undefined) setRefreshing(value.refreshing)
      const { balance: result, sessions: list } = value
      const balanceAuth = authState(result)
      const sessionAuth = authState(list)
      if (balanceAuth === "signedOut" || sessionAuth === "signedOut") {
        signedOut()
        return
      }
      if (balanceAuth === "required" || sessionAuth === "required") {
        authorizationRequired = true
        initialAuth = "settled"
        receivedBalance = true
        receivedSessions = true
        setRefreshing(false)
        setSignedIn(false)
        const failure = sessionAuth === "required" ? list : result
        const code = failure?.errorCode ?? (failure?.error && legacyErrorCode(failure.error))
        setAuthErrorCode(code === "permissionDenied" ? code : "signInRequired")
        const alerts = result?.alerts?.filter((alert) => alert.type === "authorizationInvalid")
        setBalance(alerts?.length ? { alerts } : null)
        setSessions(emptySessions)
        return
      }
      const validList = list && "sessions" in list && normalizeSessions(list.sessions) !== null
      const sessionsReady = validList && !list.error && !list.errorCode
      const metricsReady = hasFreshMetrics(result)
      if (authorizationRequired && !(metricsReady && sessionsReady)) return
      if (metricsReady || sessionsReady) {
        authorizationRequired = false
        if (initialAuth === "settled") setSignedIn(true)
        else initialAuth = "verified"
        setAuthErrorCode(undefined)
      }
      if (result) {
        receivedBalance = true
        if (result.error || result.errorCode) {
          setBalance((previous) => ({ ...previous, ...result }))
        } else setBalance(result)
      }
      if (list) {
        receivedSessions = true
        const error = list.error ?? (list.errorCode ? errorText(list.errorCode) : null)
        if (validList) {
          setSessions({ list, updatedAt: list.updatedAt ?? Date.now(), error })
        } else {
          setSessions((previous) => ({ ...previous, error: error ?? errorText("refreshFailed") }))
        }
      }
    }

    setRefreshed(apply)
    void rpc.request.oauthSignedIn().then(
      (signed) => {
        if (!active || initialAuth === "settled") return
        initialAuth = "settled"
        if (signed) setSignedIn(true)
        else signedOut()
      },
      () => {
        if (!active || initialAuth === "settled") return
        setSignedIn(initialAuth === "verified")
        if (initialAuth === "pending") setAuthErrorCode("keychainAccess")
        initialAuth = "settled"
      },
    )
    function complete({
      balance,
      sessions,
    }: DesktopRPC["bun"]["requests"]["refreshPanel"]["response"]) {
      if (!active) return
      setRefreshing(false)
      if (refreshCancelled({ balance, sessions })) return
      apply({
        ...(!receivedBalance && { balance }),
        ...(!receivedSessions && { sessions }),
      })
    }
    void rpc.request.refreshPanel({ manual: false }).then(complete, () => {
      const failure = { errorCode: "refreshFailed" as const, error: errorText("refreshFailed") }
      complete({ balance: failure, sessions: failure })
    })
    return () => {
      active = false
      setRefreshed(undefined)
    }
  }, [rpc.request, setRefreshed])

  return {
    balance,
    refreshing,
    signedIn,
    authErrorCode,
    sessions,
    sessionsLoaded: sessions.list !== null || sessions.error !== null,
  }
}
