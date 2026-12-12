import type { RPCSchema } from "electrobun/bun";

import type { BalanceSourceStatus } from "./balanceSource.ts";
import type { AccountSummary } from "./overview.ts";
import type { PreferenceChange, Preferences } from "./preferences.ts";

export type DesktopRPC = {
  bun: RPCSchema<{
    requests: {
      getBalanceSource: { params: undefined; response: BalanceSourceStatus };
      setBalanceSourceEnabled: { params: boolean; response: BalanceSourceStatus };
      getOverview: { params: undefined; response: Array<AccountSummary> };
      getPreferences: { params: undefined; response: Preferences };
      setPreference: { params: PreferenceChange; response: void };
    };
    messages: Record<never, never>;
  }>;
  webview: RPCSchema<{
    requests: Record<never, { params: never; response: never }>;
    messages: { overviewChanged: Array<AccountSummary> };
  }>;
};
