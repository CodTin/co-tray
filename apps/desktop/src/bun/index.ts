import { join } from "node:path";

import { APP_NAME } from "@co-tray/utils";
import { BrowserView, BrowserWindow, BuildConfig, Utils } from "electrobun/bun";

import type { DesktopRPC } from "../shared/rpc.ts";
import { createAccounts, desktopClient } from "./accounts.ts";
import { createAlerts } from "./alerts.ts";
import { preferenceRequests } from "./preferences.ts";
import { createUsage } from "./usage.ts";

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

// A window can close mid-grant. The next window reads the current snapshots via RPC.
async function publish(send: () => void | PromiseLike<void>) {
  try {
    await send();
  } catch {
    // Transport failure must not turn a committed account into a failed authorization.
  }
}

const path = join(Utils.paths.userData, "desktop.sqlite");
const alerts = createAlerts(path);
const accounts = createAccounts(path, {
  runtimeEnded: alerts.runtimeEnded,
  client: desktopClient(process.platform, process.env),
  open: Utils.openExternal,
  send: (request) => fetch(request),
  secrets: Bun.secrets,
  authorizationChanged: (status) => {
    void publish(() => rpc.send.authorizationChanged(status));
  },
  overviewChanged: (summary) => {
    void publish(() => rpc.send.overviewChanged(summary));
  },
});
const usage = createUsage(path, {
  accounts: accounts.requests.getOverview,
  authorization: (id) => accounts.balanceAuthorization(id),
});
const rpc = BrowserView.defineRPC<DesktopRPC>({
  handlers: {
    requests: {
      ...usage.requests,
      ...preferenceRequests(path),
      ...accounts.requests,
      ...alerts.requests,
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
