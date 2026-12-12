import type { RPCSchema } from "electrobun/bun";

import type { PreferenceChange, Preferences } from "./preferences.ts";

export type DesktopRPC = {
  bun: RPCSchema<{
    requests: {
      getPreferences: { params: undefined; response: Preferences };
      setPreference: { params: PreferenceChange; response: void };
    };
    messages: Record<never, never>;
  }>;
  webview: RPCSchema<{
    requests: Record<never, { params: never; response: never }>;
    messages: Record<never, never>;
  }>;
};
