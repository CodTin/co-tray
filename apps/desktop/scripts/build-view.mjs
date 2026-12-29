import { execFileSync } from "node:child_process"
import { mkdirSync } from "node:fs"

execFileSync("vp", ["build"], { stdio: "inherit", shell: process.platform === "win32" })
if (process.platform === "darwin") {
  mkdirSync(".cache", { recursive: true })
  for (const [module, framework] of Object.entries({
    notifications: "UserNotifications",
    keychain: "Security",
    proxy: "CFNetwork",
  })) {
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
        framework,
        `src/native/${module}.m`,
        "-o",
        `.cache/${module}.dylib`,
      ],
      { stdio: "inherit" },
    )
  }
}
