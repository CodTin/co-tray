import { execFileSync, spawnSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

import { expect, onTestFinished, test, vi } from "vite-plus/test"

import { githubIssue } from "../../scripts/agent-handoff"

const script = fileURLToPath(new URL("../../scripts/agent-handoff.ts", import.meta.url))

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "co-tray-handoff-"))
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }))
  const env = {
    HOME: cwd,
    PATH: process.env.PATH,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  }
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd, env, input: "", encoding: "utf8" }).trim()
  git("init", "-b", "review")
  const tree = git("mktree")
  const start = git("commit-tree", tree, "-m", "start")
  const base = git("commit-tree", tree, "-p", start, "-m", "base")
  const delivery = git("commit-tree", tree, "-p", start, "-m", "Closes #36")
  const current = git("commit-tree", tree, "-p", start, "-m", "review")
  git("update-ref", "refs/heads/main", base)
  git("update-ref", "refs/heads/delivery", delivery)
  git("update-ref", "HEAD", current)

  function run(overrides: Record<string, unknown> = {}) {
    const snapshot = {
      scope: "contract only",
      spec: "#36–38",
      repo: "example/project",
      base: "main",
      head: "delivery",
      approvedTests: [],
      issues: [{ number: 36 }],
      ...overrides,
    }
    writeFileSync(join(cwd, "handoff.json"), JSON.stringify(snapshot))
    return spawnSync(process.execPath, [script, "handoff.json"], { cwd, env, encoding: "utf8" })
  }
  return { run, git, start, base, delivery, current }
}

test("reports the actual base, delivery head and checkout separately from issue evidence", () => {
  const { run, git, start, base, delivery, current } = fixture()
  const refs = git("show-ref")
  const result = run({
    approvedTests: ["focused contract tests"],
    issues: [
      {
        number: 36,
        state: "open",
        blockedBy: [
          { number: 37, state: "closed" },
          { number: 38, state: "open" },
        ],
        commits: [start, base, delivery.slice(0, 12), current],
      },
      { number: 37, state: "closed", blockedBy: [], acceptance: ["contract verified"] },
    ],
  })
  expect(result.status, result.stderr).toBe(0)
  expect(result.stdout).toContain("Scope: contract only\nSpec: #36–38")
  expect(result.stdout).toContain(`Branch: review\nHEAD: ${current}`)
  expect(result.stdout).toContain(
    `Base: main ${base}\nHead: delivery ${delivery}\nMerge base: ${start}`,
  )
  expect(result.stdout).toContain("Approved tests (not run): focused contract tests")
  expect(result.stdout).toContain("Issues: example/project (offline snapshot)")
  expect(result.stdout).toContain("#36 open | Native blockers: 1 open, #37 (closed), #38 (open)")
  expect(result.stdout).toContain(`${start} (in base: yes, in head: yes)`)
  expect(result.stdout).toContain(`${base} (in base: yes, in head: no)`)
  expect(result.stdout).toContain(`${delivery} (in base: no, in head: yes)`)
  expect(result.stdout).toContain(`${current} (in base: no, in head: no)`)
  expect(result.stdout).toContain("Acceptance evidence (reported): none supplied")
  expect(result.stdout).toContain("#37 closed | Native blockers: none")
  expect(result.stdout).toContain("Acceptance evidence (reported): contract verified")
  expect(git("show-ref")).toBe(refs)
})

test("unknown evidence stays unknown and unresolved delivery refs stop the report", () => {
  const { run } = fixture()
  const missing = "f".repeat(40)
  const result = run({ issues: [{ number: 36, commits: [missing] }] })
  expect(result.status, result.stderr).toBe(0)
  expect(result.stdout).toContain("#36 unknown | Native blockers: unknown")
  expect(result.stdout).toContain(`${missing} (unknown or ambiguous locally)`)
  expect(result.stdout).toContain("Approved tests (not run): none")
  for (const ref of ["base", "head"]) {
    const failure = run({ [ref]: "--help" })
    expect(failure.status).toBe(1)
    expect(failure.stderr).toContain(`Cannot resolve ${ref} locally`)
    expect(failure.stdout).toBe("")
  }
  expect(run({ issues: [{ number: 36, commits: ["delivery"] }] }).status).toBe(1)
})

test("requests native dependencies across pages and keeps cross-repository issue identities", () => {
  const request = vi
    .fn()
    .mockReturnValueOnce("open")
    .mockReturnValueOnce(
      "https://github.com/other/repo/issues/37\tclosed\nhttps://github.com/example/project/issues/38\topen",
    )
  expect(githubIssue("example/project", 36, request)).toEqual({
    state: "open",
    blockedBy: [
      { number: 37, repo: "other/repo", state: "closed" },
      { number: 38, repo: "example/project", state: "open" },
    ],
  })
  expect(request.mock.calls[0]?.[0]).toBe("repos/example/project/issues/36")
  expect(request.mock.calls[1]?.slice(0, 2)).toEqual([
    "repos/example/project/issues/36/dependencies/blocked_by",
    "--paginate",
  ])
  expect(() => githubIssue("../repos", 36, request)).toThrow()
  expect(() => githubIssue("example/project", -1, request)).toThrow()
  expect(request).toHaveBeenCalledTimes(2)
})
