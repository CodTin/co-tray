# Commit preflight

PR branches must pass the commit-range preflight: run `pnpm check:pr` and see [CI](../../.github/workflows/ci.yml) and the [preflight script](../../scripts/check-commits.ts) for the enforced workflow.

Merger commits must use Conventional Commit messages, or the PR must be squashed before merge.
