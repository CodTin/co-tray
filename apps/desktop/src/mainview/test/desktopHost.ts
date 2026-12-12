import type { BalanceSourceStatus } from "../../shared/balanceSource.ts";
import type { AccountSummary } from "../../shared/overview.ts";
import type { Preferences } from "../../shared/preferences.ts";

export type DesktopSnapshot = {
  accounts: Array<AccountSummary>;
  preferences: Preferences;
  updateBeforeRead?: Array<AccountSummary>;
  balanceSource?: Exclude<BalanceSourceStatus, "disabled">;
};

// Playwright serializes this function without its module scope.
export function installDesktopHost(
  { accounts, preferences, updateBeforeRead, balanceSource = "unknown" }: DesktopSnapshot,
  bridge: { receiveMessageFromHost?: (packet: unknown) => void } = {},
  setGlobal: (key: string, value: unknown) => void = (key, value) =>
    Reflect.set(window, key, value),
) {
  let source: BalanceSourceStatus = "disabled";
  setGlobal("__electrobunWebviewId", 1);
  setGlobal("__electrobun", bridge);
  setGlobal("__electrobunHostBridge", {
    postMessage(message: string) {
      const packet: unknown = JSON.parse(message);
      if (!packet || typeof packet !== "object" || !("id" in packet) || !("method" in packet)) {
        throw new Error("Expected a desktop RPC request");
      }
      const { id, method } = packet;
      if (method === "getBalanceSource" || method === "setBalanceSourceEnabled") {
        if (method === "setBalanceSourceEnabled") {
          source = "params" in packet && packet.params === true ? balanceSource : "disabled";
        }
        bridge.receiveMessageFromHost?.({ type: "response", id, success: true, payload: source });
        return;
      }
      if (method === "getOverview" && updateBeforeRead) {
        bridge.receiveMessageFromHost?.({
          type: "message",
          id: "overviewChanged",
          payload: updateBeforeRead,
        });
      }
      bridge.receiveMessageFromHost?.({
        type: "response",
        id,
        success: method === "getOverview" || method === "getPreferences",
        payload: method === "getOverview" ? accounts : preferences,
      });
    },
  });
}
