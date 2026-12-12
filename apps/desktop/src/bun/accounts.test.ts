import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { Authorization } from "../shared/accounts.ts";
import type { AccountSummary } from "../shared/overview.ts";
import { createAccounts, desktopClient } from "./accounts.ts";
import { createAlerts } from "./alerts.ts";
import type { RuntimeEnded } from "./runtimes.ts";

const scope = "https://www.googleapis.com/auth/colaboratory.readonly";
const client = { id: "desktop.apps.googleusercontent.com", secret: "mock-client-secret" };
const tokens = {
  access_token: "mock-access",
  refresh_token: "mock-refresh",
  scope,
  token_type: "Bearer",
  expires_in: 3600,
};

test.each(["denied", "cancelled", "timeout"])(
  "%s closes the callback and never creates an account",
  async (reason) => {
    using app = fixture(true, reason === "timeout" ? 100 : undefined);
    const callback = await app.start();
    if (reason === "denied") {
      callback.searchParams.delete("code");
      callback.searchParams.set("error", "access_denied");
      expect((await fetch(callback)).status).toBe(403);
    } else if (reason === "cancelled") {
      app.requests.cancelAuthorization();
    }
    expect(await app.finished.promise).toBe(reason);
    expect(await fetch(callback).catch(() => null)).toBeNull();
    expect(app.calls).toHaveLength(0);
    expect(app.vault.size).toBe(0);
    expect(app.requests.getOverview()).toEqual([]);
  },
);

