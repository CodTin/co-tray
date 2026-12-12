// Only opaque, stable IDs and display-safe labels cross the desktop boundary.
export type SummaryItem = { id: string; label: string };

export type Observation<T> =
  | { state: "loading" | "disconnected" | "unavailable" }
  | { state: "current"; value: T; partial?: boolean }
  | { state: "stale"; value: T; partial?: boolean; lastSuccess: string };

export type AccountSummary = SummaryItem & {
  balance: Observation<number>;
  runtimes: Observation<Array<SummaryItem>>;
  alerts: Observation<Array<SummaryItem>>;
};
