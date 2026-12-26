import { strict as assert } from "node:assert"
import { execFileSync, spawnSync } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

void test(
  "signing two fresh copies of Bun preserves the development worker's Keychain identity",
  { skip: process.platform !== "darwin" },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), "co-tray-signing-"))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const bun = execFileSync("bun", ["--no-env-file", "--print", "process.execPath"], {
      cwd: dir,
      encoding: "utf8",
    }).trim()
    const codesign = "/usr/bin/codesign"
    const vendor = '=identifier "bun" and anchor apple generic'
    if (spawnSync(codesign, ["--verify", "--strict", "-R", vendor, bun]).status !== 0)
      return t.skip("Requires a vendor-signed Bun fixture")

    function sign(build) {
      const root = join(dir, build)
      const macOS = join(root, "CoTray-dev.app", "Contents", "MacOS")
      mkdirSync(macOS, { recursive: true })
      const worker = join(macOS, "bun")
      copyFileSync(bun, worker)
      execFileSync(
        process.execPath,
        [join(import.meta.dirname, "../scripts/sign-notification-worker.mjs")],
        {
          env: { ELECTROBUN_BUILD_DIR: root, ELECTROBUN_APP_IDENTIFIER: "dev.cotray.app" },
          stdio: "pipe",
        },
      )
      const requirement = execFileSync(codesign, ["-d", "-r-", worker], {
        encoding: "utf8",
        stdio: "pipe",
      }).trim()
      assert.ok(requirement)
      return requirement
    }
    assert.equal(sign("first"), sign("second"))
  },
)
