import { expect, test } from "vite-plus/test"

import { clampPanelHeight, panelPosition, panelSize } from "../../../src/bun/panel-position"

const display = { x: 0, y: 0, width: 1000, height: 800 }
test("clamps the panel to the display nearest the tray", () => {
  expect(panelPosition({ x: 980, y: 0, width: 20, height: 24 }, [display])).toEqual({
    x: 680,
    y: 24,
  })
  expect(
    panelPosition({ x: -995, y: 0, width: 20, height: 24 }, [{ ...display, x: -1000 }, display]),
  ).toEqual({ x: -1000, y: 24 })
})
test("preserves tray positioning when display information is unavailable", () => {
  expect(panelPosition({ x: 400, y: 0, width: 20, height: 24 }, [])).toEqual({ x: 250, y: 24 })
})

test("places macOS tray panel below the menu bar", () => {
  expect(
    panelPosition(
      { x: 728, y: 1048, width: 64, height: 22 },
      [{ x: 0, y: 0, width: 1920, height: 1080 }],
      1080,
    ),
  ).toEqual({ x: 600, y: 32 })
})

test("keeps the full panel on screen near the bottom edge", () => {
  expect(panelPosition({ x: 500, y: 780, width: 20, height: 20 }, [display])).toEqual({
    x: 350,
    y: 800 - panelSize.height,
  })
})

test("sizes the popover to its contents and clamps each height on the current display", () => {
  expect(clampPanelHeight(271.4)).toBe(272)
  expect(clampPanelHeight(0)).toBe(120)
  expect(clampPanelHeight(5000)).toBe(380)
  expect(clampPanelHeight(Number.NaN)).toBe(panelSize.height)
  expect(
    panelPosition({ x: 500, y: 780, width: 20, height: 20 }, [display], undefined, 272),
  ).toEqual({
    x: 350,
    y: 528,
  })
})
