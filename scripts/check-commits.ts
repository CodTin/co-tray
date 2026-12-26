import { spawnSync } from "node:child_process"

const [baseArgument, headArgument, ...extraArguments] = process.argv.slice(2)
const base = baseArgument ?? process.env.BASE
const head = headArgument ?? process.env.HEAD_SHA

function fail(message: string): never {
  console.error(`check:pr: ${message}`)
  process.exit(1)
}

if (extraArguments.length || !base || !head) {
  fail("usage: pnpm check:pr [base head] (or set BASE and HEAD_SHA)")
}

const mergeBase = spawnSync("git", ["merge-base", base, head], {
  encoding: "utf8",
})

if (mergeBase.error || mergeBase.status !== 0 || !mergeBase.stdout.trim()) {
  const detail =
    mergeBase.stderr?.trim() ||
    mergeBase.error?.message ||
    `git exited with status ${mergeBase.status}`
  fail(`could not find a merge base for ${base} and ${head}: ${detail}`)
}

const commitlint = process.platform === "win32" ? "pnpm.cmd" : "pnpm"
const rangeStart = mergeBase.stdout.trim()
const result = spawnSync(commitlint, ["exec", "commitlint", "--from", rangeStart, "--to", head], {
  shell: process.platform === "win32",
  stdio: "inherit",
})

if (result.error) fail(`could not run commitlint: ${result.error.message}`)
if (result.status !== 0) {
  console.error(`check:pr: commit-range preflight failed for ${mergeBase.stdout.trim()}..${head}`)
  process.exit(result.status ?? 1)
}

const merges = spawnSync(
  "git",
  ["log", "--merges", "--format=%H%x00%s", `${rangeStart}..${head}`],
  { encoding: "utf8" },
)

if (merges.error || merges.status !== 0) {
  const detail =
    merges.stderr?.trim() || merges.error?.message || `git exited with status ${merges.status}`
  fail(`could not enumerate merge commits: ${detail}`)
}

const mergeLines = merges.stdout.trimEnd().split(/\r?\n/)
if (merges.stdout.trim()) {
  for (const line of mergeLines) {
    const separator = line.indexOf("\0")
    if (separator < 0) continue
    const hash = line.slice(0, separator)
    const subject = line.slice(separator + 1)
    const mergeResult = spawnSync(
      commitlint,
      ["exec", "commitlint", "--config", "commitlint.merge.config.mjs"],
      {
        encoding: "utf8",
        input: `${subject}\n`,
        shell: process.platform === "win32",
      },
    )

    if (mergeResult.error)
      fail(`could not run commitlint for merge ${hash}: ${mergeResult.error.message}`)
    if (mergeResult.stdout) process.stdout.write(mergeResult.stdout)
    if (mergeResult.stderr) process.stderr.write(mergeResult.stderr)
    if (mergeResult.status !== 0) {
      console.error(`check:pr: merge commit preflight failed for ${hash}: ${subject}`)
      process.exit(mergeResult.status ?? 1)
    }
  }
}

console.log(`check:pr: commit-range preflight passed for ${rangeStart}..${head}`)
