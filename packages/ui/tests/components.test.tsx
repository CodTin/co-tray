import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { Badge, Button, cn, SurfaceCard } from "../src/index.ts";

describe("@co-tray/ui", () => {
  it("joins class names and skips falsy entries", () => {
    expect(cn("base", false, undefined, null, "active")).toBe("base active");
  });

  it("renders Badge, Button, and SurfaceCard with Tailwind classes", () => {
    const html = renderToStaticMarkup(
      <SurfaceCard>
        <Badge tone="emerald">desktop</Badge>
        <Button variant="emerald">Click me</Button>
      </SurfaceCard>,
    );

    expect(html).toContain("bg-surface-900");
    expect(html).toContain("bg-emerald-400/15");
    expect(html).toContain("Click me");
  });
});
