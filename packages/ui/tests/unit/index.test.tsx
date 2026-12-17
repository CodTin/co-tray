import { render, screen } from "@testing-library/react"
import { test, expect } from "vite-plus/test"

import { App } from "../../src/index"

test("桌面端显示来自主进程的平台", () => {
  render(<App title="CoTray" platform="桌面端 · darwin" />)
  expect(screen.getByRole("heading").textContent).toBe("CoTray")
  expect(screen.getByText("桌面端 · darwin")).toBeTruthy()
})
