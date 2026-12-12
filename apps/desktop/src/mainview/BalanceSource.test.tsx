import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { balanceSourceRequests } from "../bun/balanceSource.ts";
import { App } from "./App.tsx";

const getClient = vi.hoisted(() => vi.fn());
vi.mock(import("./lib/electrobun.ts"), async (original) => ({
  ...(await original()),
  getElectrobunClient: getClient,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  getClient.mockReset();
});

it.each([
  [null, /unknown.*safely/i],
  [{ installed: false }, /not found/i],
  [{ installed: true }, /unknown version/i],
  [{ installed: true, nonInteractive: false }, /interaction/i],
  [{ installed: true, version: "0.8.1" }, /0\.8\.1.*account/i],
] as const)(
  "explains unavailable balances for %j until the user opts out",
  async (info, reason) => {
    vi.stubGlobal("__electrobunWebviewId", 1);
    getClient.mockResolvedValue({
      request: {
        ...balanceSourceRequests(() => info),
        getPreferences: () => ({ language: "en", appearance: "system" }),
        getOverview: () => [],
      },
      addMessageListener: () => {},
      removeMessageListener: () => {},
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Usage" }));
    const choice = screen.getByRole("checkbox", { name: /official CLI/i });
    expect(choice).not.toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent(/off/i);
    await user.click(choice);
    expect(choice).toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent(reason);
    expect(screen.queryByText(/0 CU/)).not.toBeInTheDocument();
    await user.click(choice);
    expect(choice).not.toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent(/off/i);
  },
);

it.each(["getBalanceSource", "setBalanceSourceEnabled"])(
  "shows unknown status in Chinese if %s fails",
  async (method) => {
    vi.stubGlobal("__electrobunWebviewId", 1);
    getClient.mockResolvedValue({
      request: {
        getPreferences: () => ({ language: "zh-CN", appearance: "system" }),
        getOverview: () => [],
        getBalanceSource: () => "disabled",
        [method]: () => Promise.reject(new Error("private details")),
      },
      addMessageListener: () => {},
      removeMessageListener: () => {},
    });
    const user = userEvent.setup();
    render(<App />);
    await user.click(await screen.findByRole("button", { name: "用量" }));
    if (method === "setBalanceSourceEnabled") {
      await user.click(screen.getByRole("checkbox"));
    }
    expect(screen.getByRole("status")).toHaveTextContent("状态未知");
    expect(screen.queryByText(/private details|0 CU/)).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox")).toBeDisabled();
  },
);

it("keeps the CLI balance source unavailable in a hostless preview", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Usage" }));
  expect(screen.getByRole("checkbox", { name: /official CLI/i })).toBeDisabled();
  expect(screen.getByRole("status")).toHaveTextContent(/desktop app/i);
  expect(screen.queryByText(/0 CU/)).not.toBeInTheDocument();
});
