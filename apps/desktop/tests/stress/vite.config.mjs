import { resolve } from "node:path"

import react from "@vitejs/plugin-react"
import { defineConfig } from "vite-plus"

export default defineConfig({
  root: resolve(import.meta.dirname, "../.."),
  plugins: [react()],
  resolve: { alias: { "electrobun/view": resolve(import.meta.dirname, "rpc.ts") } },
  server: { host: "127.0.0.1", port: 5188, strictPort: true },
})
