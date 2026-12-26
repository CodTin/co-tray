# Commit preflight

Before pushing, run `pnpm check:pr <base> <head>` with the PR's actual target and source refs. Fetch both refs first. For example, PR #93 targets `spec-38-alerts` from `spec-37-data`. To check the pushed commits, run

```sh
git fetch origin
pnpm check:pr origin/spec-38-alerts origin/spec-37-data
```

Use `HEAD` as the second argument to include local commits on the PR branch. [CI](../../.github/workflows/ci.yml) passes the PR's exact SHAs through `BASE` and `HEAD_SHA`. The [preflight script](../../scripts/check-commits.ts) checks commits from the merge base to the head.

Give each merge a Conventional Commit title, for example `git merge --no-ff -m "chore: merge ticket 42" ticket-42`. The preflight checks merge titles with commitlint's default ignores disabled, so Git's generated `Merge commit '<sha>' into spec-…` fails. Ordinary commits keep the repository's usual commitlint rules.
