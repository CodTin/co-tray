import type { ErrorCode } from "./errors"

export type Session = {
  name: string
  endpoint: string
  hardware: string
  createdAt?: string
  estimated?: boolean
}

export type AccountIdentity = {
  id: string
  email: string
  picture?: string
}

export type SubscriptionTier =
  | "SUBSCRIPTION_TIER_FREE"
  | "SUBSCRIPTION_TIER_PRO"
  | "SUBSCRIPTION_TIER_PRO_PLUS"

export type BalanceStatus = {
  errorCode?: ErrorCode
  balanceErrorCode?: ErrorCode
  rateErrorCode?: ErrorCode
  assignmentsErrorCode?: ErrorCode
  httpStatus?: number
  authState?: "required" | "signedOut"
  balance?: number
  updatedAt?: string
  error?: string
  balanceError?: string
  rate?: number
  rateUpdatedAt?: string
  rateError?: string
  assignmentsCount?: number
  assignmentsUpdatedAt?: string
  assignmentsError?: string
}

export type SessionResult =
  | { sessions: Session[]; updatedAt?: number; error?: string; errorCode?: ErrorCode }
  | { error: string; errorCode?: ErrorCode }

export type HistoryBalance = { collected_at: string; balance: number }

export type HistorySample = {
  collected_at: string
  balance: number | null
  rate: number | null
  balance_valid: number
  rate_valid: number
  balance_error: string | null
  rate_error: string | null
}

export type HistoryResponse = {
  balances: HistoryBalance[]
  samples: HistorySample[]
  sessions: unknown[]
}

export type DesktopRPC = {
  bun: {
    requests: {
      oauthClientId: { params: undefined; response: string }
      oauthConfigured: { params: undefined; response: boolean }
      oauthIdentity: { params: undefined; response: AccountIdentity | null }
      oauthSubscription: { params: undefined; response: SubscriptionTier | null }
      history: {
        params: { start?: string; end?: string } | undefined
        response: HistoryResponse
      }
      oauthSignedIn: { params: undefined; response: boolean }
      signIn: { params: undefined; response: { error?: string; errorCode?: ErrorCode } }
      switchAccount: { params: undefined; response: { error?: string; errorCode?: ErrorCode } }
      cancelSignIn: { params: undefined; response: void }
      signOut: { params: undefined; response: void }
      platform: { params: undefined; response: string }
      refreshPanel: {
        params: { manual: boolean }
        response: {
          balance: BalanceStatus
          sessions: SessionResult
        }
      }
      smoke: { params: undefined; response: boolean }
      sidebarCollapsed: { params: undefined; response: boolean }
      setSidebarCollapsed: { params: { collapsed: boolean }; response: void }
      closeDashboard: { params: undefined; response: void }
      openDashboard: { params: undefined; response: void }
      smokeDashboard: { params: undefined; response: void }
      quitApp: { params: undefined; response: void }
    }
    messages: { ready: string }
  }
  webview: {
    requests: {}
    messages: {
      accountReset: undefined
      refreshed: {
        refreshing?: boolean
        balance?: BalanceStatus
        sessions?: SessionResult
      }
    }
  }
}
