# Read-only workspace search

For an indexed checkout, use CodeGraph first to explore code. Use zvec-grep for semantic questions and cross-file relationships. Pass the absolute checkout root. Read freshness and background refresh in the result. Verify stale details against the working tree. Use managed ripgrep when available or `rg` for exact matches.

If the checkout lacks a matching index, use exact search. Do not point a worktree at a sibling's index. Creating, rebuilding or dropping a persistent index requires explicit authorization and a separate management command.

## Configure the project server

Use Node 24 and zvec-grep 0.3.1. Install a reviewed copy of the [stdio adapter](../../scripts/agent-search.ts) outside the checkout so changing branches cannot replace the running tool.

```sh
mkdir -p "$HOME/.local/share/co-tray"
install -m 600 scripts/agent-search.ts "$HOME/.local/share/co-tray/agent-search.ts"
cmp scripts/agent-search.ts "$HOME/.local/share/co-tray/agent-search.ts"
```

In T3 Code, configure the project's `zvec_grep` MCP server with the Node executable and the absolute path of the installed file as its sole argument. Include the directories containing Node and `zg` in the server's PATH. Use one registration in the session. After updating the adapter, repeat the copy and restart the server. Other clients need their own registration.

The adapter exposes only search, callers and callees. It checks the index directory, schema file, enabled manifest and recorded root before forwarding a query. It disables search refresh and declines server requests to install an index. An absent or incompatible layout returns `index_missing`. This guard applies to requests through this server. It cannot restrict a shell, another MCP server or concurrent changes to the filesystem.

Run `pnpm exec vp test run tests/unit/agent-search.test.ts` to exercise missing and mismatched indexes without installing zvec-grep.
