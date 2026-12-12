// Throwaway PoC-02: run with `vpx apps/desktop/prototype/balance.ts`.
// Offline simulation only. It never executes colab or reads account data.
// Question: can a displayed balance be safely assigned to a selected account?

import assert from "node:assert/strict";

// Static inspection of locally installed google-colab-cli 0.8.1 (METADATA):
// - commands/usage.py: nonzero on fetch failure; otherwise prints formatted status.
// - consumption.py: balance and rate use two decimals, followed by assignment count;
//   none of those lines identifies the account. The displayed numbers are rounded.
// - client.py: usage always requests the session backend's /tun/m/ccu-info.
// - auth.py: missing/expired credentials can prompt for authorization, refresh tokens,
//   and write to the keyring. cli.py: usage can also start an update check.
// - commands/utility.py: hidden whoami refreshes credentials and queries tokeninfo;
//   its separate result does not bind a usage response to that identity atomically.
// No real invocation, account attribution, noninteractive guarantee, or permission to
// integrate the CLI is established by this prototype.

const output = `Current balance: 123.45 compute units
Usage rate: 1.25/hr
Active assignments: 2`;

type Usage = { balance: number; hourlyRate: number; assignments: number };

function parseUsage(stdout: string): Usage | null {
  const match =
    /^Current balance: (\d+\.\d{2}) compute units\r?\nUsage rate: (\d+\.\d{2})\/hr\r?\nActive assignments: (\d+)\r?\n?$/.exec(
      stdout,
    );
  if (!match) {
    return null;
  }
  const [, balance, hourlyRate, assignments] = match;
  const values = [Number(balance), Number(hourlyRate), Number(assignments)];
  if (!values.every(Number.isFinite) || !Number.isSafeInteger(values[2])) {
    return null;
  }
  return { balance: values[0], hourlyRate: values[1], assignments: values[2] };
}

type Sample = {
  exitCode: number;
  stdout: string;
  selectedAccount: string;
  // A hypothetical atomic binding of the response to a stable account and session.
  // Neither usage nor a separate whoami call provides this evidence.
  verifiedBinding: { account: string; session: number } | null;
  currentSession: number;
};

function record(sample: Sample): Usage | null {
  if (
    sample.exitCode !== 0 ||
    sample.verifiedBinding === null ||
    sample.verifiedBinding.account !== sample.selectedAccount ||
    sample.verifiedBinding.session !== sample.currentSession
  ) {
    return null;
  }
  return parseUsage(sample.stdout);
}

const base: Sample = {
  exitCode: 0,
  stdout: output,
  selectedAccount: "account-A",
  verifiedBinding: { account: "account-A", session: 1 },
  currentSession: 1,
};

const cases: Array<[string, Sample, Usage | null]> = [
  ["hypothetical atomic binding", base, { balance: 123.45, hourlyRate: 1.25, assignments: 2 }],
  ["usage alone: identity unknown", { ...base, verifiedBinding: null }, null],
  ["wrong account", { ...base, verifiedBinding: { account: "account-B", session: 1 } }, null],
  ["account switched during collection", { ...base, currentSession: 2 }, null],
  ["failed command with stale output", { ...base, exitCode: 1 }, null],
  ["unexpected output", { ...base, stdout: `${output}\nextra` }, null],
];

process.stdout.write(
  "PoC-02: simulated output; inspected google-colab-cli 0.8.1 source only." + "\n",
);
process.stdout.write("Real usage output has no proven account binding; do not record it." + "\n");
for (const [name, sample, expected] of cases) {
  const result = record(sample);
  assert.deepEqual(result, expected, name);
  process.stdout.write(`${name}: ${result === null ? "rejected" : JSON.stringify(result)}` + "\n");
}
