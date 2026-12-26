import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vite-plus/test"

import { usePanelState } from "../../../src/renderer/panel-state"
import type { DesktopRPC } from "../../../src/rpc"

type Snapshot = DesktopRPC["bun"]["requests"]["refreshPanel"]["response"]
type Update = DesktopRPC["webview"]["messages"]["refreshed"]
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}
function setup(
  refreshPanel: () => Promise<Snapshot>,
  signedIn: () => Promise<boolean> = async () => true,
  identity: () => Promise<{ id: string; email: string } | null> = async () => ({
    id: "user",
    email: "user@example.com",
  }),
) {
  let update: ((value: Update) => void) | undefined
  const rpc = {
    request: {
      refreshPanel,
      oauthClientId: async () => "client",
      oauthConfigured: async () => true,
      oauthSignedIn: signedIn,
      oauthIdentity: identity,
      signIn: async () => ({}),
      signOut: async () => {},
    },
  } as unknown as Parameters<typeof usePanelState>[0]
  const bind = (handler: typeof update) => {
    update = handler
  }
  const hook = renderHook(() => usePanelState(rpc, bind))
  return { ...hook, push: (value: Update) => update?.(value) }
}
afterEach(cleanup)

test("a successful refresh retries a temporarily unavailable identity", async () => {
  const identity = vi
    .fn()
    .mockResolvedValueOnce(null)
    .mockResolvedValue({ id: "user", email: "user@example.com" })
  const view = setup(
    () => new Promise(() => {}),
    async () => true,
    identity,
  )
  await waitFor(() => expect(identity).toHaveBeenCalledTimes(1))
  act(() => view.push({ balance: { balance: 8 } }))
  await waitFor(() => expect(view.result.current.identity?.email).toBe("user@example.com"))
})

test("a late identity cannot restore the signed-out account", async () => {
  const pending = deferred<{ id: string; email: string } | null>()
  const view = setup(
    () => new Promise(() => {}),
    async () => true,
    () => pending.promise,
  )
  await waitFor(() => expect(view.result.current.signedIn).toBe(true))
  act(() => view.result.current.signOut())
  await act(async () => pending.resolve({ id: "old", email: "old@example.com" }))
  expect(view.result.current.identity).toBeNull()
})

test("a late Keychain error cannot override a successful refresh", async () => {
  let reject!: (error: Error) => void
  const auth = new Promise<boolean>((_resolve, fail) => {
    reject = fail
  })
  const view = setup(
    () => new Promise(() => {}),
    () => auth,
  )
  act(() => view.push({ balance: { balance: 8 } }))
  await act(async () => reject(new Error("Keychain unavailable")))
  expect(view.result.current.signedIn).toBe(true)
  await waitFor(() => expect(view.result.current.identity?.email).toBe("user@example.com"))
})

test("a successful refresh recovers after a Keychain error", async () => {
  const view = setup(
    () => new Promise(() => {}),
    async () => {
      throw new Error("Keychain unavailable")
    },
  )
  await waitFor(() => expect(view.result.current.authError).toBe("Unable to access Keychain."))
  act(() => view.push({ balance: { balance: 8 } }))
  await waitFor(() => expect(view.result.current.identity?.email).toBe("user@example.com"))
  expect(view.result.current.signedIn).toBe(true)
  expect(view.result.current.authError).toBe("")
})

test("partial push updates each value before the full response arrives", async () => {
  const pending = deferred<Snapshot>()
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

test("a superseded refresh cannot overwrite a later manual refresh", async () => {
  const first = deferred<Snapshot>()
  const second = deferred<Snapshot>()
  const request = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
  const view = setup(request)
  act(() => view.result.current.refresh())
  await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  await act(async () => second.resolve({ balance: { balance: 22 }, sessions: { sessions: [] } }))
  await act(async () => first.resolve({ balance: { balance: 3 }, sessions: { sessions: [] } }))
  expect(view.result.current.balance?.balance).toBe(22)
  expect(request).toHaveBeenLastCalledWith({ manual: true })
})

test("sign-out ignores late initial auth, refresh, and prior push", async () => {
  const pending = deferred<Snapshot>()
  const auth = deferred<boolean>()
  const view = setup(
    () => pending.promise,
    () => auth.promise,
  )
  act(() => view.result.current.signOut())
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
  const pending = deferred<Snapshot>()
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
  expect(view.result.current.identity).toBeNull()
})

test("an authentication failure clears the visible account identity", async () => {
  const view = setup(async () => ({
    balance: { balance: 8 },
    sessions: { sessions: [] },
  }))
  await waitFor(() => expect(view.result.current.identity?.email).toBe("user@example.com"))

  act(() => view.push({ balance: { error: "Sign in required." } }))

  expect(view.result.current.signedIn).toBe(false)
  expect(view.result.current.identity).toBeNull()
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
  await waitFor(() => expect(view.result.current.identity?.email).toBe("user@example.com"))
})

test("a late startup response cannot undo a newer authorization change", async () => {
  const pending = deferred<Snapshot>()
  const credentials = deferred<boolean>()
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
