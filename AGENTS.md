## Workspace tools

When `.codegraph/` exists, use `codegraph_explore` or `codegraph explore` before other code lookup. Otherwise skip CodeGraph. Follow [read-only search](docs/agents/search.md) for indexed queries and unindexed worktrees. See [workflow skills](docs/agents/skills.md) for pinned versions.

## Agent skills

### Domain pointers

- Resources, session, history, and refresh work must read `docs/implementation.md`.
- Dashboard, UI, and localization work must read `docs/dashboard.md`.

### Issue tracker

Issues are tracked in GitHub Issues. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the default triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

This repository uses a single-context layout. See `docs/agents/domain.md`.

### UI design

Before building or changing UI, read DESIGN.md.

### Spec workflow

When implementing a multi-page spec or a cross-spec dependency, read `docs/agents/spec-workflow.md` before creating tickets or branches. It defines contract/content splits, protected-main PR flow, desktop smoke bounds, and stable RPC error handling.
