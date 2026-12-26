import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

import { expect, onTestFinished, test } from "vite-plus/test"

import { guard } from "../../scripts/agent-search.ts"

const server = fileURLToPath(new URL("../../scripts/agent-search.ts", import.meta.url))
function workspace() {
  const path = mkdtempSync(join(tmpdir(), "co-tray-agent-"))
  onTestFinished(() => rmSync(path, { recursive: true, force: true }))
  return path
}

function call(root: string, name: string) {
  const input = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: { root, query: "refresh" } },
  })
  const result = spawnSync(process.execPath, [server], {
    input: input + "\n",
    encoding: "utf8",
    timeout: 3000,
    env: { ...process.env, PATH: "" },
  })
  expect(result.status, result.stderr).toBe(0)
  return JSON.parse(result.stdout)
}

test("an unindexed checkout cannot submit a build or launch the upstream tool", () => {
  const path = workspace()
  for (const name of ["zvec_grep_search", "zvec_grep_callers", "zvec_grep_callees"]) {
    const response = call(path, name)
    expect(response.result.isError).toBe(true)
    expect(response.result.content[0].text).toContain("index_missing")
  }
  expect(readdirSync(path)).toEqual([])
})

test("a different checkout's index and explicit management calls are rejected", () => {
  const path = workspace()
  const index = join(path, ".zvec-grep")
  mkdirSync(join(index, "index"), { recursive: true })
  writeFileSync(join(index, "index", "schema.json"), "{}")
  writeFileSync(
    join(index, "manifest.json"),
    JSON.stringify({ sourceRoot: { recordedPath: workspace() }, index: { state: "enabled" } }),
  )
  expect(call(path, "zvec_grep_search").result.content[0].text).toContain("index_missing")
  expect(call(path, "zvec_grep_index").result.content[0].text).toContain("read_only")
})

test("existing indexes only allow queries without refreshing or accepting installation prompts", () => {
  const root = realpathSync(workspace())
  const store = join(root, ".zvec-grep")
  mkdirSync(join(store, "index"), { recursive: true })
  const manifest = join(store, "manifest.json")
  writeFileSync(join(store, "index", "schema.json"), "{}")
  const args = { root, query: "refresh", autoUpdate: true, freshness: "wait_for_fresh" }
  const request = { method: "tools/call", params: { name: "zvec_grep_search", arguments: args } }
  for (const contents of [
    "incomplete",
    JSON.stringify({ sourceRoot: { recordedPath: root }, index: { state: "disabled" } }),
  ]) {
    writeFileSync(manifest, contents)
    expect(guard(request)).toContain("index_missing")
  }
  writeFileSync(
    manifest,
    JSON.stringify({ sourceRoot: { recordedPath: root }, index: { state: "enabled" } }),
  )
  expect(guard(request)).toBeUndefined()
  expect(args).toMatchObject({ autoUpdate: false, freshness: "eventual" })
  const init = { method: "initialize", params: { capabilities: { elicitation: {} } } }
  guard(init)
  expect(init.params.capabilities).toEqual({})
})
