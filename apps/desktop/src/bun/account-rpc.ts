import type { AlertRules, HistoryCleanupScope, HistoryResponse, RuntimeSpecsResult } from "../rpc"
import type { createDesktopRefresh } from "./desktop-refresh"
import type { HistoryRange } from "./history"
import { HistoryCleanupCancelled } from "./history-errors"
import type { createOAuthService } from "./oauth-service"

export function accountRequests(
  oauth: Pick<ReturnType<typeof createOAuthService>, "identity" | "subscription">,
  refresh: Pick<ReturnType<typeof createDesktopRefresh>, "queryHistory"> &
    Partial<
      Pick<
        ReturnType<typeof createDesktopRefresh>,
        | "queryRuntimeSpecs"
        | "queryHistoryUsage"
        | "clearHistory"
        | "alertRules"
        | "setAlertRules"
        | "alertEvents"
        | "markAlertHistoryRead"
        | "clearAlertHistory"
      >
    >,
) {
  return {
    oauthIdentity: async () => oauth.identity().catch(() => null),
    oauthSubscription: async () => oauth.subscription().catch(() => null),
    alertEvents: async () => {
      try {
        if (!refresh.alertEvents) throw new Error()
        return { events: await refresh.alertEvents() }
      } catch {
        return { errorCode: "alertsFailed" as const }
      }
    },
    markAlertHistoryRead: async () => {
      try {
        if (!refresh.markAlertHistoryRead) throw new Error()
        await refresh.markAlertHistoryRead()
        return {}
      } catch {
        return { errorCode: "alertsFailed" as const }
      }
    },
    clearAlertHistory: async () => {
      try {
        if (!refresh.clearAlertHistory) throw new Error()
        await refresh.clearAlertHistory()
        return {}
      } catch {
        return { errorCode: "alertsFailed" as const }
      }
    },
    alertRules: async () => {
      try {
        if (!refresh.alertRules) throw new Error()
        return { rules: await refresh.alertRules() }
      } catch {
        return { errorCode: "alertsFailed" as const }
      }
    },
    setAlertRules: async (rules: AlertRules) => {
      try {
        if (!refresh.setAlertRules) throw new Error()
        return { rules: await refresh.setAlertRules(rules) }
      } catch {
        return { errorCode: "alertsFailed" as const }
      }
    },
    history: async (range?: HistoryRange): Promise<HistoryResponse> => {
      try {
        return await refresh.queryHistory(range)
      } catch {
        return { balances: [], samples: [], sessions: [], errorCode: "historyFailed" }
      }
    },
    historyUsage: async () => {
      try {
        if (!refresh.queryHistoryUsage) throw new Error("History usage unavailable")
        return { bytes: refresh.queryHistoryUsage() }
      } catch {
        return { errorCode: "historyUsageFailed" as const }
      }
    },
    clearHistory: async ({
      accountId,
      scope,
    }: {
      accountId: string
      scope: HistoryCleanupScope
    }) => {
      try {
        if (!refresh.clearHistory) throw new Error("History cleanup unavailable")
        return { ok: true as const, removed: await refresh.clearHistory(accountId, scope) }
      } catch (error) {
        return {
          ok: false as const,
          errorCode:
            error instanceof HistoryCleanupCancelled
              ? ("historyCleanupCancelled" as const)
              : ("historyCleanupFailed" as const),
        }
      }
    },
    runtimeSpecs: async (): Promise<RuntimeSpecsResult> => {
      try {
        if (!refresh.queryRuntimeSpecs)
          return {
            listed: false,
            specs: [],
            error: "Runtime specs are unavailable.",
            errorCode: "runtimeSpecsUnavailable",
          }
        return await refresh.queryRuntimeSpecs()
      } catch {
        return { listed: false, specs: [], errorCode: "runtimeSpecsFailed" }
      }
    },
  }
}
