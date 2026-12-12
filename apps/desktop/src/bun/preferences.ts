import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import { defaults, preferenceChoices } from "../shared/preferences.ts";
import type { PreferenceChange, Preferences } from "../shared/preferences.ts";

function isPreference({ key, value }: { key: unknown; value: unknown }) {
  return preferenceChoices.some((choice) => choice.key === key && choice.value === value);
}

export function preferenceRequests(path: string) {
  function withDatabase<T>(run: (db: Database) => T): T {
    mkdirSync(dirname(path), { recursive: true });
    using db = new Database(path, { create: true });
    db.run(
      "CREATE TABLE IF NOT EXISTS display_preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
    );
    return run(db);
  }

  return {
    getPreferences(): Preferences {
      return withDatabase((db) => {
        const preferences = { ...defaults };
        const rows = db.query<PreferenceChange, []>("SELECT key, value FROM display_preferences");
        for (const row of rows.all()) {
          if (!isPreference(row)) {
            continue;
          }
          if (row.key === "language") {
            preferences.language = row.value;
          } else {
            preferences.appearance = row.value;
          }
        }
        return preferences;
      });
    },
    setPreference(change: PreferenceChange) {
      if (!isPreference(change)) {
        throw new Error("Invalid display preference");
      }
      withDatabase((db) => {
        db.run("INSERT OR REPLACE INTO display_preferences (key, value) VALUES (?, ?)", [
          change.key,
          change.value,
        ]);
      });
    },
  };
}
