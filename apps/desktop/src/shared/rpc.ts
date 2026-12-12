import type { RPCSchema } from "electrobun/bun";

export type DesktopRPC = {
  bun: RPCSchema<{
    requests: Record<never, { params: never; response: never }>;
    messages: Record<never, never>;
  }>;
  webview: RPCSchema<{
    requests: Record<never, { params: never; response: never }>;
    messages: Record<never, never>;
  }>;
};
