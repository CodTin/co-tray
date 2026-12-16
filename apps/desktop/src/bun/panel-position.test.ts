import { expect, test } from 'vite-plus/test'
import { panelPosition } from './panel-position'

const display = { x: 0, y: 0, width: 1000, height: 800 }
test('clamps the panel to the display nearest the tray', () => {
  expect(panelPosition({ x: 980, y: 0, width: 20, height: 24 }, [display])).toEqual({
    x: 680,
    y: 24,
  })
  expect(
    panelPosition({ x: -995, y: 0, width: 20, height: 24 }, [{ ...display, x: -1000 }, display]),
  ).toEqual({ x: -1000, y: 24 })
})
test('preserves tray positioning when display information is unavailable', () => {
  expect(panelPosition({ x: 400, y: 0, width: 20, height: 24 }, [])).toEqual({ x: 250, y: 24 })
})
