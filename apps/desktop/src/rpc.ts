export type Session = {
  name: string
  endpoint: string
  hardware: string
  createdAt?: string
  estimated?: boolean
}

export type BalanceStatus = {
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

type SessionResult = { sessions: Session[]; updatedAt?: number; error?: string } | { error: string }

export type DesktopRPC = {
  bun: {
    requests: {
      oauthClientId: { params: undefined; response: string }
      oauthConfigured: { params: undefined; response: boolean }
      oauthIdentity: { params: undefined; response: { id: string; email: string } | null }
      history: { params: undefined; response: { balances: unknown[]; sessions: unknown[] } }
      oauthSignedIn: { params: undefined; response: boolean }
      signIn: { params: undefined; response: { error?: string } }
      switchAccount: { params: undefined; response: { error?: string } }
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
      openDashboard: { params: undefined; response: void }
      smokeDashboard: { params: undefined; response: void }
      quitApp: { params: undefined; response: void }
    }
    messages: { ready: string }
  }
  webview: {
    requests: {}
    messages: {
      refreshed: {
        balance?: BalanceStatus
        sessions?: SessionResult
      }
    }
  }
}
