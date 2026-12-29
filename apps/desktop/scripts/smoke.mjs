import { strict as assert } from "node:assert"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { verifyNotificationWorker } from "./verify-notification-worker.ts"

if (process.platform === "darwin") {
  const contents = join("build", `dev-macos-${process.arch}`, "CoTray-dev.app", "Contents")
  verifyNotificationWorker(contents)
  const icon = execFileSync(
    "/usr/bin/plutil",
    ["-extract", "CFBundleIconFile", "raw", "-o", "-", join(contents, "Info.plist")],
    { encoding: "utf8" },
  ).trim()
  const resources = join(contents, "Resources")
  const appIcon = readFileSync(join(resources, icon.endsWith(".icns") ? icon : `${icon}.icns`))
  assert.equal(appIcon.toString("ascii", 0, 4), "icns")
  assert.deepEqual(
    readFileSync(join(resources, "app/views/main/tray.png")),
    readFileSync("public/tray.png"),
  )
}

const dir = mkdtempSync(join(tmpdir(), "co-tray-smoke-"))
writeFileSync(join(dir, "colab"), '#!/bin/sh\nprintf "Current balance: 0 compute units\\n"\n', {
  mode: 0o755,
})
let output
try {
  output = execFileSync("electrobun", ["run"], {
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      CO_TRAY_SMOKE: "1",
      CO_TRAY_HMR: "0",
      CO_TRAY_SMOKE_DIR: dir,
    },
    shell: process.platform === "win32",
    timeout: 100000,
    encoding: "utf8",
  })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
for (const marker of [
  "CO_TRAY_STARTED",
  "CO_TRAY_PANEL_OPEN",
  "CO_TRAY_PANEL_CLOSED",
  "CO_TRAY_DASHBOARD_OPEN",
  "CO_TRAY_DASHBOARD_REUSED",
  "CO_TRAY_DASHBOARD_CLOSED",
  "CO_TRAY_SCHEDULED_REFRESH_WHILE_CLOSED",
  "CO_TRAY_NOTIFICATION_WHILE_CLOSED",
  "CO_TRAY_DASHBOARD_FRAME_RESTORED",
  "CO_TRAY_DASHBOARD_REOPENED",
  "CO_TRAY_QUIT",
]) {
  assert.ok(output.includes(marker), output)
}
assert.ok(output.includes("CO_TRAY_READY=" + process.platform), output)
if (process.platform === "darwin") {
  assert.match(
    output,
    /CO_TRAY_NOTIFICATION_PERMISSION=(notDetermined|authorized|denied|provisional)\b/,
  )
}
console.log("Desktop RPC OK:", process.platform)
