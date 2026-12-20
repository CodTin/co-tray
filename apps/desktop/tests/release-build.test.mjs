import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { test } from "node:test"

void test("release build rejects missing OAuth configuration without printing credentials", () => {
  const result = spawnSync("pnpm", ["--filter", "@co-tray/desktop", "build:release"], {
    cwd: new URL("../../..", import.meta.url),
    env: {
      ...process.env,
      CO_TRAY_GOOGLE_CLIENT_ID: "",
      CO_TRAY_GOOGLE_CLIENT_SECRET: "private-test-value",
    },
    encoding: "utf8",
    shell: process.platform === "win32",
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr + result.stdout, /Missing CO_TRAY_GOOGLE_CLIENT_ID/)
  assert.doesNotMatch(result.stderr + result.stdout, /private-test-value/)
})

void test("release build rejects a missing client secret without printing the client ID", () => {
  const result = spawnSync("pnpm", ["--filter", "@co-tray/desktop", "build:release"], {
    cwd: new URL("../../..", import.meta.url),
    env: {
      ...process.env,
      CO_TRAY_GOOGLE_CLIENT_ID: "private-test-id",
      CO_TRAY_GOOGLE_CLIENT_SECRET: "",
    },
    encoding: "utf8",
    shell: process.platform === "win32",
  })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr + result.stdout, /Missing CO_TRAY_GOOGLE_CLIENT_SECRET/)
  assert.doesNotMatch(result.stderr + result.stdout, /private-test-id/)
})

void test("desktop CSS binds dark utilities to the explicit theme selector", () => {
  const result = spawnSync("pnpm", ["--filter", "@co-tray/desktop", "build"], {
    cwd: new URL("../../..", import.meta.url),
    encoding: "utf8",
    shell: process.platform === "win32",
  })
  assert.equal(result.status, 0, result.stderr)
  const cssFile = readdirSync(new URL("../dist/assets", import.meta.url)).find((name) =>
    name.endsWith(".css"),
  )
  assert.ok(cssFile)
  const css = readFileSync(new URL(`../dist/assets/${cssFile}`, import.meta.url), "utf8")
  assert.match(css, /\[data-theme=dark\]/)
  assert.match(css, /\.dark\\:/)
})
