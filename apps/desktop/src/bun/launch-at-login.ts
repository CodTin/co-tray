import { spawnSync } from "node:child_process"
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

import type { LaunchAtLoginState } from "../rpc"

type LaunchctlResult = {
  exitCode: number
  stdout?: string
  stderr?: string
}

type LaunchctlRunner = (args: string[]) => LaunchctlResult

type LaunchAtLoginOptions = {
  platform?: NodeJS.Platform
  uid?: number
  label?: string
  plistPath?: string
  executablePath?: string
  run?: LaunchctlRunner
}

const NOT_FOUND_MESSAGES = /could not find service|service not found|no such process/i

function runLaunchctl(args: string[]): LaunchctlResult {
  const result = spawnSync("/bin/launchctl", args, { encoding: "utf8" })
  return {
    exitCode: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? result.error?.message ?? "",
  }
}

function escapeXml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
}

function launchAgentPlist(label: string, executablePath: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${escapeXml(label)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(executablePath)}</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>LimitLoadToSessionType</key>
  <string>Aqua</string>
</dict>
</plist>
`
}

function commandError(action: string, result: LaunchctlResult) {
  const detail = result.stderr?.trim() || result.stdout?.trim() || `exit code ${result.exitCode}`
  return new Error(`Unable to ${action} launch at login: ${detail}`)
}

export function createLaunchAtLogin(options: LaunchAtLoginOptions = {}) {
  const platform = options.platform ?? process.platform
  const supported = platform === "darwin"
  const uid = options.uid ?? process.getuid?.() ?? 0
  const label = options.label ?? "dev.cotray.app"
  const plistPath =
    options.plistPath ?? join(homedir(), "Library", "LaunchAgents", `${label}.plist`)
  const executablePath = options.executablePath ?? process.execPath
  const run = options.run ?? runLaunchctl
  const domain = `gui/${uid}`
  const service = `${domain}/${label}`

  function getState(): LaunchAtLoginState {
    if (!supported) return { enabled: false, supported: false }
    const result = run(["print", service])
    if (result.exitCode === 0) return { enabled: true, supported: true }
    const detail = result.stderr?.trim() || result.stdout?.trim()
    if (!detail || NOT_FOUND_MESSAGES.test(detail)) return { enabled: false, supported: true }
    return { enabled: false, supported: true, error: detail }
  }

  function removePlist() {
    try {
      unlinkSync(plistPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }

  function setEnabled(enabled: boolean): LaunchAtLoginState {
    if (!supported) throw new Error("Launch at login is only supported on macOS")
    const current = getState()
    if (current.error) throw new Error(current.error)

    if (enabled) {
      if (current.enabled) return current
      mkdirSync(dirname(plistPath), { recursive: true })
      writeFileSync(plistPath, launchAgentPlist(label, executablePath), "utf8")
      const result = run(["bootstrap", domain, plistPath])
      if (result.exitCode !== 0) {
        removePlist()
        throw commandError("enable", result)
      }
      const next = getState()
      if (!next.enabled) {
        removePlist()
        throw new Error("Unable to enable launch at login: launch agent was not loaded")
      }
      return next
    }

    if (!current.enabled) {
      removePlist()
      return { enabled: false, supported: true }
    }
    const result = run(["bootout", service])
    if (result.exitCode !== 0 && !NOT_FOUND_MESSAGES.test(result.stderr ?? ""))
      throw commandError("disable", result)
    const next = getState()
    if (next.error) throw new Error(next.error)
    if (next.enabled)
      throw new Error("Unable to disable launch at login: launch agent is still loaded")
    removePlist()
    return { enabled: false, supported: true }
  }

  return { getState, setEnabled }
}
