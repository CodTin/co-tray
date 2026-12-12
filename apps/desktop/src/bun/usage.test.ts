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
  const accounts = [{ id: accountId }, { id: "local-B" }];
  const subjects = new Map([
    [accountId, "external-A"],
    ["local-B", "external-B"],
  ]);
  const open = () =>
    createUsage(path, {
      accounts: () => accounts,
      inspect: () => info,
      reader,
      timeoutMs,
      authorization: (id) => {
        const subject = subjects.get(id);
        return subject ? { subject, isCurrent: () => evidence.authorized } : undefined;
      },
    });
  const usage = open();
  usage.requests.setBalanceSourceEnabled(true);
  return { ...usage, open, evidence, reader, accounts, subjects };
}

it("counts the newest observation for one verified subject once across local accounts", async () => {
  using clock = spyOn(Date, "now");
  clock.mockReturnValue(start);
  const { collect, requests, evidence, subjects, accounts } = fixture();
  subjects.set("local-B", "external-A");
  accounts.push({ id: "external-A" }); // An unverified local ID is not an external binding.
  await collect(accountId);
  clock.mockReturnValue(start + 1);
  evidence.balance = "0.10";
  await collect("local-B");
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: "0.10",
    included: 1,
    total: 2,
    accounts: [
      { accountId, state: "duplicate" },
      { accountId: "local-B", state: "current" },
      { accountId: "external-A", state: "unobserved" },
    ],
  });
  clock.mockReturnValue(start + 2);
  evidence.balance = "4.15";
  await collect(accountId);
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: "4.15",
    included: 1,
    total: 2,
    accounts: [{ state: "current" }, { state: "duplicate" }, { state: "unobserved" }],
  });
});

it("prefers current CU at the same time but never falls back behind a newer stale observation", async () => {
  using clock = spyOn(Date, "now");
  clock.mockReturnValue(start);
  const { collect, requests, evidence, subjects } = fixture();
  subjects.set("local-B", "external-A");
  await collect(accountId);
  requests.setBalanceSourceEnabled(false);
  requests.setBalanceSourceEnabled(true);
  await collect("local-B");
  expect(requests.getBalanceSummary()).toMatchObject({
    included: 1,
    total: 1,
    accounts: [{ state: "duplicate" }, { state: "current" }],
  });
  clock.mockReturnValue(start + 1);
  evidence.balance = "0.00";
  await collect(accountId);
  evidence.subject = "external-B";
  await collect(accountId);
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: "0.00",
    expiresAt: start + 1 + 60_000,
    included: 1,
    total: 1,
    accounts: [{ state: "current" }, { state: "duplicate" }],
  });
  clock.mockReturnValue(start + 1 + 60_000);
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: null,
    expiresAt: null,
    included: 0,
    total: 1,
    accounts: [{ state: "stale" }, { state: "duplicate" }],
  });
});

it("prefers a valid current CU reading over a newer stale observation from a previous binding without leaking external identity", async () => {
  using clock = spyOn(Date, "now");
  const { collect, requests, evidence, subjects, accounts } = fixture();
  subjects.set(accountId, "external-X");
  subjects.set("local-B", "external-Y");
  clock.mockReturnValue(start + 50);
  evidence.subject = "external-Y";
  evidence.balance = "4.80";
  await collect("local-B");
  clock.mockReturnValue(start + 100);
  evidence.subject = "external-X";
  evidence.balance = "10.00";
  await collect(accountId);
  subjects.set(accountId, "external-Y");

  const summary = requests.getBalanceSummary();
  expect(summary).toEqual({
    balance: "4.80",
    expiresAt: start + 50 + 60_000,
    included: 1,
    total: 1,
    accounts: [
      {
        accountId,
        state: "duplicate",
        last: { source: "official-cli", observedAt: start + 100, balance: "10.00" },
      },
      {
        accountId: "local-B",
        state: "current",
        last: { source: "official-cli", observedAt: start + 50, balance: "4.80" },
      },
    ],
  });
  expect(JSON.stringify(summary)).not.toMatch(/external-X|external-Y/);

  // Order-independent when B precedes A.
  accounts.reverse();
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: "4.80",
    included: 1,
    total: 1,
    accounts: [
      { accountId: "local-B", state: "current" },
      { accountId, state: "duplicate" },
    ],
  });

  // History remains isolated per local account, and removing B leaves A as stale.
  expect(requests.getBalanceHistory({ accountId })).toEqual({
    state: "stale",
    last: { source: "official-cli", observedAt: start + 100, balance: "10.00" },
    history: [{ source: "official-cli", observedAt: start + 100, balance: "10.00" }],
  });
  accounts.splice(0, 1);
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: null,
    expiresAt: null,
    included: 0,
    total: 1,
    accounts: [{ accountId, state: "stale" }],
  });
});

