import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Authorization } from "../shared/accounts.ts";
import type { AccountSummary } from "../shared/overview.ts";
import { createAccounts, desktopClient } from "./accounts.ts";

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
  const browser = Promise.withResolvers<URL>();
  const finished = Promise.withResolvers<Authorization>();
  const updates: Array<Array<AccountSummary>> = [];
  const vault = new Map<string, string>();
  const calls: Array<Request> = [];
  const host = {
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
    requests,
    balanceAuthorization,
    path,
    updates,
    browser,
    finished,
    calls,
    vault,
    host,
    async start() {
      expect(requests.startAuthorization()).toBe("pending");
      const url = await browser.promise;
      const callback = new URL(url.searchParams.get("redirect_uri")!);
      callback.searchParams.set("state", url.searchParams.get("state")!);
      callback.searchParams.set("code", "mock-code");
      return callback;
    },
    [Symbol.dispose]() {
      requests.cancelAuthorization();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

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
  await Bun.sleep(1100);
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
