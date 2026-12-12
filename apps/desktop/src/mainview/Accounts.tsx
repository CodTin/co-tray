import { Button } from "@co-tray/ui";
import { useEffect, useState } from "react";

import type { Authorization } from "../shared/accounts.ts";
import type { Locale } from "../shared/preferences.ts";
import { getElectrobunClient, hasDesktopHost } from "./lib/electrobun.ts";
import { shellCopy } from "./shellCopy.ts";

const copy = {
  en: {
    cancel: "Cancel authorization",
    loading: "Checking sign-in availability…",
    unavailable: "Cannot reach the desktop app. Reopen Accounts to try again.",
    preview: "Sign-in is not available in the browser preview. Open the macOS app.",
    unconfigured:
      "Sign-in is not available. Configure the app’s Google Desktop OAuth client on macOS first.",
    ready:
      "Grant read-only Colab access in your system browser. Co-Tray does not use your CLI login.",
    pending: "Waiting for consent in your browser and checking your Colab plan…",
    connected: "Read-only access granted. Your Colab plan was verified.",
    denied: "Consent declined. Try again if you want to grant read-only access.",
    cancelled: "Authorization cancelled. You can try again.",
    timeout: "Authorization timed out. Start again and use the new browser tab.",
    forbidden:
      "Colab denied access. Check API activation, project eligibility and read-only permission before retrying.",
    permission:
      "Could not verify the requested Colab read-only scope. Check the project’s permissions.",
    exchange:
      "Google authorization was not valid for offline access. Start again and grant consent.",
    keychain:
      "Could not save access. Unlock macOS Keychain and allow Co-Tray access, then try again.",
    storage: "Could not save this account. Check disk space and app permissions before retrying.",
    cleanup:
      "Account not added. Keychain cleanup failed. Check Keychain Access and revoke this app’s grant in Google.",
    failed: "Could not verify the Colab plan. Check your network and browser, then try again.",
  },
  "zh-CN": {
    cancel: "取消授权",
    loading: "正在检查授权配置…",
    unavailable: "无法连接桌面应用。请重新打开账号页后再试。",
    preview: "浏览器预览不支持登录。请打开 macOS 桌面应用。",
    unconfigured: "暂不支持登录。请先在 macOS 配置应用自有的 Google 桌面 OAuth 客户端。",
    ready: "请在系统浏览器中授予 Colab 只读权限。Co-Tray 不会使用 CLI 登录状态。",
    pending: "正在等待浏览器授权并核对 Colab 套餐…",
    connected: "已取得只读权限并核实 Colab 套餐。",
    denied: "已拒绝授权。如需授予只读权限，请重试。",
    cancelled: "已取消授权，可重新添加。",
    timeout: "授权超时。请重试并使用新打开的浏览器标签页。",
    forbidden: "Colab 拒绝访问。请确认 API 已启用、项目已获准入，并核对只读权限后重试。",
    permission: "无法确认仅授予了 Colab 只读权限。请检查项目的权限配置。",
    exchange: "Google 授权无法用于离线访问。请重新发起授权并明确同意。",
    keychain: "无法保存授权。请解锁 macOS 钥匙串，允许 Co-Tray 访问后重试。",
    storage: "无法保存账号。请检查磁盘空间和应用权限后重试。",
    cleanup: "未添加账号。钥匙串清理失败，请检查钥匙串访问并在 Google 中撤销本应用授权。",
    failed: "无法核实 Colab 套餐。请检查网络和浏览器后重试。",
  },
};

export function AccountActions({ locale }: { locale: Locale }) {
  const text = copy[locale];
  const [status, setStatus] = useState<Authorization | "preview" | "loading" | "unavailable">(
    hasDesktopHost() ? "loading" : "preview",
  );
  useEffect(() => {
    let active = true;
    let changed = false;
    let unsubscribe: (() => void) | undefined;
    async function load() {
      const client = await getElectrobunClient();
      if (!client || !active) {
        return;
      }
      function update(next: Authorization) {
        changed = true;
        setStatus(next);
      }
      client.addMessageListener("authorizationChanged", update);
      unsubscribe = () => client.removeMessageListener("authorizationChanged", update);
      const initial = await client.request.getAuthorization();
      if (active && !changed) {
        setStatus(initial);
      }
    }
    void load().catch(() => {
      if (active && !changed) {
        setStatus("unavailable");
      }
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);

  const pending = status === "pending";
  async function act() {
    try {
      const client = await getElectrobunClient();
      if (pending) {
        await client?.request.cancelAuthorization();
      } else {
        await client?.request.startAuthorization();
      }
    } catch {
      setStatus("unavailable");
    }
  }
  return (
    <div className="flex flex-col items-center gap-4 py-5 text-center">
      <p role="status" className="text-muted max-w-md text-sm leading-6">
        {text[status]}
      </p>
      <Button
        className="bg-action hover:bg-accent-hover shadow-sm"
        onClick={act}
        disabled={
          status === "loading" ||
          status === "preview" ||
          status === "unavailable" ||
          status === "unconfigured"
        }
      >
        {pending ? text.cancel : shellCopy[locale].addAccount}
      </Button>
    </div>
  );
}
