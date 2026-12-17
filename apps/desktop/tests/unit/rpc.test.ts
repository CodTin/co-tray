import { defineElectrobunRPC } from "electrobun/rpc"
import { expect, test, vi } from "vite-plus/test"

import type { DesktopRPC } from "../../src/rpc"

test("WebView 读取主进程平台并回传就绪消息", async () => {
  const ready = vi.fn()
  const main = defineElectrobunRPC<DesktopRPC, "bun">("bun", {
    handlers: { requests: { platform: () => process.platform }, messages: { ready } },
  })
  const view = defineElectrobunRPC<DesktopRPC, "webview">("webview", { handlers: {} })
  let receiveMain: (packet: unknown) => void
  let receiveView: (packet: unknown) => void
  main.setTransport({
    registerHandler: (handler) => {
      receiveMain = handler
    },
    send: (packet) => receiveView(packet),
  })
  view.setTransport({
    registerHandler: (handler) => {
      receiveView = handler
    },
    send: (packet) => receiveMain(packet),
  })
  const platform = await view.request.platform()
  expect(platform).toBe(process.platform)
  await view.send.ready(platform)
  expect(ready).toHaveBeenCalledWith(platform)
})
