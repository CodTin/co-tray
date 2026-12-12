// Throwaway PoC-03: vpx apps/desktop/prototype/resources.ts
// googlecolab/colabtools@4a3dea6: _serverextension/{_handlers,_resource_monitor}.py
import { log } from "node:console";

const xssi = ")]}'\n";
const verifiedOrigin = "https://runtime-a.invalid";
const grant = { instance: "A", origin: verifiedOrigin, expiresAt: 120_000 };
const snapshotLifetime = 60_000; // Demo policy, not a polling interval.

function usage(used: number, total: number) {
  if (
    !Number.isSafeInteger(used) ||
    !Number.isSafeInteger(total) ||
    used < 0 ||
    used > total ||
    total <= 0
  ) {
    throw new Error("Invalid byte count");
  }
  return { used, total };
}

function object(value: unknown) {
  if (!value || typeof value !== "object") {
    throw new Error("Invalid object");
  }
  return value;
}

function number(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("Invalid number");
  }
  return value;
}

function decode(body: string) {
  if (!body.startsWith(xssi)) {
    throw new Error("Missing XSSI prefix");
  }
  const data = object(JSON.parse(body.slice(xssi.length)));
  if (
    !("memory" in data && "disks" in data && "gpus" in data) ||
    !Array.isArray(data.disks) ||
    !Array.isArray(data.gpus)
  ) {
    throw new Error("Invalid resources");
  }
  const memory = object(data.memory);
  if (!("totalBytes" in memory && "freeBytes" in memory)) {
    throw new Error("Invalid RAM");
  }
  const total = number(memory.totalBytes);
  const disks = data.disks.map((entry: unknown) => {
    const drive = object(entry);
    if (!("filesystem" in drive)) {
      throw new Error("Missing filesystem");
    }
    const disk = object(drive.filesystem);
    if (!("usedBytes" in disk && "totalBytes" in disk)) {
      throw new Error("Invalid disk");
    }
    return usage(number(disk.usedBytes), number(disk.totalBytes));
  });
  const gpus = data.gpus.map((entry: unknown) => {
    const card = object(entry);
    if (!(
      "name" in card &&
      typeof card.name === "string" &&
      "gpuUtilization" in card &&
      "memoryUsedBytes" in card &&
      "memoryTotalBytes" in card
    )) {
      throw new Error("Invalid GPU");
    }
    const ratio = number(card.gpuUtilization);
    if (ratio < 0 || ratio > 1) {
      throw new Error("Invalid GPU ratio");
    }
    return {
      name: card.name,
      percent: ratio * 100,
      vram: usage(number(card.memoryUsedBytes), number(card.memoryTotalBytes)),
    };
  });
  return {
    ram: usage(total - number(memory.freeBytes), total),
    disks,
    gpus: gpus.length ? gpus : "未知",
  };
}

async function manualRefresh(instance: string, origin: string, now: number, reply: Response) {
  const basic = { instance, lifecycle: "活跃", activity: "未知" };
  if (instance !== grant.instance || origin !== grant.origin || !origin.startsWith("https://")) {
    return { ...basic, enhanced: "未授权" };
  }
  if (now >= grant.expiresAt) {
    return { ...basic, enhanced: "授权过期" };
  }

  // Only construct a request. The supplied in-memory response replaces the network.
  const request = new Request(`${grant.origin}/api/colab/resources`, {
    method: "GET",
    headers: { "X-Colab-Runtime-Proxy-Token": "offline-fixture-only" },
    redirect: "error",
  });
  log(request.method, new URL(request.url).pathname, `redirect=${request.redirect}`);
  if (reply.redirected || (reply.status >= 300 && reply.status < 400)) {
    return { ...basic, enhanced: "拒绝重定向" };
  }
  if (!reply.ok) {
    return { ...basic, enhanced: `中断 HTTP ${reply.status}` };
  }
  try {
    return { ...basic, enhanced: "已采样", sampledAt: now, metrics: decode(await reply.text()) };
  } catch {
    return { ...basic, enhanced: "中断：响应无效" };
  }
}

const GiB = 2 ** 30;
const gpu = {
  name: "T4",
  gpuUtilization: 0.42,
  memoryUtilization: 0.1,
  memoryUsedBytes: 6 * GiB,
  memoryTotalBytes: 15 * GiB,
};
function fixture(gpus = [gpu]) {
  return new Response(
    xssi +
      JSON.stringify({
        memory: { totalBytes: 12 * GiB, freeBytes: 4 * GiB },
        disks: [{ filesystem: { totalBytes: 100 * GiB, usedBytes: 30 * GiB } }],
        gpus,
      }),
  );
}

log("PoC-03 离线：手动快照失效后，基础监控能否独立保留？字节为单位。");
async function demo(
  label: string,
  reply: Response,
  instance = "A",
  origin = verifiedOrigin,
  now = 0,
) {
  const state = await manualRefresh(instance, origin, now, reply);
  log(label, JSON.stringify(state));
  return state;
}

await demo("其他实例", fixture(), "B");
await demo("来源变更", fixture(), "A", "https://other.invalid");
await demo("非 HTTPS", fixture(), "A", "http://runtime-a.invalid");
await demo("授权过期", fixture(), "A", verifiedOrigin, grant.expiresAt);
const sample = await demo("手动刷新", fixture());
if ("sampledAt" in sample) {
  const now = 65_000;
  if (now - sample.sampledAt >= snapshotLifetime) {
    log("快照过期，无请求", {
      instance: sample.instance,
      lifecycle: sample.lifecycle,
      activity: "未知",
      enhanced: "已过期",
    });
  }
}
await demo("空 GPU", fixture([]));
await demo("重定向", Response.redirect("https://other.invalid"));
await demo("权限失效", new Response(null, { status: 403 }));
await demo("格式变化", new Response("{}"));
