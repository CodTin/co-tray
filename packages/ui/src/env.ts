import { createEnv } from "@t3-oss/env-core"
import { z } from "zod"

export function readEnv(runtimeEnv: Record<string, string | undefined>) {
  return createEnv({
    clientPrefix: "VITE_",
    client: { VITE_APP_TITLE: z.string().trim().min(1).default("co-tray") },
    runtimeEnv,
  })
}
