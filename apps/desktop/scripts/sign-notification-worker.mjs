import { execFileSync } from "node:child_process"
import { readdirSync } from "node:fs"
import { join } from "node:path"

const { ELECTROBUN_BUILD_DIR: dir, ELECTROBUN_APP_IDENTIFIER: identifier } = process.env
if (!dir || !identifier) throw new Error("Missing Electrobun build directory or app identifier")
const apps = readdirSync(dir, { withFileTypes: true }).filter(
  (file) => file.isDirectory() && file.name.endsWith(".app"),
)
const [app] = apps
if (!app || apps.length !== 1) throw new Error("Expected one macOS app in the build directory")

const worker = join(dir, app.name, "Contents/MacOS/bun")
const codesign = "/usr/bin/codesign"
execFileSync(codesign, [
  "--verify",
  "--strict",
  "-R",
  '=identifier "bun" and anchor apple generic',
  worker,
])
execFileSync(codesign, [
  "--force",
  "--sign",
  "-",
  "--timestamp=none",
  "--preserve-metadata=entitlements,flags,runtime",
  "--identifier",
  identifier,
  worker,
])
execFileSync(codesign, ["--verify", "--strict", "-R", `=identifier "${identifier}"`, worker])
