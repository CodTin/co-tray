import { expect, it, mock, spyOn } from "bun:test";

import { balanceSourceRequests, createBalanceSource } from "./balanceSource.ts";

function fixture(timeoutMs?: number, delay = Promise.resolve()) {
  const info = { installed: true, version: "fixture", nonInteractive: true };
  const session = Symbol();
  const result = {
    exitCode: 0,
    nonInteractive: true,
    evidence: {
      kind: "atomic",
      subject: "external-A",
      session,
      stdout: `Current balance: 9007199254740993.05 compute units
Usage rate: 1.25/hr
Active assignments: 2`,
    },
  };
  const reader = {
    version: "fixture",
    session,
    read: mock(async (_signal: AbortSignal, collection: symbol) => {
      await delay;
      return { ...result, evidence: result.evidence && { ...result.evidence, collection } };
    }),
  };
  const grant = { subject: "external-A", isCurrent: () => true };
  const source = createBalanceSource({
    inspect: () => info,
    timeoutMs,
    authorization: (id) => (id === "local-A" || id === "local-B" ? grant : undefined),
    reader,
  });
  return { source, info, reader, grant, result };
}

it("returns only the verified account, exact decimal CU, source and observation time", async () => {
  const { source } = fixture();
  expect(source.requests.setBalanceSourceEnabled(true)).toBe("ready");
  const start = Date.now();
  const sample = await source.collect("local-A");
  expect(sample).toEqual({
    accountId: "local-A",
    balance: "9007199254740993.05",
    source: "official-cli",
    observedAt: expect.any(Number),
  });
  expect(sample!.observedAt).toBeGreaterThanOrEqual(start);
  expect(sample!.observedAt).toBeLessThanOrEqual(Date.now());
});

it.each([
  ["9007199254740993.05", "0.00", "0.00"],
  ["9007199254740993.05", "123.45", "123.45"],
  ["9007199254740993.05", "NaN", null],
  ["9007199254740993.05", "-1.00", null],
  ["9007199254740993.05", "9".repeat(310) + ".00", null],
  ["1.25", "Infinity", null],
  ["1.25", "9".repeat(310) + ".00", null],
  ["Active assignments: 2", "", null],
  ["assignments: 2", "assignments: 9007199254740992", null],
  ["assignments: 2", "assignments: 2\nSign in", null],
  ["Usage rate", "Rate", null],
] as const)(
  "accepts only complete usage output: %s replaced with %s",
  async (before, after, expected) => {
    const { source, result } = fixture();
    source.requests.setBalanceSourceEnabled(true);
    result.evidence.stdout = result.evidence.stdout.replace(before, after);
    const sample = await source.collect("local-A");
    expect(sample && sample.balance).toBe(expected);
  },
);

it.each([
  "nonzero exit",
  "interaction",
  "missing identity",
  "independent whoami",
  "wrong account",
  "local id",
  "unbound session",
  "old response",
  "reader rejection",
])("delivers no sample for %s even with valid balance text", async (fault) => {
  const { source, reader, result } = fixture();
  source.requests.setBalanceSourceEnabled(true);
  const { evidence } = result;
  switch (fault) {
    case "nonzero exit":
      result.exitCode = 1;
      break;
    case "interaction":
      result.nonInteractive = false;
      break;
    case "missing identity":
      Reflect.deleteProperty(result, "evidence");
      break;
    case "independent whoami":
      evidence.kind = "whoami";
      break;
    case "wrong account":
      evidence.subject = "external-B";
      break;
    case "local id":
      evidence.subject = "local-A";
      break;
    case "unbound session":
      Reflect.deleteProperty(evidence, "session");
      break;
    case "old response":
      evidence.session = Symbol();
      break;
    case "reader rejection":
      reader.read.mockRejectedValue(new Error("private details"));
      break;
  }
  expect(await source.collect("local-A")).toBeNull();
});

it.each([
  "disabled",
  "unsupported",
  "0.8.1",
  "interactive",
  "unauthorized",
  "expired",
  "no subject",
  "UUID fallback",
])("does not start a read when %s", async (fault) => {
  const { source, reader, grant, info, result } = fixture();
  if (fault === "unsupported") {
    info.version = "unknown";
  }
  if (fault === "0.8.1") {
    info.version = reader.version = "0.8.1";
  }
  if (fault === "interactive") {
    info.nonInteractive = false;
  }
  if (fault === "expired") {
    grant.isCurrent = () => false;
  }
  if (fault === "no subject") {
    grant.subject = result.evidence.subject = "";
  }
  if (fault === "UUID fallback") {
    grant.subject = result.evidence.subject = "local-A";
  }
  if (fault !== "disabled") {
    source.requests.setBalanceSourceEnabled(true);
  }
  expect(await source.collect(fault === "unauthorized" ? "local-C" : "local-A")).toBeNull();
  expect(reader.read).not.toHaveBeenCalled();
});

