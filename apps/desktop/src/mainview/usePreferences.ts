import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";

import { defaults } from "../shared/preferences.ts";
import type { Locale, PreferenceChange } from "../shared/preferences.ts";
import { getElectrobunClient, hasDesktopHost } from "./lib/electrobun.ts";

function subscribeLanguage(notify: () => void) {
  window.addEventListener("languagechange", notify);
  return () => window.removeEventListener("languagechange", notify);
}

function systemLocale(): Locale {
  try {
    const locale = new Intl.Locale(navigator.language).maximize();
    if (locale.language === "zh" && locale.script === "Hans") {
      return "zh-CN";
    }
  } catch {
    // A webview may expose a missing or malformed language tag.
  }
  return "en";
}

const dark = window.matchMedia("(prefers-color-scheme: dark)");

function subscribeAppearance(notify: () => void) {
  dark.addEventListener("change", notify);
  return () => dark.removeEventListener("change", notify);
}

export function usePreferences() {
  const [preferences, setPreferences] = useState(defaults);
  const [loading, setLoading] = useState(hasDesktopHost);
  const [readFailed, setReadFailed] = useState(false);
  const [unsaved, setUnsaved] = useState({ language: false, appearance: false });
  const writes = useRef(Promise.resolve());
  useEffect(() => {
    if (!hasDesktopHost()) {
      return;
    }
    let active = true;
    async function load() {
      try {
        const client = await getElectrobunClient();
        const stored = await client?.request.getPreferences();
        if (active && stored) {
          setPreferences(stored);
        }
      } catch {
        if (active) {
          setReadFailed(true);
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, []);

  function onChange(change: PreferenceChange) {
    setPreferences((current) => ({ ...current, [change.key]: change.value }));
    if (!hasDesktopHost()) {
      return;
    }
    // Keep rapid edits ordered even when a previous request is still in flight.
    writes.current = writes.current.then(async () => {
      try {
        const client = await getElectrobunClient();
        await client?.request.setPreference(change);
        setUnsaved((current) => ({ ...current, [change.key]: false }));
      } catch {
        setUnsaved((current) => ({ ...current, [change.key]: true }));
      }
    });
  }

  const system = useSyncExternalStore(subscribeLanguage, systemLocale);
  const locale = preferences.language === "system" ? system : preferences.language;
  const systemDark = useSyncExternalStore(subscribeAppearance, () => dark.matches);
  const appearance =
    preferences.appearance === "system" ? (systemDark ? "dark" : "light") : preferences.appearance;
  useLayoutEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dataset.appearance = appearance;
  }, [locale, appearance]);
  return { locale, preferences, onChange, loading, readFailed, unsaved };
}
