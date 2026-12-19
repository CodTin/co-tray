const chinese: Record<string, string> = {
  Overview: "总览",
  Usage: "用量",
  Sessions: "会话",
  Resources: "资源",
  Alerts: "提醒",
  Settings: "设置",
  Sidebar: "侧边栏",
  Dashboard: "仪表盘",
  Account: "账号",
  "Expand sidebar": "展开侧边栏",
  "Collapse sidebar": "折叠侧边栏",
  "Not yet updated": "尚未更新",
  "Date range": "日期范围",
  "Last 24 hours": "过去 24 小时",
  "Last 7 days": "过去 7 天",
  "Last 30 days": "过去 30 天",
  "All history": "全部历史",
  Custom: "自定义",
  "Start date": "开始日期",
  "End date": "结束日期",
  "Start date must be before end date.": "开始日期必须早于结束日期。",
  "Sign in again": "重新登录",
  "Refreshing…": "正在刷新…",
  Refresh: "刷新",
  "Loading history…": "正在加载历史记录…",
  "No history for this date range yet.": "此日期范围暂无历史记录。",
  "Unable to load history.": "无法加载历史记录。",
  Retry: "重试",
  "Coming soon.": "即将推出。",
  "Sign in to view account metrics.": "登录后查看账号指标。",
  "Loading dashboard": "正在加载仪表盘",
  Balance: "余额",
  "CU rate": "CU 费率",
  Active: "活跃分配",
  Unavailable: "不可用",
  Stale: "已过期",
  Language: "语言",
  System: "系统语言",
  "Last updated": "上次更新",
  Updated: "更新于",
  "Unable to refresh. Try again.": "无法刷新，请重试。",
  "Unable to sign in. Try again.": "无法登录，请重试。",
  "Sign in required. Please sign in again.": "需要登录，请重新登录。",
  "Signed out.": "已退出登录。",
  "Balance unavailable.": "余额不可用。",
  "CU rate unavailable.": "CU 费率不可用。",
  "Assignment count unavailable.": "活跃分配数不可用。",
  "Unable to verify Google identity.": "无法验证 Google 身份。",
  "Sign in again and select the Colab and email permissions on Google.":
    "请重新登录并在 Google 中选择 Colab 和电子邮件权限。",
  "Unable to contact the OAuth server. Check your connection and retry.":
    "无法连接 OAuth 服务器，请检查网络后重试。",
  "Unable to access Keychain. Check Keychain access and retry.":
    "无法访问钥匙串，请检查访问权限后重试。",
  "Unable to contact Colab for balance. Check your network.": "无法从 Colab 获取余额，请检查网络。",
  "Unable to read balance: invalid server response.": "无法读取余额：服务器响应无效。",
  "Balance request timed out.": "余额请求超时。",
  "Unable to read balance.": "无法读取余额。",
  "Google sign-in is not configured.": "尚未配置 Google 登录。",
  "Sign in is already in progress.": "正在登录。",
  "Sign out is in progress.": "正在退出登录。",
  "Sign in cancelled.": "登录已取消。",
  "Unable to update credentials. Check Keychain and storage access, then retry.":
    "无法更新凭据，请检查钥匙串和存储权限后重试。",
  "Unable to save credentials in Keychain. Check Keychain access and retry.":
    "无法将凭据保存到钥匙串，请检查访问权限后重试。",
  "Browser authorization timed out. Sign in and complete it again.":
    "浏览器授权超时，请重新登录并完成授权。",
  "Browser authorization was not completed. Sign in and try again.":
    "浏览器授权未完成，请重新登录。",
  "Unable to start browser sign-in. Check your system and retry.":
    "无法启动浏览器登录，请检查系统后重试。",
}
export type Language = "system" | "zh-CN" | "en"

export function translateDashboard(text: string, zh: boolean) {
  if (!zh) return text
  const httpError = /^Balance request failed \(Colab API HTTP (\d{3})\)\.$/.exec(text)
  return httpError ? `余额请求失败（Colab API HTTP ${httpError[1]}）。` : (chinese[text] ?? text)
}
