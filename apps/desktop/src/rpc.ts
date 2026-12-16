export type DesktopRPC = {
  bun: {
    requests: {
      platform: { params: undefined; response: string }
      smoke: { params: undefined; response: boolean }
      openDashboard: { params: undefined; response: void }
      smokeDashboard: { params: undefined; response: void }
      quitApp: { params: undefined; response: void }
    }
    messages: { ready: string }
  }
  webview: { requests: {}; messages: {} }
}

export const requests = { platform: () => process.platform }
