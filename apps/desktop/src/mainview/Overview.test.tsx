import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { AccountSummary } from "../shared/overview.ts";
import { App } from "./App.tsx";
import { Overview } from "./Overview.tsx";
import { desktop } from "./test/desktop.ts";

function publish(accounts: Array<AccountSummary>) {
  act(() => {
    window.__electrobun?.receiveMessageFromHost?.({
      type: "message",
      id: "overviewChanged",
      payload: accounts,
    });
  });
}

const lab: AccountSummary = {
  id: "lab",
  label: "Lab",
  balance: { state: "current", value: 0 },
  runtimes: { state: "current", value: [] },
  alerts: { state: "disconnected" },
};

describe("desktop overview", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("opens the chosen account by keyboard and restores focus on return", async () => {
    desktop([{ ...lab, id: "team", label: "Team" }, lab]);
    const user = userEvent.setup();
    render(<App />);

    (await screen.findByRole("button", { name: "Lab" })).focus();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("heading", { level: 1, name: "Accounts" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Lab" })).toBeVisible();
    expect(screen.getByText("0 CU")).toBeVisible();
    expect(screen.queryByText("Team")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back to overview" })).toHaveFocus();
    await user.keyboard(" ");
    expect(screen.getByRole("button", { name: "Lab" })).toHaveFocus();
  });

  it.each([
    ["Runtimes", "A100"],
    ["Alerts", "GPU"],
  ])("targets a specific %s entry even with reused IDs across accounts", async (page, label) => {
    const active: AccountSummary = {
      ...lab,
      runtimes: {
        state: "stale",
        lastSuccess: "2026-03-01T06:45:00Z",
        value: [
          { id: "1", label: "Other" },
          { id: "2", label: "A100" },
        ],
      },
      alerts: {
        state: "current",
        value: [
          { id: "1", label: "Other" },
          { id: "2", label: "GPU" },
        ],
      },
    };
    desktop([{ ...active, id: "team", label: "Team" }, active]);
    const user = userEvent.setup();
    render(<App />);
    const account = () => within(screen.getByRole("region", { name: active.label }));
    await screen.findByRole("region", { name: "Lab" });
    await user.click(account().getByRole("button", { name: label }));
    expect(screen.getByRole("heading", { level: 1, name: page })).toBeVisible();
    expect(account().getByText(label)).toBeVisible();
    expect(screen.queryByText("Other")).not.toBeInTheDocument();
    expect(screen.queryByText("Team")).not.toBeInTheDocument();
    if (page === "Runtimes") {
      expect(screen.getByText("2026-03-01 06:45:00 UTC")).toBeVisible();
    }
    await user.keyboard("{Enter}");
    expect(account().getByRole("button", { name: label })).toHaveFocus();
  });

  it("keeps a missing runtime scoped to its original account through live updates", async () => {
    const runtime = { id: "1", label: "A100" };
    desktop([{ ...lab, runtimes: { state: "current", value: [runtime] } }]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "A100" }));
    publish([{ ...lab, runtimes: { state: "current", value: [{ id: "2", label: "T4" }] } }]);
    expect(screen.getByText(/A100.*no longer listed/i)).toBeVisible();
    expect(screen.queryByText("T4")).not.toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Lab" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "T4" })).toBeVisible();
  });

  it("retains the selected alert when monitoring becomes unavailable and recovers", async () => {
    desktop([{ ...lab, alerts: { state: "current", value: [{ id: "a", label: "GPU" }] } }]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "GPU" }));
    publish([{ ...lab, alerts: { state: "unavailable" } }]);
    expect(screen.getByText("GPU")).toBeVisible();
    expect(screen.getByText("Unavailable")).toBeVisible();
    expect(screen.queryByText(/no longer listed/i)).not.toBeInTheDocument();
    publish([{ ...lab, alerts: { state: "current", value: [{ id: "a", label: "GPU · Lab" }] } }]);
    expect(screen.getByText("GPU · Lab")).toBeVisible();
    expect(screen.queryByText("Unavailable")).not.toBeInTheDocument();
  });

  it("explains the disappearance of the last account before returning to setup", async () => {
    desktop([lab]);
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "Lab" }));
    publish([]);
    expect(screen.getByText(/Lab.*no longer listed/i)).toBeVisible();
    expect(screen.queryByText("0 CU")).not.toBeInTheDocument();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Add Colab account" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Overview" })).toHaveFocus();
  });

  it("labels each stale observation with its own last success and never reports partial lists as empty", async () => {
    desktop([
      {
        ...lab,
        balance: { state: "stale", value: 18.5, lastSuccess: "2026-02-10T13:30:00Z" },
        runtimes: { state: "current", value: [], partial: true },
        alerts: {
          state: "stale",
          value: [{ id: "idle", label: "GPU" }],
          lastSuccess: "2026-02-09T11:20:00Z",
        },
      },
    ]);
    render(
      <Overview locale="zh-CN" destination="Overview" navigate={vi.fn()}>
        未接入
      </Overview>,
    );

    expect(await screen.findByText("18.5 CU")).toBeVisible();
    expect(screen.getByText("GPU")).toBeVisible();
    expect(screen.getAllByText(/已过期.*上次成功/)).toHaveLength(2);
    expect(screen.getByText("2026-02-10 13:30:00 UTC")).toBeVisible();
    expect(screen.getByText("2026-02-09 11:20:00 UTC")).toBeVisible();
    expect(screen.getByText("仅显示部分结果")).toBeVisible();
    expect(screen.queryByText("没有活跃运行时")).not.toBeInTheDocument();
  });

  it("does not display stale values without a valid last success or hide other accounts", async () => {
    desktop([
      {
        ...lab,
        id: "team",
        label: "Team",
        balance: { state: "stale", value: 92, lastSuccess: "" },
      },
      lab,
    ]);
    render(<App />);
    expect(await screen.findByText("0 CU")).toBeVisible();
    expect(screen.getByText("Unavailable")).toBeVisible();
    expect(screen.queryByText("92 CU")).not.toBeInTheDocument();
  });

  it("distinguishes zero and no active runtimes from missing observations on other accounts", async () => {
    desktop([
      lab,
      {
        id: "team",
        label: "Team",
        balance: { state: "unavailable" },
        runtimes: { state: "loading" },
        alerts: { state: "current", value: [] },
      },
    ]);
    render(<App />);

    const first = within(await screen.findByRole("region", { name: "Lab" }));
    expect(first.getByText("0 CU")).toBeVisible();
    expect(first.getByText("No active runtimes")).toBeVisible();
    expect(first.getByText("Not connected")).toBeVisible();
    const other = within(screen.getByRole("region", { name: "Team" }));
    expect(other.getByText("Unavailable")).toBeVisible();
    expect(other.getByText("Loading…")).toBeVisible();
    expect(other.getByText("No alerts")).toBeVisible();
    expect(other.queryByText(/0 CU/)).not.toBeInTheDocument();
    expect(screen.getByText("Partial coverage")).toBeVisible();
  });
});
