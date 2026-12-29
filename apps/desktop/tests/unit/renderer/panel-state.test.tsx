import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { usePanelState } from "../../../src/renderer/panel-state"
import type { DesktopRPC } from "../../../src/rpc"

type Snapshot = DesktopRPC["bun"]["requests"]["refreshPanel"]["response"]
type Update = DesktopRPC["webview"]["messages"]["refreshed"]
function setup(
  refreshPanel: () => Promise<Snapshot>,
  signedIn: () => Promise<boolean> = async () => true,
) {
  let update: ((value: Update) => void) | undefined
  const rpc = {
    request: {
      refreshPanel,
      oauthSignedIn: signedIn,
    },
  } as unknown as Parameters<typeof usePanelState>[0]
  const bind = (handler: typeof update) => {
    update = handler
  }
  const hook = renderHook(() => usePanelState(rpc, bind))
  return { ...hook, push: (value: Update) => update?.(value), subscribed: () => !!update }
}
afterEach(cleanup)

test("mount requests one automatic snapshot and unsubscribes on unmount", async () => {
  const request = vi.fn().mockResolvedValue({ balance: { balance: 0 }, sessions: { sessions: [] } })
  const view = setup(request)
  await waitFor(() => expect(view.result.current.balance?.balance).toBe(0))
  act(() => view.push({ refreshing: true }))
  expect(view.result.current.refreshing).toBe(true)
  act(() => view.push({ refreshing: false }))
  expect(view.result.current.refreshing).toBe(false)
  expect(request.mock.calls).toEqual([[{ manual: false }]])
  view.unmount()
  expect(view.subscribed()).toBe(false)
})

test("a signed-out startup never displays early account data", async () => {
  const auth = Promise.withResolvers<boolean>()
  const view = setup(
    () => new Promise(() => {}),
    () => auth.promise,
  )
  act(() => view.push({ balance: { balance: 8 }, sessions: { sessions: [] } }))
  expect(view.result.current.signedIn).toBeNull()
  await act(async () => auth.resolve(false))
  expect(view.result.current.signedIn).toBe(false)
  expect(view.result.current.balance).toBeNull()
  expect(view.result.current.sessionsLoaded).toBe(false)
})

test("a late Keychain error cannot override a successful refresh", async () => {
  const auth = Promise.withResolvers<boolean>()
  const view = setup(
    () => new Promise(() => {}),
    () => auth.promise,
  )
  act(() => view.push({ balance: { balance: 8 } }))
  await act(async () => auth.reject(new Error("Keychain unavailable")))
  expect(view.result.current.signedIn).toBe(true)
})

test("a successful refresh recovers after a Keychain error", async () => {
  const view = setup(
    () => new Promise(() => {}),
    async () => {
      throw new Error("Keychain unavailable")
    },
  )
  await waitFor(() => expect(view.result.current.authErrorCode).toBe("keychainAccess"))
  act(() => view.push({ balance: { balance: 8 } }))
  expect(view.result.current.signedIn).toBe(true)
  expect(view.result.current.authErrorCode).toBeUndefined()
})

test("partial push updates each value before the full response arrives", async () => {
  const pending = Promise.withResolvers<Snapshot>()
  const view = setup(() => pending.promise)
  act(() => view.push({ balance: { balance: 8 } }))
  expect(view.result.current.balance?.balance).toBe(8)
  expect(view.result.current.sessionsLoaded).toBe(false)
  act(() =>
    view.push({
      sessions: { sessions: [{ name: "one", endpoint: "one", hardware: "CPU" }], updatedAt: 1000 },
    }),
  )
  expect(view.result.current.sessions.list?.sessions).toHaveLength(1)
  await act(async () =>
    pending.resolve({
      balance: { balance: 8 },
      sessions: { sessions: [{ name: "one", endpoint: "one", hardware: "CPU" }], updatedAt: 1000 },
    }),
  )
  expect(view.result.current.refreshing).toBe(false)
})

test("a late startup response only fills streams missing from newer pushes", async () => {
  const pending = Promise.withResolvers<Snapshot>()
  const view = setup(() => pending.promise)
  act(() => view.push({ balance: { balance: 22 } }))
  await act(async () => pending.resolve({ balance: { balance: 3 }, sessions: { sessions: [] } }))
  expect(view.result.current.balance?.balance).toBe(22)
  expect(view.result.current.sessions.list?.sessions).toEqual([])
})

test("a failed update preserves both cached values and their observation times", async () => {
  const balance = { balance: 0, updatedAt: "2026-01-01T12:00:00Z" }
  const sessions = { sessions: [{ name: "A", endpoint: "e", hardware: "CPU" }], updatedAt: 123 }
  const view = setup(async () => ({ balance, sessions }))
  await waitFor(() => expect(view.result.current.sessionsLoaded).toBe(true))
  act(() => view.push({ balance: { error: "Offline" }, sessions: { error: "Offline" } }))
  expect(view.result.current.balance).toEqual({ ...balance, error: "Offline" })
  expect(view.result.current.sessions).toEqual({ list: sessions, updatedAt: 123, error: "Offline" })
  act(() => view.push({ sessions: { sessions: [], updatedAt: 456 } }))
  expect(view.result.current.sessions.list?.sessions).toEqual([])
  expect(view.result.current.sessions.error).toBeNull()
  expect(view.result.current.balance?.error).toBe("Offline")
})

