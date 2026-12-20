import { Electroview } from "electrobun/view"
import { createRoot } from "react-dom/client"

import "tailwindcss/index.css"
import { normalizeSessions, type DesktopRPC } from "../rpc"
import { Dashboard } from "./dashboard"
import { usePanelState } from "./panel-state"
import { Sessions } from "./sessions"

const paths = {
  refresh: "M20 10a8 8 0 1 0-1 7M20 4v6h-6",
  more: "M5 12h.1M12 12h.1M19 12h.1",
  open: "M6 18 18 6M7 6h11v11",
  power: "M12 2v10M6 5a9 9 0 1 0 12 0",
}
function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      className="size-4"
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "more" ? 3.4 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}

const root = createRoot(document.getElementById("root")!)
if (location.search === "?dashboard") {
  let onUpdate: ((value: DesktopRPC["webview"]["messages"]["refreshed"]) => void) | undefined
  let onReset: ((value?: DesktopRPC["webview"]["messages"]["accountReset"]) => void) | undefined
  const rpc = Electroview.defineRPC<DesktopRPC>({
    handlers: {
      messages: {
        refreshed: (value) => onUpdate?.(value),
        accountReset: (value) => onReset?.(value),
      },
    },
  })
  new Electroview({ rpc })
  function subscribe(update: NonNullable<typeof onUpdate>, reset: NonNullable<typeof onReset>) {
    onUpdate = update
    onReset = reset
    return () => {
      onUpdate = undefined
      onReset = undefined
    }
  }
  root.render(<Dashboard rpc={rpc} subscribe={subscribe} />)
} else {
  let onRefreshed:
    | ((value: Partial<Awaited<ReturnType<typeof rpc.request.refreshPanel>>>) => void)
    | undefined
  const rpc = Electroview.defineRPC<DesktopRPC>({
    handlers: { messages: { refreshed: (value) => onRefreshed?.(value) } },
  })
  function setRefreshed(handler: typeof onRefreshed) {
    onRefreshed = handler
  }
  new Electroview({ rpc })
  function Panel() {
    const {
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
      signIn,
      switchAccount,
      cancelSignIn,
      signOut,
    } = usePanelState(rpc, setRefreshed)
    const rows = normalizeSessions(sessions.list?.sessions)
    const formatTime = (value: string | number) => {
      const date = new Date(value)
      const today = new Date()
      return date.toLocaleString(
        "en-GB",
        date.toDateString() === today.toDateString()
          ? { hour: "2-digit", minute: "2-digit" }
          : {
              day: "2-digit",
              month: "short",
              year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
              hour: "2-digit",
              minute: "2-digit",
            },
      )
    }
    const accountVisible = accountOpen || signedIn === false || signingIn
    return (
      <main className="panel flex h-screen flex-col overflow-hidden rounded-[14px] bg-[#f5f6f8] px-4 font-[-apple-system,BlinkMacSystemFont,sans-serif] text-[13px] leading-[normal] text-[#212329] [font-variant-numeric:tabular-nums] scheme-light-dark shadow-[inset_0_0_0_1px_#1518291a] dark:bg-[#202127] dark:text-[#f6f6f7] dark:shadow-[inset_0_0_0_1px_#ffffff1a] [@media(max-height:350px)]:overflow-y-auto [@media(max-width:220px)]:overflow-y-auto">
        <header className="flex h-12 shrink-0 items-center gap-1.75 text-sm [&>button]:-mr-1.5 [&>button:first-of-type]:ml-auto [&>img]:w-4.75 dark:[&>img]:invert">
          <img src="./gpu.svg" alt="" />
          <strong>CoTray</strong>
          {signedIn && (
            <button
              aria-label="Refresh"
              title="Refresh"
              className="inline-flex cursor-pointer items-center gap-1.75 rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-140 ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12] motion-safe:[&[aria-busy=true]_svg]:animate-spin"
              aria-busy={refreshing}
              disabled={refreshing}
              onClick={refresh}
            >
              <Icon name="refresh" />
            </button>
          )}
          {signedIn && (
            <button
              className="inline-flex cursor-pointer items-center gap-1.75 rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-140 ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
              aria-label="Account"
              title="Account"
              aria-expanded={accountVisible}
              onClick={() => setAccountOpen(!accountOpen)}
            >
              <Icon name="more" />
            </button>
          )}
        </header>
        {accountVisible && signedIn !== false && (
          <button
            className="back -ml-1.5 inline-flex cursor-pointer items-center gap-1.75 self-start rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-140 ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
            onClick={() => setAccountOpen(false)}
          >
            ← Back
          </button>
        )}
        {accountVisible && (
          <section
            className="account flex-1 overflow-auto pb-3 text-xs wrap-anywhere [&_button]:mt-2 [&_button]:bg-[#282b4010] [&_button]:px-3 [&_button]:py-1.5 [&_button]:font-[550] dark:[&_button]:bg-[#ffffff12] [&_h2]:my-2 [&_h2]:text-[17px] [&_h2]:font-bold [&_input]:mt-0.75 [&_input]:block [&_input]:w-full [&_input]:rounded-md [&_input]:border [&_input]:border-[#1518291a] [&_input]:p-1.25 dark:[&_input]:border-[#ffffff1a] [&_label]:mt-1.5 [&_label]:block [&_label]:text-[#62646d] dark:[&_label]:text-[#b3b5bf] [&_p]:my-2 [&_p]:text-[#925000] dark:[&_p]:text-[#ffc064]"
            aria-label="Account settings"
          >
            {signedIn === false && (
              <p>Sign in with Google to view your Colab balance and sessions.</p>
            )}
            {signedIn === true && <h2>Account</h2>}
            {identity && <div>{identity.email}</div>}
            {signedIn === false && !signingIn && (
              <button
                className="inline-flex cursor-pointer items-center gap-1.75 rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-140 ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
                onClick={signIn}
              >
                Sign in
              </button>
            )}
            {signingIn && (
              <div>
                <output>Signing in… Complete authorization in your browser.</output>
                <button className="block cursor-pointer rounded-[7px]" onClick={cancelSignIn}>
                  Cancel
                </button>
              </div>
            )}
            {signedIn === true && !signingIn && (
              <button
                className="inline-flex cursor-pointer items-center gap-1.75 rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-140 ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
                onClick={switchAccount}
              >
                Switch account
              </button>
            )}
            {signedIn === true && !signingIn && (
              <button
                className="inline-flex cursor-pointer items-center gap-1.75 rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-140 ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
                onClick={signOut}
              >
                Sign out
              </button>
            )}
            {authError && <p>{authError}</p>}
          </section>
        )}
        {signedIn && !accountOpen && !signingIn && (
          <>
            <div className="stats grid shrink-0 grid-cols-[48%_26%_26%] border-y border-[#1518291a] py-3 text-xs text-[#62646d] dark:border-[#ffffff1a] dark:text-[#b3b5bf] [&_small]:mt-0.75 [&_small]:block [&_strong]:mt-1 [&_strong]:block [&_strong]:text-2xl [&_strong]:font-semibold [&_strong]:tracking-[-0.8px] [&_strong]:wrap-anywhere [&_strong]:text-[#212329] dark:[&_strong]:text-[#f6f6f7] [&>div]:min-w-0 [&>div+div]:border-l [&>div+div]:border-[#1518291a] [&>div+div]:text-center dark:[&>div+div]:border-[#ffffff1a] [&>div:not(:first-child)_strong]:text-xl [&>div:not(:first-child)_strong]:font-[550] [@media(max-height:350px)]:grid-cols-1 [@media(max-height:350px)]:gap-1.5 [@media(max-height:350px)]:[&>div+div]:border-0 [@media(max-height:350px)]:[&>div+div]:text-left [@media(max-width:220px)]:grid-cols-1 [@media(max-width:220px)]:gap-1.5 [@media(max-width:220px)]:[&>div+div]:border-0 [@media(max-width:220px)]:[&>div+div]:text-left">
              <div>
                Balance
                {balance?.balance === undefined ? (
                  <strong>—</strong>
                ) : (
                  <strong className={balance.balance >= 10000 ? "large text-[15px]!" : ""}>
                    {balance.balance.toLocaleString("en-US", {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                      useGrouping: balance.balance >= 1000,
                    })}{" "}
                    CU
                  </strong>
                )}
                {balance?.updatedAt && (
                  <small title={new Date(balance.updatedAt).toLocaleString()}>
                    Last updated {formatTime(balance.updatedAt)}
                  </small>
                )}
              </div>
              <div>
                CU rate
                <strong title={balance && balance.rate === undefined ? "Unavailable" : undefined}>
                  {balance?.rate === undefined ? "—" : `${balance.rate.toFixed(2)} CU/h`}
                </strong>
                {balance?.rateUpdatedAt && (
                  <small title={new Date(balance.rateUpdatedAt).toLocaleString()}>
                    Last updated {formatTime(balance.rateUpdatedAt)}
                  </small>
                )}
                {balance?.rateError && (
                  <small>{balance.rate === undefined ? "Unavailable" : "Stale"}</small>
                )}
              </div>
              <div>
                Active
                <strong
                  title={
                    balance && balance.assignmentsCount === undefined ? "Unavailable" : undefined
                  }
                >
                  {balance?.assignmentsCount ?? "—"}
                </strong>
                {balance?.assignmentsUpdatedAt && (
                  <small title={new Date(balance.assignmentsUpdatedAt).toLocaleString()}>
                    Last updated {formatTime(balance.assignmentsUpdatedAt)}
                  </small>
                )}
                {balance?.assignmentsError && (
                  <small>{balance.assignmentsCount === undefined ? "Unavailable" : "Stale"}</small>
                )}
              </div>
            </div>
            <div
              className="notices max-h-36.25 shrink-0 overflow-auto text-xs wrap-anywhere [&_p]:mt-1 [&_p]:text-[#925000] dark:[&_p]:text-[#ffc064]"
              aria-live="polite"
            >
              {balance && balance.balance === undefined && <p>Balance unknown.</p>}
              {balance?.balanceError && !balance.error && (
                <p>
                  {balance.balance !== undefined ? "Stale. " : ""}
                  {balance.balanceError}
                </p>
              )}
              {balance?.rateError && balance.rateError !== balance.error && (
                <p>
                  CU rate {balance.rate !== undefined ? "stale. " : "unavailable. "}
                  {balance.rateError}
                </p>
              )}
              {balance?.assignmentsError && balance.assignmentsError !== balance.error && (
                <p>
                  Active assignments{" "}
                  {balance.assignmentsCount !== undefined ? "stale. " : "unavailable. "}
                  {balance.assignmentsError}
                </p>
              )}
              {balance?.error && (
                <p>
                  {balance.balance !== undefined ? "Stale. " : ""}
                  {balance.error}
                </p>
              )}
              {sessions.error && sessions.error !== balance?.error && (
                <p>
                  {rows ? "Stale. " : "No data. "}
                  {sessions.error}
                </p>
              )}
              {(balance?.error ||
                balance?.balanceError ||
                balance?.rateError ||
                balance?.assignmentsError ||
                sessions.error) && (
                <button
                  className="retry mt-1 inline-flex cursor-pointer items-center gap-1.75 rounded-[7px] bg-[#282b4010] p-1.5 font-semibold text-inherit transition-[background-color,transform] duration-140 ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:bg-[#ffffff12] dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
                  onClick={refresh}
                  disabled={refreshing}
                >
                  Retry
                </button>
              )}
            </div>
            <div className="label flex h-9.75 shrink-0 items-center gap-1.75 text-xs font-semibold text-[#62646d] dark:text-[#b3b5bf] [&>span]:ml-auto [&>span]:text-[11px] [&>span]:font-normal">
              Sessions
              <span>
                {refreshing
                  ? "Refreshing…"
                  : sessions.updatedAt !== null && (
                      <time title={new Date(sessions.updatedAt).toLocaleString()}>
                        Updated {formatTime(sessions.updatedAt)}
                      </time>
                    )}
              </span>
            </div>
            {!sessionsLoaded ? (
              <p>Loading sessions…</p>
            ) : (
              rows &&
              (rows.length === 0 ? (
                <p>No active sessions</p>
              ) : (
                <Sessions
                  updatedAt={sessions.updatedAt}
                  rows={rows}
                  frozenAt={sessions.error ? sessions.updatedAt : null}
                />
              ))
            )}
          </>
        )}
        {signedIn && (
          <footer className="mt-auto flex h-12 shrink-0 items-center gap-1.75 border-t border-[#1518291a] text-[13px] dark:border-[#ffffff1a] [&_svg]:w-3.5 [&>button:first-child]:-ml-1.5 [&>button:first-child]:font-[550] [&>button:last-child]:-mr-1.5 [&>button:last-child]:ml-auto [&>button:last-child]:text-[#62646d] dark:[&>button:last-child]:text-[#b3b5bf]">
            <button
              className="inline-flex cursor-pointer items-center gap-1.75 rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-140 ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
              onClick={() => {
                void rpc.request.openDashboard()
              }}
            >
              Open Dashboard <Icon name="open" />
            </button>
            <button
              className="inline-flex cursor-pointer items-center gap-1.75 rounded-[7px] bg-transparent p-1.5 text-inherit transition-[background-color,transform] duration-140 ease-out hover:bg-[#282b4010] focus-visible:bg-[#282b4010] active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 motion-reduce:transition-none dark:hover:bg-[#ffffff12] dark:focus-visible:bg-[#ffffff12]"
              aria-label="Quit"
              title="Quit"
              onClick={() => {
                void rpc.request.quitApp()
              }}
            >
              <Icon name="power" />
            </button>
          </footer>
        )}
      </main>
    )
  }
  root.render(<Panel />)
  void (async () => {
    const platform = await rpc.request.platform()
    await rpc.send.ready(platform)
    if (await rpc.request.smoke()) {
      await rpc.request.openDashboard()
      await rpc.request.smokeDashboard()
    }
  })()
}
