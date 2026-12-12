import type { DesktopRPC } from "../../shared/rpc.ts";

export function hasDesktopHost() {
  return typeof window !== "undefined" && typeof window.__electrobunWebviewId === "number";
}

async function connect() {
  const { Electroview } = await import("electrobun/view");
  const rpc = Electroview.defineRPC<DesktopRPC>({
    handlers: { requests: {}, messages: {} },
  });
  const electroview = new Electroview({ rpc });
  if (electroview.rpc === undefined) {
    throw new Error("Electrobun RPC transport is not initialized.");
  }
  return electroview.rpc;
}

let clientPromise: ReturnType<typeof connect> | null = null;

export async function getElectrobunClient() {
  if (!hasDesktopHost()) {
    return null;
  }
  clientPromise ??= connect();
  return clientPromise;
}
