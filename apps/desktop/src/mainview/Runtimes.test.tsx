import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vite-plus/test";

import type { AccountSummary } from "../shared/overview.ts";
import { App } from "./App.tsx";
import { desktop, desktopSnapshot } from "./test/desktop.ts";

afterEach(() => vi.unstubAllGlobals());

const lab: AccountSummary = {
  id: "lab",
  label: "Lab",
  authorization: "connected",
  balance: { state: "unavailable" },
  runtimes: { state: "disconnected" },
  alerts: { state: "disconnected" },
};

it("refreshes each account on demand without presenting a failure or expired grant as an empty list", async () => {
  desktop(
    [
      lab,
      { ...lab, id: "team", label: "Team" },
      { ...lab, id: "expired", label: "Expired", authorization: "unverified" },
    ],
    undefined,
    undefined,
    {
      lab: [
        {
          accountId: "lab",
          state: "complete",
          sequence: 1,
          observedAt: "2026-02-01T12:30:00.000Z",
          runtimes: [],
        },
      ],
      team: [{ accountId: "team", state: "failed", sequence: 1 }],
    },
  );
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole("button", { name: "Runtimes" }));
  const first = within(await screen.findByRole("region", { name: "Lab" }));
  const second = within(screen.getByRole("region", { name: "Team" }));
  expect(screen.getByText(/read-only authorization required/i)).toBeVisible();
  expect(screen.getAllByText("Not checked yet")).toHaveLength(2);
  await user.click(first.getByRole("button", { name: "Refresh runtimes" }));
  expect(await first.findByText("No active runtimes")).toBeVisible();
  expect(first.getByText("2026-02-01 12:30:00 UTC")).toBeVisible();
  expect(second.getByText("Not checked yet")).toBeVisible();
  await user.click(second.getByRole("button", { name: "Refresh runtimes" }));
  expect(await second.findByText(/could not read/i)).toBeVisible();
  expect(second.queryByText("No active runtimes")).not.toBeInTheDocument();
  expect(first.getByText("No active runtimes")).toBeVisible();
});

it.each([
  [
    "en",
    "Runtimes",
    "Refresh runtimes",
    "End pending confirmation",
    "No active runtimes",
    /could not read/i,
  ],
  ["zh-CN", "运行时", "刷新运行时", "结束待确认", "没有活跃运行时", /无法读取运行时/],
] as const)(
  "keeps pending runtimes visible through a failed refresh in %s",
  async (language, page, button, pending, empty, error) => {
    const list = {
      accountId: "lab",
      state: "complete",
      observedAt: "2026-02-01T12:31:00.000Z",
    } as const;
    desktop([lab], { language, appearance: "system" }, undefined, {
      lab: [
        {
          ...list,
          sequence: 1,
          runtimes: [
            {
              id: "12345678",
              accelerator: "T4",
              variant: "GPU",
              shape: null,
              observedMs: 65_000,
              pendingConfirmation: true,
              lastSeenAt: "2026-02-01T12:30:00.000Z",
            },
          ],
        },
        { accountId: "lab", sequence: 2, state: "failed" },
        { ...list, sequence: 3, runtimes: [], alertsPending: true },
      ],
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("button", { name: page }));
    const refresh = await screen.findByRole("button", { name: button });
    await user.click(refresh);
    expect(await screen.findByText(pending)).toBeVisible();
    expect(screen.getByText("2026-02-01 12:30:00 UTC")).toBeVisible();
    expect(screen.queryByText(empty)).not.toBeInTheDocument();
    await user.click(refresh);
    expect(await screen.findByText(error)).toBeVisible();
    expect(screen.getByText(pending)).toBeVisible();
    expect(screen.getByText(/12345678/)).toBeVisible();
    await user.click(refresh);
    expect(await screen.findByText(empty)).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      language === "en" ? /open Alerts/i : /打开告警/,
    );
    expect(screen.queryByText(pending)).not.toBeInTheDocument();
    expect(screen.queryByText(/12345678/)).not.toBeInTheDocument();
  },
);

