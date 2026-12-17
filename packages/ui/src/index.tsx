import { cn } from "cn"

export function App({ title, platform }: { title: string; platform?: string }) {
  return (
    <main className="grid min-h-dvh place-content-center gap-4 px-6 text-center">
      <div
        aria-hidden="true"
        className="mx-auto grid size-14 place-items-center rounded-2xl bg-accent text-white"
      >
        <svg
          width="32"
          height="32"
          viewBox="0 0 32 32"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinejoin="round"
        >
          <path d="M3 18 8 7h16l5 11v7H3z" />
          <path d="M3 18h8l2 3h6l2-3h8" />
        </svg>
      </div>
      <h1 className="text-4xl font-semibold tracking-tight">{title}</h1>
      <p className={cn("text-sm", platform ? "text-accent" : "text-ink/70")}>
        {platform ?? "欢迎使用 co-tray。"}
      </p>
    </main>
  )
}
