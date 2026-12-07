import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { App } from "./App.tsx";

describe("@co-tray/desktop App", () => {
  it("renders the desktop workspace summary and initial counter state", () => {
    const html = renderToStaticMarkup(<App />);

    expect(html).toContain("Co-Tray Desktop (Electrobun + React)");
    expect(html).toContain("0 interactions");
    expect(html).toContain("Query Bun Runtime");
  });
});
