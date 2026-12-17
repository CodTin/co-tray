import { rm } from "node:fs/promises"

for (const dir of [
  "apps/web/dist",
  "apps/desktop/dist",
  "apps/desktop/build",
  "apps/desktop/artifacts",
  "node_modules/.vite",
  "test-results",
  "coverage",
  "playwright-report",
]) {
  await rm(dir, { recursive: true, force: true })
}
