import type { Authorization } from "../../shared/accounts.ts";
import type { AlertEvent } from "../../shared/alerts.ts";
import type { BalanceSourceStatus } from "../../shared/balanceSource.ts";
import type { AccountSummary } from "../../shared/overview.ts";
import type { Preferences } from "../../shared/preferences.ts";
import type { RuntimeObservation } from "../../shared/runtimes.ts";

export type DesktopSnapshot = {
  accounts: Array<AccountSummary>;
  alerts?: Array<AlertEvent> | null;
  preferences: Preferences;
  authorization?: Authorization;
  runtimeResponses?: Record<string, Array<RuntimeObservation>>;
  updateBeforeRead?: Array<AccountSummary>;
  balanceSource?: Exclude<BalanceSourceStatus, "disabled">;
};

// Playwright serializes this function without its module scope.
export function installDesktopHost(
  {
    accounts,
    alerts = [],
    preferences,
    updateBeforeRead,
    runtimeResponses,
    balanceSource = "unknown",
    authorization = "unconfigured",
  }: DesktopSnapshot,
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
      if (
        method === "getAuthorization" ||
        method === "startAuthorization" ||
        method === "cancelAuthorization"
      ) {
        if (method !== "getAuthorization" && authorization !== "unconfigured") {
          authorization = method === "startAuthorization" ? "pending" : "cancelled";
          bridge.receiveMessageFromHost?.({
            type: "message",
            id: "authorizationChanged",
            payload: authorization,
          });
        }
        bridge.receiveMessageFromHost?.({
          type: "response",
          id,
          success: true,
          payload: method === "cancelAuthorization" ? undefined : authorization,
        });
        return;
      }
      if (method === "getAlerts") {
        bridge.receiveMessageFromHost?.({
          type: "response",
          id,
          success: alerts !== null,
          payload: alerts,
        });
        return;
      }
      if (method === "refreshRuntimes" && "params" in packet && typeof packet.params === "string") {
        const payload = runtimeResponses?.[packet.params]?.shift();
        bridge.receiveMessageFromHost?.({ type: "response", id, success: !!payload, payload });
        return;
      }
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
