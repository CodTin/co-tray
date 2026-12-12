export type ObservedRuntime = {
  id: string;
  accelerator: string | null;
  variant: string | null;
  shape: string | null;
  observedMs: number;
  /** Present only for a retained row not seen in the latest list. */
  lastSeenAt?: string;
  pendingConfirmation?: true;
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
      alertsPending?: true;
    };
