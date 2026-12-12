import type { Tier } from "./accounts.ts";

// Only opaque, stable IDs and display-safe labels cross the desktop boundary.
export type SummaryItem = { id: string; label: string };

type MonitoringConnection = "connected" | "interrupted" | "unknown";

export type RuntimeSummary = SummaryItem & {
  basic?: MonitoringConnection;
  enhanced?: MonitoringConnection | "disabled";
};

export type Observation<T> =
  | { state: "loading" | "disconnected" | "unavailable" }
  | { state: "current"; value: T; partial?: boolean }
  | { state: "stale"; value: T; partial?: boolean; lastSuccess: string };

export type AccountSummary = SummaryItem & {
  tier?: Tier;
  authorization?: "connected" | "unverified";
  balance: Observation<number>;
  runtimes: Observation<Array<RuntimeSummary>>;
  alerts: Observation<Array<SummaryItem>>;
};
