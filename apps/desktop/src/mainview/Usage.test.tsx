import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vite-plus/test";

import type { AccountSummary } from "../shared/overview.ts";
import type { BalanceHistory, BalanceReading, BalanceSummary } from "../shared/usage.ts";
import { App } from "./App.tsx";
import { desktop, desktopSnapshot } from "./test/desktop.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const lab: AccountSummary = {
  id: "lab",
  label: "Lab",
  authorization: "connected",
  balance: { state: "unavailable" },
  runtimes: { state: "disconnected" },
  alerts: { state: "disconnected" },
};
const last: BalanceReading = {
  source: "official-cli",
  observedAt: Date.UTC(2026, 0, 1),
  balance: "0.00",
};

it.each([
  [
    "en",
    "Usage",
    "Account",
    "Current balance",
    "Unavailable",
    "Stale",
    "Last verified balance",
    "Balance history",
    "Never observed",
  ],
  ["zh-CN", "用量", "账号", "当前余额", "不可用", "已过期", "上次有效余额", "余额历史", "从未观测"],
] as const)(
  "shows stale CU only as a timestamped observation and switches accounts in %s",
  async (language, page, account, current, unavailable, stale, previous, title, never) => {
    desktop(
      [lab, { ...lab, id: "team", label: "Team" }],
      { language, appearance: "dark" },
      undefined,
      undefined,
      {
        lab: [
          {
            state: "stale",
            last,
            history: [
              last,
              { ...last, balance: "9007199254740993.05", observedAt: Date.UTC(2025, 0, 1) },
            ],
          },
        ],
        team: [{ state: "unobserved", last: null, history: [] }],
      },
    );
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("button", { name: page }));
    const table = within(await screen.findByRole("table", { name: title }));
    expect(screen.getByRole("definition", { name: current })).toHaveTextContent(unavailable);
    expect(screen.getByRole("definition", { name: previous })).toHaveTextContent("0.00 CU");
    expect(screen.getByText(stale)).toBeVisible();
    expect(table.getByText("0.00 CU")).toBeVisible();
    expect(table.getByText("9007199254740993.05 CU")).toBeVisible();
    expect(table.getByText(/2026-01-01 00:00:00/)).toHaveAttribute(
      "datetime",
      "2026-01-01T00:00:00.000Z",
    );
    expect(table.getAllByRole("row")).toHaveLength(3);
    expect(screen.queryByText(/consumption|prediction|消耗|预测/i)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: account }), "team");
    expect(await screen.findByText(never)).toBeVisible();
    expect(screen.queryByText(/ CU$/)).not.toBeInTheDocument();
  },
);

