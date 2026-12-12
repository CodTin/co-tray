import { useEffect, useState } from "react";

import type { AccountSummary, Observation } from "../shared/overview.ts";
import { getElectrobunClient, hasDesktopHost } from "./lib/electrobun.ts";

function usable<T>(observation: Observation<T>): Observation<T> {
  return observation.state === "stale" && Number.isNaN(Date.parse(observation.lastSuccess))
    ? { state: "unavailable" }
    : observation;
}

export function useOverview() {
  const [summary, setSummary] = useState<
    "loadingOverview" | "unavailableOverview" | Array<AccountSummary>
  >(hasDesktopHost() ? "loadingOverview" : []);
  useEffect(() => {
    let active = true;
    let updated = false;
    let unsubscribe: (() => void) | undefined;
    async function load() {
      const client = await getElectrobunClient();
      if (!client || !active) {
        return;
      }
      // Each push replaces the full snapshot, including any pending initial read.
      function update(accounts: Array<AccountSummary>) {
        updated = true;
        setSummary(
          accounts.map((account) => ({
            ...account,
            balance: usable(account.balance),
            runtimes: usable(account.runtimes),
            alerts: usable(account.alerts),
          })),
        );
      }
      client.addMessageListener("overviewChanged", update);
      unsubscribe = () => client.removeMessageListener("overviewChanged", update);
      const accounts = await client.request.getOverview();
      if (active && !updated) {
        update(accounts);
      }
    }
    void load().catch(() => {
      if (active && !updated) {
        setSummary("unavailableOverview");
      }
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);
  return summary;
}