function fixture(configured = true, timeoutMs?: number) {
  const directory = mkdtempSync(join(tmpdir(), "co-tray-accounts-"));
  const path = join(directory, "desktop.sqlite");
  let browser = Promise.withResolvers<URL>();
  let finished = Promise.withResolvers<Authorization>();
  const updates: Array<Array<AccountSummary>> = [];
  const vault = new Map<string, string>();
  const calls: Array<Request> = [];
  const ended: Array<RuntimeEnded> = [];
  const alerts = createAlerts(path);
  const host = {
    runtimeEnded(event: RuntimeEnded) {
      ended.push(event);
      return alerts.runtimeEnded(event);
    },
    timeoutMs,
    client: configured ? client : undefined,
    open(url: string) {
      browser.resolve(new URL(url));
      return true;
    },
    async send(request: Request) {
      calls.push(request);
      if (request.url === "https://oauth2.googleapis.com/token") {
        const form = new URLSearchParams(await request.clone().text());
        const challenge = createHash("sha256")
          .update(form.get("code_verifier") ?? "")
          .digest("base64url");
        if (
          form.get("code") !== "mock-code" ||
          (await browser.promise).searchParams.get("code_challenge") !== challenge
        ) {
          return Response.json({ error: "invalid_grant" }, { status: 400 });
        }
        return Response.json(tokens);
      }
      if (
        request.url === "https://colaboratory.googleapis.com/v1beta/subscription?fields=tier" &&
        request.headers.get("authorization") === "Bearer mock-access"
      ) {
        return Response.json({ tier: "SUBSCRIPTION_TIER_PRO", name: "private" });
      }
      throw new Error("Unexpected request");
    },
    secrets: {
      async set({ name, value }: { name: string; value: string }) {
        vault.set(name, value);
      },
      async delete({ name }: { name: string }) {
        return vault.delete(name);
      },
    },
    authorizationChanged(status: Authorization) {
      if (status !== "pending") {
        finished.resolve(status);
      }
    },
    overviewChanged(accounts: Array<AccountSummary>) {
      updates.push(accounts);
    },
  };
  const { requests, balanceAuthorization } = createAccounts(path, host);
  return {
    requests: { ...requests, ...alerts.requests },
    balanceAuthorization,
    ended,
    path,
    updates,
    get browser() {
      return browser;
    },
    get finished() {
      return finished;
    },
    calls,
    vault,
    host,
    async start() {
      browser = Promise.withResolvers<URL>();
      finished = Promise.withResolvers<Authorization>();
      expect(requests.startAuthorization()).toBe("pending");
      const url = await browser.promise;
      const callback = new URL(url.searchParams.get("redirect_uri")!);
      callback.searchParams.set("state", url.searchParams.get("state")!);
      callback.searchParams.set("code", "mock-code");
      return callback;
    },
    [Symbol.dispose]() {
      requests.cancelAuthorization();
      chmodSync(directory, 0o755);
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

test("refreshes only the selected account's runtime list without exposing names or connection details", async () => {
  using app = fixture();
  await fetch(await app.start());
  expect(await app.finished.promise).toBe("connected");
  const [{ id }] = app.requests.getOverview();
  const calls: Array<Request> = [];
  app.host.send = async (request) => {
    calls.push(request);
    return Response.json({
      runtimes: [
        {
          name: "runtimes/private-instance",
          runtimeSpec: {
            accelerator: "T4",
            variant: "VARIANT_GPU",
            shape: "SHAPE_STANDARD",
            secret: "private",
          },
          connectionInfo: { token: "private", url: "https://private.invalid" },
        },
      ],
    });
  };
  const result = await app.requests.refreshRuntimes(id);
  expect(calls).toHaveLength(1);
  expect(calls[0].method).toBe("GET");
  expect(calls[0].url).toBe(
    "https://colaboratory.googleapis.com/v1beta/runtimes?fields=runtimes(name,runtimeSpec(accelerator,variant,shape))",
  );
  expect(calls[0].redirect).toBe("error");
  expect(calls[0].headers.get("authorization")).toBe("Bearer mock-access");
  expect(result).toEqual({
    state: "complete",
    accountId: id,
    sequence: 1,
    observedAt: expect.any(String),
    runtimes: [
      {
        id: expect.stringMatching(/^[a-f0-9]{64}$/),
        accelerator: "T4",
        variant: "GPU",
        shape: "STANDARD",
        observedMs: 0,
      },
    ],
  });
  expect(JSON.stringify(result) + readFileSync(app.path, "latin1")).not.toMatch(/private|mock-/);
});

test("keeps usable sightings from incomplete lists without claiming empty or leaking unknown hardware", async () => {
  using app = fixture();
  await fetch(await app.start());
  expect(await app.finished.promise).toBe("connected");
  const [{ id }] = app.requests.getOverview();
  async function read(body: unknown, status = 200) {
    app.host.send = async () => Response.json(body, { status });
    return app.requests.refreshRuntimes(id);
  }
  const item = {
    name: "from-web",
    runtimeSpec: {
      accelerator: "mock-access",
      variant: "private",
      shape: "https://private.invalid",
    },
  };
  const result = await read({
    runtimes: [item, null, { name: "  " }, item, { name: "from-vscode" }],
  });
  expect(result.state).toBe("partial");
  if (result.state !== "partial") {
    throw new Error("Missing sightings");
  }
  expect(result.runtimes).toHaveLength(2);
  expect(result.runtimes[0]).toMatchObject({ accelerator: null, variant: null, shape: null });
  expect(JSON.stringify(result)).not.toMatch(/mock-|private|from-/);
  expect((await read({ runtimes: [item] })).state).toBe("complete");
  expect((await read({ runtimes: [item, item] })).state).toBe("partial");
  expect(
    (await read({ runtimes: [{ name: "from-device", runtimeSpec: { variant: [] } }] })).state,
  ).toBe("partial");
  expect((await read({ runtimes: [], nextPageToken: "private" })).state).toBe("partial");
  expect((await read({ runtimes: [] }, 206)).state).toBe("failed");
  for (const body of [{}, null, { runtimes: null }, { runtimes: [{ name: " " }, {}] }]) {
    expect((await read(body)).state).toBe("failed");
  }
  const missing = await read({ runtimes: [] });
  expect(missing).toMatchObject({ state: "complete" });
  if (!("runtimes" in missing)) {
    throw new Error("Missing list");
  }
  expect(missing.runtimes).toHaveLength(3);
  expect(missing.runtimes.every((runtime) => runtime.pendingConfirmation !== undefined)).toBe(true);
  const returned = await read({ runtimes: [item] });
  expect(returned).toMatchObject({ state: "complete", runtimes: [{ id: result.runtimes[0].id }] });
  if (!("runtimes" in returned)) {
    throw new Error("Missing list");
  }
  expect(returned.runtimes[0].pendingConfirmation).toBeUndefined();
  expect(await read({ runtimes: [] })).toMatchObject({
    runtimes: [{ id: result.runtimes[0].id, pendingConfirmation: true }],
  });
});

test("orders observations by request, discards late lists and measures only the observed interval", async () => {
  using app = fixture();
  await fetch(await app.start());
  expect(await app.finished.promise).toBe("connected");
  const [{ id }] = app.requests.getOverview();
  const late = Promise.withResolvers<Response>();
  app.host.send = () => late.promise;
  const old = app.requests.refreshRuntimes(id);
  app.host.send = async () => Response.json({ runtimes: [{ name: "from-cli" }] });
  const first = await app.requests.refreshRuntimes(id);
  expect(first).toMatchObject({ state: "complete", sequence: 2 });
  late.resolve(Response.json({ runtimes: [] }));
  expect(await old).toEqual({ state: "superseded", accountId: id, sequence: 1 });
  await Bun.sleep(10);
  const second = await app.requests.refreshRuntimes(id);
  if (!("runtimes" in first && "runtimes" in second)) {
    throw new Error("Missing sightings");
  }
  expect(second.runtimes[0].id).toBe(first.runtimes[0].id);
  expect(second.runtimes[0].observedMs).toBeGreaterThan(0);
  expect(second.runtimes[0].observedMs).toBe(
    Date.parse(second.observedAt) - Date.parse(first.observedAt),
  );
});

test("isolates identical runtime names and rejected sessions across accounts", async () => {
  using app = fixture();
  await fetch(await app.start());
  expect(await app.finished.promise).toBe("connected");
  app.host.send = async (request) =>
    request.method === "POST"
      ? Response.json({ ...tokens, access_token: "second" })
      : Response.json({ tier: "SUBSCRIPTION_TIER_FREE" });
  await fetch(await app.start());
  expect(await app.finished.promise).toBe("connected");
  const [{ id: a }, { id: b }] = app.requests.getOverview();
  const calls: Array<string | null> = [];
  let status = 200;
  app.host.send = async (request) => {
    const header = request.headers.get("authorization");
    calls.push(header);
    return Response.json(
      { runtimes: [{ name: "same" }] },
      { status: header === "Bearer second" ? 200 : status },
    );
  };
  const refresh = app.requests.refreshRuntimes;
  const first = await refresh(a);
  const second = await refresh(b);
  if (!("runtimes" in first && "runtimes" in second)) {
    throw new Error("Missing sightings");
  }
  expect(first.runtimes[0].id).not.toBe(second.runtimes[0].id);
  status = 503;
  expect((await refresh(a)).state).toBe("failed");
  status = 401;
  expect((await refresh(a)).state).toBe("unauthorized");
  expect((await refresh(a)).state).toBe("unauthorized");
  expect((await refresh("https://private.invalid")).state).toBe("unauthorized");
  expect((await refresh(b)).state).toBe("complete");
  expect(calls).toEqual([
    "Bearer mock-access",
    "Bearer second",
    "Bearer mock-access",
    "Bearer mock-access",
    "Bearer second",
  ]);
  expect(app.updates.at(-1)?.map((account) => account.authorization)).toEqual([
    "unverified",
    "connected",
  ]);
});

test("confirms one end per lifecycle, isolated by account even when a name is reassigned", async () => {
  using app = fixture();
  for (let i = 0; i < 2; i++) {
    await fetch(await app.start());
    expect(await app.finished.promise).toBe("connected");
  }
  const [{ id: a }, { id: b }] = app.requests.getOverview();
  const { getAlerts } = app.requests;
  async function list(id: string, present: boolean) {
    app.host.send = async () => Response.json({ runtimes: present ? [{ name: "same" }] : [] });
    const result = await app.requests.refreshRuntimes(id);
    if (result.state !== "complete") {
      throw new Error("Missing list");
    }
    return result;
  }
  const first = await list(a, true);
  const other = await list(b, true);
  const pending = await list(a, false);
  expect(pending.runtimes).toMatchObject([
    {
      ...first.runtimes[0],
      pendingConfirmation: true,
      lastSeenAt: first.observedAt,
    },
  ]);
  await list(b, false);
  expect(app.ended).toEqual([]);
  expect(getAlerts()).toEqual([]);
  const confirmed = await list(a, false);
  expect(confirmed.runtimes).toEqual([]);
  await list(a, false);
  expect(getAlerts()).toMatchObject([
    { accountId: a, runtimeId: first.runtimes[0].id, observedAt: confirmed.observedAt },
  ]);
  expect(app.ended).toEqual([
    {
      accountId: a,
      runtimeId: first.runtimes[0].id,
      lifecycleId: expect.any(String),
      confirmedAt: confirmed.observedAt,
    },
  ]);
  expect((await list(b, true)).runtimes[0].id).toBe(other.runtimes[0].id);
  await Bun.sleep(5);
  const reassigned = await list(a, true);
  expect(reassigned.runtimes[0].observedMs).toBe(0);
  expect(reassigned.runtimes[0].pendingConfirmation).toBeUndefined();
  await list(a, false);
  expect(app.ended).toHaveLength(1);
  await list(a, false);
  expect(app.ended).toHaveLength(2);
  expect(app.ended[1].lifecycleId).not.toBe(app.ended[0].lifecycleId);
  await list(b, false);
  await list(b, false);
  const history = getAlerts();
  expect(history.map(({ accountId }) => accountId)).toEqual([b, a, a]);
  expect(new Set(history.map(({ id }) => id)).size).toBe(3);
  expect(JSON.stringify(history)).not.toMatch(/same|mock-|private/);
  expect(app.requests).not.toHaveProperty("runtimeEnded");
});

test("reports blocked writes and retries all confirmed ends without another runtime read", async () => {
  using app = fixture();
  await fetch(await app.start());
  expect(await app.finished.promise).toBe("connected");
  const [{ id }] = app.requests.getOverview();
  const { refreshRuntimes, getAlerts } = app.requests;
  app.host.send = async () => Response.json({ runtimes: [{ name: "one" }, { name: "two" }] });
  await refreshRuntimes(id);
  app.host.send = async () => Response.json({ runtimes: [] });
  await refreshRuntimes(id);
  expect(getAlerts()).toEqual([]);
  using writer = new Database(app.path);
  writer.run("BEGIN IMMEDIATE");
  const result = await refreshRuntimes(id);
  expect(result).toMatchObject({ state: "complete", runtimes: [], alertsPending: true });
  expect(getAlerts).toThrow("Alert storage unavailable");
  writer.run("ROLLBACK");
  const saved = getAlerts();
  expect(saved).toHaveLength(2);
  expect(saved.map(({ observedAt }) => observedAt)).toEqual(
    app.ended.map(({ confirmedAt }) => confirmedAt),
  );
  expect(new Set(saved.map(({ runtimeId }) => runtimeId)).size).toBe(2);
  expect(createAlerts(app.path).requests.getAlerts()).toEqual(saved);
});

test("recovers locked runtime-ended alerts after restart and avoids confirming completion when storage is unwritable", async () => {
  using app = fixture();
  await fetch(await app.start());
  expect(await app.finished.promise).toBe("connected");
  const [{ id }] = app.requests.getOverview();
  const { refreshRuntimes } = app.requests;

  app.host.send = async () => Response.json({ runtimes: [{ name: "one" }] });
  await refreshRuntimes(id);
  app.host.send = async () => Response.json({ runtimes: [] });
  await refreshRuntimes(id);

  // Lock DB during 2nd complete miss, release, then restart before getAlerts() runs.
  using writer = new Database(app.path);
  writer.run("BEGIN IMMEDIATE");
  const pendingResult = await refreshRuntimes(id);
  expect(pendingResult).toMatchObject({ state: "complete", runtimes: [], alertsPending: true });
  writer.run("ROLLBACK");

  const restarted = createAlerts(app.path);
  const recovered = restarted.requests.getAlerts();
  expect(recovered).toHaveLength(1);
  expect(recovered[0]).toMatchObject({ accountId: id, type: "runtime-ended", severity: "warning" });
  expect(createAlerts(app.path).requests.getAlerts()).toEqual(recovered);

  // Start a new lifecycle, miss once, then make storage completely unwritable on 2nd miss.
  app.host.send = async () => Response.json({ runtimes: [{ name: "two" }] });
  await refreshRuntimes(id);
  app.host.send = async () => Response.json({ runtimes: [] });
  await refreshRuntimes(id);

  chmodSync(app.path, 0o444);
  chmodSync(dirname(app.path), 0o555);
  let caught: unknown;
  try {
    await refreshRuntimes(id);
  } catch (error) {
    caught = error;
  } finally {
    chmodSync(dirname(app.path), 0o755);
    chmodSync(app.path, 0o644);
  }
  expect(caught).toBeInstanceOf(Error);
  expect(caught instanceof Error ? caught.message : caught).toBe("Alert storage unavailable");

  // Because completion was not falsely confirmed, retrying after storage recovers confirms & records once.
  const confirmed = await refreshRuntimes(id);
  expect(confirmed).toMatchObject({ state: "complete", runtimes: [] });
  expect(confirmed).not.toHaveProperty("alertsPending");
  expect(app.requests.getAlerts()).toHaveLength(2);
});

test("clears a reappearing runtime's pending end even when another runtime's alert write fails, and records only the ended one after restart", async () => {
  using app = fixture();
  await fetch(await app.start());
  expect(await app.finished.promise).toBe("connected");
  const [{ id }] = app.requests.getOverview();
  const { refreshRuntimes, getAlerts } = app.requests;

  // 1) [A, B]
  app.host.send = async () => Response.json({ runtimes: [{ name: "one" }, { name: "two" }] });
  const first = await refreshRuntimes(id);
  if (first.state !== "complete") {
    throw new Error("Missing runtimes");
  }
  const [runtimeA, runtimeB] = first.runtimes;

  // 2) [] -> both pending confirmation
  app.host.send = async () => Response.json({ runtimes: [] });
  const second = await refreshRuntimes(id);
  expect(second).toMatchObject({
    state: "complete",
    runtimes: [
      { id: runtimeA.id, pendingConfirmation: true },
      { id: runtimeB.id, pendingConfirmation: true },
    ],
  });

  // 3) [B] while SQLite and directory are completely unwritable -> triggers Alert storage unavailable
  app.host.send = async () => Response.json({ runtimes: [{ name: "two" }] });
  chmodSync(app.path, 0o444);
  chmodSync(dirname(app.path), 0o555);
  let caught: unknown;
  try {
    await refreshRuntimes(id);
  } catch (error) {
    caught = error;
  } finally {
    chmodSync(dirname(app.path), 0o755);
    chmodSync(app.path, 0o644);
  }
  expect(caught).toBeInstanceOf(Error);
  expect(caught instanceof Error ? caught.message : caught).toBe("Alert storage unavailable");

  // 4) [] after storage recovers -> A ends once, B is only pending confirmation, restart has only A.
  app.host.send = async () => Response.json({ runtimes: [] });
  const fourth = await refreshRuntimes(id);
  expect(fourth).toMatchObject({
    state: "complete",
    runtimes: [{ id: runtimeB.id, pendingConfirmation: true }],
  });
  expect(app.ended.map(({ runtimeId }) => runtimeId)).toEqual([runtimeA.id, runtimeA.id]);
  expect(getAlerts().map(({ runtimeId }) => runtimeId)).toEqual([runtimeA.id]);
  expect(
    createAlerts(app.path)
      .requests.getAlerts()
      .map(({ runtimeId }) => runtimeId),
  ).toEqual([runtimeA.id]);
});

test("a cached list, interruption or incomplete read cannot confirm a pending end", async () => {
  using app = fixture();
  await fetch(await app.start());
  expect(await app.finished.promise).toBe("connected");
  const [{ id }] = app.requests.getOverview();
  async function read(response = Response.json({ runtimes: [] })) {
    app.host.send = async () => response;
    return app.requests.refreshRuntimes(id);
  }
  await read(Response.json({ runtimes: [{ name: "private" }] }));
  await read();
  for (const interruption of [
    Response.json({ runtimes: [] }, { headers: { Age: "15" } }),
    new Response(null, { status: 304 }),
    new Response(null, { status: 503 }),
    Response.json({ runtimes: [], nextPageToken: "more" }),
    Response.json({ runtimes: [null] }),
  ]) {
    expect((await read(interruption)).state).not.toBe("complete");
    expect(await read()).toMatchObject({ runtimes: [{ pendingConfirmation: true }] });
    expect(app.ended).toEqual([]);
  }
  app.host.send = async () => {
    throw new Error("offline");
  };
  expect((await app.requests.refreshRuntimes(id)).state).toBe("failed");
  expect(await read()).toMatchObject({ runtimes: [{ pendingConfirmation: true }] });
  expect(await read(new Response(null, { status: 401 }))).toEqual({ state: "unauthorized" });
  expect(app.ended).toEqual([]);
  expect(app.requests.getAlerts()).toEqual([]);
});

test("desktop authorization needs both settings for its own Google client and macOS storage", () => {
  const settings = {
    CO_TRAY_GOOGLE_CLIENT_ID: client.id,
    CO_TRAY_GOOGLE_CLIENT_SECRET: client.secret,
  };
  expect(desktopClient("darwin", settings)).toEqual(client);
  expect(desktopClient("linux", settings)).toBeUndefined();
  expect(
    desktopClient("darwin", { ...settings, CO_TRAY_GOOGLE_CLIENT_ID: "https://example.invalid" }),
  ).toBeUndefined();
  expect(desktopClient("darwin", { CO_TRAY_GOOGLE_CLIENT_ID: client.id })).toBeUndefined();
});

test("a rejected scope stops the grant with project guidance instead of exchanging any code", async () => {
  using app = fixture();
  const callback = await app.start();
  callback.searchParams.delete("code");
  callback.searchParams.set("error", "invalid_scope");
  callback.searchParams.set("error_description", "private");
  const response = await fetch(callback);
  expect(await response.text()).not.toContain("private");
  expect(await app.finished.promise).toBe("permission");
  expect(app.calls).toHaveLength(0);
  expect(app.requests.getOverview()).toEqual([]);
});

test("a tier-only grant has no verified balance identity even with one connected account", async () => {
  using app = fixture();
  await fetch(await app.start());
  expect(await app.finished.promise).toBe("connected");
  const [account] = app.requests.getOverview();
  expect(app.balanceAuthorization(account.id)).toBeUndefined();
  expect(app.requests).not.toHaveProperty("balanceAuthorization");
});

test("an open desktop stops claiming a connection when the short-lived grant expires", async () => {
  using app = fixture();
  const send = app.host.send;
  app.host.send = async (request) =>
    request.method === "POST" ? Response.json({ ...tokens, expires_in: 1 }) : send(request);
  await fetch(await app.start());
  expect(await app.finished.promise).toBe("connected");
  const [{ id }] = app.requests.getOverview();
  app.host.send = async () => Response.json({ runtimes: [{ name: "private" }] });
  await app.requests.refreshRuntimes(id);
  app.host.send = async () => Response.json({ runtimes: [] });
  expect(await app.requests.refreshRuntimes(id)).toMatchObject({
    runtimes: [{ pendingConfirmation: true }],
  });
  const pending = Promise.withResolvers<Response>();
  app.host.send = () => pending.promise;
  const refresh = app.requests.refreshRuntimes(id);
  await Bun.sleep(1100);
  pending.resolve(Response.json({ runtimes: [] }));
  expect(await refresh).toEqual({ state: "unauthorized" });
  expect(app.ended).toEqual([]);
  expect(await app.requests.refreshRuntimes(id)).toEqual({ state: "unauthorized" });
  expect(app.updates.at(-1)?.[0].authorization).toBe("unverified");
  expect(app.requests.getAuthorization()).toBe("ready");
  expect(app.vault.size).toBe(1);
});

test("an unconfigured desktop cannot start authorization even through RPC", () => {
  using app = fixture(false);
  expect(app.requests.getAuthorization()).toBe("unconfigured");
  expect(app.requests.startAuthorization()).toBe("unconfigured");
  expect(app.requests.getOverview()).toEqual([]);
});

test("the loopback listener ignores unrelated or ambiguous requests and consumes a valid callback only once", async () => {
  using app = fixture();
  const callback = await app.start();
  expect(app.requests.startAuthorization()).toBe("pending");
  const bad = [
    new Request(callback.href.replace("/callback", "/wrong")),
    new Request(callback.href.replace(callback.searchParams.get("state")!, "bad")),
    new Request(callback, { method: "POST" }),
    new Request(callback, { headers: { Host: "untrusted.example" } }),
    new Request(callback + "&code=ambiguous"),
    new Request(callback + "&state=ambiguous"),
    new Request(callback + "&error=access_denied"),
    new Request(callback + "&iss=https://untrusted.example"),
    new Request(callback + "&scope=email"),
    new Request(callback.href.replace("mock-code", "")),
  ];
  for (const request of bad) {
    expect((await fetch(request)).status).toBe(400);
  }
  expect(app.calls).toHaveLength(0);
  expect(app.requests.getAuthorization()).toBe("pending");
  const responses = await Promise.all(
    [fetch(callback), fetch(callback)].map(async (r) =>
      r.then(
        (response) => response.ok,
        () => false,
      ),
    ),
  );
  expect(responses.filter(Boolean)).toHaveLength(1);
  expect(await app.finished.promise).toBe("connected");
  expect(await fetch(callback).catch(() => null)).toBeNull();
  expect(app.calls).toHaveLength(2);
  expect(app.requests.getOverview()).toHaveLength(1);
});

test.each([
  ["invalid PKCE challenge", "exchange"],
  ["extra scope", "permission"],
  ["missing refresh token", "exchange"],
  ["subscription forbidden", "forbidden"],
  ["subscription unauthorized", "exchange"],
  ["malformed tier", "failed"],
  ["network error", "failed"],
  ["keychain refusal", "keychain"],
] satisfies Array<[string, Authorization]>)(
  "%s returns only a safe action status without any account",
  async (fault, status) => {
    using app = fixture();
    const send = app.host.send;
    app.host.send = async (request) => {
      if (request.method === "POST") {
        if (fault === "extra scope") {
          return Response.json({ ...tokens, scope: scope + " email" });
        }
        if (fault === "missing refresh token") {
          return Response.json({ ...tokens, refresh_token: undefined });
        }
        if (fault === "network error") {
          throw new Error("mock-access");
        }
      } else {
        if (fault === "subscription forbidden") {
          return new Response("mock-access", { status: 403 });
        }
        if (fault === "subscription unauthorized") {
          return new Response(null, { status: 401 });
        }
        if (fault === "malformed tier") {
          return Response.json({ tier: "mock-access" });
        }
      }
      return send(request);
    };
    if (fault === "keychain refusal") {
      app.host.secrets.set = async () => {
        throw new Error("mock-refresh");
      };
    }
    const callback = await app.start();
    if (fault === "invalid PKCE challenge") {
      (await app.browser.promise).searchParams.set("code_challenge", "incorrect");
    }
    await fetch(callback);
    expect(await app.finished.promise).toBe(status);
    expect(app.requests.getAuthorization()).toBe(status);
    expect(app.updates).toEqual([]);
    expect(app.requests.getOverview()).toEqual([]);
    expect(app.vault.size).toBe(0);
    expect(await fetch(callback).catch(() => null)).toBeNull();
  },
);

test.each(["cancel", "database"])(
  "%s during credential write rolls back before exposing an account",
  async (fault) => {
    using app = fixture();
    const set = app.host.secrets.set;
    app.host.secrets.set = async (item) => {
      await set(item);
      if (fault === "cancel") {
        app.requests.cancelAuthorization();
      } else {
        mkdirSync(app.path);
      }
    };
    await fetch(await app.start());
    expect(await app.finished.promise).toBe(fault === "cancel" ? "cancelled" : "storage");
    expect(app.vault.size).toBe(0);
    expect(app.updates).toEqual([]);
    if (fault === "database") {
      rmSync(app.path, { recursive: true });
    }
    expect(app.requests.getOverview()).toEqual([]);
  },
);

test("Accounts authorizes only Colab read access via the system browser and publishes a local account after verifying the tier", async () => {
  using app = fixture();
  const callback = await app.start();
  expect(callback.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  expect(callback.pathname).toBe("/callback");
  const url = await app.browser.promise;
  expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
  expect(Object.fromEntries(url.searchParams)).toEqual({
    client_id: client.id,
    response_type: "code",
    access_type: "offline",
    prompt: "consent select_account",
    scope,
    state: expect.stringMatching(/^[\w-]{43}$/),
    code_challenge: expect.stringMatching(/^[\w-]{43}$/),
    code_challenge_method: "S256",
    redirect_uri: callback.origin + "/callback",
  });
  expect(app.requests.getOverview()).toEqual([]);
  const response = await fetch(callback);
  expect(response.ok).toBe(true);
  expect(await app.finished.promise).toBe("connected");
  expect(app.calls.map(({ method, redirect }) => [method, redirect])).toEqual([
    ["POST", "error"],
    ["GET", "error"],
  ]);
  const form = new URLSearchParams(await app.calls[0].text());
  expect(Object.fromEntries(form)).toEqual({
    client_id: client.id,
    client_secret: client.secret,
    grant_type: "authorization_code",
    code: "mock-code",
    code_verifier: expect.stringMatching(/^[\w-]{43}$/),
    redirect_uri: callback.origin + "/callback",
  });
  const accounts = app.requests.getOverview();
  expect(accounts).toEqual([
    {
      id: expect.stringMatching(/^[a-f0-9-]{36}$/),
      label: expect.stringMatching(/^Colab /),
      tier: "Pro",
      authorization: "connected",
      balance: { state: "unavailable" },
      runtimes: { state: "disconnected" },
      alerts: { state: "disconnected" },
    },
  ]);
  expect(app.updates).toEqual([accounts]);
  expect([...app.vault]).toEqual([[accounts[0].id, "mock-refresh"]]);
  const output =
    JSON.stringify(app.updates) + readFileSync(app.path, "latin1") + (await response.text());
  for (const sensitive of [
    "mock-",
    "private",
    form.get("code_verifier")!,
    url.searchParams.get("state")!,
    callback.origin,
  ]) {
    expect(output).not.toContain(sensitive);
  }
  expect(createAccounts(app.path, app.host).requests.getOverview()).toEqual([
    { ...accounts[0], authorization: "unverified" },
  ]);
});