it("labels incomplete sightings, unknown hardware and observed time without inferring uptime", async () => {
  const partial = {
    accountId: "lab",
    state: "partial",
    sequence: 1,
    observedAt: "2026-02-01T12:30:00.000Z",
  } as const;
  desktop([lab], { language: "zh-CN", appearance: "system" }, undefined, {
    lab: [
      {
        ...partial,
        runtimes: [
          {
            id: "1234567890",
            accelerator: null,
            variant: "GPU",
            shape: "STANDARD",
            observedMs: 65_000,
          },
        ],
      },
      { ...partial, sequence: 2, runtimes: [] },
      { state: "unauthorized" },
    ],
  });
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole("button", { name: "运行时" }));
  const refresh = await screen.findByRole("button", { name: "刷新运行时" });
  await user.click(refresh);
  expect(await screen.findByText("仅显示部分结果")).toBeVisible();
  expect(screen.getByText("加速器：未知")).toBeVisible();
  expect(screen.getByText("类型：GPU")).toBeVisible();
  expect(screen.getByText("规格：标准")).toBeVisible();
  expect(screen.getByText("已观测时长：00:01:05")).toBeVisible();
  await user.click(refresh);
  expect(screen.getByText("仅显示部分结果")).toBeVisible();
  expect(screen.queryByText("没有活跃运行时")).not.toBeInTheDocument();
  await user.click(refresh);
  expect(await screen.findByText(/需要只读授权/)).toBeVisible();
  expect(screen.queryByText("没有活跃运行时")).not.toBeInTheDocument();
});

it.each([
  [
    "en",
    "Runtimes",
    "Usage",
    "Refresh runtimes",
    "End pending confirmation",
    "Last successful observation:",
    "No active runtimes",
  ],
  ["zh-CN", "运行时", "用量", "刷新运行时", "结束待确认", "上次成功观测：", "没有活跃运行时"],
] as const)(
  "keeps pending confirmation and last successful observation when navigating away and back to Runtimes in %s without re-collecting",
  async (
    language,
    runtimesTab,
    otherTab,
    refreshLabel,
    pendingLabel,
    observedLabel,
    emptyLabel,
  ) => {
    let refreshCalls = 0;
    desktopSnapshot({
      preferences: { language, appearance: "system" },
      accounts: [lab],
      runtimeResponses: {
        lab: [
          {
            accountId: "lab",
            state: "complete",
            sequence: 1,
            observedAt: "2026-02-01T12:31:00.000Z",
            runtimes: [
              {
                id: "12345678",
                accelerator: "T4",
                variant: "GPU",
                shape: "STANDARD",
                observedMs: 60_000,
                pendingConfirmation: true,
                lastSeenAt: "2026-02-01T12:30:00.000Z",
              },
            ],
          },
          {
            accountId: "lab",
            state: "complete",
            sequence: 2,
            observedAt: "2026-02-01T12:32:00.000Z",
            runtimes: [],
          },
        ],
      },
    });
    const baseBridge = window.__electrobunHostBridge;
    if (!baseBridge) {
      throw new Error("Missing host bridge");
    }
    vi.stubGlobal("__electrobunHostBridge", {
      postMessage(message: string) {
        const packet: unknown = JSON.parse(message);
        if (
          packet &&
          typeof packet === "object" &&
          "method" in packet &&
          packet.method === "refreshRuntimes"
        ) {
          refreshCalls++;
        }
        baseBridge.postMessage(message);
      },
    });

    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("button", { name: runtimesTab }));
    await user.click(await screen.findByRole("button", { name: refreshLabel }));

    expect(await screen.findByText(pendingLabel)).toBeVisible();
    expect(screen.getByText(/12345678/)).toBeVisible();
    expect(screen.getByText("2026-02-01 12:30:00 UTC")).toBeVisible();
    expect(screen.getByText(observedLabel)).toBeVisible();
    expect(screen.getByText("2026-02-01 12:31:00 UTC")).toBeVisible();
    expect(refreshCalls).toBe(1);

    // Navigate away and back.
    await user.click(screen.getByRole("button", { name: otherTab }));
    await user.click(screen.getByRole("button", { name: runtimesTab }));

    expect(refreshCalls).toBe(1);
    expect(screen.getByText(pendingLabel)).toBeVisible();
    expect(screen.getByText(/12345678/)).toBeVisible();
    expect(screen.getByText("2026-02-01 12:30:00 UTC")).toBeVisible();
    expect(screen.getByText(observedLabel)).toBeVisible();
    expect(screen.getByText("2026-02-01 12:31:00 UTC")).toBeVisible();
    expect(screen.queryByText(emptyLabel)).not.toBeInTheDocument();

    // Only an explicit user refresh advances to the second complete miss.
    await user.click(screen.getByRole("button", { name: refreshLabel }));
    expect(refreshCalls).toBe(2);
    expect(await screen.findByText(emptyLabel)).toBeVisible();
    expect(screen.getByText("2026-02-01 12:32:00 UTC")).toBeVisible();
  },
);
