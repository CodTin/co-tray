// Throwaway PoC-01: vpx ./apps/desktop/prototype/oauth.ts
// Only the callback uses HTTP. No browser, Google account, or persistent storage.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";

const report = (message: string) => process.stdout.write(`${message}\n`);
const scope = "https://www.googleapis.com/auth/colaboratory.readonly";
const random = () => randomBytes(32).toString("base64url");
const s256 = (value: string) => createHash("sha256").update(value).digest("base64url");
const accounts = {
  A: { tier: "SUBSCRIPTION_TIER_FREE", runtimes: [] },
  B: {
    tier: "SUBSCRIPTION_TIER_PRO",
    runtimes: [
      {
        name: random(),
        runtimeSpec: { accelerator: "T4", variant: "VARIANT_GPU", shape: "SHAPE_STANDARD" },
        connectionInfo: { token: random() },
      },
    ],
  },
};
type Account = keyof typeof accounts;
const access = new Map<string, Account>();
const refresh = new Map<string, Account>();

function issue(account: Account) {
  const token = random();
  access.set(token, account);
  return token;
}

async function authorize(account: Account, mode: "allow" | "deny" | "bad-pkce" = "allow") {
  const state = random();
  const verifier = random();
  const grant = { code: random(), challenge: s256(verifier), scope, account };
  let consumed = false;
  let session: { token: string; refreshToken: string } | undefined;
  const server = createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url ?? "/", "http://127.0.0.1");
    if (
      req.method !== "GET" ||
      pathname !== "/callback" ||
      consumed ||
      searchParams.get("state") !== state
    ) {
      return res.writeHead(400).end();
    }
    consumed = true;
    if (searchParams.has("error")) {
      return res.writeHead(403).end();
    }
    // Fake authorization server checks the code and PKCE verifier before issuing tokens.
    const submitted = mode === "bad-pkce" ? random() : verifier;
    if (
      searchParams.get("code") !== grant.code ||
      s256(submitted) !== grant.challenge ||
      grant.scope !== scope
    ) {
      return res.writeHead(400).end();
    }
    session = { token: issue(grant.account), refreshToken: random() };
    refresh.set(session.refreshToken, grant.account);
    return res.writeHead(204).end();
  });
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address !== "string");
    const callback = new URL(`http://127.0.0.1:${address.port}/callback`);
    const send = async (value: string) => {
      callback.searchParams.set("state", value);
      return (await fetch(callback, { redirect: "error" })).status;
    };
    if (mode === "deny") {
      callback.searchParams.set("error", "access_denied");
    } else {
      callback.searchParams.set("code", grant.code);
    }
    assert.equal(await send(random()), 400);
    assert.equal(await send(state), mode === "deny" ? 403 : mode === "bad-pkce" ? 400 : 204);
    assert.equal(await send(state), 400);
    return session;
  } finally {
    server.close();
  }
}

// Fake GETs resolve identity from the bearer token, never from the selected account.
function get(token: string, path: string, forcedStatus?: 401 | 403) {
  const account = access.get(token);
  if (!account || forcedStatus) {
    return { status: forcedStatus ?? 401 };
  }
  const { tier, runtimes } = accounts[account];
  if (path === "/v1beta/subscription?fields=tier") {
    return { status: 200, tier };
  }
  assert.equal(path, "/v1beta/runtimes?fields=runtimes(name,runtimeSpec)");
  return {
    status: 200,
    runtimes: runtimes.map(({ name, runtimeSpec }) => ({ name, runtimeSpec })),
  };
}

function observe(session: { token: string; refreshToken: string }, ...faults: Array<401 | 403>) {
  let refreshes = 0;
  const read = (path: string) => {
    const result = get(session.token, path, faults.shift());
    if (result.status !== 401 || refreshes) {
      return result;
    }
    refreshes++;
    const owner = refresh.get(session.refreshToken);
    if (!owner) {
      return result;
    }
    access.delete(session.token);
    session.token = issue(owner);
    return get(session.token, path, faults.shift());
  };
  const plan = read("/v1beta/subscription?fields=tier");
  if (!plan.tier) {
    return { status: plan.status, refreshes };
  }
  const list = read("/v1beta/runtimes?fields=runtimes(name,runtimeSpec)");
  if (!list.runtimes) {
    return { status: list.status, refreshes };
  }
  for (const item of list.runtimes) {
    assert.deepEqual(Object.keys(item), ["name", "runtimeSpec"]);
  }
  return { status: list.status, refreshes, tier: plan.tier, count: list.runtimes.length };
}

report("PoC-01 离线模拟：只读授权、刷新和账号隔离能否成立？");
assert(!(await authorize("A", "deny")));
assert(!(await authorize("B", "bad-pkce")));
const [a, b] = await Promise.all([authorize("A"), authorize("B")]);
assert(a && b);
report("回调：拒绝授权、错误及重复 state、错误 PKCE 均已拦截");
const empty = { status: 200, refreshes: 0, tier: "SUBSCRIPTION_TIER_FREE", count: 0 };
const populated = { status: 200, refreshes: 0, tier: "SUBSCRIPTION_TIER_PRO", count: 1 };
assert.deepEqual(observe(a), empty);
assert.deepEqual(observe(b), populated);
report("只读 GET：200，字段符合预期，运行时计数 A=0 B=1");
access.delete(b.token);
assert.deepEqual(observe(b), { ...populated, refreshes: 1 });
assert.deepEqual(observe(a, 401, 401), { status: 401, refreshes: 1 });
assert.deepEqual(observe(a, 403), { status: 403, refreshes: 0 });
assert.deepEqual(observe(b), populated);
assert.deepEqual(observe(a), empty);
report("401 刷新一次后成功；再次 401 停止；403 不刷新；账号隔离通过");

refresh.delete(a.refreshToken);
access.delete(a.token);
assert.deepEqual(observe(a), { status: 401, refreshes: 1 });
assert.deepEqual(observe(b), populated);
report("刷新凭据失效后账号 A 停止读取，账号 B 仍可读取");
