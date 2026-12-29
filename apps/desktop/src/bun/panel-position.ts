type Rectangle = { x: number; y: number; width: number; height: number }

export const panelSize = { width: 320, height: 200 }

export function clampPanelHeight(height: number) {
  return Number.isFinite(height)
    ? Math.min(380, Math.max(120, Math.ceil(height)))
    : panelSize.height
}

export function panelPosition(
  tray: Rectangle,
  displays: Rectangle[],
  primaryHeight?: number,
  height = panelSize.height,
) {
  if (primaryHeight !== undefined) tray = { ...tray, y: primaryHeight - tray.y - tray.height }
  const center = { x: tray.x + tray.width / 2, y: tray.y + tray.height / 2 }
  const distance = (bounds: Rectangle) => {
    const dx = Math.max(bounds.x - center.x, 0, center.x - bounds.x - bounds.width)
    const dy = Math.max(bounds.y - center.y, 0, center.y - bounds.y - bounds.height)
    return dx * dx + dy * dy
  }
  const display = displays
    .filter((bounds) => bounds.width > 0 && bounds.height > 0)
    .reduce<Rectangle | undefined>(
      (nearest, bounds) => (!nearest || distance(bounds) < distance(nearest) ? bounds : nearest),
      undefined,
    )
  const x = Math.round(center.x - panelSize.width / 2)
  const y = Math.round(tray.y + tray.height)
  if (!display) return { x, y }
  return {
    x: Math.max(display.x, Math.min(x, display.x + display.width - panelSize.width)),
    y: Math.max(display.y, Math.min(y, display.y + display.height - height)),
  }
}