it.each([
  "grant expired",
  "grant changed",
  "CLI switched",
  "new CLI session replied",
  "disabled then enabled",
  "cancelled",
])("drops a valid response if %s while waiting", async (fault) => {
  const response = Promise.withResolvers<void>();
  const { source, grant, result, reader } = fixture(undefined, response.promise);
  source.requests.setBalanceSourceEnabled(true);
  const controller = new AbortController();
  const pending = source.collect("local-A", controller.signal);
  expect(reader.read).toHaveBeenCalledTimes(1);
  if (fault === "grant expired") {
    grant.isCurrent = () => false;
  }
  if (fault === "grant changed") {
    grant.subject = result.evidence.subject = "external-B";
  }
  if (fault === "CLI switched") {
    reader.session = Symbol();
  }
  if (fault === "new CLI session replied") {
    reader.session = result.evidence.session = Symbol();
  }
  if (fault === "disabled then enabled") {
    source.requests.setBalanceSourceEnabled(false);
    source.requests.setBalanceSourceEnabled(true);
  }
  if (fault === "cancelled") {
    controller.abort();
  }
  response.resolve();
  expect(await pending).toBeNull();
});

it("does not reuse a stale capability after the CLI changes", async () => {
  const { source, info, reader } = fixture();
  source.requests.setBalanceSourceEnabled(true);
  info.version = "0.8.1";
  expect(await source.collect("local-A")).toBeNull();
  expect(reader.read).not.toHaveBeenCalled();
  expect(source.requests.getBalanceSource()).toBe("unverified-account");
});

it("rejects a late response if non-interactive support is lost during the read", async () => {
  const { source, info } = fixture();
  source.requests.setBalanceSourceEnabled(true);
  const pending = source.collect("local-A");
  info.nonInteractive = false;
  expect(await pending).toBeNull();
  expect(source.requests.getBalanceSource()).toBe("interaction-required");
});

it("rejects a superseded read when two collections for the same account overlap", async () => {
  const response = Promise.withResolvers<void>();
  const { source } = fixture(undefined, response.promise);
  source.requests.setBalanceSourceEnabled(true);
  const old = source.collect("local-A");
  const latest = source.collect("local-A");
  response.resolve();
  expect(await latest).not.toBeNull();
  expect(await old).toBeNull();
});

it("rejects a late read from another local account bound to the same verified subject", async () => {
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const { source, reader, result } = fixture();
  let call = 0;
  reader.read = mock(async (_signal: AbortSignal, collection: symbol) => {
    const index = ++call;
    if (index === 1) {
      await first.promise;
      return {
        ...result,
        evidence: {
          ...result.evidence,
          collection,
          stdout: result.evidence.stdout.replace("9007199254740993.05", "8.50"),
        },
      };
    }
    await second.promise;
    return {
      ...result,
      evidence: {
        ...result.evidence,
        collection,
        stdout: result.evidence.stdout.replace("9007199254740993.05", "1.20"),
      },
    };
  });
  source.requests.setBalanceSourceEnabled(true);
  const firstRead = source.collect("local-A");
  const secondRead = source.collect("local-B");
  second.resolve();
  expect(await secondRead).toMatchObject({ accountId: "local-B", balance: "1.20" });
  first.resolve();
  expect(await firstRead).toBeNull();
});

it("rejects a replay from a previous collection in the same CLI session", async () => {
  const { source, reader, result } = fixture();
  source.requests.setBalanceSourceEnabled(true);
  expect(await source.collect("local-A")).not.toBeNull();
  const [, collection] = reader.read.mock.calls[0];
  reader.read.mockResolvedValue({ ...result, evidence: { ...result.evidence, collection } });
  expect(await source.collect("local-A")).toBeNull();
});

it("does not start a read when authorization uses up the collection timeout", async () => {
  const { source, grant, reader } = fixture(10);
  source.requests.setBalanceSourceEnabled(true);
  grant.isCurrent = () => {
    Bun.sleepSync(50);
    return true;
  };
  expect(await source.collect("local-A")).toBeNull();
  expect(reader.read).not.toHaveBeenCalled();
});

