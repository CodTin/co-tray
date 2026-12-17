import { spawn } from "node:child_process"
import { once } from "node:events"

import { createServer } from "vite-plus"

const server = await createServer()
try {
  await server.listen()
  server.printUrls()
  const child = spawn("electrobun", ["dev"], {
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, CO_TRAY_HMR: "1" },
  })
  const [code] = await once(child, "exit")
  process.exitCode = code ?? 1
} finally {
  await server.close()
}
