import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createAlerts } from "./alerts.ts";

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), "co-tray-alerts-"));
  return {
    path: join(directory, "desktop.sqlite"),
    [Symbol.dispose]() {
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
