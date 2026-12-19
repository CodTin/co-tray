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
) {
  let update: ((value: Update) => void) | undefined
  const rpc = {
    request: {
      refreshPanel,
      oauthClientId: async () => "client",
      oauthConfigured: async () => true,
      oauthSignedIn: signedIn,
      oauthIdentity: async () => ({ id: "user", email: "user@example.com" }),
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
