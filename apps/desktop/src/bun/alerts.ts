import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import type { AlertEvent } from "../shared/alerts.ts";
import type { RuntimeEnded } from "./runtimes.ts";

export function createAlerts(path: string) {
  // The tracker emits each fact once. Keep failed writes until a later delivery or read commits them.
  const pending: Array<RuntimeEnded> = [];

  function withDatabase<T>(run: (db: Database) => T): T {
    try {
      mkdirSync(dirname(path), { recursive: true });
      using db = new Database(path, { create: true });
      db.run(`CREATE TABLE IF NOT EXISTS alert_events (
        id TEXT PRIMARY KEY, accountId TEXT NOT NULL, runtimeId TEXT NOT NULL,
        lifecycleId TEXT NOT NULL, type TEXT NOT NULL, severity TEXT NOT NULL,
        observedAt TEXT NOT NULL, UNIQUE(accountId, runtimeId, lifecycleId, type)
      )`);
      if (pending.length) {
        db.transaction(() => {
          for (const { accountId, runtimeId, lifecycleId, confirmedAt } of pending) {
            db.run(
              `INSERT INTO alert_events (id, accountId, runtimeId, lifecycleId, type, severity, observedAt)
               VALUES (?, ?, ?, ?, 'runtime-ended', 'warning', ?)
               ON CONFLICT(accountId, runtimeId, lifecycleId, type) DO NOTHING`,
              [crypto.randomUUID(), accountId, runtimeId, lifecycleId, confirmedAt],
            );
          }
        })();
        pending.length = 0;
      }
      return run(db);
    } catch {
      throw new Error("Alert storage unavailable");
    }
  }

  function runtimeEnded(event: RuntimeEnded) {
    pending.push(event);
    try {
      withDatabase(() => {});
    } catch {
      return "pending" as const;
    }
  }

  function getAlerts() {
    return withDatabase((db) =>
      db
        .query<AlertEvent, []>(
          `SELECT id, accountId, runtimeId, type, severity, observedAt
         FROM alert_events ORDER BY observedAt DESC, rowid DESC`,
        )
        .all(),
    );
  }

  return { runtimeEnded, requests: { getAlerts } };
}
