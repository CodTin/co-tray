import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vite-plus/test";

import { App } from "./App.tsx";

describe("@co-tray/web App", () => {
  it("renders the web workspace summary and updates the counter on click", async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(
      screen.getByRole("heading", { name: "Co-Tray Web (Vite+ + React)" }),
    ).toBeInTheDocument();
    expect(screen.getByText("0 interactions")).toBeInTheDocument();

    const button = screen.getByRole("button", { name: "Increment counter" });
    await user.click(button);
    expect(screen.getByText("1 interaction")).toBeInTheDocument();

    await user.click(button);
    expect(screen.getByText("2 interactions")).toBeInTheDocument();
  });
});
