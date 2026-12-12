import { expect, test } from "@playwright/test";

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

    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Space");
    await expect(overview).toBeVisible();
    await expect(addAccount).toBeVisible();
  });
});
