import { useLayoutEffect, useRef, useState } from "react";

import type { SummaryItem } from "../shared/overview.ts";

export const pages = ["Overview", "Accounts", "Runtimes", "Usage", "Alerts", "Settings"] as const;
export type Page = (typeof pages)[number];
export type Detail = { accountId: string; accountLabel: string } & (
  | { page: "Accounts" }
  | { page: "Runtimes" | "Alerts"; item: SummaryItem }
);

export function sourceId(detail: Detail) {
  return [detail.page, detail.accountId, detail.page === "Accounts" ? "" : detail.item.id]
    .map(encodeURIComponent)
    .join(":");
}

export function useNavigation() {
  const [destination, navigate] = useState<Page | Detail>("Overview");
  const { page, detail } =
    typeof destination === "string"
      ? { page: destination, detail: null }
      : { page: destination.page, detail: destination };
  const back = useRef<HTMLButtonElement>(null);
  const previous = useRef<Detail | null>(null);
  useLayoutEffect(() => {
    if (detail) {
      back.current?.focus();
    } else if (page === "Overview" && previous.current) {
      const source = document.getElementById(sourceId(previous.current));
      const account = document.getElementById(sourceId({ ...previous.current, page: "Accounts" }));
      (
        source ??
        account ??
        document.querySelector<HTMLElement>('nav [aria-current="page"]')
      )?.focus();
    }
    previous.current = detail;
  }, [page, detail]);
  return { page, detail, navigate, back };
}

export type Navigation = ReturnType<typeof useNavigation>;
