import { dirname, join } from "node:path"

const resolveProxy =
  process.platform === "darwin" && process.execPath.endsWith("/Contents/MacOS/bun")
    ? (await import("bun:ffi")).dlopen(
        join(dirname(process.execPath), "../Resources/app/native/proxy.dylib"),
        { systemProxyForURL: { args: ["buffer", "buffer", "usize"], returns: "usize" } },
      ).symbols.systemProxyForURL
    : undefined

export function systemProxy(url: string) {
  if (!resolveProxy) return undefined
  const bytes = Buffer.alloc(1024)
  const size = Number(resolveProxy(Buffer.from(url + "\0"), bytes, bytes.length))
  return size ? bytes.toString("utf8", 0, size) : undefined
}
