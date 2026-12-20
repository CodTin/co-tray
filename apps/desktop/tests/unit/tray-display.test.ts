import { expect, test } from "vite-plus/test"

import { trayDisplayText } from "../../src/tray-display"

test("tray display keeps zero metrics distinct from unknown metrics", () => {
  expect(trayDisplayText("icon+balance", { balance: 0 })).toBe("0.00 CU")
  expect(trayDisplayText("icon+balance", {})).toBe("—")
  expect(trayDisplayText("icon+rate", { rate: 0 })).toBe("0.00 CU/h")
  expect(trayDisplayText("icon+rate", {})).toBe("—")
  expect(trayDisplayText("icon+assignments", { assignmentsCount: 0 })).toBe("0")
  expect(trayDisplayText("icon+assignments", {})).toBe("—")
})

test("icon-only has no title and balance-only shows balance", () => {
  expect(trayDisplayText("icon-only", { balance: 4 })).toBe("")
  expect(trayDisplayText("balance-only", { balance: 4 })).toBe("4.00 CU")
})
