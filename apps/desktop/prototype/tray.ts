import { spawn, spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

import { BrowserWindow, Screen, Tray, Utils } from "electrobun/bun";

const manual = process.env.PROTOTYPE_MODE !== "smoke";
function report(state: unknown) {
  process.stdout.write(`${JSON.stringify(state)}\n`);
}
const power = spawn(process.env.PROTOTYPE_POWER!, manual ? [] : ["--simulate"]);
let paused = false;
createInterface({ input: power.stdout }).on("line", (event) => {
  paused = event === "sleep";
  report({ event, paused, simulated: !manual });
});
const tray = new Tray({ image: join(dirname(process.env.PROTOTYPE_POWER!), "tray.png") });
// Clear the native fallback title so startup matches the icon-only option.
tray.setTitle("");
const titles = new Map([
  ["icon", ""],
  ["balance", "19 CU"],
  ["gpu", "GPU 42%"],
  ["ram", "RAM 8/12 GiB"],
]);
let main: BrowserWindow | undefined;
function openMain() {
  Utils.setDockIconVisible(true);
  if (main) {
    main.unminimize();
    main.activate();
    return main;
  }
  main = new BrowserWindow({
    sandbox: true,
    title: "Tray Prototype",
    html: "<p>Co-Tray · 模拟账号</p><p>点击菜单栏的芯片图标查看资源和余额。关闭主窗口后仍可从弹窗重新打开或退出。</p>",
    frame: { x: 160, y: 160, width: 420, height: 150 },
  });
  main.on("close", () => {
    main = undefined;
    Utils.setDockIconVisible(false);
    report({ closed: true, dock: Utils.isDockIconVisible() });
  });
  return main;
}
const first = openMain();
const alerts: Array<string> = [];
function lowBalance(permission: "denied" | "granted") {
  alerts.push("余额不足");
  if (permission === "granted") {
    Utils.showNotification({ title: "Prototype", body: "余额不足" });
  }
  report({ simulatedPermission: permission, alerts });
}
let panel: BrowserWindow | undefined;
// WKWebView can emit both popstate and hashchange for one action.
let lastActionUrl: string | undefined;
function handlePanelAction(event: unknown) {
  if (!event || typeof event !== "object" || !("data" in event)) {
    return;
  }
  const { data } = event;
  if (!data || typeof data !== "object" || !("detail" in data) || typeof data.detail !== "string") {
    return;
  }
  if (lastActionUrl === data.detail) {
    return;
  }
  lastActionUrl = data.detail;
  const action = data.detail.split("#")[1]?.split("/")[0];
  if (!action) {
    return;
  }
  const title = titles.get(action);
  if (title !== undefined) {
    tray.setTitle(title);
    report({ menuBar: action, title });
  } else if (action === "open") {
    panel?.hide();
    openMain();
  } else if (action === "quit") {
    quit();
  }
}
function togglePanel() {
  if (paused) {
    return;
  }
  if (panel?.isVisible()) {
    panel.hide();
    return;
  }
  const bounds = tray.getBounds();
  const width = 320;
  const display = Screen.getPrimaryDisplay();
  const x = Math.max(
    4,
    Math.min(display.bounds.width - width - 4, Math.round(bounds.x + (bounds.width - width) / 2)),
  );
  const y = display.bounds.height - bounds.y + 4;
  report({ display });
  if (!panel) {
    panel = new BrowserWindow({
      sandbox: true,
      title: "Demo",
      titleBarStyle: "hidden",
      html: `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
        <style>
          :root { color-scheme: light dark; font: 14px system-ui; }
          body { margin: 16px; }
          header, label, footer { display: flex; align-items: center; justify-content: space-between; }
          small { opacity: .65; }
          section { margin: 12px 0; padding: 10px; border-radius: 10px; background: #8882; }
          label { min-height: 28px; }
          output { font-variant-numeric: tabular-nums; font-weight: 600; }
          input:not(:checked) + span + output { visibility: hidden; }
          section span { flex: 1; margin-left: 6px; }
          footer { margin-top: 14px; }
          select, button { font: inherit; }
        </style>
        <script>
          let sequence = 0;
          function send(action) { location.replace('#' + action + '/' + ++sequence); }
        </script>
        <header><strong>Co-Tray</strong><small>模拟账号 · T4</small></header>
        <section>
          <label><input type="checkbox" checked><span>计算单元余额</span><output>19 CU</output></label>
          <label><input type="checkbox" checked><span>GPU 利用率</span><output>42%</output></label>
          <label><input type="checkbox" checked><span>内存</span><output>8 / 12 GiB</output></label>
        </section>
        <label>菜单栏显示<select onchange="send(this.value)">
          <option value="icon">仅图标</option><option value="balance">计算单元余额</option>
          <option value="gpu">GPU 利用率</option><option value="ram">内存</option>
        </select></label>
        <footer><button id="open" onclick="send('open')">打开主窗口</button>
        <button id="quit" onclick="send('quit')">退出原型</button></footer></html>`,
      frame: { x, y, width, height: 270 },
    });
    panel.webview.on("did-navigate-in-page", handlePanelAction);
    panel.on("close", () => {
      lastActionUrl = undefined;
      panel = undefined;
    });
    panel.on("blur", () => panel?.hide());
  } else {
    panel.setPosition(x, y);
    panel.show();
  }
  report({ bounds, position: panel.getPosition(), visible: panel.isVisible() });
}
function quit() {
  power.kill();
  tray.remove();
  Utils.quit();
}
if (manual) {
  tray.on("tray-clicked", togglePanel);
  process.once("SIGTERM", quit);
  process.once("SIGINT", quit);
  report({ mode: "manual", pid: process.pid, visible: first.isVisible() });
} else {
  setTimeout(() => {
    report({ timeout: true });
    quit();
  }, 8000);
  await delay(700);
  report({ dock: Utils.isDockIconVisible(), tray: tray.visible, bounds: tray.getBounds() });
  first.close();
  await delay(500);

  lowBalance("denied");
  report({ resident: true, bounds: tray.getBounds() });

  togglePanel();
  await delay(450);
  process.stdout.write(
    spawnSync(process.env.PROTOTYPE_POWER!, ["--position", String(process.pid)]).stdout,
  );
  for (const value of ["gpu", "icon"]) {
    panel?.webview.executeJavascript(`{
      const menu = document.querySelector('select');
      menu.value = '${value}'; menu.dispatchEvent(new Event('change'));
    }`);
    await delay(250);
  }
  panel?.webview.executeJavascript("document.getElementById('open').click()");
  await delay(450);
  report({
    reopened: main?.isVisible(),
    hidden: !panel?.isVisible(),
    dock: Utils.isDockIconVisible(),
  });
  togglePanel();
  await delay(200);
  panel?.webview.executeJavascript("document.getElementById('open').click()");
  await delay(250);
  report({ openedAgain: main?.isVisible() && !panel?.isVisible() });
  togglePanel();
  await delay(200);
  panel?.webview.executeJavascript("document.getElementById('quit').click()");
}
