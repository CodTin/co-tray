import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url))
const script = fileURLToPath(new URL("../../../scripts/check-commits.ts", import.meta.url))

function run(args, environment = {}) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: repoRoot,
    env: { ...process.env, ...environment },
    encoding: "utf8",
    shell: process.platform === "win32",
  })
}

void test("commit preflight accepts explicit refs", () => {
  const result = run(["5e954b6^", "5e954b6"])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /commit-range preflight passed/)
})

void test("commit preflight accepts BASE and HEAD_SHA", () => {
  const result = run([], { BASE: "5e954b6^", HEAD_SHA: "5e954b6" })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /commit-range preflight passed/)
})

void test("commit preflight reports an invalid range", () => {
  const result = run(["missing-base-ref", "5e954b6"])
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /could not find a merge base/)
})
