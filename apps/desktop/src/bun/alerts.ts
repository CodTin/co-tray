import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import type { AlertEvent } from "../shared/alerts.ts";
import type { RuntimeEnded } from "./runtimes.ts";

class AlertStorageError extends Error {
  readonly locked: boolean;
  constructor(locked: boolean) {
    super("Alert storage unavailable");
    this.locked = locked;
  }
}

function isLockError(error: unknown) {
  if (!error || typeof error !== "object") {
    return false;
  }
  const code = "code" in error ? error.code : undefined;
  return code === "SQLITE_BUSY" || code === "SQLITE_LOCKED";
}

function minimalEvent(event: RuntimeEnded): RuntimeEnded {
  return {
    accountId: event.accountId,
    runtimeId: event.runtimeId,
    lifecycleId: event.lifecycleId,
    confirmedAt: event.confirmedAt,
  };
}

function isMinimalEvent(value: unknown): value is RuntimeEnded {
  return (
    !!value &&
    typeof value === "object" &&
    "accountId" in value &&
    typeof value.accountId === "string" &&
    value.accountId.length > 0 &&
    "runtimeId" in value &&
    typeof value.runtimeId === "string" &&
    value.runtimeId.length > 0 &&
    "lifecycleId" in value &&
    typeof value.lifecycleId === "string" &&
    value.lifecycleId.length > 0 &&
    "confirmedAt" in value &&
    typeof value.confirmedAt === "string" &&
    value.confirmedAt.length > 0
  );
}

function insertAlert(db: Database, event: RuntimeEnded) {
  db.run(
    `INSERT INTO alert_events (id, accountId, runtimeId, lifecycleId, type, severity, observedAt)
     VALUES (?, ?, ?, ?, 'runtime-ended', 'warning', ?)
     ON CONFLICT(accountId, runtimeId, lifecycleId, type) DO NOTHING`,
    [crypto.randomUUID(), event.accountId, event.runtimeId, event.lifecycleId, event.confirmedAt],
  );
}

export function createAlerts(path: string) {
  const spoolDir = `${path}.pending-alerts`;

  function readSpool() {
    if (!existsSync(spoolDir)) {
      return [];
    }
    const items: Array<{ file: string; event: RuntimeEnded }> = [];
    for (const name of readdirSync(spoolDir)) {
      if (!name.endsWith(".json")) {
        continue;
      }
      const file = join(spoolDir, name);
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      if (!isMinimalEvent(parsed)) {
        throw new Error("Invalid spooled alert");
      }
      items.push({ file, event: minimalEvent(parsed) });
    }
    return items;
  }

  function clearSpool(files: Array<string>) {
    for (const file of files) {
      rmSync(file, { force: true });
    }
    if (existsSync(spoolDir) && readdirSync(spoolDir).length === 0) {
      rmSync(spoolDir, { recursive: true, force: true });
    }
  }

  function writeSpool(event: RuntimeEnded) {
    const record = minimalEvent(event);
    const hash = createHash("sha256")
      .update(`${record.accountId}\0${record.runtimeId}\0${record.lifecycleId}`)
      .digest("hex");
    mkdirSync(spoolDir, { recursive: true });
    const target = join(spoolDir, `${hash}.json`);
    const temp = join(spoolDir, `${hash}.${crypto.randomUUID()}.tmp`);
    try {
      writeFileSync(temp, JSON.stringify(record));
      renameSync(temp, target);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
  }

  function withDatabase<T>(run: (db: Database) => T): T {
    try {
      mkdirSync(dirname(path), { recursive: true });
      using db = new Database(path, { create: true });
      db.run(`CREATE TABLE IF NOT EXISTS alert_events (
        id TEXT PRIMARY KEY, accountId TEXT NOT NULL, runtimeId TEXT NOT NULL,
        lifecycleId TEXT NOT NULL, type TEXT NOT NULL, severity TEXT NOT NULL,
        observedAt TEXT NOT NULL, UNIQUE(accountId, runtimeId, lifecycleId, type)
      )`);
      const spooled = readSpool();
      if (spooled.length) {
        db.transaction(() => {
          for (const { event } of spooled) {
            insertAlert(db, event);
          }
        })();
        clearSpool(spooled.map(({ file }) => file));
      }
      return run(db);
    } catch (error) {
      throw new AlertStorageError(isLockError(error));
    }
  }

  function runtimeEnded(event: RuntimeEnded) {
    const minimal = minimalEvent(event);
    try {
      withDatabase((db) => {
        db.transaction(() => insertAlert(db, minimal))();
      });
      return undefined;
    } catch (error) {
      if (!(error instanceof AlertStorageError && error.locked)) {
        throw new Error("Alert storage unavailable", { cause: error });
      }
      try {
        writeSpool(minimal);
        return "pending" as const;
      } catch {
        throw new Error("Alert storage unavailable");
      }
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

  if (existsSync(spoolDir)) {
    try {
      withDatabase(() => {});
    } catch {
      // Locked or unavailable on startup; pending records stay in spool until next read/write.
    }
  }

  return { runtimeEnded, requests: { getAlerts } };
}
