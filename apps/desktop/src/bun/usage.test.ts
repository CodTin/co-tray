import { afterEach, expect, it, spyOn } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { BalanceReading } from "../shared/usage.ts";
import { createUsage } from "./usage.ts";

const start = Date.UTC(2026, 0, 1);
const accountId = "local-A";
let directory: string;

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

function fixture(timeoutMs?: number) {
  directory = mkdtempSync(join(tmpdir(), "co-tray-usage-"));
  const path = join(directory, "desktop.sqlite");
  const info = { installed: true, version: "fixture", nonInteractive: true };
  const evidence = {
    authorized: true,
    session: Symbol(),
    subject: "external-A",
    balance: "9007199254740993.05",
  };
  const reader = {
    version: info.version,
    session: evidence.session,
    read: (_signal: AbortSignal, collection: symbol) =>
      Promise.resolve({
        exitCode: 0,
        nonInteractive: true,
        evidence: {
          kind: "atomic",
          session: evidence.session,
          subject: evidence.subject,
          collection,
          stdout: `Current balance: ${evidence.balance} compute units\nUsage rate: 1.25/hr\nActive assignments: 2`,
        },
      }),
  };
  const open = () =>
    createUsage(path, {
      inspect: () => info,
      reader,
      timeoutMs,
      authorization: (id) => ({
        subject: id === accountId ? "external-A" : "external-B",
        isCurrent: () => evidence.authorized,
      }),
    });
  const usage = open();
  usage.requests.setBalanceSourceEnabled(true);
  return { ...usage, open, evidence, reader };
}

it.each([
  "wrong account",
  "wrong session",
  "invalid output",
  "nonzero exit",
  "cancelled",
  "timeout",
  "blocked deadline",
])("keeps %s out of the account's history after restart", async (fault) => {
  const { collect, reader, evidence, open } = fixture(10);
  const controller = new AbortController();
  const read = reader.read;
  const response = Promise.withResolvers<void>();
  reader.read = async (signal, collection) => {
    if (fault === "wrong account") {
      evidence.subject = "external-B";
    }
    if (fault === "wrong session") {
      evidence.session = Symbol();
    }
    if (fault === "invalid output") {
      evidence.balance = "Infinity";
    }
    if (fault === "cancelled") {
      controller.abort();
    }
    if (fault === "timeout") {
      await response.promise;
    }
    if (fault === "blocked deadline") {
      Bun.sleepSync(30);
    }
    const result = await read(signal, collection);
    if (fault === "nonzero exit") {
      result.exitCode = 1;
    }
    return result;
  };
  await collect(accountId, controller.signal);
  response.resolve();
  await Bun.sleep(1);
  expect(open().requests.getBalanceHistory({ accountId })).toEqual({
    state: "unobserved",
    last: null,
    history: [],
  });
});

it.each(["disabled", "failed", "expired authorization"])(
  "never promotes old readings after %s",
  async (reason) => {
    using clock = spyOn(Date, "now");
    clock.mockReturnValue(start);
    const { collect, requests, evidence } = fixture();
    await collect(accountId);
    if (reason === "disabled") {
      requests.setBalanceSourceEnabled(false);
      requests.setBalanceSourceEnabled(true);
    } else if (reason === "failed") {
      evidence.subject = "external-B";
      await collect(accountId);
    } else {
      evidence.authorized = false;
    }
    expect(requests.getBalanceHistory({ accountId }).state).toBe("stale");
  },
);

it("marks a missed 60-second update stale and leaves a year-long gap empty", async () => {
  using clock = spyOn(Date, "now");
  clock.mockReturnValue(start);
  const { collect, requests, evidence } = fixture();
  await collect(accountId);
  clock.mockReturnValue(start + 59_999);
  expect(requests.getBalanceHistory({ accountId }).state).toBe("current");
  clock.mockReturnValue(start + 60_001);
  expect(requests.getBalanceHistory({ accountId }).state).toBe("stale");
  const resumed = Date.UTC(2027, 0, 1);
  clock.mockReturnValue(resumed);
  evidence.balance = "0.00";
  await collect(accountId);
  expect(requests.getBalanceHistory({ accountId }).history).toEqual([
    { observedAt: resumed, balance: "0.00", source: "official-cli" },
    { observedAt: start, balance: "9007199254740993.05", source: "official-cli" },
  ]);
});

it("pages one account by observation time without changing its current reading or including another account", async () => {
  using clock = spyOn(Date, "now");
  clock.mockReturnValue(start);
  const { collect, requests, evidence } = fixture();
  for (let i = 0; i <= 50; i++) {
    clock.mockReturnValue(start + i);
    await collect(accountId);
  }
  evidence.subject = "external-B";
  evidence.balance = "2.35";
  await collect("local-B");
  const page = requests.getBalanceHistory({ accountId });
  expect(page.history).toHaveLength(50);
  expect(page.nextBefore).toBe(start + 1);
  const older = requests.getBalanceHistory({ accountId, before: page.nextBefore });
  expect(older).toEqual({
    state: "current",
    last: { observedAt: start + 50, balance: "9007199254740993.05", source: "official-cli" },
    history: [{ observedAt: start, balance: "9007199254740993.05", source: "official-cli" }],
  });
  expect(requests.getBalanceHistory({ accountId: "local-B" }).history).toEqual([
    { observedAt: start + 50, balance: "2.35", source: "official-cli" },
  ]);
});

it("deduplicates an observation, keeps equal balances at distinct times and never replaces newer zero CU with late data", async () => {
  using clock = spyOn(Date, "now");
  clock.mockReturnValue(start);
  const { collect, requests, evidence } = fixture();
  evidence.balance = "0.00";
  await collect(accountId);
  await collect(accountId);
  evidence.balance = "5.15";
  clock.mockReturnValue(start - 5000);
  await collect(accountId);
  clock.mockReturnValue(start - 9000);
  await collect(accountId);
  clock.mockReturnValue(start + 1);
  const last: BalanceReading = { observedAt: start, source: "official-cli", balance: "0.00" };
  expect(requests.getBalanceHistory({ accountId })).toEqual({
    state: "current",
    last,
    history: [
      last,
      { ...last, observedAt: start - 5000, balance: "5.15" },
      { ...last, observedAt: start - 9000, balance: "5.15" },
    ],
  });
});

it("keeps only the exact verified CU observation across a desktop restart", async () => {
  using clock = spyOn(Date, "now");
  clock.mockReturnValue(start);
  const { collect, requests, open } = fixture();
  await collect(accountId);
  const last: BalanceReading = {
    observedAt: start,
    source: "official-cli",
    balance: "9007199254740993.05",
  };
  expect(requests.getBalanceHistory({ accountId })).toEqual({
    state: "current",
    last,
    history: [last],
  });
  expect(open().requests.getBalanceHistory({ accountId })).toEqual({
    state: "stale",
    last,
    history: [last],
  });
});
