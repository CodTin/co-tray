export type DesktopRPC = {
  bun: {
    requests: { platform: { params: undefined; response: string } }
    messages: { ready: string }
  }
  webview: { requests: {}; messages: {} }
}

export const requests = { platform: () => process.platform }
