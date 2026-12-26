# Spec implementation workflow

Use this guide when a GitHub spec spans more than one page or depends on a later spec.

## Split cross-spec work

Create two tickets when a feature has both an entry point and a destination page:

- **Contract ticket:** stable navigation intent, target page, filters, fallback, and account reset behavior.
- **Content ticket:** destination page data, charts, history, and detailed interactions.

Keep the contract ticket in the earlier spec. Add the content ticket as a dependency when its page is owned by a later spec. This lets the earlier spec ship a safe entry point without pretending its destination exists.

## Hand off work

Run the [handoff report](handoff.md) before delegating or resuming work. Include the delivery scope, exact refs, native blockers, integrated SHAs, issue states and evidence for each acceptance criterion. A closed issue or a referenced commit alone cannot establish completion.

Pass along the approved test boundaries and fixtures. For example, a spec may already cover temporary SQLite databases, desktop RPC and rendered controls. Reuse those approvals. Ask only when a new boundary needs a decision.

## Branch and pull request

Keep remote `main` protected. Use the requested delivery mode. For local work, keep commits local. For a PR, start from current `origin/main` or the agreed dependency branch. Use one integration branch per spec and give each merge a conventional title, for example `git merge --no-ff -m "chore: merge ticket 42" ticket-42`.

Run [commit preflight](commit-preflight.md) against the actual target and source before pushing. A local `main` may already include the stack. For an authorized draft PR, open it after the first merge. Run focused tests while iterating. Before marking a desktop PR ready, run `pnpm verify:desktop` on a graphical desktop. It runs checks, Node tests, coverage with at most two Vitest workers, Bun integration tests and desktop smoke in sequence. It already covers `pnpm test`. Avoid concurrent builds. For web changes also run `pnpm test:e2e`.

Use automated checks for formatting, types, lint and commit titles. Reviewers should trace account changes before and during writes, permission boundaries, and refresh consistency across windows. Include evidence for both affected and unaffected accounts.

Check CI before an authorized merge. Merge through the PR. Fast-forward local `main` from `origin/main` after merge and verify both revisions match.

## Desktop smoke tests

Use semantic bounds for window tests. Require the product minimum size, and cap at the requested default size. Do not require the default size when the CI display cannot provide it.

## Error boundaries

Pass stable error codes through RPC. Render localized text from codes. Keep legacy message parsing only as a compatibility boundary; do not add new UI branches that compare English error text.
