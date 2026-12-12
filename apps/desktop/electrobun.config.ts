import type { ElectrobunConfig } from "electrobun";

export default {
  app: {
    name: "Co-Tray",
    identifier: "dev.cotray.desktop",
    version: "0.0.1",
  },
  scripts: { postBuild: "set-minimum-macos.ts" },
  build: {
    bun: {
      entrypoint: "src/bun/index.ts",
    },
    copy: {
      "dist/index.html": "views/mainview/index.html",
      "dist/assets": "views/mainview/assets",
    },
  },
} satisfies ElectrobunConfig;