it("delivers no sample when the reader blocks the event loop past the deadline", async () => {
  const { source, reader, result } = fixture(10);
  source.requests.setBalanceSourceEnabled(true);
  reader.read.mockImplementationOnce((_signal, collection) => {
    Bun.sleepSync(50);
    return Promise.resolve({ ...result, evidence: { ...result.evidence, collection } });
  });
  expect(await source.collect("local-A")).toBeNull();
});

it("drops an on-time response if authorization revalidation crosses the deadline", async () => {
  const { source, grant } = fixture(10);
  source.requests.setBalanceSourceEnabled(true);
  const pending = source.collect("local-A");
  grant.isCurrent = () => {
    Bun.sleepSync(50);
    return true;
  };
  expect(await pending).toBeNull();
});

it("times out even when a reader ignores cancellation and resolves late", async () => {
  const response = Promise.withResolvers<void>();
  const { source, reader } = fixture(10, response.promise);
  source.requests.setBalanceSourceEnabled(true);
  const pending = source.collect("local-A");
  expect(await pending).toBeNull();
  expect(reader.read.mock.calls[0][0].aborted).toBe(true);
  response.resolve();
}, 1000);

it("leaves the CLI balance source off without inspecting the system by default", () => {
  const inspect = mock(() => null);
  const requests = balanceSourceRequests(inspect);
  expect(requests.getBalanceSource()).toBe("disabled");
  expect(inspect).not.toHaveBeenCalled();
});

it("requires explicit consent, reports missing CLI and forgets consent on disable", () => {
  const inspect = mock(() => ({ installed: false }) as const);
  const requests = balanceSourceRequests(inspect);
  // @ts-expect-error The renderer can send a truthy value instead of a boolean.
  expect(() => requests.setBalanceSourceEnabled("false")).toThrow();
  expect(inspect).not.toHaveBeenCalled();
  expect(requests.setBalanceSourceEnabled(true)).toBe("not-found");
  expect(requests.getBalanceSource()).toBe("not-found");
  expect(requests.setBalanceSourceEnabled(false)).toBe("disabled");
  expect(requests.getBalanceSource()).toBe("disabled");
  expect(inspect).toHaveBeenCalledTimes(1);
});

it("rejects CLI 0.8.1 even with a valid balance and an independent identity", () => {
  // Static output from prototype/balance.ts. No account in the usage response.
  const cli = {
    installed: true,
    version: "0.8.1",
    stdout: `Current balance: 123.45 compute units
Usage rate: 1.25/hr
Active assignments: 2`,
    whoami: "lab",
  };
  const requests = balanceSourceRequests(() => cli);
  expect(requests.setBalanceSourceEnabled(true)).toBe("unverified-account");
  expect(requests.getBalanceSource()).toBe("unverified-account");
});

it.each([
  [null, "unknown"],
  [{ installed: true }, "unknown-version"],
  [{ installed: true, version: "0.8.2" }, "unknown-version"],
  [{ installed: true, nonInteractive: false }, "interaction-required"],
] as const)("reports only the failure supported by CLI metadata %j", (info, expected) => {
  const requests = balanceSourceRequests(() => info);
  expect(requests.setBalanceSourceEnabled(true)).toBe(expected);
});

it("only checks executable presence on opt-in, never trusting a path as version evidence", () => {
  const which = spyOn(Bun, "which").mockReturnValue(null);
  try {
    const requests = balanceSourceRequests();
    expect(requests.getBalanceSource()).toBe("disabled");
    expect(which).not.toHaveBeenCalled();
    expect(requests.setBalanceSourceEnabled(true)).toBe("not-found");
    expect(which).toHaveBeenCalledWith("colab");
    requests.setBalanceSourceEnabled(false);
    which.mockReturnValue("/simulated/0.8.1/colab");
    expect(requests.setBalanceSourceEnabled(true)).toBe("unknown-version");
  } finally {
    which.mockRestore();
  }
});

it("keeps inspection errors local and lets the user disable the source", () => {
  const requests = balanceSourceRequests(() => {
    throw new Error("private system details");
  });
  expect(requests.setBalanceSourceEnabled(true)).toBe("unknown");
  expect(requests.getBalanceSource()).toBe("unknown");
  expect(requests.setBalanceSourceEnabled(false)).toBe("disabled");
});
