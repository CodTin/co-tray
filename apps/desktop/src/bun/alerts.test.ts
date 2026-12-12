import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { createAlerts } from "./alerts.ts";

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "co-tray-alerts-"));
  return {
    directory,
    path: join(directory, "desktop.sqlite"),
    [Symbol.dispose]() {
      chmodSync(directory, 0o755);
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

const end = {
  accountId: "lab",
  runtimeId: "runtime",
  lifecycleId: "first",
  confirmedAt: "2026-12-12T09:00:00.000Z",
};

test("reads only public alert fields and ignores redelivery even after restart", () => {
  using db = fixture();
  const alerts = createAlerts(db.path);
  const event = { ...end, token: "secret", notebook: "private" };
  alerts.runtimeEnded(event);
  const saved = alerts.requests.getAlerts();
  expect(saved).toEqual([
    {
      id: expect.any(String),
      accountId: "lab",
      runtimeId: "runtime",
      type: "runtime-ended",
      severity: "warning",
      observedAt: "2026-12-12T09:00:00.000Z",
    },
  ]);
  const restarted = createAlerts(db.path);
  expect(restarted.requests.getAlerts()).toEqual(saved);
  restarted.runtimeEnded({ ...end, confirmedAt: "2026-12-12T09:01:00.000Z" });
  expect(restarted.requests.getAlerts()).toEqual(saved);
  expect(Object.keys(restarted.requests)).toEqual(["getAlerts"]);
});

test("recovers alerts written during a SQLite write lock across restart without duplicating or storing secrets", () => {
  using db = fixture();
  const alerts = createAlerts(db.path);
  // Initialize DB file first so another connection can hold a write lock.
  expect(alerts.requests.getAlerts()).toEqual([]);

  using writer = new Database(db.path);
  writer.run("BEGIN IMMEDIATE");
  const event = { ...end, token: "secret-token", notebook: "private-notebook" };
  expect(alerts.runtimeEnded(event)).toBe("pending");
  expect(() => alerts.requests.getAlerts()).toThrow("Alert storage unavailable");

  // Ensure no sensitive fields were persisted in the directory while locked.
  const contents = readdirSync(db.directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), "latin1"))
    .join("\n");
  expect(contents).not.toMatch(/secret-token|private-notebook/);

  writer.run("ROLLBACK");
  // Simulate process exit & restart before any getAlerts() call on the original instance.
  const restarted = createAlerts(db.path);
  const saved = restarted.requests.getAlerts();
  expect(saved).toEqual([
    {
      id: expect.any(String),
      accountId: "lab",
      runtimeId: "runtime",
      type: "runtime-ended",
      severity: "warning",
      observedAt: "2026-12-12T09:00:00.000Z",
    },
  ]);

  const restartedAgain = createAlerts(db.path);
  expect(restartedAgain.requests.getAlerts()).toEqual(saved);
});

test("fails explicitly when alert storage is completely unwritable", () => {
  using db = fixture();
  mkdirSync(db.path);
  const blocked = createAlerts(db.path);
  expect(() => blocked.runtimeEnded(end)).toThrow("Alert storage unavailable");
  rmSync(db.path, { recursive: true, force: true });

  const readonlyDir = join(db.directory, "readonly");
  mkdirSync(readonlyDir);
  const readonlyPath = join(readonlyDir, "desktop.sqlite");
  chmodSync(readonlyDir, 0o555);
  try {
    expect(() => createAlerts(readonlyPath).runtimeEnded(end)).toThrow("Alert storage unavailable");
  } finally {
    chmodSync(readonlyDir, 0o755);
  }
  expect(createAlerts(readonlyPath).requests.getAlerts()).toEqual([]);

  // Even if DB is locked, unwritable spool directory must fail explicitly.
  const alerts = createAlerts(db.path);
  expect(alerts.requests.getAlerts()).toEqual([]);
  using writer = new Database(db.path);
  writer.run("BEGIN IMMEDIATE");
  chmodSync(dirname(db.path), 0o555);
  try {
    expect(() => alerts.runtimeEnded(end)).toThrow("Alert storage unavailable");
  } finally {
    chmodSync(dirname(db.path), 0o755);
    writer.run("ROLLBACK");
  }
  expect(createAlerts(db.path).requests.getAlerts()).toEqual([]);
});
