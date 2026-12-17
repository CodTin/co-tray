import { test, expect } from "@playwright/test"

test("Web 默认页", async ({ page }) => {
  await page.goto("/")
  await expect(page.getByRole("heading", { name: "co-tray" })).toBeVisible()
  await expect(page.getByText("欢迎使用 co-tray。")).toBeVisible()
})
