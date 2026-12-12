import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vite-plus/test";

import type { AccountSummary } from "../shared/overview.ts";
import type { BalanceHistory, BalanceReading } from "../shared/usage.ts";
import { App } from "./App.tsx";
import { desktop } from "./test/desktop.ts";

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
  expect(within(await screen.findByRole("table")).getByText("0.00 CU")).toBeVisible();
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
  expect(within(screen.getByRole("table")).getByText("0.00 CU")).toBeVisible();
});
