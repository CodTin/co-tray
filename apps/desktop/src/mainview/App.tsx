import { Button } from "@co-tray/ui";
import { APP_NAME } from "@co-tray/utils";
import { useRef, useState } from "react";

import { AccountIllustration } from "./AccountIllustration.tsx";
import { hasDesktopHost } from "./lib/electrobun.ts";

const pages = ["Overview", "Accounts", "Runtimes", "Usage", "Alerts", "Settings"] as const;
type Page = (typeof pages)[number];

const emptyStates = {
  Overview: {
    title: "Connect your first Colab account",
    description: "Track your compute unit balance and see which Colab runtimes are active.",
  },
  Accounts: {
    title: "No Colab accounts connected",
    description: "Account sign-in is not available in this version.",
  },
  Runtimes: {
    title: "Runtime monitoring is not connected",
    description: "Connect a Colab account to see its active runtimes.",
  },
  Usage: {
    title: "No compute unit history available",
    description: "Balance history will appear here once monitoring starts.",
  },
  Alerts: {
    title: "Alert monitoring is not connected",
    description: "Co-Tray is not checking balances or runtimes for alerts.",
  },
  Settings: {
    title: "Display preferences are not available yet",
    description: "You can’t change the language or appearance in this version.",
  },
};

const iconPaths = {
  Overview: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  Accounts: "M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21c0-9 16-9 16 0",
  Runtimes: "M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3M19 9h3m-3 6h3",
  Usage: "M3 20h18M5 16v-5m7 5V4m7 12V8",
  Alerts: "M3 17c5-5 0-13 9-13s4 8 9 13ZM10 20q2 3 4 0M12 2v2",
  Settings:
    "M3 7h4m6 0h8M3 17h8m6 0h4M13 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm4 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
};

function PageIcon({ page }: { page: Page }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-[1.3em] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={iconPaths[page]} />
    </svg>
  );
}

export function App() {
  const [page, setPage] = useState<Page>("Overview");
  const { title, description } = emptyStates[page];
  const accountsButton = useRef<HTMLButtonElement>(null);

  function openAccounts() {
    setPage("Accounts");
    accountsButton.current?.focus();
  }

  return (
    <div className="grid h-screen grid-cols-[clamp(10rem,21vw,15rem)_minmax(0,1fr)]">
      <nav
        aria-label="Main"
        className="border-line bg-panel flex flex-col gap-1 overflow-auto border-r px-3 pb-4"
      >
        <div className="mb-3 flex min-h-18 items-center gap-2.5 px-3 text-lg font-bold tracking-tight">
          <svg
            aria-hidden="true"
            viewBox="0 0 32 32"
            className="bg-accent size-8 rounded-[9px]"
            fill="none"
            stroke="white"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M6 17h6l2 3h4l2-3h6v6q0 2-2 2H8q-2 0-2-2ZM8 12h4l3-6 3 8 2-4h4" />
          </svg>
          {APP_NAME}
        </div>
        {pages.map((name) => (
          <button
            key={name}
            ref={name === "Accounts" ? accountsButton : undefined}
            type="button"
            aria-current={name === page ? "page" : undefined}
            onClick={() => setPage(name)}
            className="text-muted hover:bg-line aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium last:mt-auto aria-[current=page]:font-bold"
          >
            <PageIcon page={name} />
            {name}
            {page === name && (
              <span aria-hidden="true" className="ml-auto h-4 w-1 rounded-full bg-current" />
            )}
          </button>
        ))}
      </nav>
      <main className="flex flex-col overflow-auto">
        <header className="border-line flex min-h-18 flex-wrap items-center justify-between gap-2 border-b px-7 py-4">
          <h1 aria-live="polite" className="text-xl font-semibold tracking-tight">
            {page}
          </h1>
          {!hasDesktopHost() && (
            <p className="border-line bg-panel text-muted rounded-full border px-3 py-1 text-xs font-medium">
              Browser preview · No desktop host
            </p>
          )}
        </header>
        <section className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
          {page === "Overview" ? (
            <AccountIllustration />
          ) : (
            <div className="bg-accent-soft text-accent rounded-2xl p-4 text-2xl">
              <PageIcon page={page} />
            </div>
          )}
          <h2 className="mt-6 text-2xl font-semibold tracking-tight text-balance">{title}</h2>
          <p className="text-muted mt-2 max-w-sm text-[15px] leading-6 text-pretty">
            {description}
          </p>
          {page === "Overview" && (
            <Button
              onClick={openAccounts}
              className="bg-accent hover:bg-accent-hover mt-6 flex items-center gap-2 shadow-sm"
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 16 16"
                className="size-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <path d="M8 2v12M2 8h12" />
              </svg>
              Add Colab account
            </Button>
          )}
        </section>
      </main>
    </div>
  );
}
