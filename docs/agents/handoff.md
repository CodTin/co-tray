# Hand off a multi-stage spec

Record the agreed delivery boundary and evidence in a local JSON file outside the checkout. Use the actual PR base and delivery head, even if the current branch differs. For example, this fictional snapshot hands off an entry point while its destination is still pending.

```json
{
  "scope": "Entry-point contract only. Destination content remains in #38.",
  "spec": "#36",
  "repo": "example/project",
  "base": "origin/main",
  "head": "HEAD",
  "approvedTests": [],
  "issues": [
    {
      "number": 37,
      "state": "closed",
      "blockedBy": [],
      "commits": ["0123abc"],
      "acceptance": ["Contract review recorded in #37"]
    },
    {
      "number": 38,
      "state": "open",
      "blockedBy": [{ "number": 37, "state": "closed" }]
    }
  ]
}
```

Replace the example values with the agreed scope, repository, refs, issues and evidence. Run from the repository root.

```sh
pnpm agent:handoff /path/to/handoff.json
```

The default reads local Git objects and the snapshot. It prints a report to stdout without fetching, writing files, running tests or changing issues. Refresh issue states and [native dependencies](issue-tracker.md) in the report only by opting in to GitHub reads.

```sh
pnpm agent:handoff /path/to/handoff.json --github
```

This mode uses `gh api` GET requests to GitHub.com for each listed issue and its paginated blockers. It replaces snapshot states and dependencies in memory. A failed request stops the report. Commit references, scope, test approvals and acceptance records always come from the input.

## Read the report

- Compare the checkout branch and `HEAD` with the resolved base, delivery head and merge base. An unresolved ref or missing common ancestor stops the report. Local remote-tracking refs reflect the last fetch.
- For each issue, omit `state` or `blockedBy` when unknown. An empty `blockedBy` means no recorded dependencies. Use `open` or `closed` for known states. Include a blocker’s `repo` when it belongs to another repository. Only open dependencies count as active.
- Supply optional `commits` as full or unambiguous abbreviated SHAs of at least seven digits. Each `yes` means Git verified that commit as an ancestor of the corresponding revision, including the revision itself. A commit in the head may still be absent from the base. After squash or rebase, supply the resulting SHA. Missing objects and inconclusive shallow history remain unknown.
- Use optional `acceptance` entries for concrete review links or test results with the revision checked. The report keeps this evidence separate from commit ancestry and issue closure. Commit messages never determine completion.
- List only explicitly approved test scopes in `approvedTests`. Use `[]` if none were approved. The report records these strings as text. Follow the [spec workflow](spec-workflow.md) for subsequent delivery decisions.
