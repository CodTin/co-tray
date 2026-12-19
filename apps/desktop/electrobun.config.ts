import type { ElectrobunConfig } from "electrobun"

export default {
  scripts: { preBuild: "./scripts/build-view.mjs" },
  app: { name: "CoTray", identifier: "dev.cotray.app", version: "0.0.1" },
  runtime: { activateOnLaunch: false, exitOnLastWindowClosed: false },
  build: {
    mainProcess: "bun",
    bun: { entrypoint: process.env.CO_TRAY_BUILD_ENTRY ?? "src/bun/index.ts" },
    watch: ["src/renderer", "index.html", "../../packages/ui/src"],
    watchIgnore: ["dist/**"],
    copy: { dist: "views/main" },
  },
} satisfies ElectrobunConfig
