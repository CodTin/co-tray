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
    sightings.set(id, {
      id,
      accelerator: hardware(accelerator, ["T4", "L4", "A100", "H100"]),
      variant: hardware(variant, ["CPU", "GPU", "TPU"], "VARIANT_"),
      shape: hardware(shape, ["STANDARD", "HIGH_RAM"], "SHAPE_"),
      observedMs: 0,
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

export type RuntimeEnded = {
  accountId: string;
  runtimeId: string;
  lifecycleId: string;
  confirmedAt: string;
};

export type RuntimeEndHandler = (event: RuntimeEnded) => void | "pending";

export function runtimeTracker(accountId: string, runtimeEnded?: RuntimeEndHandler) {
  const active = new Map<
    string,
    { lifecycleId: string; firstSeen: number; lastSeenAt: string; runtime: ObservedRuntime }
  >();
  let lastSequence = 0;
  // A failed or partial read interrupts the streak without hiding pending rows.
  let previousComplete = false;
  return (result: Exclude<RuntimeObservation, { state: "unauthorized" }>): RuntimeObservation => {
    if (result.state === "superseded") {
      return result;
    }
    if (result.accountId !== accountId || result.sequence <= lastSequence) {
      return { state: "superseded", accountId, sequence: result.sequence };
    }
    if (!("runtimes" in result)) {
      lastSequence = result.sequence;
      previousComplete = false;
      return result;
    }
    const now = Date.parse(result.observedAt);
    const seen = new Set(result.runtimes.map(({ id }) => id));
    const consecutive = previousComplete && result.state === "complete";
    // Advance sequence and streak before persistence so successful sightings are never lost or replayed.
    lastSequence = result.sequence;
    previousComplete = result.state === "complete";

    let alertsPending = false;
    let failed = false;
    let failure: unknown;
    if (consecutive) {
      for (const [id, entry] of active) {
        if (!seen.has(id) && entry.runtime.pendingConfirmation) {
          try {
            const delivery = runtimeEnded?.({
              accountId: result.accountId,
              runtimeId: id,
              lifecycleId: entry.lifecycleId,
              confirmedAt: result.observedAt,
            });
            active.delete(id);
            alertsPending ||= delivery === "pending";
          } catch (error) {
            if (!failed) {
              failed = true;
              failure = error;
            }
          }
        }
      }
    }
    if (result.state === "complete") {
      for (const [id, entry] of active) {
        if (!seen.has(id)) {
          entry.runtime = { ...entry.runtime, pendingConfirmation: true };
        }
      }
    }
    for (const sighting of result.runtimes) {
      const { firstSeen, lifecycleId } = active.get(sighting.id) ?? {
        firstSeen: now,
        lifecycleId: crypto.randomUUID(),
      };
      const runtime = { ...sighting, observedMs: Math.max(0, now - firstSeen) };
      active.set(sighting.id, { firstSeen, lifecycleId, lastSeenAt: result.observedAt, runtime });
    }
    if (failed) {
      throw failure;
    }
    const runtimes = Array.from(active.values(), ({ runtime, lastSeenAt }) =>
      seen.has(runtime.id) ? runtime : { ...runtime, lastSeenAt },
    );
    return { ...result, runtimes, ...(alertsPending && { alertsPending: true }) };
  };
}

export function runtimeReader(accountId: string, token: string, host: OAuthHost) {
  let sequence = 0;
  return async (): Promise<RuntimeObservation> => {
    const attempt = { accountId, sequence: ++sequence };
    try {
      const response = await host.send(
        new Request(listUrl, {
          redirect: "error",
          cache: "no-store",
          headers: { Authorization: `Bearer ${token}`, "Cache-Control": "no-cache, no-store" },
          signal: AbortSignal.timeout(8000),
        }),
      );
      const fresh = response.status === 200 && !response.headers.has("Age");
      const body: unknown = fresh ? await response.json() : null;
      if (sequence !== attempt.sequence) {
        return { ...attempt, state: "superseded" };
      }
      if (response.status === 401) {
        return { state: "unauthorized" };
      }
      return observe(body, attempt);
    } catch {
      return { ...attempt, state: sequence === attempt.sequence ? "failed" : "superseded" };
    }
  };
}
