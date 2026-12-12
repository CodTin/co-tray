export type Locale = "en" | "zh-CN";

export type Preferences = {
  language: "system" | Locale;
  appearance: "system" | "light" | "dark";
};

export const preferenceChoices = [
  { key: "language", value: "system" },
  { key: "language", value: "zh-CN" },
  { key: "language", value: "en" },
  { key: "appearance", value: "system" },
  { key: "appearance", value: "light" },
  { key: "appearance", value: "dark" },
] as const;

export type PreferenceChange = (typeof preferenceChoices)[number];

export const defaults: Preferences = { language: "system", appearance: "system" };
