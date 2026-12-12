import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";

import type { Authorization, Tier } from "../shared/accounts.ts";

const scope = "https://www.googleapis.com/auth/colaboratory.readonly";
const random = () => randomBytes(32).toString("base64url");

export type DesktopClient = { id: string; secret: string };
export type OAuthHost = {
  open: (url: string) => boolean;
  send: (request: Request) => Promise<Response>;
};

export class AuthorizationError extends Error {
  readonly status: Exclude<Authorization, "ready" | "pending" | "connected" | "unconfigured">;
  constructor(status: AuthorizationError["status"]) {
    super(status);
    this.status = status;
  }
}

async function browserGrant(client: DesktopClient, open: OAuthHost["open"], signal: AbortSignal) {
  const state = random();
  const verifier = random();
  const result = Promise.withResolvers<string>();
  let host: string;
  let consumed = false;
  const server = createServer((request, response) => {
    const target = request.url ?? "";
    const params = new URLSearchParams(target.slice("/callback?".length));
    const code = params.get("code");
    const error = params.get("error");
    if (
      consumed ||
      signal.aborted ||
      request.method !== "GET" ||
      request.headers.host !== host ||
      request.headers["transfer-encoding"] ||
      Number(request.headers["content-length"] ?? 0) !== 0 ||
      !target.startsWith("/callback?") ||
      target.includes("#") ||
      params.getAll("state").length !== 1 ||
      params.get("state") !== state ||
      (params.has("iss") &&
        (params.getAll("iss").length !== 1 ||
          params.get("iss") !== "https://accounts.google.com")) ||
      (params.has("scope") &&
        (params.getAll("scope").length !== 1 || params.get("scope") !== scope)) ||
      params.getAll("code").length + params.getAll("error").length !== 1 ||
      !/^[!-~]+$/.test(code ?? error ?? "")
    ) {
      response.writeHead(400, { Connection: "close" }).end();
      return;
    }
    consumed = true;
    response
      .writeHead(code ? 200 : 403, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        Connection: "close",
      })
      .end("Return to Co-Tray. 请返回 Co-Tray。");
    if (code) {
      result.resolve(code);
    } else if (error === "invalid_scope") {
      result.reject(new AuthorizationError("permission"));
    } else if (error === "access_denied") {
      result.reject(new AuthorizationError("denied"));
    } else {
      result.reject(new AuthorizationError("exchange"));
    }
  });
  const abort = () => result.reject(signal.reason);
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    signal.throwIfAborted();
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error();
    }
    host = `127.0.0.1:${address.port}`;
    const redirect = `http://${host}/callback`;
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search = new URLSearchParams({
      client_id: client.id,
      response_type: "code",
      access_type: "offline",
      prompt: "consent select_account",
      scope,
      redirect_uri: redirect,
      state,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    }).toString();
    if (!open(url.href)) {
      throw new Error();
    }
    signal.addEventListener("abort", abort);
    return { code: await result.promise, redirect_uri: redirect, code_verifier: verifier };
  } finally {
    signal.removeEventListener("abort", abort);
    server.close();
    server.closeAllConnections();
  }
}

function plan(tier: unknown): Tier {
  switch (tier) {
    case "SUBSCRIPTION_TIER_FREE":
      return "Free";
    case "SUBSCRIPTION_TIER_PRO":
      return "Pro";
    case "SUBSCRIPTION_TIER_PRO_PLUS":
      return "Pro+";
    default:
      throw new Error();
  }
}

export async function authorize(
  client: DesktopClient,
  { open, send }: OAuthHost,
  signal: AbortSignal,
) {
  const grant = await browserGrant(client, open, signal);
  signal.throwIfAborted();
  const exchange = await send(
    new Request("https://oauth2.googleapis.com/token", {
      method: "POST",
      redirect: "error",
      signal,
      body: new URLSearchParams({
        ...grant,
        grant_type: "authorization_code",
        client_id: client.id,
        client_secret: client.secret,
      }),
    }),
  );
  if (exchange.status === 403) {
    throw new AuthorizationError("forbidden");
  }
  if (!exchange.ok) {
    throw new AuthorizationError("exchange");
  }
  const data: unknown = await exchange.json();
  if (!data || typeof data !== "object" || !("scope" in data) || data.scope !== scope) {
    throw new AuthorizationError("permission");
  }
  if (
    !("token_type" in data) ||
    data.token_type !== "Bearer" ||
    !("access_token" in data) ||
    typeof data.access_token !== "string" ||
    !/^\S+$/.test(data.access_token) ||
    !("refresh_token" in data) ||
    typeof data.refresh_token !== "string" ||
    !/^\S+$/.test(data.refresh_token) ||
    !("expires_in" in data) ||
    typeof data.expires_in !== "number" ||
    !Number.isSafeInteger(data.expires_in) ||
    data.expires_in <= 0 ||
    data.expires_in > 86_400
  ) {
    throw new AuthorizationError("exchange");
  }
  const session = { token: data.access_token, expires: Date.now() + data.expires_in * 1000 };
  signal.throwIfAborted();
  const subscription = await send(
    new Request("https://colaboratory.googleapis.com/v1beta/subscription?fields=tier", {
      redirect: "error",
      signal,
      headers: { Authorization: `Bearer ${session.token}` },
    }),
  );
  if (subscription.status === 403) {
    throw new AuthorizationError("forbidden");
  }
  if (subscription.status === 401) {
    throw new AuthorizationError("exchange");
  }
  if (!subscription.ok) {
    throw new Error();
  }
  const body: unknown = await subscription.json();
  if (!body || typeof body !== "object" || !("tier" in body)) {
    throw new Error();
  }
  return { tier: plan(body.tier), session, refresh: data.refresh_token };
}
