import { createHash } from "node:crypto";

import type { ObservedRuntime, RuntimeObservation } from "../shared/runtimes.ts";
import type { OAuthHost } from "./oauth.ts";

const listUrl =
  "https://colaboratory.googleapis.com/v1beta/runtimes?fields=runtimes(name,runtimeSpec(accelerator,variant,shape))";

function record(value: unknown): value is object {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function hardware(value: unknown, allowed: Array<string>, prefix = "") {
  return allowed.find((label) => value === prefix + label) ?? null;
}

function observe(
  body: unknown,
  attempt: { accountId: string; sequence: number },
  firstSeen: Map<string, number>,
): RuntimeObservation {
  if (!record(body) || !("runtimes" in body) || !Array.isArray(body.runtimes)) {
    return { ...attempt, state: "failed" };
  }
  const now = Date.now();
  // The field mask only selects runtimes. Extra envelope fields may signal truncation.
  let partial = Object.keys(body).some((key) => key !== "runtimes");
  const sightings = new Map<string, ObservedRuntime>();
  const items: Array<unknown> = body.runtimes;
  for (const item of items) {
    if (
      !record(item) ||
      !("name" in item) ||
      typeof item.name !== "string" ||
      !/^\S+$/.test(item.name)
    ) {
      partial = true;
      continue;
    }
    const id = createHash("sha256").update(`${attempt.accountId}:${item.name}`).digest("hex");
    if (sightings.has(id)) {
      partial = true;
      continue;
    }
    const spec = "runtimeSpec" in item ? item.runtimeSpec : {};
    const accelerator = record(spec) && "accelerator" in spec ? spec.accelerator : undefined;
    const variant = record(spec) && "variant" in spec ? spec.variant : undefined;
    const shape = record(spec) && "shape" in spec ? spec.shape : undefined;
    if (
      !record(spec) ||
      [accelerator, variant, shape].some((v) => v !== undefined && typeof v !== "string")
    ) {
      partial = true;
    }
    const start = firstSeen.get(id) ?? now;
    firstSeen.set(id, start);
    sightings.set(id, {
      id,
      accelerator: hardware(accelerator, ["T4", "L4", "A100", "H100"]),
      variant: hardware(variant, ["CPU", "GPU", "TPU"], "VARIANT_"),
      shape: hardware(shape, ["STANDARD", "HIGH_RAM"], "SHAPE_"),
      observedMs: Math.max(0, now - start),
    });
  }
  if (items.length && !sightings.size) {
    return { ...attempt, state: "failed" };
  }
  return {
    ...attempt,
    state: partial ? "partial" : "complete",
    observedAt: new Date(now).toISOString(),
    runtimes: [...sightings.values()],
  };
}

export function runtimeReader(accountId: string, token: string, host: OAuthHost) {
  let sequence = 0;
  const firstSeen = new Map<string, number>();
  return async (): Promise<RuntimeObservation> => {
    const attempt = { accountId, sequence: ++sequence };
    try {
      const response = await host.send(
        new Request(listUrl, {
          redirect: "error",
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(8000),
        }),
      );
      const body: unknown = response.status === 200 ? await response.json() : null;
      if (sequence !== attempt.sequence) {
        return { ...attempt, state: "superseded" };
      }
      if (response.status === 401) {
        return { state: "unauthorized" };
      }
      return observe(body, attempt, firstSeen);
    } catch {
      return { ...attempt, state: sequence === attempt.sequence ? "failed" : "superseded" };
    }
  };
}
