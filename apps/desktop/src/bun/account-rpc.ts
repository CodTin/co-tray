import type { createDesktopRefresh } from "./desktop-refresh"
import type { HistoryRange } from "./history"
import type { createOAuthService } from "./oauth-service"

export function accountRequests(
  oauth: Pick<ReturnType<typeof createOAuthService>, "identity">,
  refresh: Pick<ReturnType<typeof createDesktopRefresh>, "queryHistory">,
) {
  return {
    oauthIdentity: async () => oauth.identity().catch(() => null),
    history: (range?: HistoryRange) => refresh.queryHistory(range),
  }
}
