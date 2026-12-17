import { execFileSync } from "node:child_process"
import { readFileSync, lstatSync } from "node:fs"

import { inspectSource } from "./source-rules.ts"

const staged = process.argv.includes("--staged")
const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 })
const files = staged
  ? git("diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z")
  : git("ls-files", "-co", "--exclude-standard", "-z")
for (const file of files.split("\0")) {
  if (!/(?:\.[cm]?[jt]sx?|\.css|\.html|(?:^|\/)package\.json)$/.test(file)) continue
  if (!staged && !lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue
  const source = staged ? git("show", ":" + file) : readFileSync(file, "utf8")
  for (const issue of inspectSource(file, source)) {
    console.error(issue)
    process.exitCode = 1
  }
}
