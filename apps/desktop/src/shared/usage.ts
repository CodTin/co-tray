export const balanceIntervalMs = 60_000;

export type BalanceReading = {
  observedAt: number;
  source: "official-cli";
  balance: string;
};

export type BalanceStatus =
  | { state: "unobserved"; last: null }
  | { state: "current" | "stale"; last: BalanceReading };

export type BalanceQuery = { accountId: string; before?: number };
export type BalanceHistory = BalanceStatus & {
  history: Array<BalanceReading>;
  nextBefore?: number;
};
