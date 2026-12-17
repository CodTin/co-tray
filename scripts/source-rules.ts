import { posix } from "node:path"

import { tokenize, TokenType } from "@csstools/css-tokenizer"
import { parseSync, Visitor } from "oxc-parser"
import { parse, type DefaultTreeAdapterMap } from "parse5"

function forbidden(file: string, specifier: string) {
  const target = specifier.startsWith(".") ? posix.join(posix.dirname(file), specifier) : specifier
  const native = /^(electrobun|bun)([/:]|$)/.test(target)
  if (file.startsWith("packages/"))
    return native || /^(apps\/|@co-tray\/(desktop|web)(\/|$))/.test(target)
  if (file.startsWith("apps/web/"))
    return native || /^(apps\/desktop\/|@co-tray\/desktop(\/|$))/.test(target)
  return false
}

export function inspectSource(file: string, source: string) {
  const issues: string[] = []
  function report(line: number, reason: string) {
    issues.push(file + ":" + line + " " + reason)
  }
  if (posix.basename(file) === "package.json") {
    const manifest = JSON.parse(source) as Record<string, Record<string, string>>
    for (const group of ["dependencies", "devDependencies", "optionalDependencies"]) {
      for (const [name, version] of Object.entries(manifest[group] ?? {})) {
        if (forbidden(file, name)) report(1, "禁止跨端依赖 " + name)
        if (!version.startsWith(name.startsWith("@co-tray/") ? "workspace:" : "catalog:"))
          report(1, "依赖必须使用 workspace 或 catalog 协议 " + name)
      }
    }
  } else if (file.endsWith(".html")) {
    function visit(node: DefaultTreeAdapterMap["node"]) {
      if (node.nodeName === "#comment")
        report(node.sourceCodeLocation?.startLine ?? 1, "禁止 HTML 注释")
      if ("childNodes" in node) node.childNodes.forEach(visit)
      if ("content" in node) visit(node.content)
    }
    visit(parse(source, { sourceCodeLocationInfo: true }))
  } else if (file.endsWith(".css")) {
    for (const [kind, , start] of tokenize({ css: source })) {
      if (kind === TokenType.Comment)
        report(source.slice(0, start).split("\n").length, "禁止 CSS 注释")
    }
  } else if (/\.[cm]?[jt]sx?$/.test(file)) {
    const { program, comments, errors } = parseSync(file, source)
    const line = (start: number) => source.slice(0, start).split("\n").length
    for (const error of errors) report(line(error.labels[0]?.start ?? 0), error.message)
    for (const comment of comments) report(line(comment.start), "禁止源码注释")
    function check(node: { start: number; type: string; value?: unknown } | null | undefined) {
      if (node && typeof node.value === "string" && forbidden(file, node.value))
        report(line(node.start), "禁止跨端依赖 " + node.value)
    }
    new Visitor({
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source),
      CallExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "require")
          check(node.arguments[0])
      },
    }).visit(program)
  }
  return issues
}
