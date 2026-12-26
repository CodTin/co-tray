import type { Electroview } from "electrobun/view"
import { useEffect, useRef, useState } from "react"

import { authState, legacyErrorCode, type ErrorInfo } from "../errors"
import { normalizeSessions, refreshCancelled, type BalanceStatus, type DesktopRPC } from "../rpc"

type PanelRPC = ReturnType<typeof Electroview.defineRPC<DesktopRPC>>
type Refreshed = DesktopRPC["webview"]["messages"]["refreshed"]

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
  const [balance, setBalance] = useState<
    Awaited<ReturnType<typeof rpc.request.refreshPanel>>["balance"] | null
  >(null)
  const [accountOpen, setAccountOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(true)
  const [refreshRequest, setRefreshRequest] = useState({ manual: false })
  const generation = useRef(0)
  const verifiedByRefresh = useRef(false)
  const keychainFailed = useRef(false)
  const authorizationRequired = useRef(false)
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  const [identityVersion, setIdentityVersion] = useState(0)
  const [identity, setIdentity] = useState<{ id: string; email: string } | null>(null)
  const identityRef = useRef(identity)
  const identityPending = useRef(false)
  useEffect(() => {
    identityRef.current = identity
  }, [identity])
  useEffect(() => {
    let active = true
    const current = generation.current
    if (signedIn) {
      identityPending.current = true
      void rpc.request
        .oauthIdentity()
        .then((value) => {
          if (active && current === generation.current && !authorizationRequired.current)
            setIdentity(value)
        })
        .catch(() => {})
        .finally(() => {
          if (active) identityPending.current = false
        })
    }
    return () => {
      active = false
      identityPending.current = false
    }
  }, [signedIn, identityVersion, rpc.request])
  const [signingIn, setSigningIn] = useState(false)
  const [authError, setAuthError] = useState<ErrorInfo & { retryKeychain?: boolean }>({})
  useEffect(() => {
    const current = generation.current
    void rpc.request.oauthSignedIn().then(
      (value) => {
        if (current === generation.current && !authorizationRequired.current) {
          setIdentity(null)
          setSignedIn(value)
        }
      },
      () => {
        if (current === generation.current && !authorizationRequired.current) {
          const recovered = verifiedByRefresh.current
          keychainFailed.current = !recovered
          setIdentity(null)
          setSignedIn(recovered)
          if (!recovered) {
            setAuthError({ error: "Unable to access Keychain.", errorCode: "keychainAccess" })
          }
        }
      },
    )
  }, [rpc.request])
  const [sessions, setSessions] = useState<{
    list: Extract<
      Awaited<ReturnType<typeof rpc.request.refreshPanel>>["sessions"],
      { sessions: unknown }
    > | null
    updatedAt: number | null
    error: string | null
  }>({ list: null, updatedAt: null, error: null })
  const [sessionsLoaded, setSessionsLoaded] = useState(false)
  function resetData(nextBalance: BalanceStatus | null = null) {
    setBalance(nextBalance)
    setSessions({ list: null, updatedAt: null, error: null })
    setSessionsLoaded(false)
  }
  useEffect(() => {
    let active = true
    const requestGeneration = generation.current
    let subscriptionGeneration = requestGeneration
    const apply = (value: Refreshed) => {
      if (!active || subscriptionGeneration !== generation.current || refreshCancelled(value))
        return
      const { balance: result, sessions: list } = value
      const balanceAuth = authState(result)
      const sessionAuth = authState(list)
      if (balanceAuth === "signedOut" || sessionAuth === "signedOut") {
        generation.current++
        keychainFailed.current = false
        setAuthError({})
        setSignedIn(false)
        setIdentity(null)
        resetData()
        return
      }
      if (balanceAuth === "required" || sessionAuth === "required") {
        const failure = sessionAuth === "required" ? list : result
        const code = failure?.errorCode ?? (failure?.error && legacyErrorCode(failure.error))
        subscriptionGeneration = ++generation.current
        authorizationRequired.current = true
        keychainFailed.current = false
        setRefreshing(false)
        setSignedIn(false)
        setIdentity(null)
        setAuthError({ errorCode: code === "permissionDenied" ? code : "signInRequired" })
        const alerts = result?.alerts?.filter((alert) => alert.type === "authorizationInvalid")
        resetData(alerts?.length ? { alerts } : null)
        return
      }
      const metricsReady = hasFreshMetrics(result)
      const sessionsReady =
        list &&
        "sessions" in list &&
        !list.error &&
        !list.errorCode &&
        normalizeSessions(list.sessions) !== null
      if (authorizationRequired.current && !(metricsReady && sessionsReady)) return
      if (metricsReady || sessionsReady) {
        verifiedByRefresh.current = true
        if (authorizationRequired.current || keychainFailed.current) {
          authorizationRequired.current = false
          keychainFailed.current = false
          setSignedIn(true)
          setAuthError({})
        }
        if (!identityRef.current && !identityPending.current)
          setIdentityVersion((value) => value + 1)
      }
      if (result) setBalance(result)
      if (!list) return
      setSessionsLoaded(true)
      setSessions((previous) =>
        "sessions" in list
          ? { list, updatedAt: list.updatedAt ?? Date.now(), error: list.error ?? null }
          : { ...previous, error: list.error },
      )
    }
    setRefreshed(apply)
    void rpc.request
      .refreshPanel(refreshRequest)
      .then((value) => {
        if (requestGeneration === generation.current) apply(value)
      })
      .catch(() => {
        if (active && requestGeneration === generation.current) {
          setBalance((previous) => ({ ...previous, error: "Unable to refresh. Try again." }))
          setSessionsLoaded(true)
          setSessions((previous) => ({ ...previous, error: "Unable to refresh sessions." }))
        }
      })
      .finally(() => {
        if (active) setRefreshing(false)
      })
    return () => {
      active = false
      setRefreshed(undefined)
    }
  }, [refreshRequest, rpc.request, setRefreshed])
  function refresh(manual = false) {
    setRefreshing(true)
    setRefreshRequest({ manual })
  }
  useEffect(() => {
    if (!accountOpen) return
    function close(event: KeyboardEvent) {
      if (event.key === "Escape") setAccountOpen(false)
    }
    window.addEventListener("keydown", close)
    return () => window.removeEventListener("keydown", close)
  }, [accountOpen])
  function restoreAfterSignIn(error?: ErrorInfo) {
    const retryKeychain = keychainFailed.current
    setAuthError({
      ...(error ?? (retryKeychain ? { errorCode: "keychainAccess" } : {})),
      retryKeychain,
    })
    if (signedIn || authorizationRequired.current || retryKeychain) refresh()
  }
  function signIn(switching = false) {
    const current = ++generation.current
    setSigningIn(true)
    if (!switching && !authorizationRequired.current) resetData()
    setAuthError({})
    const request = switching ? rpc.request.switchAccount : rpc.request.signIn
    void request(undefined, { maxRequestTime: Infinity })
      .then((result) => {
        if (current !== generation.current) return
        if (result?.error || result?.errorCode) {
          restoreAfterSignIn(result)
        } else {
          authorizationRequired.current = false
          keychainFailed.current = false
          if (switching) resetData()
          setIdentity(null)
          setIdentityVersion((value) => value + 1)
          setSignedIn(true)
          setAccountOpen(false)
          refresh()
        }
      })
      .catch(() => {
        if (current === generation.current) {
          restoreAfterSignIn({ errorCode: "signInFailed" })
        }
      })
      .finally(() => {
        if (current === generation.current) {
          setSigningIn(false)
        }
      })
  }
  function cancelSignIn() {
    const current = ++generation.current
    setAuthError({})
    void rpc.request
      .cancelSignIn()
      .then(() => {
        if (current !== generation.current) return
        setSigningIn(false)
        restoreAfterSignIn()
      })
      .catch(() => {
        if (current !== generation.current) return
        setSigningIn(false)
        restoreAfterSignIn({ errorCode: "cancelSignInFailed" })
      })
  }
  function signOut() {
    generation.current++
    setSigningIn(false)
    setIdentity(null)
    resetData()
    void rpc.request
      .signOut()
      .then(() => {
        setSignedIn(false)
        setAccountOpen(false)
        setAuthError({})
      })
      .catch(() => setAuthError({ errorCode: "signOutFailed" }))
  }
  return {
    balance,
    accountOpen,
    identity,
    setAccountOpen,
    refreshing,
    signedIn,
    canRetryKeychain: authError.retryKeychain || authError.errorCode === "keychainAccess",
    signingIn,
    authError: authError.error ?? "",
    authErrorCode: authError.errorCode,
    sessions,
    sessionsLoaded,
    refresh: () => refresh(true),
    signIn: () => signIn(),
    switchAccount: () => signIn(true),
    cancelSignIn,
    signOut,
  }
}
