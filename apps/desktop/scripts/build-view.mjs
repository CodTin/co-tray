import { execFileSync } from "node:child_process"
import { mkdirSync } from "node:fs"

execFileSync("vp", ["build"], { stdio: "inherit", shell: process.platform === "win32" })
if (process.platform === "darwin") {
  mkdirSync(".cache", { recursive: true })
  execFileSync(
    "xcrun",
    [
      "clang",
      "-dynamiclib",
      "-fobjc-arc",
      "-mmacosx-version-min=11.0",
      "-framework",
      "Foundation",
      "-framework",
      "UserNotifications",
      "src/native/notifications.m",
      "-o",
      ".cache/notifications.dylib",
    ],
    { stdio: "inherit" },
  )
}
