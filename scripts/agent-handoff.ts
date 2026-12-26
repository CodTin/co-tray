import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { parseArgs } from "node:util"

const usage = "Usage: pnpm agent:handoff <handoff.json> [--github]  (offline by default)"

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

function record(value: unknown) {
  check(value && typeof value === "object" && !Array.isArray(value), "Expected a JSON object")
  return value as Record<string, unknown>
}

function line(value: unknown, name: string) {
  check(
    typeof value === "string" && value.trim() && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value),
    `Invalid ${name}`,
  )
  return value.trim()
}

function list(value: unknown, name: string) {
  check(Array.isArray(value), `Expected an array for ${name}`)
  return value.map((item) => line(item, name))
}

function repoName(value: unknown) {
  const name = line(value, "repo")
  check(/^[\w-]+\/[\w-][\w.-]*$/.test(name), "Expected repo in owner/name form")
  return name
}

function issueNumber(value: unknown) {
  check(
    typeof value === "number" && Number.isSafeInteger(value) && value > 0,
    "Invalid issue number",
  )
  return value
}

function issueState(value: unknown) {
  check(value === "open" || value === "closed", "Expected issue state open or closed")
  return value
}

function get(...args: string[]) {
  const result = spawnSync("gh", ["api", "--method", "GET", "--hostname", "github.com", ...args], {
    encoding: "utf8",
    timeout: 30000,
    env: { ...process.env, GH_PROMPT_DISABLED: "1" },
  })
  check(result.status === 0, `Cannot read ${args[0]} with gh api`)
  return result.stdout.trim()
}

export function githubIssue(repo: string, number: number, request = get) {
  const path = `repos/${repoName(repo)}/issues/${issueNumber(number)}`
  const state = issueState(request(path, "--jq", 'if .pull_request then "pr" else .state end'))
  const rows = request(
    `${path}/dependencies/blocked_by`,
    "--paginate",
    "--jq",
    ".[] | [.html_url, .state] | @tsv",
  )
  const blockedBy = rows
    ? rows.split("\n").map((row) => {
        const match = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/(\d+)\t(open|closed)$/.exec(
          row,
        )
        check(match, "Invalid GitHub dependency")
        return { repo: match[1], number: Number(match[2]), state: match[3] }
      })
    : []
  return { state, blockedBy }
}

function blockers(value: unknown, repo: string) {
  if (value === undefined) return "unknown"
  check(Array.isArray(value), "Expected an array for blockedBy")
  let open = 0
  const dependencies = value.map((entry) => {
    const issue = record(entry)
    const owner = issue.repo === undefined ? repo : repoName(issue.repo)
    const state = issueState(issue.state)
    if (state === "open") open++
    return `${owner === repo ? "" : owner}#${issueNumber(issue.number)} (${state})`
  })
  return dependencies.length ? `${open} open, ${dependencies.join(", ")}` : "none"
}

function git(...args: string[]) {
  return spawnSync("git", args, {
    encoding: "utf8",
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1" },
  })
}

function revision(ref: string) {
  const result = git("rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`)
  return result.status === 0 ? result.stdout.trim() : undefined
}

function reference(sha: string, base: string, head: string, shallow: boolean) {
  check(/^[0-9a-f]{7,64}$/i.test(sha), "Expected a hexadecimal commit SHA")
  const commit = revision(sha)
  if (!commit?.startsWith(sha.toLowerCase())) return `${sha} (unknown or ambiguous locally)`
  const included = (target: string) => {
    const { status } = git("merge-base", "--is-ancestor", commit, target)
    if (status === 0) return "yes"
    return status === 1 && !shallow ? "no" : "unknown"
  }
  return `${commit} (in base: ${included(base)}, in head: ${included(head)})`
}

function handoff(input: unknown, github: boolean) {
  const data = record(input)
  const repo = repoName(data.repo)
  const baseRef = line(data.base, "base")
  const headRef = line(data.head, "head")
  const base = revision(baseRef)
  const head = revision(headRef)
  const current = revision("HEAD")
  check(base, `Cannot resolve base locally: ${baseRef}`)
  check(head, `Cannot resolve head locally: ${headRef}`)
  check(current, "Cannot resolve HEAD locally")
  const branch = git("branch", "--show-current")
  check(branch.status === 0, "Cannot read current branch")
  const common = git("merge-base", base, head)
  check(common.status === 0, "Cannot establish a local merge base")
  const shallow = git("rev-parse", "--is-shallow-repository").stdout.trim() !== "false"
  const report = [
    `Scope: ${line(data.scope, "scope")}`,
    `Spec: ${line(data.spec, "spec")}`,
    `Branch: ${branch.stdout.trim() || "(detached)"}`,
    `HEAD: ${current}`,
    `Base: ${baseRef} ${base}`,
    `Head: ${headRef} ${head}`,
    `Merge base: ${common.stdout.trim()}`,
    `Approved tests (not run): ${list(data.approvedTests, "approvedTests").join(", ") || "none"}`,
    `Issues: ${repo} (${github ? "GitHub" : "offline snapshot"})`,
  ]
  check(Array.isArray(data.issues) && data.issues.length, "Expected at least one issue")
  for (const entry of data.issues) {
    const issue = record(entry)
    const number = issueNumber(issue.number)
    const status = github ? githubIssue(repo, number) : issue
    const state = status.state === undefined ? "unknown" : issueState(status.state)
    const commits = list(issue.commits ?? [], "commits")
    const evidence = list(issue.acceptance ?? [], "acceptance")
    report.push(
      "",
      `#${number} ${state} | Native blockers: ${blockers(status.blockedBy, repo)}`,
      commits.length ? "Referenced commits:" : "Referenced commits: none supplied",
      ...commits.map((sha) => `  ${reference(sha, base, head, shallow)}`),
      `Acceptance evidence (reported): ${evidence.join(", ") || "none supplied"}`,
    )
  }
  return report.join("\n")
}

if (import.meta.main) {
  try {
    const { values, positionals } = parseArgs({
      options: { github: { type: "boolean" }, help: { type: "boolean" } },
      allowPositionals: true,
    })
    if (values.help) console.log(usage)
    else {
      const [path] = positionals
      check(path && positionals.length === 1, usage)
      console.log(handoff(JSON.parse(readFileSync(path, "utf8")), !!values.github))
    }
  } catch (error) {
    console.error("agent:handoff:", error instanceof Error ? error.message : "Cannot read handoff")
    process.exitCode = 1
  }
}
