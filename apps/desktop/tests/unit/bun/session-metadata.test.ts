import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { expect, test } from "vite-plus/test"

import { enrichSessions } from "../../../src/bun/session-metadata"

test("matches names and ready events by endpoint without replacing trusted creation time", () => {
  const home = mkdtempSync(join(tmpdir(), "cotray-metadata-"))
  try {
    const root = join(home, ".config", "colab-cli")
    mkdirSync(join(root, "history"), { recursive: true })
    writeFileSync(
      join(root, "sessions.json"),
      JSON.stringify({ alpha: { endpoint: "one", token: "secret" }, beta: { endpoint: "two" } }),
    )
    writeFileSync(
      join(root, "history", "events.jsonl"),
      [
        JSON.stringify({
          event_type: "session_created",
          endpoint: "one",
          timestamp: "2026-01-01T01:00:00Z",
          output: "secret",
        }),
        JSON.stringify({
          event_type: "session_created",
          endpoint: "two",
          timestamp: "2026-01-01T02:00:00Z",
        }),
      ].join("\n"),
    )
    expect(
      enrichSessions(
        [
          { name: "?", endpoint: "one", hardware: "GPU" },
          { name: "?", endpoint: "two", hardware: "CPU", createdAt: "2025-01-01T00:00:00Z" },
        ],
        true,
        home,
      ),
    ).toEqual([
      {
        name: "alpha",
        endpoint: "one",
        hardware: "GPU",
        createdAt: "2026-01-01T01:00:00Z",
        estimated: true,
      },
      { name: "beta", endpoint: "two", hardware: "CPU", createdAt: "2025-01-01T00:00:00Z" },
    ])
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
