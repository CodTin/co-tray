import { readEnv } from '@co-tray/ui/env'
import { defineConfig } from 'vite-plus'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'validate-client-env',
      apply: 'build',
      configResolved({ env }) {
        readEnv(env)
      },
    },
  ],
})
