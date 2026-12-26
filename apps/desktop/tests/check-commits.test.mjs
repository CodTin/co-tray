import { strict as assert } from "node:assert"
import { execFileSync, spawnSync } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { devNull, tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url))

function preflightRepo(t) {
  const dir = mkdtempSync(join(tmpdir(), "co-tray-preflight-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))

  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_DIR: join(dir, ".git"),
    GIT_WORK_TREE: dir,
  }
  function git(...args) {
    return execFileSync("git", args, { cwd: dir, env, input: "", encoding: "utf8" }).trim()
  }
  git("init", "--quiet")
  const tree = git("mktree")
  function commit(subject, ...parents) {
    return git(
      "-c",
      "user.name=Commit Preflight Test",
      "-c",
      "user.email=test@example.com",
      "commit-tree",
      tree,
      ...parents.flatMap((parent) => ["-p", parent]),
      "-m",
      subject,
    )
  }
  const root = commit("chore: initialize project")
  const base = commit("chore: prepare integration branch", root)
  const head = commit("feat: add alerts", root)

  function run(args, environment = {}) {
    return spawnSync(process.platform === "win32" ? "pnpm.cmd" : "pnpm", ["check:pr", ...args], {
      cwd: repoRoot,
      env: { ...env, ...environment },
      encoding: "utf8",
      shell: process.platform === "win32",
    })
  }
  return { root, base, head, commit, run }
}

void test("commit preflight checks explicit refs from their merge base", (t) => {
  const { root, base, head, run } = preflightRepo(t)
  const result = run([base, head])
  assert.equal(result.status, 0, result.stderr)
  assert.ok(result.stdout.includes(`commit-range preflight passed for ${root}..${head}`))
})

void test("commit preflight accepts BASE and HEAD_SHA", (t) => {
  const { base, head, run } = preflightRepo(t)
  const result = run([], { BASE: base, HEAD_SHA: head })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /commit-range preflight passed/)
})

void test("commit preflight reports an invalid range", (t) => {
  const { head, run } = preflightRepo(t)
  const result = run(["missing-base-ref", head])
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /could not find a merge base/)
})

void test("commit preflight rejects malformed ordinary commits", (t) => {
  const { base, commit, run } = preflightRepo(t)
  const result = run([base, commit("add alerts", base)])
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /commit-range preflight failed/)
})

void test("commit preflight preserves commitlint's version ignore for ordinary commits", (t) => {
  const { base, commit, run } = preflightRepo(t)
  const result = run([base, commit("v1.2.3", base)])
  assert.equal(result.status, 0, result.stderr)
})

void test("commit preflight rejects a Git-generated merge subject ignored by commitlint", (t) => {
  const { base, head, commit, run } = preflightRepo(t)
  const subject = `Merge commit '${head}' into spec-38-alerts`
  const merge = commit(subject, base, head)
  const result = run([base, merge])
  assert.notEqual(result.status, 0, result.stdout)
  assert.ok(result.stderr.includes(`merge commit preflight failed for ${merge}: ${subject}`))
})

void test("commit preflight accepts a conventional merge subject", (t) => {
  const { base, head, commit, run } = preflightRepo(t)
  const merge = commit("chore: merge ticket 42", base, head)
  const result = run([base, merge])
  assert.equal(result.status, 0, result.stderr)
})
