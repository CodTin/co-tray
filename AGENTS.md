<!-- CODEGRAPH_START -->
## CodeGraph

In repositories indexed by CodeGraph (a `.codegraph/` directory exists at the repo root), reach for it BEFORE grep/find or reading files when you need to understand or locate code:

- **MCP tool** (when available): `codegraph_explore` answers most code questions in one call — the relevant symbols' verbatim source plus the call paths between them, including dynamic-dispatch hops grep can't follow. Name a file or symbol in the query to read its current line-numbered source. If it's listed but deferred, load it by name via tool search.
- **Shell** (always works): `codegraph explore "<symbol names or question>"` prints the same output.

If there is no `.codegraph/` directory, skip CodeGraph entirely — indexing is the user's decision.
<!-- CODEGRAPH_END -->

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
