import { spawnSync } from "node:child_process"
import { existsSync, rmSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

import { verifyReleaseNotificationWorker } from "./verify-notification-worker.ts"

const envFile = fileURLToPath(new URL("../.env.local", import.meta.url))
if (existsSync(envFile)) process.loadEnvFile(envFile)
const names = ["CO_TRAY_GOOGLE_CLIENT_ID", "CO_TRAY_GOOGLE_CLIENT_SECRET"]
const missing = names.filter((name) => !process.env[name]?.trim())
if (missing.length) {
  for (const name of missing)
    console.error(`Missing ${name}; release build requires OAuth configuration.`)
  process.exit(1)
}
const entry = fileURLToPath(new URL("../src/bun/.release-entry.ts", import.meta.url))
const credentials = {
  clientId: (process.env.CO_TRAY_GOOGLE_CLIENT_ID ?? "").trim(),
  clientSecret: (process.env.CO_TRAY_GOOGLE_CLIENT_SECRET ?? "").trim(),
}
writeFileSync(
  entry,
  `globalThis.coTrayBundledOAuth = ${JSON.stringify(credentials)}\nawait import("./index")\n`,
  { flag: "wx", mode: 0o600 },
)
try {
  for (const args of [["sync"], ["build", "--env=stable"]]) {
    const result = spawnSync("electrobun", args, {
      stdio: "inherit",
      shell: process.platform === "win32",
      env: { ...process.env, CO_TRAY_BUILD_ENTRY: "src/bun/.release-entry.ts" },
    })
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1
      break
    }
  }
} finally {
  rmSync(entry, { force: true })
}
if (!process.exitCode && process.platform === "darwin") verifyReleaseNotificationWorker()
