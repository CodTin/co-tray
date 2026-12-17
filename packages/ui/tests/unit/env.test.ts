import { test, expect } from "vite-plus/test"

import { readEnv } from "../../src/env"

test("未设置标题时使用默认值", () => expect(readEnv({}).VITE_APP_TITLE).toBe("co-tray"))
test("拒绝空白标题", () => expect(() => readEnv({ VITE_APP_TITLE: "  " })).toThrow())
