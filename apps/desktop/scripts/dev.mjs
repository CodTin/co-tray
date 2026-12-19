import { spawn } from "node:child_process"
import { once } from "node:events"
import { existsSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { createServer } from "vite-plus"

const envFile = fileURLToPath(new URL("../../../.env.local", import.meta.url))
if (existsSync(envFile)) process.loadEnvFile(envFile)
for (const name of ["CO_TRAY_GOOGLE_CLIENT_ID", "CO_TRAY_GOOGLE_CLIENT_SECRET"]) {
  if (!process.env[name]?.trim())
    console.warn(`Missing ${name} in .env.local; Google sign-in is unavailable.`)
}

const watch = process.argv.includes("--watch")
const server = watch ? undefined : await createServer()
try {
  if (server) {
    await server.listen()
    server.printUrls()
  }
  const child = spawn("electrobun", watch ? ["dev", "--watch"] : ["dev"], {
    stdio: "inherit",
    shell: process.platform === "win32",
    env: { ...process.env, CO_TRAY_HMR: watch ? "0" : "1" },
  })
  const [code] = await once(child, "exit")
  process.exitCode = code ?? 1
} finally {
  await server?.close()
}