test("a failed startup request reports errors without replacing a newer stream", async () => {
  const pending = Promise.withResolvers<Snapshot>()
  const view = setup(() => pending.promise)
  act(() => view.push({ sessions: { sessions: [], updatedAt: 123 } }))
  await act(async () => pending.reject(new Error("Transport failed")))
  expect(view.result.current.balance?.errorCode).toBe("refreshFailed")
  expect(view.result.current.sessions.updatedAt).toBe(123)
  expect(view.result.current.sessions.error).toBeNull()
  expect(view.result.current.refreshing).toBe(false)
})

test("sign-out ignores late initial auth, refresh, and prior push", async () => {
  const pending = Promise.withResolvers<Snapshot>()
  const auth = Promise.withResolvers<boolean>()
  const view = setup(
    () => pending.promise,
    () => auth.promise,
  )
  act(() => view.push({ sessions: { error: "Signed out.", errorCode: "signedOut" } }))
  await waitFor(() => expect(view.result.current.signedIn).toBe(false))
  act(() => view.push({ balance: { balance: 50 } }))
  await act(async () => {
    auth.resolve(true)
    pending.resolve({ balance: { balance: 80 }, sessions: { sessions: [] } })
  })
  expect(view.result.current.signedIn).toBe(false)
  expect(view.result.current.balance).toBeNull()
})

test("history cleanup keeps the panel signed in and ignores the cancelled refresh", async () => {
  const pending = Promise.withResolvers<Snapshot>()
  const view = setup(() => pending.promise)
  await waitFor(() => expect(view.result.current.signedIn).toBe(true))
  act(() => view.push({ balance: { balance: 8 }, sessions: { sessions: [] } }))
  await act(async () =>
    pending.resolve({
      balance: { balance: 1 },
      sessions: { error: "Refresh cancelled.", errorCode: "refreshCancelled" },
    }),
  )
  expect(view.result.current.signedIn).toBe(true)
  expect(view.result.current.balance?.balance).toBe(8)
  expect(view.result.current.sessions.error).toBeNull()
  act(() => view.push({ balance: { balance: 7 } }))
  expect(view.result.current.balance?.balance).toBe(7)
})

test("sign-out notification clears visible account data", async () => {
  const view = setup(async () => ({
    balance: { balance: 8 },
    sessions: { sessions: [{ name: "one", endpoint: "one", hardware: "CPU" }] },
  }))
  await waitFor(() => expect(view.result.current.sessions.list?.sessions).toHaveLength(1))
  act(() => view.push({ balance: { error: "Signed out." }, sessions: { error: "Signed out." } }))
  expect(view.result.current.signedIn).toBe(false)
  expect(view.result.current.balance).toBeNull()
  expect(view.result.current.sessions.list).toBeNull()
})

test("an authentication failure clears the visible account data", async () => {
  const view = setup(async () => ({
    balance: { balance: 8 },
    sessions: { sessions: [] },
  }))

  await waitFor(() => expect(view.result.current.balance?.balance).toBe(8))
  act(() => view.push({ balance: { error: "Sign in required." } }))

  expect(view.result.current.signedIn).toBe(false)
  expect(view.result.current.authErrorCode).toBe("signInRequired")
  expect(view.result.current.balance).toBeNull()
  expect(view.result.current.sessionsLoaded).toBe(false)
})

test("the panel restores current alerts only after both streams recover in one refresh", async () => {
  const expired = { error: "Unauthorized", errorCode: "signInRequired" } as const
  const view = setup(async () => ({
    balance: { balance: 8, authState: "required" },
    sessions: expired,
  }))
  await waitFor(() => expect(view.result.current.authErrorCode).toBe("signInRequired"))
  const recovered: Snapshot = {
    balance: { balance: 4, alerts: [{ type: "lowBalance", threshold: 5 }] },
    sessions: { sessions: [{ name: "New", endpoint: "new", hardware: "CPU" }] },
  }
  act(() => view.push({ balance: recovered.balance }))
  expect(view.result.current.signedIn).toBe(false)
  act(() => view.push({ balance: recovered.balance, sessions: expired }))
  act(() => view.push({ sessions: recovered.sessions }))
  expect(view.result.current.signedIn).toBe(false)
  act(() => view.push({ balance: expired, sessions: recovered.sessions }))
  act(() =>
    view.push({ balance: { balance: 8, balanceError: "Stale" }, sessions: recovered.sessions }),
  )
  act(() => view.push({ balance: recovered.balance, sessions: { sessions: [], error: "Offline" } }))
  expect(view.result.current.signedIn).toBe(false)
  expect(view.result.current.sessions.list).toBeNull()
  expect(view.result.current.balance).toBeNull()
  act(() => view.push(recovered))
  expect(view.result.current.signedIn).toBe(true)
  expect(view.result.current.authErrorCode).toBeUndefined()
  expect(view.result.current.balance).toEqual(recovered.balance)
  expect(view.result.current.sessions.list).toEqual(recovered.sessions)
})

test("a late startup response cannot undo a newer authorization change", async () => {
  const pending = Promise.withResolvers<Snapshot>()
  const credentials = Promise.withResolvers<boolean>()
  const view = setup(
    () => pending.promise,
    () => credentials.promise,
  )
  act(() => view.push({ sessions: { error: "Unauthorized", errorCode: "signInRequired" } }))
  await act(async () => pending.resolve({ balance: { balance: 6 }, sessions: { sessions: [] } }))
  expect(view.result.current.signedIn).toBe(false)
  expect(view.result.current.balance).toBeNull()
  act(() => view.push({ balance: { balance: 8 }, sessions: { sessions: [] } }))
  await act(async () => credentials.resolve(false))
  expect(view.result.current.signedIn).toBe(true)
  expect(view.result.current.balance?.balance).toBe(8)
})
