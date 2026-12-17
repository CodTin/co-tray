import { readEnv } from "@co-tray/ui/env"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite-plus"

export default defineConfig({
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
})
