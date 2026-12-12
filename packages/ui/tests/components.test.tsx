import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { cn } from "cn";
import { describe, expect, it, vi } from "vite-plus/test";

import { Badge, Button, SurfaceCard } from "../src/index.ts";

describe("@co-tray/ui", () => {
  it("joins class names and skips falsy entries", () => {
    expect(cn("base", false, undefined, null, "active")).toBe("base active");
  });

  it("renders Badge and SurfaceCard with Tailwind classes", () => {
    const { container } = render(
      <SurfaceCard>
        <Badge tone="emerald">desktop</Badge>
      </SurfaceCard>,
    );

    const card = container.querySelector("section");
    expect(card).toHaveClass("bg-surface-900", "border-surface-border");
    expect(screen.getByText("desktop")).toHaveClass("bg-emerald-400/15");
  });

  it("handles click and disabled states on Button", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();

    const { rerender } = render(
      <Button onClick={onClick} variant="emerald">
        Click me
      </Button>,
    );

    const button = screen.getByRole("button", { name: "Click me" });
    expect(button).toHaveAttribute("type", "button");
    await user.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <Button disabled onClick={onClick} variant="secondary">
        Click me
      </Button>,
    );
    expect(button).toBeDisabled();
  });
});