it("sums only the latest verified CU per active account without losing hundredths", async () => {
  using clock = spyOn(Date, "now");
  clock.mockReturnValue(start);
  const { collect, requests, evidence, accounts } = fixture();
  accounts.push({ id: accountId });
  await collect(accountId);
  evidence.subject = "external-B";
  evidence.balance = "12.00";
  await collect("local-B");
  clock.mockReturnValue(start + 1);
  evidence.balance = "0.96";
  await collect("local-B");
  await collect("local-B");
  expect(requests.getBalanceSummary()).toEqual({
    balance: "9007199254740994.01",
    expiresAt: start + 60_000,
    included: 2,
    total: 2,
    accounts: [
      {
        accountId,
        state: "current",
        last: { source: "official-cli", observedAt: start, balance: "9007199254740993.05" },
      },
      {
        accountId: "local-B",
        state: "current",
        last: { source: "official-cli", observedAt: start + 1, balance: "0.96" },
      },
    ],
  });
  accounts.splice(1, 1);
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: "9007199254740993.05",
    included: 1,
    total: 1,
  });
  expect(requests.getBalanceHistory({ accountId: "local-B" }).history).toHaveLength(2);
});

it("does not promote a previous binding's CU after the local account changes identity", async () => {
  const { collect, subjects, requests } = fixture();
  await collect(accountId);
  subjects.set(accountId, "external-C");
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: null,
    included: 0,
    total: 2,
    accounts: [{ state: "stale" }, { state: "unobserved" }],
  });
  expect(requests.getBalanceHistory({ accountId }).state).toBe("stale");
});

it("distinguishes zero CU from no coverage as readings expire independently", async () => {
  using clock = spyOn(Date, "now");
  clock.mockReturnValue(start);
  const { collect, requests, evidence, open } = fixture();
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: null,
    included: 0,
    total: 2,
    accounts: [{ state: "unobserved" }, { state: "unobserved" }],
  });
  await collect(accountId);
  clock.mockReturnValue(start + 10);
  evidence.subject = "external-B";
  evidence.balance = "0.00";
  await collect("local-B");
  clock.mockReturnValue(start + 60_000);
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: "0.00",
    included: 1,
    total: 2,
    accounts: [{ state: "stale", last: { observedAt: start } }, { state: "current" }],
  });
  evidence.subject = "external-A";
  await collect(accountId);
  expect(requests.getBalanceSummary()).toMatchObject({ balance: "0.00", included: 2, total: 2 });
  expect(open().requests.getBalanceSummary()).toMatchObject({
    balance: null,
    included: 0,
    total: 2,
    accounts: [{ state: "stale" }, { state: "stale" }],
  });
});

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
      requests.setBalanceSourceEnabled(false);
      requests.setBalanceSourceEnabled(true);
      evidence.subject = "external-B";
      await collect(accountId);
    } else {
      evidence.authorized = false;
    }
    expect(requests.getBalanceHistory({ accountId }).state).toBe("stale");
  },
);

it("keeps an unexpired verified CU reading intact across transient read faults and excludes on auth loss, disable, or expiry", async () => {
  using clock = spyOn(Date, "now");
  clock.mockReturnValue(start);
  const { collect, requests, reader, evidence } = fixture(10);
  evidence.balance = "12.34";
  await collect(accountId);

  const read = reader.read;
  const response = Promise.withResolvers<void>();
  const controller = new AbortController();

  // Wrong account
  evidence.subject = "external-B";
  await collect(accountId);
  // Invalid output
  evidence.subject = "external-A";
  evidence.balance = "Infinity";
  await collect(accountId);
  // Timeout
  evidence.balance = "99.99";
  reader.read = async (signal, collection) => {
    await response.promise;
    return read(signal, collection);
  };
  await collect(accountId);
  response.resolve();
  await Bun.sleep(1);
  // Cancelled
  reader.read = read;
  controller.abort();
  await collect(accountId, controller.signal);

  expect(requests.getBalanceSummary()).toMatchObject({
    balance: "12.34",
    included: 1,
    total: 2,
    accounts: [
      { accountId, state: "current" },
      { accountId: "local-B", state: "unobserved" },
    ],
  });
  expect(requests.getBalanceHistory({ accountId })).toEqual({
    state: "current",
    last: { source: "official-cli", observedAt: start, balance: "12.34" },
    history: [{ source: "official-cli", observedAt: start, balance: "12.34" }],
  });

  // Genuine authorization loss excludes it
  evidence.authorized = false;
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: null,
    included: 0,
    total: 2,
    accounts: [
      { accountId, state: "stale" },
      { accountId: "local-B", state: "unobserved" },
    ],
  });
  expect(requests.getBalanceHistory({ accountId }).state).toBe("stale");

  // Re-collect and verify source disable excludes it
  evidence.authorized = true;
  evidence.balance = "12.34";
  clock.mockReturnValue(start + 1);
  await collect(accountId);
  expect(requests.getBalanceSummary()).toMatchObject({ balance: "12.34", included: 1 });
  requests.setBalanceSourceEnabled(false);
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: null,
    included: 0,
    accounts: [
      { accountId, state: "stale" },
      { accountId: "local-B", state: "unobserved" },
    ],
  });

  // Re-enable, re-collect, and verify expiry excludes it
  requests.setBalanceSourceEnabled(true);
  clock.mockReturnValue(start + 2);
  await collect(accountId);
  expect(requests.getBalanceSummary()).toMatchObject({ balance: "12.34", included: 1 });
  clock.mockReturnValue(start + 2 + 60_000);
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: null,
    included: 0,
    accounts: [
      { accountId, state: "stale" },
      { accountId: "local-B", state: "unobserved" },
    ],
  });
});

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

