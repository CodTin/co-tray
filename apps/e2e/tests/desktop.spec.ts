import { expect, test } from "@playwright/test";

test.describe("Desktop Renderer E2E", () => {
  test("renders Tailwind styles, updates counter, and displays runtime fallback", async ({
    page,
  }) => {
    await page.goto("/");

    await expect(page).toHaveTitle("Co-Tray Desktop");
    await expect(
      page.getByRole("heading", { name: "Co-Tray Desktop (Electrobun + React)" }),
    ).toBeVisible();

    const bodyBackground = await page
      .locator("body")
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    expect(bodyBackground).toBe("rgb(11, 16, 32)");

    await expect(page.getByText("0 interactions")).toBeVisible();
    await page.getByRole("button", { name: "Increment counter" }).click();
    await expect(page.getByText("1 interaction")).toBeVisible();

    await page.getByRole("button", { name: "Query Bun Runtime" }).click();
    await expect(page.getByText("Vite Renderer (No Electrobun Host)")).toBeVisible();
    await expect(page.getByText("browser-preview (unknown)")).toBeVisible();
  });
});
