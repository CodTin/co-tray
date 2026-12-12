# Issue tracker: GitHub

Issues and specs live in GitHub Issues for `CodTin/co-tray`.
Use the `gh` CLI for issue operations.

## Conventions

- Create: `gh issue create --title "..." --body "..."`.
  Use a heredoc for multiline bodies.
- Read: `gh issue view <number> --json number,title,body,labels,comments`.
- List: `gh issue list --state open` with appropriate filters.
- Comment: `gh issue comment <number> --body "..."`.
- Label: `gh issue edit <number> --add-label "..."` or `--remove-label "..."`.
- Close: post an explanation before closing the issue.

Before creating the first issue in a session, verify the target with
`gh repo view --json nameWithOwner`. Confirm any mismatch with the user.

## Relationships

Use native GitHub sub-issues and blocking dependencies.
Fall back to `Part of #<parent>` and `Blocked by: #<n>` when unavailable.

An issue is startable when every blocker is closed.

## Pull requests as a triage surface

**PRs as a request surface: no.**

## Skill operations

- Publish to the issue tracker: create a GitHub issue.
- Fetch the relevant ticket: read the GitHub issue and its comments.

## Wayfinding

Use a `wayfinder:map` issue with child tickets labelled
`wayfinder:research`, `wayfinder:prototype`, `wayfinder:grilling`,
or `wayfinder:task`.

Select the first open, unassigned, unblocked child in map order.
Claim it by assigning yourself. Resolve it by commenting, closing,
and recording the decision with a link in the map.
