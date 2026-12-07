import { expect, test } from "@playwright/test";

test.describe("Web App E2E", () => {
  test("renders Tailwind styles and increments the counter", async ({ page }) => {
    await page.goto("/");

    await expect(page).toHaveTitle("Co-Tray Web");
    await expect(page.getByRole("heading", { name: "Co-Tray Web (Vite+ + React)" })).toBeVisible();

    const bodyBackground = await page
      .locator("body")
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(bodyBackground).toBe("rgb(11, 16, 32)");

    await expect(page.getByText("0 interactions")).toBeVisible();
    await page.getByRole("button", { name: "Increment counter" }).click();
    await expect(page.getByText("1 interaction")).toBeVisible();
  });
});
