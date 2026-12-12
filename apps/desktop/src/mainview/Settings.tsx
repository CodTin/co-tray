import { preferenceChoices } from "../shared/preferences.ts";
import type { Locale, PreferenceChange, Preferences } from "../shared/preferences.ts";

const copy = {
  en: {
    title: "Display preferences",
    language: "Language",
    appearance: "Appearance",
    system: "Follow system",
    light: "Light",
    dark: "Dark",
    readFailed: "Could not load display preferences. Using system defaults.",
    saveFailed: "Could not save this choice. It applies to this window only.",
  },
  "zh-CN": {
    title: "显示偏好",
    language: "语言",
    appearance: "外观",
    system: "跟随系统",
    light: "浅色",
    dark: "深色",
    readFailed: "未能加载显示偏好，已使用系统默认值。",
    saveFailed: "未能保存此选择，仅在当前窗口生效。",
  },
};

type SettingsProps = {
  locale: Locale;
  preferences: Preferences;
  loading: boolean;
  readFailed: boolean;
  unsaved: Record<keyof Preferences, boolean>;
  onChange: (change: PreferenceChange) => void;
};

export function Settings({
  locale,
  preferences,
  onChange,
  loading,
  readFailed,
  unsaved,
}: SettingsProps) {
  const text = copy[locale];
  const names = { ...text, "zh-CN": "简体中文", en: "English" };
  return (
    <section className="mx-auto w-full max-w-2xl space-y-5 px-7 py-8">
      <h2 className="text-lg font-semibold">{text.title}</h2>
      {readFailed && <p role="alert">{text.readFailed}</p>}
      {(["language", "appearance"] as const).map((key) => (
        <fieldset disabled={loading} key={key} className="border-line rounded-xl border p-4">
          <legend className="px-1 font-medium">{text[key]}</legend>
          <div className="flex flex-wrap gap-2">
            {preferenceChoices
              .filter((choice) => choice.key === key)
              .map((choice) => (
                <label
                  key={choice.value}
                  className="bg-panel flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm"
                >
                  <input
                    type="radio"
                    name={key}
                    checked={preferences[key] === choice.value}
                    onChange={() => onChange(choice)}
                  />
                  {names[choice.value]}
                </label>
              ))}
          </div>
          {unsaved[key] && (
            <p role="alert" className="mt-3 text-sm">
              {text.saveFailed}
            </p>
          )}
        </fieldset>
      ))}
    </section>
  );
}
