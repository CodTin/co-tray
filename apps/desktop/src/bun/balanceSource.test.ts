import { expect, it, mock, spyOn } from "bun:test";

import { balanceSourceRequests } from "./balanceSource.ts";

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
