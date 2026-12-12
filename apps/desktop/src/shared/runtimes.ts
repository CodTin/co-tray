export type ObservedRuntime = {
  id: string;
  accelerator: string | null;
  variant: string | null;
  shape: string | null;
  observedMs: number;
};

export type RuntimeObservation =
  | { state: "unauthorized" }
  | { state: "failed" | "superseded"; accountId: string; sequence: number }
  | {
      state: "complete" | "partial";
      accountId: string;
      sequence: number;
      observedAt: string;
      runtimes: Array<ObservedRuntime>;
    };
