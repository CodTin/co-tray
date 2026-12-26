import type { Electroview } from "electrobun/view"
import { useEffect, useRef, useState } from "react"

import type { DesktopRPC } from "../rpc"

type PanelRPC = ReturnType<typeof Electroview.defineRPC<DesktopRPC>>
type Refreshed = DesktopRPC["webview"]["messages"]["refreshed"]

export function usePanelState(
  rpc: PanelRPC,
  setRefreshed: (handler: ((value: Refreshed) => void) | undefined) => void,
) {
  const [balance, setBalance] = useState<
    Awaited<ReturnType<typeof rpc.request.refreshPanel>>["balance"] | null
  >(null)
  const [accountOpen, setAccountOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(true)
  const [retry, setRetry] = useState(0)
  const generation = useRef(0)
  const verifiedByRefresh = useRef(false)
  const keychainFailed = useRef(false)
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
          if (active && current === generation.current) setIdentity(value)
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
  const [authError, setAuthError] = useState("")
  useEffect(() => {
    const current = generation.current
    void rpc.request.oauthSignedIn().then(
      (value) => {
        if (current === generation.current) {
          setIdentity(null)
          setSignedIn(value)
        }
      },
      () => {
        if (current === generation.current) {
          keychainFailed.current = true
          const recovered = verifiedByRefresh.current
          setIdentity(null)
          setSignedIn(recovered)
          if (!recovered) {
            setAuthError("Unable to access Keychain.")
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
  useEffect(() => {
    let active = true
    const current = generation.current
    const apply = ({
      balance: result,
      sessions: list,
    }: Partial<Awaited<ReturnType<typeof rpc.request.refreshPanel>>>) => {
      if (!active || current !== generation.current) return
      if (result?.errorCode === "refreshCancelled" || list?.errorCode === "refreshCancelled") return
      if (result?.error === "Signed out." || list?.error === "Signed out.") {
        generation.current++
        setSignedIn(false)
        setIdentity(null)
        setBalance(null)
        setSessions({ list: null, updatedAt: null, error: null })
        setSessionsLoaded(false)
        return
      }
      const authFailure = [result?.error, list?.error].find((error) =>
        error?.startsWith("Sign in "),
      )
      if (authFailure) {
        setSignedIn(false)
        setIdentity(null)
        setAuthError(authFailure)
      }
      if (
        !authFailure &&
        ((result && "balance" in result && !result.error) ||
          (list && "sessions" in list && !list.error))
      ) {
        verifiedByRefresh.current = true
        if (keychainFailed.current) {
          setSignedIn(true)
          setAuthError("")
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
      .refreshPanel({ manual: retry > 0 })
      .then(apply)
      .catch(() => {
        if (active && current === generation.current) {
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
  }, [retry, rpc.request, setRefreshed])
  function refresh() {
    setRefreshing(true)
    setRetry((value) => value + 1)
  }
  useEffect(() => {
    if (!accountOpen) return
    function close(event: KeyboardEvent) {
      if (event.key === "Escape") setAccountOpen(false)
    }
    window.addEventListener("keydown", close)
    return () => window.removeEventListener("keydown", close)
  }, [accountOpen])
  function signIn(switching = false) {
    const current = ++generation.current
    setSigningIn(true)
    if (!switching) {
      setBalance(null)
      setSessions({ list: null, updatedAt: null, error: null })
      setSessionsLoaded(false)
    }
    setAuthError("")
    const request = switching ? rpc.request.switchAccount : rpc.request.signIn
    void request(undefined, { maxRequestTime: Infinity })
      .then((result) => {
        if (current !== generation.current) return
        if (result?.error) {
          setAuthError(result.error)
          if (switching) refresh()
        } else {
          if (switching) {
            setBalance(null)
            setSessions({ list: null, updatedAt: null, error: null })
            setSessionsLoaded(false)
          }
          setIdentity(null)
          setIdentityVersion((value) => value + 1)
          setSignedIn(true)
          setAccountOpen(false)
          refresh()
        }
      })
      .catch(() => {
        if (current === generation.current) {
          setAuthError("Unable to sign in. Check your OAuth client configuration.")
          if (switching) refresh()
        }
      })
      .finally(() => {
        if (current === generation.current) {
          setSigningIn(false)
        }
      })
  }
  function cancelSignIn() {
    generation.current++
    setAuthError("")
    void rpc.request
      .cancelSignIn()
      .then(() => {
        setSigningIn(false)
        if (signedIn) refresh()
      })
      .catch(() => {
        setSigningIn(false)
        setAuthError("Unable to cancel sign-in. Try again.")
      })
  }
  function signOut() {
    generation.current++
    setSigningIn(false)
    setIdentity(null)
    setBalance(null)
    setSessions({ list: null, updatedAt: null, error: null })
    setSessionsLoaded(false)
    void rpc.request
      .signOut()
      .then(() => {
        setSignedIn(false)
        setAccountOpen(false)
        setAuthError("")
      })
      .catch(() => setAuthError("Unable to sign out."))
  }
  return {
    balance,
    accountOpen,
    identity,
    setAccountOpen,
    refreshing,
    signedIn,
    signingIn,
    authError,
    sessions,
    sessionsLoaded,
    refresh,
    signIn: () => signIn(),
    switchAccount: () => signIn(true),
    cancelSignIn,
    signOut,
  }
}
