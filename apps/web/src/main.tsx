import React from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '@co-tray/ui'
import '@co-tray/ui/theme.css'
import { readEnv } from '@co-tray/ui/env'
const env = readEnv(import.meta.env)
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App title={env.VITE_APP_TITLE} />
  </React.StrictMode>,
)
