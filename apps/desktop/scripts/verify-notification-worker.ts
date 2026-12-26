import { execFileSync } from "node:child_process"
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { zstdDecompressSync } from "node:zlib"

export function verifyNotificationWorker(contents: string) {
  const identifier = execFileSync(
    "/usr/bin/plutil",
    ["-extract", "CFBundleIdentifier", "raw", "-o", "-", join(contents, "Info.plist")],
    { encoding: "utf8" },
  ).trim()
  execFileSync("/usr/bin/codesign", [
    "--verify",
    "--strict",
    "--test-requirement",
    `=identifier "${identifier}" and entitlement["com.apple.security.cs.allow-jit"] exists`,
    join(contents, "MacOS/bun"),
  ])
}

export function verifyReleaseNotificationWorker() {
  const contents = "CoTray.app/Contents"
  const resources = join("build", `stable-macos-${process.arch}`, contents, "Resources")
  const archives = readdirSync(resources).filter((name) => name.endsWith(".tar.zst"))
  const [archive] = archives
  if (!archive || archives.length !== 1) throw new Error("Expected one macOS release payload")
  const dir = mkdtempSync(join(tmpdir(), "co-tray-release-"))
  try {
    execFileSync("/usr/bin/tar", ["-xf", "-", `${contents}/Info.plist`, `${contents}/MacOS/bun`], {
      cwd: dir,
      input: zstdDecompressSync(readFileSync(join(resources, archive))),
    })
    verifyNotificationWorker(join(dir, contents))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
