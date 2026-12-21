import type { HistoryResponse, RuntimeSpecsResult } from "../rpc"
import type { HistoryCleanupScope } from "../rpc"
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
        "queryRuntimeSpecs" | "queryHistoryUsage" | "clearHistory"
      >
    >,
) {
  return {
    oauthIdentity: async () => oauth.identity().catch(() => null),
    oauthSubscription: async () => oauth.subscription().catch(() => null),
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
