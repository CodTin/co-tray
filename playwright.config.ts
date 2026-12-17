import { defineConfig } from "@playwright/test"

const baseURL = "http://127.0.0.1:4183"
export default defineConfig({
  testDir: "e2e",
  use: { baseURL },
  webServer: {
    command: "pnpm --filter @co-tray/web dev --host 127.0.0.1 --port 4183 --strictPort",
    url: baseURL,
    env: { VITE_APP_TITLE: "co-tray" },
  },
})
