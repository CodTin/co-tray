import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterEach, expect, test, vi } from "vite-plus/test"

import { createLaunchAtLogin, packagedLauncherPath } from "../../../src/bun/launch-at-login"

type Result = { exitCode: number; stdout?: string; stderr?: string }

let directory: string | undefined

afterEach(() => {
  vi.restoreAllMocks()
  if (directory) rmSync(directory, { recursive: true, force: true })
  directory = undefined
})

function setup(initiallyEnabled = false) {
  directory = mkdtempSync(join(tmpdir(), "co-tray-launch-at-login-"))
  const plistPath = join(directory, "dev.cotray.app.plist")
  let enabled = initiallyEnabled
  const calls: string[][] = []
  const run = vi.fn((args: string[]): Result => {
    calls.push(args)
    if (args[0] === "print")
      return enabled
        ? { exitCode: 0, stdout: "service\n" }
        : { exitCode: 113, stderr: "Could not find service" }
    if (args[0] === "bootstrap") {
      enabled = true
      return { exitCode: 0 }
    }
    if (args[0] === "bootout") {
      enabled = false
      return { exitCode: 0 }
    }
    return { exitCode: 1, stderr: "unexpected launchctl command" }
  })
  return { plistPath, calls, run, setEnabled: (value: boolean) => (enabled = value) }
}

test("launch at login reports the actual disabled system state by default", () => {
  const fixture = setup()
  const launchAtLogin = createLaunchAtLogin({
    platform: "darwin",
    uid: 501,
    label: "dev.cotray.app",
    plistPath: fixture.plistPath,
    executablePath: "/Applications/CoTray.app/Contents/MacOS/CoTray",
    run: fixture.run,
  })

  expect(launchAtLogin.getState()).toEqual({ enabled: false, supported: true })
  expect(fixture.calls).toEqual([["print", "gui/501/dev.cotray.app"]])
})

test("enabling launch at login installs and loads a silent menu-bar agent", () => {
  const fixture = setup()
  const launchAtLogin = createLaunchAtLogin({
    platform: "darwin",
    uid: 501,
    label: "dev.cotray.app",
    plistPath: fixture.plistPath,
    executablePath: "/Applications/CoTray.app/Contents/MacOS/CoTray",
    run: fixture.run,
  })

  expect(launchAtLogin.setEnabled(true)).toEqual({ enabled: true, supported: true })
  const plist = readFileSync(fixture.plistPath, "utf8")
  expect(plist).toContain("<key>RunAtLoad</key>")
  expect(plist).toContain("<string>/Applications/CoTray.app/Contents/MacOS/CoTray</string>")
  expect(plist).not.toContain("dashboard")
  expect(fixture.calls).toEqual([
    ["print", "gui/501/dev.cotray.app"],
    ["bootstrap", "gui/501", fixture.plistPath],
    ["print", "gui/501/dev.cotray.app"],
  ])
})

test("launch agent resolves the packaged launcher beside the Bun runtime", () => {
  expect(packagedLauncherPath("/Applications/CoTray.app/Contents/MacOS/bun")).toBe(
    "/Applications/CoTray.app/Contents/MacOS/launcher",
  )
})

test("enable verification boots out a service that did load but cannot be verified", () => {
  const fixture = setup()
  let prints = 0
  fixture.run.mockImplementation((args: string[]) => {
    if (args[0] === "print")
      return ++prints === 1
        ? { exitCode: 113, stderr: "Could not find service" }
        : { exitCode: 1, stdout: "service status unavailable" }
    if (args[0] === "bootstrap") return { exitCode: 0 }
    if (args[0] === "bootout") return { exitCode: 0, stdout: "booted out" }
    return { exitCode: 1, stdout: "unexpected launchctl command" }
  })
  const launchAtLogin = createLaunchAtLogin({
    platform: "darwin",
    uid: 501,
    label: "dev.cotray.app",
    plistPath: fixture.plistPath,
    executablePath: "/Applications/CoTray.app/Contents/MacOS/launcher",
    run: fixture.run,
  })

  expect(() => launchAtLogin.setEnabled(true)).toThrow("launch agent status")
  expect(fixture.run.mock.calls.map(([args]) => args)).toEqual([
    ["print", "gui/501/dev.cotray.app"],
    ["bootstrap", "gui/501", fixture.plistPath],
    ["print", "gui/501/dev.cotray.app"],
    ["bootout", "gui/501/dev.cotray.app"],
  ])
  expect(existsSync(fixture.plistPath)).toBe(false)
})

test("system refusal leaves launch at login disabled and removes the staged agent", () => {
  const fixture = setup()
  fixture.run.mockImplementation((args: string[]) => {
    if (args[0] === "print") return { exitCode: 113, stderr: "Could not find service" }
    return { exitCode: 1, stderr: "Operation not permitted" }
  })
  const launchAtLogin = createLaunchAtLogin({
    platform: "darwin",
    uid: 501,
    label: "dev.cotray.app",
    plistPath: fixture.plistPath,
    executablePath: "/Applications/CoTray.app/Contents/MacOS/CoTray",
    run: fixture.run,
  })

  expect(() => launchAtLogin.setEnabled(true)).toThrow("Operation not permitted")
  expect(launchAtLogin.getState()).toEqual({ enabled: false, supported: true })
  expect(existsSync(fixture.plistPath)).toBe(false)
})

test("disabling launch at login unloads the service and removes its agent", () => {
  const fixture = setup(true)
  writeFileSync(fixture.plistPath, "existing plist")
  const launchAtLogin = createLaunchAtLogin({
    platform: "darwin",
    uid: 501,
    label: "dev.cotray.app",
    plistPath: fixture.plistPath,
    executablePath: "/Applications/CoTray.app/Contents/MacOS/CoTray",
    run: fixture.run,
  })

  expect(launchAtLogin.setEnabled(false)).toEqual({ enabled: false, supported: true })
  expect(existsSync(fixture.plistPath)).toBe(false)
  expect(fixture.calls).toEqual([
    ["print", "gui/501/dev.cotray.app"],
    ["bootout", "gui/501/dev.cotray.app"],
    ["print", "gui/501/dev.cotray.app"],
  ])
})

test("system refusal while disabling keeps the actual enabled state", () => {
  const fixture = setup(true)
  writeFileSync(fixture.plistPath, "existing plist")
  fixture.run.mockImplementation((args: string[]) => {
    if (args[0] === "print") return { exitCode: 0, stdout: "service\n" }
    return { exitCode: 1, stderr: "Operation not permitted" }
  })
  const launchAtLogin = createLaunchAtLogin({
    platform: "darwin",
    uid: 501,
    label: "dev.cotray.app",
    plistPath: fixture.plistPath,
    executablePath: "/Applications/CoTray.app/Contents/MacOS/CoTray",
    run: fixture.run,
  })

  expect(() => launchAtLogin.setEnabled(false)).toThrow("Operation not permitted")
  expect(launchAtLogin.getState()).toEqual({ enabled: true, supported: true })
  expect(existsSync(fixture.plistPath)).toBe(true)
})

test("non-macOS systems report unsupported and refuse enabling", () => {
  const fixture = setup()
  const launchAtLogin = createLaunchAtLogin({
    platform: "linux",
    plistPath: fixture.plistPath,
    executablePath: "/usr/bin/co-tray",
    run: fixture.run,
  })

  expect(launchAtLogin.getState()).toEqual({
    enabled: false,
    supported: false,
    errorCode: "launchAtLoginUnsupported",
  })
  expect(() => launchAtLogin.setEnabled(true)).toThrow("macOS")
  expect(fixture.calls).toEqual([])
})
