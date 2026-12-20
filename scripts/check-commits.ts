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
const result = spawnSync(
  commitlint,
  ["exec", "commitlint", "--from", mergeBase.stdout.trim(), "--to", head],
  {
    shell: process.platform === "win32",
    stdio: "inherit",
  },
)

if (result.error) fail(`could not run commitlint: ${result.error.message}`)
if (result.status !== 0) {
  console.error(`check:pr: commit-range preflight failed for ${mergeBase.stdout.trim()}..${head}`)
  process.exit(result.status ?? 1)
}

console.log(`check:pr: commit-range preflight passed for ${mergeBase.stdout.trim()}..${head}`)
