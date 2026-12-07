export const APP_NAME = "Co-Tray";

export type PlatformTarget = "web" | "desktop";

export type AppSummary = {
  readonly name: string;
  readonly target: PlatformTarget;
  readonly headline: string;
};

export function createAppSummary(target: PlatformTarget): AppSummary {
  if (target === "desktop") {
    return {
      name: APP_NAME,
      target,
      headline: `${APP_NAME} Desktop (Electrobun + React)`,
    };
  }

  return {
    name: APP_NAME,
    target,
    headline: `${APP_NAME} Web (Vite+ + React)`,
  };
}

export function formatCounterLabel(count: number): string {
  return count === 1 ? "1 interaction" : `${count} interactions`;
}
