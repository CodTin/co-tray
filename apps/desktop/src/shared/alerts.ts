export type AlertEvent = {
  id: string;
  accountId: string;
  runtimeId: string;
  type: "runtime-ended";
  severity: "warning";
  observedAt: string;
};
