import { expect, test } from "vite-plus/test"

import { inspectSource } from "../../scripts/source-rules"

test.each([
  ["a.ts", "const n = 1 // note"],
  ["a.tsx", "<div>{/* note */}</div>"],
  ["a.mjs", "/** note */ export const a = 1"],
  ["a.css", "body { /* note */ }"],
  ["a.css", "a { color: /* note */ red }"],
  ["package.json", '{"dependencies":{"react":"^19"}}'],
  ["apps/web/src/a.ts", "type A = import('electrobun/main').App"],
  ["a.html", "<template><!-- note --></template>"],
  ["apps/web/src/a.ts", "import('electrobun/view')"],
  ["packages/ui/a.ts", "export * from '../../apps/web/src/main'"],
  ["packages/ui/a.ts", "import type { A } from '@co-tray/desktop'"],
])("%s 拒绝 %s", (file, source) => expect(inspectSource(file, source)).toHaveLength(1))

test("允许字符串、正则与合法的共享包引用", () => {
  expect(
    inspectSource(
      "apps/web/src/a.ts",
      String.raw`import '@co-tray/ui'; const url="https://example.com"; const pattern=/\/\//`,
    ),
  ).toEqual([])
})
