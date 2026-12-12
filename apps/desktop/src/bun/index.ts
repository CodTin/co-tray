import { join } from "node:path";

import { APP_NAME } from "@co-tray/utils";
import { BrowserView, BrowserWindow, BuildConfig, Utils } from "electrobun/bun";

import type { DesktopRPC } from "../shared/rpc.ts";
import { balanceSourceRequests } from "./balanceSource.ts";
import { preferenceRequests } from "./preferences.ts";

const DEV_SERVER_URL = "http://localhost:5174";
const BUNDLED_VIEW_URL = "views://mainview/index.html";

async function resolveMainViewUrl(): Promise<string> {
  if (BuildConfig.getSync().isPackaged) {
    return BUNDLED_VIEW_URL;
  }

  try {
    const response = await fetch(DEV_SERVER_URL, { method: "HEAD" });
    if (response.ok) {
      console.log(`Vite HMR server detected at ${DEV_SERVER_URL}`);
      return DEV_SERVER_URL;
    }
  } catch {
    // Dev server is not running; load bundled view assets instead.
  }

  return BUNDLED_VIEW_URL;
}

const rpc = BrowserView.defineRPC<DesktopRPC>({
  handlers: {
    requests: {
      ...balanceSourceRequests(),
      ...preferenceRequests(join(Utils.paths.userData, "desktop.sqlite")),
      getOverview: () => [],
    },
    messages: {},
  },
});

const mainViewUrl = await resolveMainViewUrl();

const mainWindow = new BrowserWindow({
  title: APP_NAME,
  url: mainViewUrl,
  frame: {
    width: 1080,
    height: 720,
    x: 160,
    y: 120,
  },
  rpc,
});

console.log(`${mainWindow.title} desktop window initialized (${mainViewUrl})`);
