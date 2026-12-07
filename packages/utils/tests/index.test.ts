import { describe, expect, it } from "vite-plus/test";

import { APP_NAME, createAppSummary, formatCounterLabel } from "../src/index.ts";

describe("@co-tray/utils", () => {
  it("builds platform summaries for web and desktop targets", () => {
    expect(createAppSummary("web")).toEqual({
      name: APP_NAME,
      target: "web",
      headline: "Co-Tray Web (Vite+ + React)",
    });

    expect(createAppSummary("desktop")).toEqual({
      name: APP_NAME,
      target: "desktop",
      headline: "Co-Tray Desktop (Electrobun + React)",
    });
  });

  it("formats singular and plural counter labels", () => {
    expect(formatCounterLabel(0)).toBe("0 interactions");
    expect(formatCounterLabel(1)).toBe("1 interaction");
    expect(formatCounterLabel(4)).toBe("4 interactions");
  });
});
