import type { DeviceSettings, DeviceSettingsPatch, HistoryRetentionDays } from "./device-settings"
import type { ErrorCode } from "./errors"
import type { RefreshInterval } from "./refresh-interval"
import type { HardwareEndpoint } from "./session-hardware"

export type Session = {
  name: string
  endpoint: string
  hardware: string
  runtimeId?: string
  runtimeSpec?: RuntimeSpec
  runtimeVersion?: string
  runtimeMapping?: "verified" | "unverified"
  createdAt?: string
  estimated?: boolean
  status?: SessionStatus
  endedAt?: string
  firstObservedAt?: string
  lastObservedAt?: string
}

export type RuntimeSpec = {
  variant: string
  accelerator: string
  shape: string
}

export type ResourceSpec = RuntimeSpec & {
  eligible?: boolean
  eligibilityConflict?: boolean
}

export type RuntimeSpecsResult = {
  listed: boolean
  specs: ResourceSpec[]
  error?: string
  errorCode?: ErrorCode
  httpStatus?: number
}

export type SessionStatus = "Active" | "Last seen" | "Ended"

export type SessionHistory = {
  endpoint: string
  name: string
  hardware: string
  created_at: string | null
  created_at_source: string | null
  first_observed_at: string
  last_observed_at: string
  active: number
  ended_at: string | null
  status: SessionStatus
  runtime_id?: string | null
  runtime_spec?: RuntimeSpec | null
  runtime_version?: string | null
}

export type HardwareDistribution = {
  scope: { start?: string; end?: string }
  totalEndpoints: number
  byType: Record<string, number>
  byModel: Record<string, number>
  endpoints?: HardwareEndpoint[]
}

export type AccountIdentity = {
  id: string
  email: string
  picture?: string
}

export type NotificationSettings = {
  enabled: boolean
  errorCode?: "notificationRequestFailed" | "settingsSaveFailed"
  permission:
    | "notDetermined"
    | "denied"
    | "authorized"
    | "provisional"
    | "unavailable"
    | "unsupported"
}

export type LaunchAtLoginState = {
  enabled: boolean
  supported: boolean
  error?: string
  errorCode?: ErrorCode
}

export type SubscriptionTier =
  | "SUBSCRIPTION_TIER_FREE"
  | "SUBSCRIPTION_TIER_PRO"
  | "SUBSCRIPTION_TIER_PRO_PLUS"

export const COLLECTION_FAILURE_THRESHOLD = 3

export type AlertKind =
  | "lowBalance"
  | "zeroBalance"
  | "highRate"
  | "authorizationInvalid"
  | "collectionFailure"

export type BalanceStatus = {
  alerts?: Pick<AlertEvent, "type" | "threshold">[]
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

export type AlertRules = {
  thresholds: { value: number; enabled: boolean }[]
  zeroEnabled: boolean
  authEnabled?: boolean
  rateEnabled?: boolean
  rateLimit?: number | null
  failureEnabled?: boolean
}
export type AlertEvent = {
  id: number
  type: AlertKind
  value: number | null
  threshold: number | null
  occurredAt: string
  read: boolean
}

export type SessionResult =
  | {
      sessions: Session[] | Record<string, never>
      updatedAt?: number
      complete?: boolean
      error?: string
      errorCode?: ErrorCode
    }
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
  sessions: SessionHistory[]
  hardwareDistribution?: HardwareDistribution
  errorCode?: ErrorCode
}

export type HistoryCleanupScope = "balanceRate" | "sessions" | "alerts" | "all"

export type HistoryUsageResponse = { bytes: number } | { errorCode: ErrorCode }

export type HistoryRetentionResponse = { days: HistoryRetentionDays } | { errorCode: ErrorCode }

export type HistoryCleanupResponse =
  | { ok: true; removed: number }
  | { ok: false; errorCode: ErrorCode }

export function refreshCancelled({
  balance,
  sessions,
}: DesktopRPC["webview"]["messages"]["refreshed"]) {
  return balance?.errorCode === "refreshCancelled" || sessions?.errorCode === "refreshCancelled"
}

export function normalizeSessions(value: unknown): Session[] | null {
  if (Array.isArray(value)) return value as Session[]
  if (value !== null && typeof value === "object" && Object.keys(value).length === 0) return []
  return null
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
      historyUsage: { params: undefined; response: HistoryUsageResponse }
      historyRetention: { params: { accountId: string }; response: HistoryRetentionResponse }
      setHistoryRetention: {
        params: { accountId: string; days: HistoryRetentionDays }
        response: HistoryRetentionResponse
      }
      clearHistory: {
        params: { accountId: string; scope: HistoryCleanupScope }
        response: HistoryCleanupResponse
      }
      runtimeSpecs: { params: undefined; response: RuntimeSpecsResult }
      alertEvents: {
        params: undefined
        response:
          | { accountId: string; events: AlertEvent[] }
          | { errorCode: ErrorCode; events?: never }
      }
      markAlertHistoryRead: { params: { accountId: string }; response: { errorCode?: ErrorCode } }
      alertRules: {
        params: undefined
        response: { accountId: string; rules: AlertRules } | { errorCode: ErrorCode; rules?: never }
      }
      setAlertRules: {
        params: { accountId: string; rules: AlertRules }
        response: { rules: AlertRules } | { errorCode: ErrorCode; rules?: never }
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
      minimizeDashboard: { params: undefined; response: void }
      dashboardMaximized: { params: undefined; response: boolean }
      toggleDashboardMaximize: { params: undefined; response: void }
      openDashboard: { params: undefined; response: void }
      smokeDashboard: { params: undefined; response: void }
      quitApp: { params: undefined; response: void }
      appInfo: { params: undefined; response: { version: string; projectUrl: string } }
      launchAtLogin: { params: undefined; response: LaunchAtLoginState }
      notificationSettings: { params: undefined; response: NotificationSettings }
      setNotificationsEnabled: { params: { enabled: boolean }; response: NotificationSettings }
      setLaunchAtLogin: {
        params: { enabled: boolean }
        response: LaunchAtLoginState
      }
      refreshInterval: { params: undefined; response: RefreshInterval }
      setRefreshInterval: {
        params: { milliseconds: RefreshInterval }
        response: RefreshInterval
      }
      deviceSettings: { params: undefined; response: DeviceSettings }
      setDeviceSettings: {
        params: DeviceSettingsPatch
        response: DeviceSettings | { errorCode: "settingsSaveFailed" }
      }
    }
    messages: { ready: string; panelHeight: number }
  }
  webview: {
    requests: {}
    messages: {
      accountReset: { preservePage?: boolean }
      refreshed: {
        refreshing?: boolean
        balance?: BalanceStatus
        sessions?: SessionResult
      }
      deviceSettings: DeviceSettings
    }
  }
}
