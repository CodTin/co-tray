export const errorMessages = {
  refreshFailed: ["Unable to refresh. Try again.", "无法刷新，请重试。"],
  refreshCancelled: ["Refresh cancelled.", "刷新已取消。"],
  signInFailed: ["Unable to sign in. Try again.", "无法登录，请重试。"],
  signInRequired: ["Sign in required. Please sign in again.", "需要登录，请重新登录。"],
  signedOut: ["Signed out.", "已退出登录。"],
  permissionDenied: [
    "Sign in again and select the Colab and email permissions on Google.",
    "请重新登录并在 Google 中选择 Colab 和电子邮件权限。",
  ],
  oauthNetwork: [
    "Unable to contact the OAuth server. Check your connection and retry.",
    "无法连接 OAuth 服务器，请检查网络后重试。",
  ],
  keychainAccess: [
    "Unable to access Keychain. Check Keychain access and retry.",
    "无法访问钥匙串，请检查访问权限后重试。",
  ],
  keychainSave: [
    "Unable to save credentials in Keychain. Check Keychain access and retry.",
    "无法将凭据保存到钥匙串，请检查访问权限后重试。",
  ],
  identityFailed: ["Unable to verify Google identity.", "无法验证 Google 身份。"],
  identityNetwork: [
    "Unable to contact Google to verify identity. Check your connection and retry.",
    "无法连接 Google 验证身份，请检查网络后重试。",
  ],
  balanceNetwork: [
    "Unable to contact Colab for balance. Check your network.",
    "无法从 Colab 获取余额，请检查网络。",
  ],
  balanceInvalid: [
    "Unable to read balance: invalid server response.",
    "无法读取余额：服务器响应无效。",
  ],
  balanceTimeout: ["Balance request timed out.", "余额请求超时。"],
  balanceFailed: ["Unable to read balance.", "无法读取余额。"],
  balanceUnavailable: ["Balance unavailable.", "余额不可用。"],
  rateUnavailable: ["CU rate unavailable.", "CU 费率不可用。"],
  assignmentsUnavailable: ["Assignment count unavailable.", "活跃分配数不可用。"],
  historyFailed: ["Unable to load history.", "无法加载历史记录。"],
  historyUsageFailed: ["Unable to read database usage.", "无法读取数据库占用。"],
  historyCleanupFailed: ["Unable to clear history.", "无法清理历史记录。"],
  historyCleanupCancelled: ["History cleanup was cancelled.", "历史清理已取消。"],
  alertsFailed: ["Unable to load or save alert rules.", "无法加载或保存提醒规则。"],
  alertHistoryFailed: ["Unable to load or update alert history.", "无法加载或更新提醒历史。"],
  alertsCancelled: [
    "Unable to verify the current account. Reopen Alerts and try again.",
    "无法核实当前账号，请重新打开提醒页面后重试。",
  ],
  runtimeSpecsNetwork: [
    "Unable to contact Colab for runtime specs. Check your network.",
    "无法从 Colab 获取运行规格，请检查网络。",
  ],
  runtimeSpecsInvalid: [
    "Unable to read runtime specs: invalid server response.",
    "无法读取运行规格：服务器响应无效。",
  ],
  runtimeSpecsTimeout: ["Runtime specs request timed out.", "运行规格请求超时。"],
  runtimeSpecsFailed: ["Unable to load runtime specs.", "无法加载运行规格。"],
  runtimeSpecsUnavailable: ["Runtime specs are unavailable.", "运行规格不可用。"],
  notConfigured: ["Google sign-in is not configured.", "尚未配置 Google 登录。"],
  signInInProgress: ["Sign in is already in progress.", "正在登录。"],
  signOutInProgress: ["Sign out is in progress.", "正在退出登录。"],
  signOutFailed: ["Unable to sign out. Try again.", "无法退出登录，请重试。"],
  signInCancelled: ["Sign in cancelled.", "登录已取消。"],
  cancelSignInFailed: ["Unable to cancel sign-in. Try again.", "无法取消登录，请重试。"],
  launchAtLoginFailed: ["Unable to update launch at login.", "无法更新登录时启动设置。"],
  launchAtLoginUnsupported: [
    "Launch at login is only supported on macOS.",
    "登录时启动仅支持 macOS。",
  ],
  settingsSaveFailed: ["Unable to save settings. Try again.", "无法保存设置，请重试。"],
  notificationRequestFailed: [
    "Couldn’t request permission. Turn notifications off and on to try again.",
    "无法请求通知权限。请关闭系统通知后重新开启。",
  ],
  credentialsUpdate: [
    "Unable to update credentials. Check Keychain and storage access, then retry.",
    "无法更新凭据，请检查钥匙串和存储权限后重试。",
  ],
  credentialsSave: [
    "Unable to save credentials in Keychain. Check Keychain access and retry.",
    "无法将凭据保存到钥匙串，请检查访问权限后重试。",
  ],
  tokenExchange: [
    "Unable to exchange OAuth token. Check your OAuth client configuration and retry.",
    "无法交换 OAuth 令牌，请检查客户端配置后重试。",
  ],
  browserTimeout: [
    "Browser authorization timed out. Sign in and complete it again.",
    "浏览器授权超时，请重新登录并完成授权。",
  ],
  browserIncomplete: [
    "Browser authorization was not completed. Sign in and try again.",
    "浏览器授权未完成，请重新登录。",
  ],
  browserStart: [
    "Unable to start browser sign-in. Check your system and retry.",
    "无法启动浏览器登录，请检查系统后重试。",
  ],
} as const
export type ErrorCode = keyof typeof errorMessages | "balanceHttp" | "runtimeSpecsHttp"
export type ErrorInfo = { error?: string; errorCode?: ErrorCode; httpStatus?: number }
export function errorText(code: ErrorCode, zh = false, status?: number): string {
  if (code === "balanceHttp")
    return zh
      ? `余额请求失败（Colab API HTTP ${status}）。`
      : `Balance request failed (Colab API HTTP ${status}).`
  if (code === "runtimeSpecsHttp")
    return zh
      ? `运行规格请求失败（Colab API HTTP ${status}）。`
      : `Runtime specs request failed (Colab API HTTP ${status}).`
  return errorMessages[code][zh ? 1 : 0]
}
export function authState(value?: ErrorInfo & { authState?: "required" | "signedOut" }) {
  if (!value) return undefined
  if (value.authState) return value.authState
  const code = value.errorCode ?? (value.error ? legacyErrorCode(value.error) : undefined)
  if (code === "signedOut") return "signedOut"
  if (code === "signInRequired" || code === "permissionDenied") return "required"
  return undefined
}