it("protects summary and history from a late out-of-order read on another local ID for the same verified subject", async () => {
  using clock = spyOn(Date, "now");
  clock.mockReturnValue(start);
  const { collect, requests, evidence, subjects, reader } = fixture();
  subjects.set("local-B", "external-A");
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const baseRead = reader.read;
  let call = 0;
  reader.read = async (signal, collection) => {
    const index = ++call;
    if (index === 1) {
      await first.promise;
      evidence.balance = "8.50";
    } else {
      await second.promise;
      evidence.balance = "1.20";
    }
    return baseRead(signal, collection);
  };

  const pendingA = collect(accountId);
  const pendingB = collect("local-B");
  clock.mockReturnValue(start + 10);
  second.resolve();
  await pendingB;
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: "1.20",
    included: 1,
    total: 1,
    accounts: [
      { accountId, state: "duplicate", last: null },
      { accountId: "local-B", state: "current", last: { observedAt: start + 10, balance: "1.20" } },
    ],
  });

  clock.mockReturnValue(start + 20);
  first.resolve();
  await pendingA;

  expect(requests.getBalanceSummary()).toMatchObject({
    balance: "1.20",
    expiresAt: start + 10 + 60_000,
    included: 1,
    total: 1,
    accounts: [
      { accountId, state: "duplicate", last: null },
      { accountId: "local-B", state: "current", last: { observedAt: start + 10, balance: "1.20" } },
    ],
  });
  expect(requests.getBalanceHistory({ accountId })).toEqual({
    state: "unobserved",
    last: null,
    history: [],
  });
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

it("breaks same-millisecond ties by observation order without forging timestamps or depending on account list order", async () => {
  using clock = spyOn(Date, "now");
  clock.mockReturnValue(start);
  const { collect, requests, evidence, subjects, accounts, open } = fixture();
  subjects.set("local-B", "external-A");

  evidence.balance = "8.50";
  await collect(accountId);
  evidence.balance = "1.20";
  await collect("local-B");

  // Deduplication on the same millisecond for local-A must not overwrite 8.50 or overtake local-B's 1.20.
  evidence.balance = "9.99";
  await collect(accountId);

  for (const ordered of [
    [accountId, "local-B"],
    ["local-B", accountId],
  ]) {
    expect(requests.getBalanceSummary()).toEqual({
      balance: "1.20",
      expiresAt: start + 60_000,
      included: 1,
      total: 1,
      accounts: ordered.map((id) =>
        id === "local-B"
          ? {
              accountId: "local-B",
              state: "current",
              last: { observedAt: start, source: "official-cli", balance: "1.20" },
            }
          : {
              accountId,
              state: "duplicate",
              last: { observedAt: start, source: "official-cli", balance: "8.50" },
            },
      ),
    });
    accounts.reverse();
  }

  expect(requests.getBalanceHistory({ accountId }).last).toEqual({
    observedAt: start,
    source: "official-cli",
    balance: "8.50",
  });
  expect(requests.getBalanceHistory({ accountId: "local-B" }).last).toEqual({
    observedAt: start,
    source: "official-cli",
    balance: "1.20",
  });

  // Identity isolation at the same millisecond: another subject stays independent.
  accounts.push({ id: "local-C" });
  subjects.set("local-C", "external-C");
  evidence.subject = "external-C";
  evidence.balance = "3.00";
  await collect("local-C");
  expect(requests.getBalanceSummary()).toMatchObject({
    balance: "4.20",
    included: 2,
    total: 2,
  });

  // After expiry and across restart, the later same-millisecond reading remains the representative stale entry.
  clock.mockReturnValue(start + 60_000);
  const restarted = open();
  for (const ordered of [
    [accountId, "local-B", "local-C"],
    ["local-C", "local-B", accountId],
  ]) {
    const summary = restarted.requests.getBalanceSummary();
    expect(summary).toMatchObject({
      balance: null,
      expiresAt: null,
      included: 0,
      total: 2,
    });
    expect(summary.accounts).toEqual(
      ordered.map((id) => {
        if (id === accountId) {
          return {
            accountId,
            state: "duplicate",
            last: { observedAt: start, source: "official-cli", balance: "8.50" },
          };
        }
        if (id === "local-B") {
          return {
            accountId: "local-B",
            state: "stale",
            last: { observedAt: start, source: "official-cli", balance: "1.20" },
          };
        }
        return {
          accountId: "local-C",
          state: "stale",
          last: { observedAt: start, source: "official-cli", balance: "3.00" },
        };
      }),
    );
    accounts.reverse();
  }
});
