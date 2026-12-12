import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

import type { Authorization, Tier } from "../shared/accounts.ts";
import type { AccountSummary } from "../shared/overview.ts";
import type { RuntimeObservation } from "../shared/runtimes.ts";
import { AuthorizationError, authorize } from "./oauth.ts";
import type { DesktopClient, OAuthHost } from "./oauth.ts";
import { runtimeReader, runtimeTracker } from "./runtimes.ts";
import type { RuntimeEnded } from "./runtimes.ts";

export function desktopClient(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): DesktopClient | undefined {
  const id = env.CO_TRAY_GOOGLE_CLIENT_ID?.trim();
  const secret = env.CO_TRAY_GOOGLE_CLIENT_SECRET?.trim();
  if (
    platform !== "darwin" ||
    !id ||
    !/^[\w-]+\.apps\.googleusercontent\.com$/.test(id) ||
    !secret
  ) {
    return undefined;
  }
  return { id, secret };
}

type AccountHost = OAuthHost & {
  client?: DesktopClient;
  timeoutMs?: number;
  secrets: Pick<typeof Bun.secrets, "set" | "delete">;
  authorizationChanged: (status: Authorization) => void;
  overviewChanged: (accounts: Array<AccountSummary>) => void;
  runtimeEnded?: (event: RuntimeEnded) => void;
};

function withDatabase<T>(path: string, run: (db: Database) => T): T {
  try {
    mkdirSync(dirname(path), { recursive: true });
    using db = new Database(path, { create: true });
    db.run("CREATE TABLE IF NOT EXISTS colab_accounts (id TEXT PRIMARY KEY, tier TEXT NOT NULL)");
    return run(db);
  } catch {
    throw new AuthorizationError("storage");
  }
}

export function createAccounts(path: string, host: AccountHost) {
  let status: Authorization = host.client ? "ready" : "unconfigured";
  let pending: AbortController | undefined;
  const sessions = new Map<
    string,
    {
      expires: number;
      read: ReturnType<typeof runtimeReader>;
      track: ReturnType<typeof runtimeTracker>;
      verifiedSubject?: string;
    }
  >();

  // The current tier-only grant proves no external identity. Never substitute the local ID.
  function balanceAuthorization(id: string) {
    const session = sessions.get(id);
    if (!session?.verifiedSubject || session.expires <= Date.now()) {
      return undefined;
    }
    return {
      subject: session.verifiedSubject,
      isCurrent: () => sessions.get(id) === session && session.expires > Date.now(),
    };
  }

  function overview(db: Database): Array<AccountSummary> {
    const rows = db
      .query<{ id: string; tier: Tier }, []>("SELECT id, tier FROM colab_accounts ORDER BY rowid")
      .all();
    return rows.map(({ id, tier }) => ({
      id,
      tier,
      label: `Colab ${id.slice(0, 8)}`,
      authorization: (sessions.get(id)?.expires ?? 0) > Date.now() ? "connected" : "unverified",
      balance: { state: "unavailable" },
      runtimes: { state: "disconnected" },
      alerts: { state: "disconnected" },
    }));
  }

  async function connect(client: DesktopClient, signal: AbortSignal) {
    const { tier, refresh, session } = await authorize(client, host, signal);
    signal.throwIfAborted();
    const id = crypto.randomUUID();
    const key = { service: "dev.cotray.desktop.oauth", name: id };
    try {
      await host.secrets.set({ ...key, value: refresh });
    } catch {
      throw new AuthorizationError("keychain");
    }
    // Keychain writes cannot be interrupted. A late success must not commit a cancelled grant.
    try {
      signal.throwIfAborted();
      if (session.expires <= Date.now()) {
        throw new AuthorizationError("exchange");
      }
      sessions.set(id, {
        expires: session.expires,
        read: runtimeReader(id, session.token, host),
        track: runtimeTracker(id, host.runtimeEnded),
      });
      const accounts = withDatabase(path, (db) =>
        db.transaction(() => {
          db.run("INSERT INTO colab_accounts (id, tier) VALUES (?, ?)", [id, tier]);
          return overview(db);
        })(),
      );
      setTimeout(() => expire(id), session.expires - Date.now()).unref();
      return accounts;
    } catch (error) {
      sessions.delete(id);
      try {
        await host.secrets.delete(key);
      } catch {
        throw new AuthorizationError("cleanup");
      }
      throw error;
    }
  }

  function expire(id: string) {
    if (!sessions.delete(id)) {
      return;
    }
    if (status === "connected" && !sessions.size) {
      update("ready");
    }
    try {
      host.overviewChanged(withDatabase(path, overview));
    } catch {
      if (!pending) {
        update("storage");
      }
    }
  }

  function update(next: Authorization) {
    status = next;
    host.authorizationChanged(status);
  }
  const requests = {
    async refreshRuntimes(id: string): Promise<RuntimeObservation> {
      const session = sessions.get(id);
      if (!session || session.expires <= Date.now()) {
        return { state: "unauthorized" };
      }
      const result = await session.read();
      if (sessions.get(id) !== session) {
        return { state: "unauthorized" };
      }
      if (session.expires <= Date.now() || result.state === "unauthorized") {
        expire(id);
        return { state: "unauthorized" };
      }
      return session.track(result);
    },
    getOverview: () => withDatabase(path, overview),
    getAuthorization: () => status,
    startAuthorization(): Authorization {
      if (host.client && !pending) {
        const controller = new AbortController();
        pending = controller;
        const timer = setTimeout(
          () => controller.abort(new AuthorizationError("timeout")),
          host.timeoutMs ?? 180_000,
        );
        function finish(next: Authorization) {
          clearTimeout(timer);
          pending = undefined;
          update(next);
        }
        update("pending");
        void connect(host.client, controller.signal).then(
          (accounts) => {
            host.overviewChanged(accounts);
            finish("connected");
          },
          (error: unknown) => {
            const failure: unknown =
              error instanceof AuthorizationError && error.status === "cleanup"
                ? error
                : (controller.signal.reason ?? error);
            finish(failure instanceof AuthorizationError ? failure.status : "failed");
          },
        );
      }
      return status;
    },
    cancelAuthorization() {
      pending?.abort(new AuthorizationError("cancelled"));
    },
  };
  return { requests, balanceAuthorization };
}
