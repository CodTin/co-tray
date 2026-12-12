import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vite-plus/test";

import type { PreferenceChange, Preferences } from "../shared/preferences.ts";
import { App } from "./App.tsx";

const getClient = vi.hoisted(() => vi.fn());
vi.mock(import("./lib/electrobun.ts"), async (original) => ({
  ...(await original()),
  getElectrobunClient: getClient,
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  getClient.mockReset();
});

it("restores the desktop user's independent choices on reopening the window", async () => {
  vi.stubGlobal("__electrobunWebviewId", 1);
  let stored: Preferences = { language: "zh-CN", appearance: "system" };
  getClient.mockResolvedValue({
    request: {
      getPreferences: () => Promise.resolve(stored),
      setPreference: ({ key, value }: PreferenceChange) => {
        stored = { ...stored, [key]: value };
        return Promise.resolve();
      },
    },
  });
  const user = userEvent.setup();
  const window = render(<App />);
  await user.click(await screen.findByRole("button", { name: "设置" }));
  await user.click(screen.getByRole("radio", { name: "深色" }));
  await user.click(screen.getByRole("radio", { name: "English" }));
  window.unmount();

  vi.spyOn(navigator, "language", "get").mockReturnValue("zh-CN");
  render(<App />);
  await user.click(await screen.findByRole("button", { name: "Settings" }));
  expect(screen.getByRole("radio", { name: "English" })).toBeChecked();
  expect(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
});

it("warns in the selected language if a desktop choice only applies to this window", async () => {
  vi.stubGlobal("__electrobunWebviewId", 1);
  getClient.mockResolvedValue({
    request: {
      getPreferences: () => Promise.resolve({ language: "en", appearance: "system" }),
      setPreference: () => Promise.reject(new Error("Storage unavailable")),
    },
  });
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(screen.getByRole("radio", { name: "简体中文" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("未能保存");
  expect(screen.getByRole("heading", { name: "设置" })).toBeVisible();
});

it("keeps a manual language through system changes and resumes following on demand", async () => {
  const language = vi.spyOn(navigator, "language", "get").mockReturnValue("en-US");
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Settings" }));
  await user.click(screen.getByRole("radio", { name: "简体中文" }));
  expect(screen.getByRole("heading", { name: "设置" })).toBeVisible();
  expect(screen.getByRole("radio", { name: "简体中文" })).toBeChecked();
  for (const tag of ["zh-CN", "ja-JP"]) {
    language.mockReturnValue(tag);
    act(() => {
      window.dispatchEvent(new Event("languagechange"));
    });
    expect(screen.getByRole("button", { name: "运行时" })).toBeVisible();
  }
  await user.click(
    within(screen.getByRole("group", { name: "语言" })).getByRole("radio", { name: "跟随系统" }),
  );
  expect(screen.getByRole("heading", { name: "Settings" })).toBeVisible();
  language.mockReturnValue("zh-CN");
  act(() => {
    window.dispatchEvent(new Event("languagechange"));
  });
  expect(screen.getByRole("heading", { name: "设置" })).toBeVisible();
});

it("follows system language on the open page and falls back to English", async () => {
  const language = vi.spyOn(navigator, "language", "get").mockReturnValue("zh-Hans-CN");
  const user = userEvent.setup();
  render(<App />);
  expect(document.documentElement.lang).toBe("zh-CN");
  expect(screen.getByRole("heading", { name: "总览" })).toBeVisible();
  expect(screen.getByText(/浏览器预览/)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "添加 Colab 账号" }));
  expect(screen.getByRole("button", { name: "账号", current: "page" })).toHaveFocus();
  expect(screen.getByRole("heading", { name: "尚未接入 Colab 账号" })).toBeVisible();

  language.mockReturnValue("fr-FR");
  act(() => {
    window.dispatchEvent(new Event("languagechange"));
  });
  expect(document.documentElement.lang).toBe("en");
  expect(screen.getByRole("heading", { name: "Accounts" })).toBeVisible();
  expect(screen.getByText(/sign-in is not available/i)).toBeVisible();
});
