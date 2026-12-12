import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { App } from "./App.tsx";
import { desktop } from "./test/desktop.ts";

afterEach(() => vi.unstubAllGlobals());

it("shows the plan and authorization independently of unavailable monitoring in Chinese", async () => {
  desktop([], { language: "zh-CN", appearance: "system" }, "ready");
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole("button", { name: "账号" }));
  await user.click(await screen.findByRole("button", { name: "添加 Colab 账号" }));
  expect(await screen.findByRole("button", { name: "取消授权" })).toBeVisible();
  const account = {
    id: "local",
    label: "Colab 12345678",
    tier: "Pro+",
    authorization: "connected",
    balance: { state: "unavailable" },
    runtimes: { state: "disconnected" },
    alerts: { state: "disconnected" },
  };
  act(() => {
    window.__electrobun?.receiveMessageFromHost?.({
      type: "message",
      id: "overviewChanged",
      payload: [account],
    });
    window.__electrobun?.receiveMessageFromHost?.({
      type: "message",
      id: "authorizationChanged",
      payload: "connected",
    });
  });
  expect(screen.getByText("Colab 12345678")).toBeVisible();
  expect(screen.getByText("Pro+")).toBeVisible();
  expect(screen.getByText("只读授权已连接")).toBeVisible();
  expect(screen.getByText("不可用")).toBeVisible();
  expect(screen.queryByText("尚未接入 Colab 账号")).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "总览" }));
  await user.click(screen.getByRole("button", { name: "Colab 12345678" }));
  act(() => {
    window.__electrobun?.receiveMessageFromHost?.({
      type: "message",
      id: "overviewChanged",
      payload: [{ ...account, authorization: "unverified" }],
    });
  });
  expect(screen.getByText("授权状态未核实")).toBeVisible();
  expect(screen.getByText("Pro+")).toBeVisible();
});

it("starts read-only consent only from Accounts and keeps cancellation available across navigation", async () => {
  desktop([], undefined, "ready");
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByRole("button", { name: "Add Colab account" }));
  expect(await screen.findByText(/read-only.*system browser/i)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Add Colab account" }));
  expect(await screen.findByText(/waiting for/i)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Overview" }));
  await user.click(screen.getByRole("button", { name: "Accounts" }));
  await user.click(await screen.findByRole("button", { name: "Cancel authorization" }));
  expect(await screen.findByText(/authorization cancelled/i)).toBeVisible();
  expect(screen.getByText("No Colab accounts connected")).toBeVisible();
});
