import type { HistoryResponse, RuntimeSpecsResult } from "../rpc"
import type { createDesktopRefresh } from "./desktop-refresh"
import type { HistoryRange } from "./history"
import type { createOAuthService } from "./oauth-service"

export function accountRequests(
  oauth: Pick<ReturnType<typeof createOAuthService>, "identity" | "subscription">,
  refresh: Pick<ReturnType<typeof createDesktopRefresh>, "queryHistory"> &
    Partial<Pick<ReturnType<typeof createDesktopRefresh>, "queryRuntimeSpecs">>,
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
