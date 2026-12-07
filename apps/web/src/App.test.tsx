import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { App } from "./App.tsx";

describe("@co-tray/web App", () => {
  it("renders the web workspace summary and initial counter state", () => {
    const html = renderToStaticMarkup(<App />);

    expect(html).toContain("Co-Tray Web (Vite+ + React)");
    expect(html).toContain("0 interactions");
  });
});
