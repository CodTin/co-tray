import type { MouseEventHandler, ReactNode } from "react";

import { cn } from "./cn.ts";

export type BadgeProps = {
  readonly tone?: "blue" | "emerald";
  readonly children: ReactNode;
  readonly className?: string;
};

export function Badge({ tone = "blue", children, className }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-block rounded-full px-2.5 py-1 text-xs font-semibold tracking-wider uppercase",
        tone === "emerald" ? "bg-emerald-400/15 text-emerald-300" : "bg-blue-400/15 text-blue-300",
        className,
      )}
    >
      {children}
    </span>
  );
}

export type ButtonProps = {
  readonly variant?: "primary" | "emerald" | "secondary";
  readonly type?: "button" | "submit" | "reset";
  readonly disabled?: boolean;
  readonly onClick?: MouseEventHandler<HTMLButtonElement>;
  readonly children: ReactNode;
  readonly className?: string;
};

const BUTTON_VARIANTS = {
  primary: "bg-blue-500 text-white hover:bg-blue-600",
  emerald: "bg-emerald-500 text-emerald-950 hover:bg-emerald-400",
  secondary: "border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700",
} as const;

export function Button({
  variant = "primary",
  type = "button",
  disabled = false,
  onClick,
  children,
  className,
}: ButtonProps) {
  return (
    <button
      className={cn(
        "cursor-pointer appearance-none rounded-[10px] px-[18px] py-2.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-65",
        BUTTON_VARIANTS[variant],
        className,
      )}
      disabled={disabled}
      onClick={onClick}
      type={type === "submit" ? "submit" : type === "reset" ? "reset" : "button"}
    >
      {children}
    </button>
  );
}

export type SurfaceCardProps = {
  readonly children: ReactNode;
  readonly className?: string;
};

export function SurfaceCard({ children, className }: SurfaceCardProps) {
  return (
    <section
      className={cn(
        "w-full rounded-2xl border border-surface-border bg-surface-900 p-8 shadow-2xl",
        className,
      )}
    >
      {children}
    </section>
  );
}
