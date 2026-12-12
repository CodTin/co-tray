import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { App } from "./App.tsx";
import { desktopSnapshot } from "./test/desktop.ts";

afterEach(() => vi.unstubAllGlobals());

it("distinguishes unavailable storage from an empty history and lets the user retry", async () => {
  const preferences = { language: "en", appearance: "system" } as const;
  desktopSnapshot({ preferences, accounts: [], alerts: null });
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Alerts" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(/could not access local alerts/i);
  expect(screen.queryByText("No alerts recorded")).not.toBeInTheDocument();
  desktopSnapshot({ preferences, accounts: [], alerts: [] });
  await user.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("No alerts recorded")).toBeVisible();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it.each([
  [
    "en",
    "Alerts",
    "Runtime ended",
    "Runtime 12345678",
    "Warning",
    /two consecutive complete lists/i,
  ],
  ["zh-CN", "告警", "运行时已结束", "运行时 12345678", "提醒", /连续两次完整列表/],
] as const)(
  "opens local alert details without an active runtime or session in %s",
  async (language, page, type, runtime, severity, detail) => {
    desktopSnapshot({
      preferences: { language, appearance: "system" },
      accounts: [],
      alerts: [
        {
          id: "first",
          accountId: "abcdefgh-1234",
          runtimeId: "12345678abcd",
          type: "runtime-ended",
          severity: "warning",
          observedAt: "2026-02-01T12:30:00.000Z",
        },
      ],
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("button", { name: page }));
    await user.click(await screen.findByText(type));
    expect(screen.getByText("Colab abcdefgh")).toBeVisible();
    expect(screen.getByText(runtime)).toBeVisible();
    expect(screen.getByText(severity)).toBeVisible();
    expect(screen.getByText("2026-02-01 12:30:00 UTC")).toHaveAttribute(
      "datetime",
      "2026-02-01T12:30:00.000Z",
    );
    expect(screen.getByText(detail)).toBeVisible();
    expect(screen.queryByText(/training|训练/i)).not.toBeInTheDocument();
  },
);
