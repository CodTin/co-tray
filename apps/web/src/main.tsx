import { App } from "@co-tray/ui"
import { readEnv } from "@co-tray/ui/env"
import React from "react"

import "@co-tray/ui/theme.css"
import { createRoot } from "react-dom/client"

const env = readEnv(import.meta.env)
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App title={env.VITE_APP_TITLE} />
  </React.StrictMode>,
)
