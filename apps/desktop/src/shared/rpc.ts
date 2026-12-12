import type { RPCSchema } from "electrobun/bun";

import type { Authorization } from "./accounts.ts";
import type { AlertEvent } from "./alerts.ts";
import type { BalanceSourceStatus } from "./balanceSource.ts";
import type { AccountSummary } from "./overview.ts";
import type { PreferenceChange, Preferences } from "./preferences.ts";
import type { RuntimeObservation } from "./runtimes.ts";
import type { BalanceHistory, BalanceQuery, BalanceSummary } from "./usage.ts";

export type DesktopRPC = {
  bun: RPCSchema<{
    requests: {
      getAlerts: { params: undefined; response: Array<AlertEvent> };
      getAuthorization: { params: undefined; response: Authorization };
      startAuthorization: { params: undefined; response: Authorization };
      cancelAuthorization: { params: undefined; response: void };
      getBalanceSummary: { params: undefined; response: BalanceSummary };
      getBalanceHistory: { params: BalanceQuery; response: BalanceHistory };
      getBalanceSource: { params: undefined; response: BalanceSourceStatus };
      setBalanceSourceEnabled: { params: boolean; response: BalanceSourceStatus };
      refreshRuntimes: { params: string; response: RuntimeObservation };
      getOverview: { params: undefined; response: Array<AccountSummary> };
      getPreferences: { params: undefined; response: Preferences };
      setPreference: { params: PreferenceChange; response: void };
    };
    messages: Record<never, never>;
  }>;
  webview: RPCSchema<{
    requests: Record<never, { params: never; response: never }>;
    messages: { authorizationChanged: Authorization; overviewChanged: Array<AccountSummary> };
  }>;
};
