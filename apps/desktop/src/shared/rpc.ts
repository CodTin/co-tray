import type { RPCSchema } from "electrobun/bun";

export type DesktopRuntimeInfo = {
  readonly appName: string;
  readonly platform: string;
  readonly arch: string;
  readonly runtime: string;
};

export type DesktopRPC = {
  bun: RPCSchema<{
    requests: {
      getRuntimeInfo: {
        params: undefined;
        response: DesktopRuntimeInfo;
      };
    };
    messages: {
      logEvent: {
        event: string;
      };
    };
  }>;
  webview: RPCSchema<{
    requests: Record<never, { params: never; response: never }>;
    messages: Record<never, never>;
  }>;
};
