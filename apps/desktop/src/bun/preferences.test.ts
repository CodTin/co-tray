import { Database } from "bun:sqlite";
import { expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { preferenceRequests } from "./preferences.ts";

it("rejects unsupported display choices at the desktop RPC boundary", () => {
  const requests = preferenceRequests(":memory:");
  // @ts-expect-error A webview can send malformed requests regardless of its TypeScript types.
  expect(() => requests.setPreference({ key: "language", value: "dark" })).toThrow();
});

it("restores global display choices across restarts and removal of a Colab account", () => {
  const directory = mkdtempSync(join(tmpdir(), "co-tray-"));
  try {
    const path = join(directory, "desktop.sqlite");
    const first = preferenceRequests(path);
    expect(first.getPreferences()).toEqual({ language: "system", appearance: "system" });
    first.setPreference({ key: "language", value: "zh-CN" });
    first.setPreference({ key: "appearance", value: "dark" });

    // Account management is a separate feature. Simulate its data lifecycle in the same file.
    {
      using accounts = new Database(path);
      accounts.run("CREATE TABLE accounts (id TEXT PRIMARY KEY)");
      accounts.run("INSERT INTO accounts VALUES ('a'), ('b')");
      accounts.run("DELETE FROM accounts WHERE id = 'a'");
    }
    const restarted = preferenceRequests(path);
    expect(restarted.getPreferences()).toEqual({ language: "zh-CN", appearance: "dark" });
    restarted.setPreference({ key: "language", value: "system" });
    expect(preferenceRequests(path).getPreferences()).toEqual({
      language: "system",
      appearance: "dark",
    });
  } finally {
    rmSync(directory, { recursive: true });
  }
});
