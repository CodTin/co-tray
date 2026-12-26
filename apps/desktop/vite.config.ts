import { resolve } from "node:path"

import { readEnv } from "@co-tray/ui/env"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite-plus"

import { electrobunViteAliases } from "./.hutch/devkit/api/config/electrobun-vite"

export default defineConfig({
  base: "./",
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "validate-client-env",
      apply: "build",
      configResolved({ env }) {
        readEnv(env)
      },
    },
  ],
  resolve: { alias: electrobunViteAliases(resolve(import.meta.dirname, ".hutch/devkit")) },
  test: {
    projects: [
      {
        extends: true,
        test: { name: "desktop-core", environment: "node", include: ["tests/unit/**/*.test.ts"] },
      },
      {
        extends: true,
        test: { name: "desktop", environment: "jsdom", include: ["tests/unit/**/*.test.tsx"] },
      },
    ],
  },
  server: { host: "127.0.0.1", port: 5174, strictPort: true },
})
