import type { ElectrobunConfig } from "electrobun"

import { APP_VERSION } from "./src/app-info"

const iconset = "assets/CoTray.iconset"
const desktopIcon = `${iconset}/icon_512x512.png`

export default {
  scripts: {
    preBuild: "./scripts/build-view.mjs",
    ...(process.platform === "darwin"
      ? { postBuild: "./scripts/sign-notification-worker.mjs" }
      : {}),
  },
  app: { name: "CoTray", identifier: "dev.cotray.app", version: APP_VERSION },
  runtime: { activateOnLaunch: false, exitOnLastWindowClosed: false },
  build: {
    mainProcess: "bun",
    bun: { entrypoint: process.env.CO_TRAY_BUILD_ENTRY ?? "src/bun/index.ts" },
    mac: { icons: iconset },
    win: { icon: desktopIcon },
    linux: { icon: desktopIcon },
    watch: ["src/renderer", "index.html", "../../packages/ui/src"],
    watchIgnore: ["dist/**"],
    copy: {
      dist: "views/main",
      ...(process.platform === "darwin"
        ? {
            ".cache/notifications.dylib": "native/notifications.dylib",
            ".cache/keychain.dylib": "native/keychain.dylib",
            ".cache/proxy.dylib": "native/proxy.dylib",
          }
        : {}),
    },
  },
} satisfies ElectrobunConfig