export function legacyErrorCode(message: string): ErrorCode | undefined {
  if (message === "Sign in required.") return "signInRequired"
  if (
    message ===
    "Google authorization succeeded, but token exchange failed. Check your OAuth client configuration and retry."
  )
    return "tokenExchange"
  return (Object.keys(errorMessages) as (keyof typeof errorMessages)[]).find(
    (key) => errorMessages[key][0] === message,
  )
}

export type CauseCode =
  | "signInRequired"
  | "identityUnauthorized"
  | "identityNetwork"
  | "permissionDenied"
  | "oauthNetwork"
  | "keychainAccess"
  | "keychainSave"
  | "tokenExchange"
  | "browserTimeout"
  | "browserIncomplete"
  | "browserStart"
  | "colabNetwork"
  | "colabInvalid"
  | "colabHttp"
export class CodedError extends Error {
  constructor(
    readonly code: CauseCode,
    message: string,
    readonly status?: number,
  ) {
    super(message)
  }
}
const legacyCauses: Record<string, CauseCode> = {
  "Sign in required": "signInRequired",
  "Colab permission not granted": "permissionDenied",
  "Unable to contact the OAuth server": "oauthNetwork",
  "Unable to access Keychain": "keychainAccess",
  "Unable to save token in Keychain": "keychainSave",
  "OAuth token request failed": "tokenExchange",
  "Invalid OAuth token response": "tokenExchange",
  "OAuth response missing refresh token": "tokenExchange",
  "OAuth login timed out": "browserTimeout",
  "OAuth authorization failed": "browserIncomplete",
  "Unable to open browser": "browserStart",
  "Unable to start OAuth callback": "browserStart",
  "Colab network error": "colabNetwork",
  "Invalid Colab response": "colabInvalid",
}
export function causeCode(error: unknown): CauseCode | undefined {
  return error instanceof CodedError
    ? error.code
    : error instanceof Error
      ? legacyCauses[error.message]
      : undefined
}

export function credentialErrorCode(error: unknown): ErrorCode | undefined {
  const code = causeCode(error)
  switch (code) {
    case "signInRequired":
    case "permissionDenied":
    case "oauthNetwork":
    case "identityNetwork":
    case "keychainAccess":
    case "keychainSave":
    case "tokenExchange":
    case "browserTimeout":
    case "browserIncomplete":
    case "browserStart":
      return code
    default:
      return undefined
  }
}
