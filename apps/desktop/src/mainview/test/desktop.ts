import { vi } from "vite-plus/test";

import type { AccountSummary } from "../../shared/overview.ts";
import { defaults } from "../../shared/preferences.ts";

// Electroview registers its receiver once per window, not per render.
const bridge = {};

export function desktop(accounts: Array<AccountSummary>) {
  vi.stubGlobal("__electrobunWebviewId", 1);
  vi.stubGlobal("__electrobun", bridge);
  vi.stubGlobal("__electrobunHostBridge", {
    postMessage(message: string) {
      const packet: unknown = JSON.parse(message);
      if (!packet || typeof packet !== "object" || !("id" in packet) || !("method" in packet)) {
        throw new Error("Expected a desktop RPC request");
      }
      const { id, method } = packet;
      window.__electrobun?.receiveMessageFromHost?.({
        type: "response",
        id,
        success: method === "getOverview" || method === "getPreferences",
        payload: method === "getOverview" ? accounts : defaults,
      });
    },
  });
}
