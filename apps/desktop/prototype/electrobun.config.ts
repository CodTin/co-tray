import type { ElectrobunConfig } from "electrobun";

export default {
  app: { name: "TrayPrototype", identifier: "dev.cotray.prototype", version: "0.0.1" },
  scripts: { postBuild: "set-minimum-macos.ts" },
  build: { bun: { entrypoint: "tray.ts" } },
  runtime: { exitOnLastWindowClosed: false },
} satisfies ElectrobunConfig;
