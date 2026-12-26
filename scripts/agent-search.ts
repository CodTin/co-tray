import { spawn } from "node:child_process"
import { lstatSync, readFileSync, realpathSync } from "node:fs"
import { isAbsolute, join } from "node:path"
import { createInterface } from "node:readline"

const search = "zvec_grep_search"
const readers = new Set([search, "zvec_grep_callers", "zvec_grep_callees"])

function indexedRoot(root: unknown) {
  if (typeof root !== "string" || !isAbsolute(root)) return
  try {
    const path = realpathSync(root)
    const store = join(path, ".zvec-grep")
    const manifest = join(store, "manifest.json")
    const index = join(store, "index")
    if (!lstatSync(store).isDirectory() || !lstatSync(index).isDirectory()) return
    if (!lstatSync(manifest).isFile() || !lstatSync(join(index, "schema.json")).isFile()) return
    const { sourceRoot, index: metadata } = JSON.parse(readFileSync(manifest, "utf8"))
    if (metadata?.state === "enabled" && sourceRoot?.recordedPath === path) return path
  } catch {
    return
  }
}

type Message = {
  id?: string | number
  method?: string
  params?: { name?: string; arguments?: Record<string, unknown>; capabilities?: unknown }
  result?: { tools?: { name: string }[] }
}

export function guard(message: Message) {
  if (message.method === "initialize" && message.params) message.params.capabilities = {}
  if (message.method !== "tools/call") return
  const name = message.params?.name
  if (!name || !readers.has(name)) return "read_only: index management is disabled"
  const args = message.params?.arguments
  const root = indexedRoot(args?.root)
  if (!root || !args)
    return "index_missing: use rg for exact matches. Index creation requires explicit authorization."
  args.root = root
  if (name === search) {
    args.freshness = "eventual"
    args.autoUpdate = false
  }
}

function send(message: unknown) {
  process.stdout.write(JSON.stringify(message) + "\n")
}

function connect() {
  const child = spawn("zg", ["--server", "--stdio", "--mcp-toolset", "agent"], {
    stdio: ["pipe", "pipe", "inherit"],
  })
  child.on("error", (error) => {
    console.error(error.message)
    process.exitCode = 1
  })
  child.stdin.on("error", () => child.kill())
  child.on("close", (code) => process.exit(code ?? 1))
  createInterface({ input: child.stdout }).on("line", (line) => {
    const message: Message = JSON.parse(line)
    if (message.method && message.id !== undefined) {
      const reply =
        message.method === "elicitation/create"
          ? { result: { action: "decline" } }
          : { error: { code: -32601, message: "Unsupported request" } }
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...reply }) + "\n")
      return
    }
    if (Array.isArray(message.result?.tools)) {
      message.result.tools = message.result.tools.filter((tool) => readers.has(tool.name))
    }
    send(message)
  })
  return child
}

if (import.meta.main) {
  let backend: ReturnType<typeof connect> | undefined
  const input = createInterface({ input: process.stdin })
  const methods = new Set([
    "initialize",
    "notifications/initialized",
    "notifications/cancelled",
    "ping",
    "tools/list",
    "tools/call",
  ])
  input.on("line", (line) => {
    let message: Message
    try {
      message = JSON.parse(line)
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON" } })
      return
    }
    if (!message?.method || !methods.has(message.method)) {
      if (message?.id !== undefined)
        send({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32601, message: "Unsupported method" },
        })
      return
    }
    const reason = guard(message)
    if (reason) {
      send({
        jsonrpc: "2.0",
        id: message.id,
        result: { isError: true, content: [{ type: "text", text: reason }] },
      })
      return
    }
    backend ??= connect()
    backend.stdin.write(JSON.stringify(message) + "\n")
  })
  input.on("close", () => backend?.stdin.end())
}
