import { readEnv } from '@co-tray/ui/env'
import { resolve } from 'node:path'
import { defineConfig } from 'vite-plus'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { electrobunViteAliases } from './.hutch/devkit/api/config/electrobun-vite'

export default defineConfig({
  base: './',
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
  resolve: { alias: electrobunViteAliases(resolve(import.meta.dirname, '.hutch/devkit')) },
  test: { name: 'desktop', environment: 'jsdom', include: ['src/**/*.test.{ts,tsx}'] },
  server: { host: '127.0.0.1', port: 5174, strictPort: true },
})
