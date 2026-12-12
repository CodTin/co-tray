import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { App } from "./App.tsx";
import { desktop } from "./test/desktop.ts";

describe("desktop first launch", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("takes a desktop user to Accounts without claiming an account is connected", async () => {
    desktop([]);
    const user = userEvent.setup();
    render(<App />);

    expect(screen.queryByText(/browser preview/i)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading overview");
    expect(screen.queryByText("Connect your first Colab account")).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Add Colab account" }));

    expect(screen.getByRole("heading", { level: 1, name: "Accounts" })).toBeVisible();
    expect(screen.getByText("No Colab accounts connected")).toBeVisible();
    expect(screen.getByText(/sign-in is not available/i)).toBeVisible();
  });

  it("selects each page by keyboard and explains what is not connected", async () => {
    const user = userEvent.setup();
    render(<App />);
    const navigation = within(screen.getByRole("navigation"));
    const emptyStates = {
      Overview: "Connect your first Colab account",
      Accounts: "No Colab accounts connected",
      Runtimes: "Runtime monitoring is not connected",
      Usage: "No compute unit history available",
      Alerts: "Alert monitoring is not connected",
      Settings: "Display preferences",
    };

    for (const [name, message] of Object.entries(emptyStates)) {
      const item = navigation.getByRole("button", { name });
      await user.tab();
      expect(item).toHaveFocus();
      await user.keyboard("{Enter}");
      expect(navigation.getByRole("button", { current: "page" })).toBe(item);
      expect(screen.getByRole("heading", { level: 1, name })).toBeVisible();
      expect(screen.getByRole("heading", { name: message })).toBeVisible();
    }
  });

  it("opens Overview with account setup and identifies a hostless preview", () => {
    render(<App />);

    expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Add Colab account" })).toBeEnabled();
    expect(screen.getByText(/browser preview.*no desktop host/i)).toBeVisible();
  });
});
