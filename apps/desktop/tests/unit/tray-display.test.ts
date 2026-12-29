import { expect, test } from "vite-plus/test"

import { trayDisplayModes } from "../../src/device-settings"
import { trayDisplayImage, trayDisplayText, updateTrayImage } from "../../src/tray-display"

test("the tray shows the CT mark in every mode except balance-only", () => {
  for (const mode of trayDisplayModes) {
    expect(trayDisplayImage(mode)).toBe(mode === "balance-only" ? "" : "views://main/tray.png")
  }
})

test("restoring a macOS icon reapplies its template only when leaving balance-only", () => {
  const changes: (string | boolean)[] = []
  const tray = {
    image: trayDisplayImage("icon-only"),
    template: true,
    visible: true,
    setImage(image: string) {
      this.image = image
      changes.push(image)
    },
    setVisible(visible: boolean) {
      this.visible = visible
      changes.push(visible)
    },
  }
  updateTrayImage(tray, "icon+rate")
  updateTrayImage(tray, "balance-only")
  updateTrayImage(tray, "balance-only")
  updateTrayImage(tray, "icon-only")
  updateTrayImage(tray, "icon+balance")
  expect(changes).toEqual(["", false, "views://main/tray.png", true])
})

test("restoring a color icon or updating a hidden tray preserves visibility", () => {
  for (const template of [false, true]) {
    const images: string[] = []
    const tray = {
      image: "",
      template,
      visible: !template,
      setImage: (image: string) => images.push(image),
      setVisible() {
        throw new Error("Unexpected tray visibility change")
      },
    }
    updateTrayImage(tray, "icon+assignments")
    expect(images).toEqual(["views://main/tray.png"])
  }
})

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

test("only a cached value for the failed metric carries the menu bar warning", () => {
  const snapshot = { balance: 0, rate: 2.4, assignmentsCount: 1, rateError: "offline" }
  expect(trayDisplayText("icon+rate", snapshot)).toBe("2.40 CU/h !")
  expect(trayDisplayText("icon+balance", snapshot)).toBe("0.00 CU")
  expect(
    trayDisplayText("balance-only", { ...snapshot, balanceErrorCode: "balanceUnavailable" }),
  ).toBe("0.00 CU !")
  expect(trayDisplayText("icon+assignments", { ...snapshot, assignmentsError: "offline" })).toBe(
    "1 !",
  )
  expect(trayDisplayText("icon+rate", { rateError: "offline" })).toBe("—")
  expect(trayDisplayText("icon-only", snapshot)).toBe("")
})
