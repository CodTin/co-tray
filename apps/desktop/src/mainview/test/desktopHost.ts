import type { Authorization } from "../../shared/accounts.ts";
import type { AlertEvent } from "../../shared/alerts.ts";
import type { BalanceSourceStatus } from "../../shared/balanceSource.ts";
import type { AccountSummary } from "../../shared/overview.ts";
import type { Preferences } from "../../shared/preferences.ts";
import type { RuntimeObservation } from "../../shared/runtimes.ts";
import type { BalanceHistory, BalanceSummary } from "../../shared/usage.ts";

export type DesktopSnapshot = {
  accounts: Array<AccountSummary>;
  alerts?: Array<AlertEvent> | null;
  preferences: Preferences;
  authorization?: Authorization;
  runtimeResponses?: Record<string, Array<RuntimeObservation>>;
  updateBeforeRead?: Array<AccountSummary>;
  balancePages?: Record<string, Array<BalanceHistory>>;
  balanceSummary?: BalanceSummary;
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
    balancePages,
    balanceSummary,
    balanceSource = "unknown",
    authorization = "unconfigured",
  }: DesktopSnapshot,
  bridge: { receiveMessageFromHost?: (packet: unknown) => void } = {},
  setGlobal: (key: string, value: unknown) => void = (key, value) =>
    Reflect.set(window, key, value),
) {
  let source: BalanceSourceStatus = Object.values(balancePages ?? {}).some(
    (pages) => pages[0]?.state === "current",
  )
    ? "ready"
    : "disabled";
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
      if (method === "getBalanceSummary") {
        const payload: BalanceSummary = balanceSummary ?? {
          balance: null,
          expiresAt: null,
          included: 0,
          total: accounts.length,
          accounts: accounts.map(({ id: accountId }) => ({
            accountId,
            state: "unobserved",
            last: null,
          })),
        };
        bridge.receiveMessageFromHost?.({
          type: "response",
          id,
          success: true,
          payload: structuredClone(payload),
        });
        return;
      }
      if (method === "getBalanceHistory" && "params" in packet) {
        const query = packet.params;
        if (
          query &&
          typeof query === "object" &&
          "accountId" in query &&
          typeof query.accountId === "string"
        ) {
          const pages = balancePages?.[query.accountId];
          const before = "before" in query ? query.before : undefined;
          const payload = pages?.find((_, i) => pages[i - 1]?.nextBefore === before) ?? {
            state: "unobserved",
            last: null,
            history: [],
          };
          bridge.receiveMessageFromHost?.({ type: "response", id, success: true, payload });
          return;
        }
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
