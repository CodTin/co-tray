export const balanceIntervalMs = 60_000;
export const balanceDecimalPattern = /^\d+\.\d{2}$/;

export type BalanceReading = {
  observedAt: number;
  source: "official-cli";
  balance: string;
};

export type BalanceStatus =
  | { state: "unobserved"; last: null }
  | { state: "current" | "stale"; last: BalanceReading };

export type BalanceSummary = {
  balance: string | null;
  // Re-query when the first included reading expires. No coverage means no expiry.
  expiresAt: number | null;
  included: number;
  total: number;
  // Coverage counts independent accounts. Duplicate local entries remain visible for comparison.
  accounts: Array<
    { accountId: string } & (BalanceStatus | { state: "duplicate"; last: BalanceReading | null })
  >;
};

export type BalanceQuery = { accountId: string; before?: number };
export type BalanceHistory = BalanceStatus & {
  history: Array<BalanceReading>;
  nextBefore?: number;
};
