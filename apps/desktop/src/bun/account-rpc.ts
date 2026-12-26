import type { HistoryRetentionDays } from "../device-settings"
import type { DesktopRPC, HistoryCleanupScope, HistoryResponse, RuntimeSpecsResult } from "../rpc"
import { AccountOperationCancelled } from "./account-errors"
import type { createDesktopRefresh } from "./desktop-refresh"
import type { HistoryRange } from "./history"
import type { createOAuthService } from "./oauth-service"

type Requests = DesktopRPC["bun"]["requests"]

function alertWriteError(error: unknown) {
  return {
    errorCode:
      error instanceof AccountOperationCancelled
        ? ("alertsCancelled" as const)
        : ("alertsFailed" as const),
  }
}

export function accountRequests(
  oauth: Pick<ReturnType<typeof createOAuthService>, "identity" | "subscription">,
  refresh: Pick<ReturnType<typeof createDesktopRefresh>, "queryHistory"> &
    Partial<
      Pick<
        ReturnType<typeof createDesktopRefresh>,
        | "queryRuntimeSpecs"
        | "queryHistoryUsage"
        | "historyRetention"
        | "setHistoryRetention"
        | "clearHistory"
        | "alertRules"
        | "setAlertRules"
        | "alertEvents"
        | "markAlertHistoryRead"
      >
    >,
) {
  return {
    oauthIdentity: async () => oauth.identity().catch(() => null),
    oauthSubscription: async () => oauth.subscription().catch(() => null),
    alertEvents: async (): Promise<Requests["alertEvents"]["response"]> => {
      try {
        if (!refresh.alertEvents) throw new Error()
        return await refresh.alertEvents()
      } catch {
        return { errorCode: "alertsFailed" as const }
      }
    },
    markAlertHistoryRead: async (request: { accountId: string }) => {
      try {
        if (!refresh.markAlertHistoryRead) throw new Error()
        await refresh.markAlertHistoryRead(request?.accountId)
        return {}
      } catch (error) {
        return alertWriteError(error)
      }
    },
    alertRules: async (): Promise<Requests["alertRules"]["response"]> => {
      try {
        if (!refresh.alertRules) throw new Error()
        return await refresh.alertRules()
      } catch {
        return { errorCode: "alertsFailed" as const }
      }
    },
    setAlertRules: async (
      request: Requests["setAlertRules"]["params"],
    ): Promise<Requests["setAlertRules"]["response"]> => {
      try {
        if (!refresh.setAlertRules) throw new Error()
        return { rules: await refresh.setAlertRules(request?.accountId, request?.rules) }
      } catch (error) {
        return alertWriteError(error)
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
    historyRetention: async ({ accountId }: { accountId: string }) => {
      try {
        if (!refresh.historyRetention) throw new Error()
        return { days: await refresh.historyRetention(accountId) }
      } catch {
        return { errorCode: "historyFailed" as const }
      }
    },
    setHistoryRetention: async ({
      accountId,
      days,
    }: {
      accountId: string
      days: HistoryRetentionDays
    }) => {
      try {
        if (!refresh.setHistoryRetention) throw new Error()
        return { days: await refresh.setHistoryRetention(accountId, days) }
      } catch (error) {
        return {
          errorCode:
            error instanceof AccountOperationCancelled
              ? ("historyCleanupCancelled" as const)
              : ("settingsSaveFailed" as const),
        }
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
            error instanceof AccountOperationCancelled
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
