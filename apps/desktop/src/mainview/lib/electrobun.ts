import { APP_NAME } from "@co-tray/utils";

import type { DesktopRPC, DesktopRuntimeInfo } from "../../shared/rpc.ts";

type ElectrobunClient = {
  requestRuntimeInfo: () => Promise<DesktopRuntimeInfo>;
  logEvent: (event: string) => void;
};

let clientPromise: Promise<ElectrobunClient | null> | null = null;

async function getElectrobunClient(): Promise<ElectrobunClient | null> {
  if (typeof window === "undefined") {
    return null;
  }

  if (!("__electrobunWebviewId" in window) || window.__electrobunWebviewId === undefined) {
    return null;
  }

  if (clientPromise === null) {
    clientPromise = import("electrobun/view").then(({ Electroview }) => {
      const rpc = Electroview.defineRPC<DesktopRPC>({
        handlers: {
          requests: {},
          messages: {},
        },
      });
      const electroview = new Electroview({ rpc });

      return {
        requestRuntimeInfo: async () => {
          if (electroview.rpc === undefined) {
            throw new Error("Electrobun RPC transport is not initialized.");
          }
          return electroview.rpc.request.getRuntimeInfo();
        },
        logEvent: (event: string) => {
          electroview.rpc?.send.logEvent({ event });
        },
      };
    });
  }

  return clientPromise;
}

export async function fetchDesktopRuntimeInfo(): Promise<DesktopRuntimeInfo> {
  const client = await getElectrobunClient();
  if (client === null) {
    return {
      appName: APP_NAME,
      platform: "browser-preview",
      arch: "unknown",
      runtime: "Vite Renderer (No Electrobun Host)",
    };
  }

  const info = await client.requestRuntimeInfo();
  client.logEvent(`Fetched runtime info on ${info.platform}/${info.arch}`);
  return info;
}