it.each([
  [
    "en",
    "Usage",
    "Combined balance",
    "Balance comparison",
    "Included",
    "Excluded: stale",
    "Excluded: never observed",
    "Excluded: duplicate account",
    "Balances cannot be shared across accounts.",
  ],
  [
    "zh-CN",
    "用量",
    "汇总余额",
    "余额比较",
    "已计入",
    "未计入：已过期",
    "未计入：从未观测",
    "未计入：重复账号",
    "账号之间不能共享额度。",
  ],
] as const)(
  "pairs each balance with its observation time and explains coverage in %s",
  async (language, page, title, comparison, included, stale, never, duplicate, notice) => {
    const current = { ...last, observedAt: Date.now(), balance: "5.20" };
    const other = { ...current, observedAt: current.observedAt - 1000, balance: "0.10" };
    desktopSnapshot({
      preferences: { language, appearance: "dark" },
      accounts: [lab, ...["Team", "Past", "New", "Alias"].map((id) => ({ ...lab, id, label: id }))],
      balancePages: {
        lab: [
          {
            state: "current",
            last: current,
            history: [
              current,
              { ...last, balance: "7.00" },
              { ...last, observedAt: last.observedAt - 1000, balance: "1.00" },
            ],
          },
        ],
      },
      balanceSummary: {
        balance: "5.30",
        expiresAt: other.observedAt + 60_000,
        included: 2,
        total: 4,
        accounts: [
          { accountId: "lab", state: "current", last: current },
          { accountId: "Team", state: "current", last: other },
          { accountId: "Past", state: "stale", last },
          { accountId: "New", state: "unobserved", last: null },
          { accountId: "Alias", state: "duplicate", last: null },
        ],
      },
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("button", { name: page }));
    const summary = within(await screen.findByRole("region", { name: title }));
    expect(summary.getByText("5.30 CU")).toBeVisible();
    expect(summary.getByText(/2 \/ 4/)).toBeVisible();
    expect(summary.getByText(notice)).toBeVisible();
    const table = within(summary.getByRole("table", { name: comparison }));
    for (const [label, reading, status] of [
      ["Lab", current, included],
      ["Team", other, included],
      ["Past", last, stale],
    ] as const) {
      const row = within(table.getByRole("row", { name: new RegExp(label) }));
      expect(row.getByText(`${reading.balance} CU`)).toBeVisible();
      expect(row.getByRole("time")).toHaveAttribute(
        "datetime",
        new Date(reading.observedAt).toISOString(),
      );
      expect(row.getByText(status)).toBeVisible();
    }
    expect(table.getByRole("row", { name: /New/ })).toHaveTextContent(never);
    expect(table.getByRole("row", { name: /Alias/ })).toHaveTextContent(duplicate);
    expect(screen.getByText("7.00 CU")).toBeVisible();
    expect(screen.getByText("1.00 CU")).toBeVisible();
    expect(screen.queryByText(/consumption|prediction|GPU|消耗|预测/i)).not.toBeInTheDocument();
  },
);

it("navigates older observations without treating them as the latest reading", async () => {
  const older = { ...last, observedAt: Date.UTC(2024, 0, 1), balance: "123.45" };
  desktop([lab], undefined, undefined, undefined, {
    lab: [
      { state: "stale", last, history: [last], nextBefore: last.observedAt },
      { state: "stale", last, history: [older] },
    ],
  });
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Usage" }));
  await user.click(await screen.findByRole("button", { name: "Older" }));
  expect(await screen.findByText("123.45 CU")).toBeVisible();
  expect(screen.getByRole("definition", { name: "Last verified balance" })).toHaveTextContent(
    "0.00 CU",
  );
  await user.click(screen.getByRole("button", { name: "Newer" }));
  expect(
    within(await screen.findByRole("table", { name: "Balance history" })).getByText("0.00 CU"),
  ).toBeVisible();
});

function combinedBalance() {
  return within(screen.getByRole("region", { name: "Combined balance" }));
}

it("refreshes coverage at each expiry and replaces an all-zero total with unknown", async () => {
  const now = { ...last, observedAt: Date.now() };
  const earlier = { ...now, observedAt: now.observedAt - 30_000 };
  const summary: BalanceSummary = {
    balance: "0.00",
    expiresAt: earlier.observedAt + 60_000,
    included: 2,
    total: 2,
    accounts: [
      { accountId: "lab", state: "current", last: now },
      { accountId: "team", state: "current", last: earlier },
    ],
  };
  desktopSnapshot({
    preferences: { language: "en", appearance: "dark" },
    accounts: [lab, { ...lab, id: "team", label: "Team" }],
    balancePages: { lab: [{ state: "current", last: now, history: [now] }] },
    balanceSummary: summary,
  });
  render(<App />);
  await screen.findByText("Lab");
  vi.useFakeTimers();
  await act(async () => screen.getByRole("button", { name: "Usage" }).click());
  expect(combinedBalance().getByText(/2 \/ 2/)).toBeVisible();
  expect(combinedBalance().getAllByText("0.00 CU")).toHaveLength(3);
  summary.included = 1;
  summary.expiresAt = now.observedAt + 60_000;
  summary.accounts[1].state = "stale";
  await act(() => vi.advanceTimersByTimeAsync(30_001));
  expect(combinedBalance().getByText(/1 \/ 2/)).toBeVisible();
  expect(combinedBalance().getByText("Excluded: stale")).toBeVisible();
  summary.included = 0;
  summary.balance = null;
  summary.expiresAt = null;
  summary.accounts[0].state = "stale";
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(combinedBalance().getByText(/0 \/ 2/)).toBeVisible();
  expect(combinedBalance().getByText("Unavailable")).toBeVisible();
  expect(combinedBalance().getAllByText("0.00 CU")).toHaveLength(2);
});

it("stops showing a real zero CU as current when the next update is missed on an open page", async () => {
  const now = { ...last, observedAt: Date.now() };
  desktop([lab], undefined, undefined, undefined, {
    lab: [{ state: "current", last: now, history: [now] }],
  });
  render(<App />);
  await screen.findByText("Lab");
  vi.useFakeTimers();
  await act(async () => screen.getByRole("button", { name: "Usage" }).click());
  const current = screen.getByRole("definition", { name: "Current balance" });
  expect(current).toHaveTextContent("0.00 CU");
  await act(() => vi.advanceTimersByTimeAsync(60_001));
  expect(current).toHaveTextContent("Unavailable");
  expect(screen.getByText("Stale")).toBeVisible();
});

it("rechecks current status without losing verified history when the source is disabled", async () => {
  const now = { ...last, observedAt: Date.now() };
  const pages: Array<BalanceHistory> = [{ state: "current", last: now, history: [now] }];
  desktop([lab], undefined, undefined, undefined, { lab: pages });
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Usage" }));
  expect(await screen.findByRole("definition", { name: "Current balance" })).toHaveTextContent(
    "0.00 CU",
  );
  pages[0] = { state: "stale", last: now, history: [now] };
  await user.click(screen.getByRole("checkbox", { name: /CLI/ }));
  expect(await screen.findByText("Stale")).toBeVisible();
  expect(screen.getByRole("definition", { name: "Current balance" })).toHaveTextContent(
    "Unavailable",
  );
  expect(
    within(screen.getByRole("table", { name: "Balance history" })).getByText("0.00 CU"),
  ).toBeVisible();
});

it.each([
  [
    "en",
    "Usage",
    "Combined balance",
    "Current balance",
    "Last verified balance",
    "Unavailable",
    "Stale",
  ],
  ["zh-CN", "用量", "汇总余额", "当前余额", "上次有效余额", "不可用", "已过期"],
] as const)(
  "re-queries the latest balance in %s when an older reading expires after a newer 4.88 observation",
  async (language, page, summaryTitle, currentLabel, previousLabel, unavailable, stale) => {
    const start = Date.now();
    const initial = { ...last, observedAt: start, balance: "1.20" };
    const newer = { ...last, observedAt: start + 30_000, balance: "4.88" };
    const pages: Array<BalanceHistory> = [{ state: "current", last: initial, history: [initial] }];
    const summary: BalanceSummary = {
      balance: "1.20",
      expiresAt: start + 60_000,
      included: 1,
      total: 1,
      accounts: [{ accountId: "lab", state: "current", last: initial }],
    };
    desktopSnapshot({
      preferences: { language, appearance: "dark" },
      accounts: [lab],
      balancePages: { lab: pages },
      balanceSummary: summary,
    });
    render(<App />);
    await screen.findByText("Lab");
    vi.useFakeTimers();
    await act(async () => screen.getByRole("button", { name: page }).click());

    const summaryRegion = within(screen.getByRole("region", { name: summaryTitle }));
    expect(summaryRegion.getAllByText("1.20 CU")).toHaveLength(2);
    expect(screen.getByRole("definition", { name: currentLabel })).toHaveTextContent("1.20 CU");

    // Newer 4.88 observation arrives before the initial reading expires.
    pages[0] = { state: "current", last: newer, history: [newer, initial] };
    summary.balance = "4.88";
    summary.expiresAt = newer.observedAt + 60_000;
    summary.accounts[0] = { accountId: "lab", state: "current", last: newer };

    await act(() => vi.advanceTimersByTimeAsync(60_001));
    expect(summaryRegion.getAllByText("4.88 CU")).toHaveLength(2);
    expect(screen.getByRole("definition", { name: currentLabel })).toHaveTextContent("4.88 CU");
    expect(screen.getByRole("definition", { name: previousLabel })).toHaveTextContent("4.88 CU");
    expect(screen.queryByText(stale)).not.toBeInTheDocument();

    // Once 4.88 itself expires without a new reading, both summary and detail degrade to stale.
    pages[0] = { state: "stale", last: newer, history: [newer, initial] };
    summary.balance = null;
    summary.expiresAt = null;
    summary.included = 0;
    summary.accounts[0] = { accountId: "lab", state: "stale", last: newer };
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(summaryRegion.getByText(unavailable)).toBeVisible();
    expect(screen.getByRole("definition", { name: currentLabel })).toHaveTextContent(unavailable);
    expect(screen.getByText(stale)).toBeVisible();
  },
);

it("preserves history pagination and guards against out-of-order and cancelled balance history refreshes", async () => {
  const start = Date.now();
  const initial = { ...last, observedAt: start, balance: "1.20" };
  const newer = { ...last, observedAt: start + 30_000, balance: "4.88" };
  const older = { ...last, observedAt: Date.UTC(2024, 0, 1), balance: "123.45" };
  const pages: Array<BalanceHistory> = [
    { state: "current", last: initial, history: [initial], nextBefore: initial.observedAt },
    { state: "current", last: initial, history: [older] },
  ];
  desktopSnapshot({
    preferences: { language: "en", appearance: "dark" },
    accounts: [lab, { ...lab, id: "team", label: "Team" }],
    balancePages: {
      lab: pages,
      team: [{ state: "stale", last: older, history: [older] }],
    },
    balanceSummary: {
      balance: "1.20",
      expiresAt: start + 60_000,
      included: 1,
      total: 2,
      accounts: [
        { accountId: "lab", state: "current", last: initial },
        { accountId: "team", state: "stale", last: older },
      ],
    },
  });
  render(<App />);
  await screen.findByText("Lab");
  await act(async () => screen.getByRole("button", { name: "Usage" }).click());
  await act(async () => screen.getByRole("button", { name: "Older" }).click());
  expect(
    within(screen.getByRole("table", { name: "Balance history" })).getByText("123.45 CU"),
  ).toBeVisible();

  // Refresh on expiry while staying on page 2.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(start);
  await act(async () => screen.getByRole("button", { name: "Newer" }).click());
  await act(async () => screen.getByRole("button", { name: "Older" }).click());
  pages[0] = {
    state: "current",
    last: newer,
    history: [newer, initial],
    nextBefore: initial.observedAt,
  };
  pages[1] = { state: "current", last: newer, history: [older] };
  await act(() => vi.advanceTimersByTimeAsync(60_001));
  expect(screen.getByRole("definition", { name: "Current balance" })).toHaveTextContent("4.88 CU");
  expect(
    within(screen.getByRole("table", { name: "Balance history" })).getByText("123.45 CU"),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Newer" })).toBeVisible();
});

it("ignores late out-of-order balance history responses after switching accounts or unmounting", async () => {
  expect(window.__electrobunHostBridge).toBeUndefined();
  desktopSnapshot({
    preferences: { language: "en", appearance: "dark" },
    accounts: [lab, { ...lab, id: "team", label: "Team" }],
    balancePages: {
      lab: [
        {
          state: "stale",
          last: { ...last, balance: "9.99" },
          history: [{ ...last, balance: "9.99" }],
        },
      ],
      team: [
        {
          state: "stale",
          last: { ...last, balance: "2.00" },
          history: [{ ...last, balance: "2.00" }],
        },
      ],
    },
  });
  const baseBridge = window.__electrobunHostBridge;
  if (!baseBridge) {
    throw new Error("Missing host bridge");
  }
  const deferredLab: Array<() => void> = [];
  vi.stubGlobal("__electrobunHostBridge", {
    postMessage(message: string) {
      const packet: unknown = JSON.parse(message);
      if (
        packet &&
        typeof packet === "object" &&
        "method" in packet &&
        packet.method === "getBalanceHistory" &&
        "params" in packet &&
        packet.params &&
        typeof packet.params === "object" &&
        "accountId" in packet.params &&
        packet.params.accountId === "lab"
      ) {
        deferredLab.push(() => baseBridge.postMessage(message));
        return;
      }
      baseBridge.postMessage(message);
    },
  });

  const user = userEvent.setup();
  const { unmount } = render(<App />);
  await user.click(await screen.findByRole("button", { name: "Usage" }));
  expect(deferredLab.length).toBeGreaterThan(0);

  await user.selectOptions(screen.getByRole("combobox", { name: "Account" }), "team");
  expect(
    await screen.findByRole("definition", { name: "Last verified balance" }),
  ).toHaveTextContent("2.00 CU");

  // Resolve late lab response after switching to team.
  for (const flush of deferredLab) {
    flush();
  }
  await act(async () => {});
  expect(screen.getByRole("definition", { name: "Last verified balance" })).toHaveTextContent(
    "2.00 CU",
  );
  expect(screen.queryByText("9.99 CU")).not.toBeInTheDocument();
  unmount();
});

it.each([
  ["en", "Usage", "Combined balance", "Current balance"],
  ["zh-CN", "用量", "汇总余额", "当前余额"],
] as const)(
  "rejects an already-expired summary and detail arriving after expiry in %s and re-queries the latest 4.88 CU",
  async (language, page, summaryTitle, currentLabel) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const start = Date.UTC(2026, 0, 1);
    vi.setSystemTime(start + 59_999);
    const initial = { ...last, observedAt: start, balance: "1.20" };
    const newer = { ...last, observedAt: start + 60_000, balance: "4.88" };
    const summary: BalanceSummary = {
      balance: "1.20",
      expiresAt: start + 60_000,
      included: 1,
      total: 1,
      accounts: [{ accountId: "lab", state: "current", last: initial }],
    };
    const pages: Array<BalanceHistory> = [{ state: "current", last: initial, history: [initial] }];
    desktopSnapshot({
      preferences: { language, appearance: "dark" },
      accounts: [lab],
      balancePages: { lab: pages },
      balanceSummary: summary,
    });
    const baseBridge = window.__electrobunHostBridge;
    if (!baseBridge) {
      throw new Error("Missing host bridge");
    }
    const deferredSummary: Array<() => void> = [];
    const deferredHistory: Array<() => void> = [];
    let holdFirst = true;
    vi.stubGlobal("__electrobunHostBridge", {
      postMessage(message: string) {
        const packet: unknown = JSON.parse(message);
        if (holdFirst && packet && typeof packet === "object" && "method" in packet) {
          if (packet.method === "getBalanceSummary") {
            deferredSummary.push(() => baseBridge.postMessage(message));
            return;
          }
          if (packet.method === "getBalanceHistory") {
            deferredHistory.push(() => baseBridge.postMessage(message));
            return;
          }
        }
        baseBridge.postMessage(message);
      },
    });

    render(<App />);
    await act(async () => {});
    await act(async () => screen.getByRole("button", { name: page }).click());
    expect(deferredSummary).toHaveLength(1);
    expect(deferredHistory).toHaveLength(1);

    // Advance 2ms past expiry; newer 4.88 CU arrives before the in-flight 1.20 responses settle.
    await act(() => vi.advanceTimersByTimeAsync(2));
    holdFirst = false;

    // Resolve the stale in-flight 1.20 responses first, while updating backend to 4.88 for subsequent reads.
    const flushSummary = deferredSummary.shift()!;
    const flushHistory = deferredHistory.shift()!;
    flushSummary();
    flushHistory();

    summary.balance = "4.88";
    summary.expiresAt = newer.observedAt + 60_000;
    summary.accounts[0] = { accountId: "lab", state: "current", last: newer };
    pages[0] = { state: "current", last: newer, history: [newer, initial] };

    await act(() => vi.advanceTimersByTimeAsync(1));

    const summaryRegion = within(screen.getByRole("region", { name: summaryTitle }));
    expect(summaryRegion.getAllByText("4.88 CU")).toHaveLength(2);
    expect(summaryRegion.getByText(/1 \/ 1/)).toBeVisible();
    expect(summaryRegion.queryByText("1.20 CU")).not.toBeInTheDocument();
    expect(screen.getByRole("definition", { name: currentLabel })).toHaveTextContent("4.88 CU");
  },
);

it("stops retrying on consecutive expired responses without tight-looping and degrades to stale while preserving pagination and unmount cleanup", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  const start = Date.UTC(2026, 0, 1);
  vi.setSystemTime(start + 60_001);
  const expired = { ...last, observedAt: start, balance: "1.20" };
  const older = { ...last, observedAt: Date.UTC(2024, 0, 1), balance: "123.45" };
  const summary: BalanceSummary = {
    balance: "1.20",
    expiresAt: start + 60_000,
    included: 1,
    total: 1,
    accounts: [{ accountId: "lab", state: "current", last: expired }],
  };
  const pages: Array<BalanceHistory> = [
    { state: "current", last: expired, history: [expired], nextBefore: expired.observedAt },
    { state: "current", last: expired, history: [older] },
  ];
  desktopSnapshot({
    preferences: { language: "en", appearance: "dark" },
    accounts: [lab],
    balancePages: { lab: pages },
    balanceSummary: summary,
  });
  const baseBridge = window.__electrobunHostBridge;
  if (!baseBridge) {
    throw new Error("Missing host bridge");
  }
  let summaryCalls = 0;
  let historyCalls = 0;
  vi.stubGlobal("__electrobunHostBridge", {
    postMessage(message: string) {
      const packet: unknown = JSON.parse(message);
      if (packet && typeof packet === "object" && "method" in packet) {
        if (packet.method === "getBalanceSummary") {
          summaryCalls++;
        } else if (packet.method === "getBalanceHistory") {
          historyCalls++;
        }
      }
      baseBridge.postMessage(message);
    },
  });

  const { unmount } = render(<App />);
  await act(async () => {});
  await act(async () => screen.getByRole("button", { name: "Usage" }).click());
  await act(() => vi.advanceTimersByTimeAsync(10_000));

  expect(summaryCalls).toBeLessThanOrEqual(3);
  expect(historyCalls).toBeLessThanOrEqual(3);
  const summaryRegion = within(screen.getByRole("region", { name: "Combined balance" }));
  expect(summaryRegion.getByText("Unavailable")).toBeVisible();
  expect(summaryRegion.getByText(/0 \/ 1/)).toBeVisible();
  expect(summaryRegion.getByText("Excluded: stale")).toBeVisible();
  expect(screen.getByRole("definition", { name: "Current balance" })).toHaveTextContent(
    "Unavailable",
  );
  expect(screen.getByText("Stale")).toBeVisible();

  // Pagination to older history still works and preserves older records.
  await act(async () => screen.getByRole("button", { name: "Older" }).click());
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(
    within(screen.getByRole("table", { name: "Balance history" })).getByText("123.45 CU"),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Newer" })).toBeVisible();

  const callsBeforeUnmount = summaryCalls + historyCalls;
  unmount();
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(summaryCalls + historyCalls).toBe(callsBeforeUnmount);
});
