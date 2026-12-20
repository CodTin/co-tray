# Spec implementation workflow

Use this guide when a GitHub spec spans more than one page or depends on a later spec.

## Split cross-spec work

Create two tickets when a feature has both an entry point and a destination page:

- **Contract ticket:** stable navigation intent, target page, filters, fallback, and account reset behavior.
- **Content ticket:** destination page data, charts, history, and detailed interactions.

Keep the contract ticket in the earlier spec. Add the content ticket as a dependency when its page is owned by a later spec. This lets the earlier spec ship a safe entry point without pretending its destination exists.

## Branch and pull request

Treat `main` as protected. Start one integration branch from current `origin/main`, merge ticket branches into it, and create a draft PR after the first merge. Run `pnpm check`, `pnpm test`, `pnpm test:coverage`, and `pnpm test:desktop` before marking the PR ready.

After pushing, read CI results before merging. Merge through the PR. Fast-forward local `main` from `origin/main` after merge, then verify both revisions match.

## Desktop smoke tests

Use semantic bounds for window tests. Require the product minimum size, and cap at the requested default size. Do not require the default size when the CI display cannot provide it.

## Error boundaries

Pass stable error codes through RPC. Render localized text from codes. Keep legacy message parsing only as a compatibility boundary; do not add new UI branches that compare English error text.
