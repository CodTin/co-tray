import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vite-plus/test";

import { App } from "./App.tsx";

describe("@co-tray/desktop App", () => {
  it("renders the desktop workspace summary and handles interactions", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(
      screen.getByRole("heading", { name: "Co-Tray Desktop (Electrobun + React)" }),
    ).toBeInTheDocument();
    expect(screen.getByText("0 interactions")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Increment counter" }));
    expect(screen.getByText("1 interaction")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Query Bun Runtime" }));
    expect(await screen.findByText("Vite Renderer (No Electrobun Host)")).toBeInTheDocument();
    expect(screen.getByText("browser-preview (unknown)")).toBeInTheDocument();
  });
});
