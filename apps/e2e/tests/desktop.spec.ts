import { expect, test } from "@playwright/test";

import { installDesktopHost } from "../../desktop/src/mainview/test/desktopHost.ts";
import type { DesktopSnapshot } from "../../desktop/src/mainview/test/desktopHost.ts";

test.describe("Desktop Renderer E2E", () => {
  test.use({ viewport: { width: 1080, height: 720 } });

  test("follows system appearance until overridden and resumes without resetting language", async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    const body = page.locator("body");
    await page.getByRole("button", { name: "Settings" }).click();
    const lightCanvas = await body.evaluate((element) => getComputedStyle(element).backgroundColor);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(body).toHaveCSS("color-scheme", "dark");
    await expect(body).not.toHaveCSS("background-color", lightCanvas);
    await page.getByRole("radio", { name: "Light" }).check();
    await expect(body).toHaveCSS("background-color", lightCanvas);
    await page.getByRole("radio", { name: "简体中文" }).check();
    await page.emulateMedia({ colorScheme: "light" });
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(body).toHaveCSS("color-scheme", "light");
    await expect(page.getByRole("radio", { name: "浅色" })).toBeChecked();
    const appearance = page.getByRole("group", { name: "外观" });
    await appearance.getByRole("radio", { name: "跟随系统" }).check();
    await expect(body).toHaveCSS("color-scheme", "dark");
    await page.emulateMedia({ colorScheme: "light" });
    await expect(body).toHaveCSS("color-scheme", "light");
    await appearance.getByRole("radio", { name: "深色" }).check();
    await page.getByRole("button", { name: "总览" }).click();
    await expect(body).toHaveCSS("color-scheme", "dark");
    await expect(page.getByRole("button", { name: "添加 Colab 账号" })).toBeVisible();
  });

  test("uses the saved language for live summaries and returns to the selected alert by keyboard", async ({
    page,
  }) => {
    await page.addInitScript<DesktopSnapshot>(installDesktopHost, {
      preferences: { language: "zh-CN", appearance: "dark" },
      accounts: [],
      updateBeforeRead: [
        {
          id: "lab",
          label: "Lab",
          balance: { state: "current", value: 0 },
          runtimes: { state: "current", value: [] },
          alerts: { state: "current", value: [{ id: "1", label: "GPU" }] },
        },
        {
          id: "team",
          label: "Team",
          balance: { state: "unavailable" },
          runtimes: {
            state: "current",
            value: [{ id: "2", label: "A100", basic: "connected", enhanced: "interrupted" }],
          },
          alerts: { state: "current", value: [] },
        },
      ],
    });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: "总览" })).toBeVisible();
    await expect(page.getByText("没有活跃运行时")).toBeVisible();
    await expect(page.getByText("基础监控：正常")).toBeVisible();
    await expect(page.getByText("增强监控：中断")).toBeVisible();
    const alert = page.getByRole("button", { name: "GPU" });
    await page.getByRole("button", { name: "Lab" }).focus();
    await page.keyboard.press("Tab");
    await expect(alert).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "告警" })).toBeVisible();
    await expect(page.getByRole("button", { name: "返回总览" })).toBeFocused();
    await page.keyboard.press("Space");
    await expect(alert).toBeFocused();
  });

  test("opens a persisted end alert by keyboard without a live account session", async ({
    page,
  }) => {
    await page.addInitScript<DesktopSnapshot>(installDesktopHost, {
      preferences: { language: "zh-CN", appearance: "dark" },
      accounts: [],
      alerts: [
        {
          id: "end-1",
          accountId: "abcdefgh-1234",
          runtimeId: "12345678abcd",
          type: "runtime-ended",
          severity: "warning",
          observedAt: "2026-02-01T12:30:00.000Z",
        },
      ],
    });
    await page.goto("/");
    await page.getByRole("button", { name: "告警" }).press("Enter");
    const summary = page.locator("summary").filter({ hasText: "运行时已结束" });
    await expect(summary).toContainText("Colab abcdefgh");
    await expect(summary).toContainText("运行时 12345678");
    await expect(summary).toContainText("提醒");
    await expect(summary).toContainText("2026-02-01 12:30:00 UTC");
    const reason = page.getByText(/连续两次完整列表/);
    await expect(reason).toBeHidden();
    await summary.press("Enter");
    await expect(reason).toBeVisible();
  });

  test("refreshes runtimes by keyboard and dates the last success after a failed read", async ({
    page,
  }) => {
    await page.addInitScript<DesktopSnapshot>(installDesktopHost, {
      preferences: { language: "en", appearance: "system" },
      accounts: [
        {
          id: "lab",
          label: "Lab",
          authorization: "connected",
          balance: { state: "unavailable" },
          runtimes: { state: "disconnected" },
          alerts: { state: "disconnected" },
        },
      ],
      runtimeResponses: {
        lab: [
          {
            accountId: "lab",
            sequence: 1,
            state: "complete",
            observedAt: "2026-02-01T12:30:00.000Z",
            runtimes: [
              {
                id: "12345678",
                accelerator: "T4",
                variant: "GPU",
                shape: "STANDARD",
                observedMs: 0,
              },
            ],
          },
          { accountId: "lab", sequence: 2, state: "failed" },
        ],
      },
    });
    await page.goto("/");
    await page.getByRole("button", { name: "Runtimes" }).click();
    const refresh = page.getByRole("button", { name: "Refresh runtimes" });
    await refresh.press("Enter");
    await expect(page.getByText("Accelerator: T4")).toBeVisible();
    await expect(page.getByText("Observed duration: 00:00:00")).toBeVisible();
    await refresh.press("Space");
    await expect(page.getByText(/could not read/i)).toBeVisible();
    await expect(page.getByText("2026-02-01 12:30:00 UTC")).toBeVisible();
    await expect(page.getByText("No active runtimes")).toHaveCount(0);
  });

  test("preserves pending runtime confirmation and last observation across page switches", async ({
    page,
  }) => {
    await page.addInitScript<DesktopSnapshot>(installDesktopHost, {
      preferences: { language: "zh-CN", appearance: "system" },
      accounts: [
        {
          id: "lab",
          label: "Lab",
          authorization: "connected",
          balance: { state: "unavailable" },
          runtimes: { state: "disconnected" },
          alerts: { state: "disconnected" },
        },
      ],
      runtimeResponses: {
        lab: [
          {
            accountId: "lab",
            sequence: 1,
            state: "complete",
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
            sequence: 2,
            state: "complete",
            observedAt: "2026-02-01T12:32:00.000Z",
            runtimes: [],
          },
        ],
      },
    });
    await page.goto("/");
    await page.getByRole("button", { name: "运行时" }).click();
    const refresh = page.getByRole("button", { name: "刷新运行时" });
    await refresh.click();
    await expect(page.getByText("结束待确认")).toBeVisible();
    await expect(page.getByText("2026-02-01 12:30:00 UTC")).toBeVisible();
    await expect(page.getByText("2026-02-01 12:31:00 UTC")).toBeVisible();

    await page.getByRole("button", { name: "用量" }).click();
    await page.getByRole("button", { name: "运行时" }).click();
    await expect(page.getByText("结束待确认")).toBeVisible();
    await expect(page.getByText("2026-02-01 12:30:00 UTC")).toBeVisible();
    await expect(page.getByText("2026-02-01 12:31:00 UTC")).toBeVisible();
    await expect(page.getByText("没有活跃运行时")).toHaveCount(0);

    await refresh.click();
    await expect(page.getByText("没有活跃运行时")).toBeVisible();
    await expect(page.getByText("2026-02-01 12:32:00 UTC")).toBeVisible();
  });

  test("keeps runtime updates live while the CLI cannot identify the balance owner", async ({
    page,
  }) => {
    await page.addInitScript<DesktopSnapshot>(installDesktopHost, {
      preferences: { language: "zh-CN", appearance: "dark" },
      accounts: [],
      balanceSource: "unverified-account",
    });
    await page.goto("/");
    const usage = page.getByRole("button", { name: "用量" });
    await usage.click();
    const choice = page.getByRole("checkbox", { name: /官方 CLI/ });
    await expect(page.getByRole("status")).toContainText("已关闭");
    await choice.press("Space");
    await expect(page.getByRole("status")).toContainText("0.8.1 的余额输出不包含账号");
    await expect(page.getByText(/0 CU/)).toHaveCount(0);

    await page.evaluate<void, DesktopSnapshot["accounts"]>(
      (accounts) => {
        const host: Window & {
          __electrobun?: { receiveMessageFromHost(packet: unknown): void };
        } = window;
        host.__electrobun?.receiveMessageFromHost({
          type: "message",
          id: "overviewChanged",
          payload: accounts,
        });
      },
      [
        {
          id: "lab",
          label: "Lab",
          balance: { state: "unavailable" },
          runtimes: { state: "current", value: [{ id: "1", label: "A100", basic: "connected" }] },
          alerts: { state: "disconnected" },
        },
      ],
    );
    await page.getByRole("button", { name: "运行时" }).click();
    await expect(page.getByText("A100")).toBeVisible();
    await expect(page.getByText("基础监控：正常")).toBeVisible();
    await usage.click();
    await expect(choice).toBeChecked();
    await choice.uncheck();
    await expect(page.getByRole("status")).toContainText("已关闭");
  });

  test("keeps all six destinations in a keyboard-accessible left sidebar", async ({ page }) => {
    await page.goto("/");
    const navigation = page.getByRole("navigation");
    const sidebar = await navigation.boundingBox();
    const content = await page.getByRole("main").boundingBox();
    expect(sidebar!.x + sidebar!.width).toBeLessThanOrEqual(content!.x);

    for (const name of ["Overview", "Accounts", "Runtimes", "Usage", "Alerts", "Settings"]) {
      const item = navigation.getByRole("button", { name });
      await page.keyboard.press("Tab");
      await expect(item).toBeFocused();
      await expect(item).toBeInViewport();
      await expect(item).not.toHaveCSS("outline-style", "none");
      await page.keyboard.press("Enter");
      await expect(item).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    }
  });

  test("cancels read-only authorization by keyboard without adding a Colab account", async ({
    page,
  }) => {
    await page.addInitScript<DesktopSnapshot>(installDesktopHost, {
      preferences: { language: "zh-CN", appearance: "system" },
      accounts: [],
      authorization: "ready",
    });
    await page.goto("/");
    const add = page.getByRole("button", { name: "添加 Colab 账号" });
    await add.press("Enter");
    await expect(page.getByText(/系统浏览器中授予 Colab 只读权限/)).toBeVisible();
    await add.press("Enter");
    await page.getByRole("button", { name: "取消授权" }).press("Space");
    await expect(page.getByText(/已取消授权/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "尚未接入 Colab 账号" })).toBeVisible();
    await expect(add).toBeEnabled();
  });

  test("opens Accounts from the preview guide and returns by keyboard", async ({ page }) => {
    await page.goto("/");

    await expect(page).toHaveTitle("Co-Tray Desktop");
    const overview = page.getByRole("heading", { level: 1, name: "Overview" });
    const navigation = page.getByRole("navigation");
    const preview = page.getByText(/browser preview.*no desktop host/i);
    await expect(overview).toBeVisible();
    await expect(preview).toBeVisible();
    await expect(navigation.getByRole("button", { name: "Overview" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    const addAccount = page.getByRole("button", { name: "Add Colab account" });
    await addAccount.press("Enter");
    await expect(page.getByRole("heading", { level: 1, name: "Accounts" })).toBeVisible();
    await expect(preview).toBeVisible();
    await expect(navigation.getByRole("button", { name: "Accounts" })).toBeFocused();
    await expect(addAccount).toBeDisabled();

    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Space");
    await expect(overview).toBeVisible();
    await expect(addAccount).toBeVisible();
  });
});
