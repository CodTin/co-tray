import { expect, test } from "bun:test";

import { runtimeTracker } from "./runtimes.ts";
import type { RuntimeEnded } from "./runtimes.ts";

test("only independent complete observations for this account can confirm an end", () => {
  const ended: Array<RuntimeEnded> = [];
  const track = runtimeTracker("lab", (fact) => {
    ended.push(fact);
  });
  const empty = {
    accountId: "lab",
    sequence: 3,
    state: "complete",
    observedAt: "2026-02-01T12:30:00.000Z",
    runtimes: [],
  } as const;
  const runtime = { id: "a", accelerator: null, variant: null, shape: null, observedMs: 0 };
  track({ ...empty, sequence: 1, runtimes: [runtime] });
  track({ ...empty, runtimes: [] });
  for (const sequence of [3, 2]) {
    const replay = track({ ...empty, sequence, runtimes: [] });
    expect(replay.state).toBe("superseded");
  }
  track({ ...empty, accountId: "other", sequence: 5, runtimes: [] });
  expect(ended).toEqual([]);
  // Two independent reads can finish in the same millisecond and have identical bodies.
  track({ ...empty, sequence: 4, runtimes: [] });
  expect(ended).toHaveLength(1);
});

test("isolates alert write failures from seen runtimes, retries unwritten ends, and rejects replayed sequences", () => {
  const attempts: Array<string> = [];
  const persisted: Array<RuntimeEnded> = [];
  const failing = new Set<string>(["a"]);
  const track = runtimeTracker("lab", (event) => {
    attempts.push(event.runtimeId);
    if (failing.has(event.runtimeId)) {
      throw new Error("Alert storage unavailable");
    }
    persisted.push(event);
  });
  const base = {
    accountId: "lab",
    state: "complete",
    observedAt: "2026-02-01T12:30:00.000Z",
  } as const;
  const a = { id: "a", accelerator: null, variant: null, shape: null, observedMs: 0 };
  const b = { id: "b", accelerator: null, variant: null, shape: null, observedMs: 0 };
  const c = { id: "c", accelerator: null, variant: null, shape: null, observedMs: 0 };

  track({ ...base, sequence: 1, runtimes: [a, b, c] });
  track({ ...base, sequence: 2, observedAt: "2026-02-01T12:31:00.000Z", runtimes: [] });

  // On 3rd complete read [b]: 'a' write fails, 'c' write succeeds, and 'b' reappears so its pending end clears.
  expect(() =>
    track({ ...base, sequence: 3, observedAt: "2026-02-01T12:32:00.000Z", runtimes: [b] }),
  ).toThrow("Alert storage unavailable");
  expect(persisted.map(({ runtimeId }) => runtimeId)).toEqual(["c"]);

  // Replaying sequence 3 must be superseded without double-counting 'a' or 'c'.
  expect(
    track({ ...base, sequence: 3, observedAt: "2026-02-01T12:32:00.000Z", runtimes: [b] }).state,
  ).toBe("superseded");
  expect(attempts).toEqual(["a", "c"]);

  // Once storage recovers, 4th read [] persists 'a' (without re-emitting 'c') and marks 'b' only pending confirmation.
  failing.clear();
  const fourth = track({
    ...base,
    sequence: 4,
    observedAt: "2026-02-01T12:33:00.000Z",
    runtimes: [],
  });
  expect(fourth).toMatchObject({
    state: "complete",
    runtimes: [{ id: "b", pendingConfirmation: true, lastSeenAt: "2026-02-01T12:32:00.000Z" }],
  });
  expect(persisted.map(({ runtimeId }) => runtimeId)).toEqual(["c", "a"]);
  expect(attempts).toEqual(["a", "c", "a"]);
});
