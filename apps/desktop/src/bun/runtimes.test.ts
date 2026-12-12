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
