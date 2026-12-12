import type { BalanceSourceStatus } from "../shared/balanceSource.ts";

type CliInfo = { installed: boolean; version?: string; nonInteractive?: boolean } | null;

export type VerifiedBalanceSample = Readonly<{
  accountId: string;
  balance: string;
  source: "official-cli";
  observedAt: number;
}>;

export type AuthorizationGrant = { subject: string; isCurrent: () => boolean };

export function verifiedAuthorization(
  authorization: (accountId: string) => AuthorizationGrant | undefined,
  accountId: string,
): AuthorizationGrant | null {
  const grant = authorization(accountId);
  return grant?.subject.trim() && grant.subject !== accountId && grant.isCurrent() ? grant : null;
}

type BalanceHost = {
  inspect?: () => CliInfo;
  timeoutMs?: number;
  authorization: (accountId: string) => AuthorizationGrant | undefined;
  reader?: {
    version: string;
    // A fresh generation on every CLI login/switch, not a separate identity query.
    session: symbol;
    // Only an adapter proving identity and usage together may return atomic evidence.
    read: (
      signal: AbortSignal,
      collection: symbol,
    ) => Promise<{
      exitCode: number;
      nonInteractive: boolean;
      evidence?: {
        kind: string;
        subject: string;
        session: symbol;
        collection: symbol;
        stdout: string;
      };
    }>;
  };
};

function capability(info: CliInfo, reader?: BalanceHost["reader"]): BalanceSourceStatus {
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
  if (reader && info.version && info.version === reader.version && info.nonInteractive === true) {
    return "ready";
  }
  return info.nonInteractive === false ? "interaction-required" : "unknown-version";
}

function inspectPath(): CliInfo {
  // Resolve the executable only. Even a version command may have side effects.
  return process.env.PATH ? { installed: Bun.which("colab") !== null } : null;
}

export function balanceSourceRequests(inspect: () => CliInfo = inspectPath) {
  return createBalanceSource({ inspect, authorization: () => undefined }).requests;
}

export function createBalanceSource({
  inspect = inspectPath,
  authorization,
  reader,
  timeoutMs = 10_000,
}: BalanceHost) {
  let status: BalanceSourceStatus = "disabled";
  const pending = new Map<string, AbortController>();
  const pendingBySubject = new Map<string, AbortController>();

  function checkCapability(): BalanceSourceStatus {
    try {
      return capability(inspect(), reader);
    } catch {
      return "unknown";
    }
  }

  const requests = {
    getBalanceSource: () => status,
    setBalanceSourceEnabled(enabled: boolean) {
      if (typeof enabled !== "boolean") {
        throw new TypeError("Expected a boolean CLI balance source choice");
      }
      for (const controller of pending.values()) {
        controller.abort();
      }
      for (const controller of pendingBySubject.values()) {
        controller.abort();
      }
      status = enabled ? checkCapability() : "disabled";
      return status;
    },
  };

  function stillReady() {
    if (status === "ready") {
      status = checkCapability();
    }
    return status === "ready";
  }

  async function collect(
    accountId: string,
    signal?: AbortSignal,
  ): Promise<VerifiedBalanceSample | null> {
    const deadline = performance.now() + timeoutMs;
    if (!reader || signal?.aborted || !stillReady()) {
      return null;
    }
    const controller = new AbortController();
    let subject: string | undefined;
    try {
      const grant = verifiedAuthorization(authorization, accountId);
      if (!grant) {
        return null;
      }
      subject = grant.subject;
      const session = reader.session;
      pending.get(accountId)?.abort();
      pendingBySubject.get(subject)?.abort();
      pending.set(accountId, controller);
      pendingBySubject.set(subject, controller);
      const remainingMs = deadline - performance.now();
      if (remainingMs <= 0 || signal?.aborted) {
        return null;
      }
      const signals = [controller.signal, AbortSignal.timeout(Math.ceil(remainingMs))];
      if (signal) {
        signals.push(signal);
      }
      const attempt = AbortSignal.any(signals);
      const stopped = new Promise<null>((resolve) => {
        attempt.addEventListener("abort", () => resolve(null), { once: true });
      });
      const collection = Symbol();
      const result = await Promise.race([reader.read(attempt, collection), stopped]);
      if (!result) {
        return null;
      }
      const { exitCode, nonInteractive, evidence } = result;
      if (
        attempt.aborted ||
        !stillReady() ||
        !grant.isCurrent() ||
        grant.subject !== subject ||
        exitCode !== 0 ||
        nonInteractive !== true ||
        evidence?.kind !== "atomic" ||
        evidence.collection !== collection ||
        evidence.subject !== subject ||
        typeof session !== "symbol" ||
        evidence.session !== session ||
        reader.session !== session
      ) {
        return null;
      }
      const usage =
        /^Current balance: (\d+\.\d{2}) compute units\r?\nUsage rate: (\d+\.\d{2})\/hr\r?\nActive assignments: (\d+)\r?\n?$/.exec(
          evidence.stdout,
        );
      if (
        !usage ||
        !Number.isFinite(Number(usage[1])) ||
        !Number.isFinite(Number(usage[2])) ||
        !Number.isSafeInteger(Number(usage[3]))
      ) {
        return null;
      }
      // Synchronous work can delay the timeout event until after this continuation.
      if (attempt.aborted || performance.now() >= deadline) {
        return null;
      }
      // Use Number only for range checks. History needs the exact decimal text.
      return { accountId, balance: usage[1], source: "official-cli", observedAt: Date.now() };
    } catch {
      return null;
    } finally {
      if (pending.get(accountId) === controller) {
        pending.delete(accountId);
      }
      if (subject && pendingBySubject.get(subject) === controller) {
        pendingBySubject.delete(subject);
      }
    }
  }

  return { requests, collect };
}
