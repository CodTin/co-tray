import type { BalanceSourceStatus } from "../shared/balanceSource.ts";

type CliInfo = { installed: boolean; version?: string; nonInteractive?: boolean } | null;

function capability(info: CliInfo): BalanceSourceStatus {
  if (!info) {
    return "unknown";
  }
  if (!info.installed) {
    return "not-found";
  }
  // CLI 0.8.1 usage has no account identity. A separate whoami cannot bind the response.
  if (info.version === "0.8.1") {
    return "unverified-account";
  }
  return info.nonInteractive === false ? "interaction-required" : "unknown-version";
}

function inspectPath(): CliInfo {
  // Resolve the executable only. Even a version command may have side effects.
  return process.env.PATH ? { installed: Bun.which("colab") !== null } : null;
}

export function balanceSourceRequests(inspect: () => CliInfo = inspectPath) {
  let status: BalanceSourceStatus = "disabled";
  return {
    getBalanceSource: () => status,
    setBalanceSourceEnabled(enabled: boolean) {
      if (typeof enabled !== "boolean") {
        throw new TypeError("Expected a boolean CLI balance source choice");
      }
      try {
        status = enabled ? capability(inspect()) : "disabled";
      } catch {
        status = "unknown";
      }
      return status;
    },
  };
}
