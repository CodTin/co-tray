import { useEffect, useState } from "react";

import type { BalanceSourceStatus } from "../shared/balanceSource.ts";
import type { Locale } from "../shared/preferences.ts";
import { getElectrobunClient, hasDesktopHost } from "./lib/electrobun.ts";

const copy = {
  en: {
    choice: "Check the official CLI balance source for this session",
    scope: "Only checks for colab on PATH. No commands run and no balances are recorded.",
    preview: "Unavailable in preview. Open the desktop app to check.",
    loading: "Checking source status…",
    failed: "Source status unknown. Reopen Usage to try again.",
    disabled: "Balance source off.",
    ready: "Source ready. Each balance still requires account verification.",
    unknown: "Availability unknown. The CLI could not be checked safely.",
    "not-found": "Unavailable. The CLI was not found on the app’s PATH.",
    "unknown-version": "Unavailable. Unknown version: CLI support could not be verified.",
    "interaction-required": "Unavailable. The CLI may require interaction or sign-in.",
    "unverified-account":
      "Unavailable. CLI 0.8.1 does not identify the account in its balance output.",
  },
  "zh-CN": {
    choice: "在本次会话中检查官方 CLI 余额来源",
    scope: "仅在 PATH 中查找 colab，不执行命令，也不记录余额。",
    preview: "预览中不可用。请在桌面应用中检查。",
    loading: "正在检查来源状态…",
    failed: "来源状态未知，请重新打开用量页重试。",
    disabled: "余额来源已关闭。",
    ready: "来源已就绪。每次读取余额仍需核验账号。",
    unknown: "可用性未知。无法安全检查 CLI。",
    "not-found": "不可用。在应用的 PATH 中未找到 CLI。",
    "unknown-version": "不可用。版本未知，无法确认是否支持该 CLI。",
    "interaction-required": "不可用。CLI 可能需要交互或登录。",
    "unverified-account": "不可用。CLI 0.8.1 的余额输出不包含账号，无法确认归属。",
  },
};

type SourceState = BalanceSourceStatus | "preview" | "loading" | "failed";

async function sourceStatus(enabled?: boolean): Promise<SourceState> {
  try {
    const client = await getElectrobunClient();
    if (!client) {
      return "preview";
    }
    return enabled === undefined
      ? await client.request.getBalanceSource()
      : await client.request.setBalanceSourceEnabled(enabled);
  } catch {
    return "failed";
  }
}

export function BalanceSource({ locale, onChange }: { locale: Locale; onChange?: () => void }) {
  const text = copy[locale];
  const [status, setStatus] = useState<SourceState>(hasDesktopHost() ? "loading" : "preview");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!hasDesktopHost()) {
      return;
    }
    let active = true;
    void sourceStatus().then((result) => {
      if (active) {
        setStatus(result);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  async function change(enabled: boolean) {
    setSaving(true);
    setStatus(await sourceStatus(enabled));
    setSaving(false);
    onChange?.();
  }

  const unavailable = status === "preview" || status === "loading" || status === "failed";
  return (
    <section className="border-line bg-panel mt-6 w-full max-w-lg space-y-3 rounded-xl border p-5 text-left text-sm">
      <label className="flex items-center gap-2 font-medium">
        <input
          type="checkbox"
          checked={!unavailable && status !== "disabled"}
          disabled={unavailable || saving}
          onChange={(event) => change(event.currentTarget.checked)}
        />
        {text.choice}
      </label>
      <p className="text-muted">{text.scope}</p>
      <p role="status">{text[status]}</p>
    </section>
  );
}
