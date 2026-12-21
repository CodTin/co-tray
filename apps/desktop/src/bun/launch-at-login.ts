import { spawnSync } from "node:child_process"
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

import type { ErrorCode } from "../errors"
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
  programArguments?: string[]
  run?: LaunchctlRunner
}

const NOT_FOUND_MESSAGES = /could not find service|service not found|no such process/i

export class LaunchAtLoginError extends Error {
  constructor(
    readonly code: Extract<ErrorCode, "launchAtLoginFailed" | "launchAtLoginUnsupported">,
    message: string,
  ) {
    super(message)
  }
}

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

export function packagedLauncherPath(executablePath: string) {
  return executablePath.endsWith("/Contents/MacOS/bun")
    ? join(dirname(executablePath), "launcher")
    : executablePath
}

function launchAgentPlist(label: string, programArguments: string[]) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${escapeXml(label)}</string>
  <key>ProgramArguments</key>
  <array>
${programArguments.map((argument) => `    <string>${escapeXml(argument)}</string>`).join("\n")}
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

function diagnostic(result: LaunchctlResult) {
  return result.stderr?.trim() || result.stdout?.trim() || `exit code ${result.exitCode}`
}

function notFound(result: LaunchctlResult) {
  return NOT_FOUND_MESSAGES.test(`${result.stderr ?? ""}\n${result.stdout ?? ""}`)
}

function commandError(action: string, result: LaunchctlResult) {
  return new LaunchAtLoginError(
    "launchAtLoginFailed",
    `Unable to ${action} launch at login: ${diagnostic(result)}`,
  )
}

export function createLaunchAtLogin(options: LaunchAtLoginOptions = {}) {
  const platform = options.platform ?? process.platform
  const supported = platform === "darwin"
  const uid = options.uid ?? process.getuid?.() ?? 0
  const label = options.label ?? "dev.cotray.app"
  const plistPath =
    options.plistPath ?? join(homedir(), "Library", "LaunchAgents", `${label}.plist`)
  const executablePath = packagedLauncherPath(options.executablePath ?? process.execPath)
  const programArguments = options.programArguments ?? [executablePath]
  const run = options.run ?? runLaunchctl
  const domain = `gui/${uid}`
  const service = `${domain}/${label}`

  function getState(): LaunchAtLoginState {
    if (!supported)
      return { enabled: false, supported: false, errorCode: "launchAtLoginUnsupported" }
    const result = run(["print", service])
    if (result.exitCode === 0) return { enabled: true, supported: true }
    if (!diagnostic(result) || notFound(result)) return { enabled: false, supported: true }
    return { enabled: false, supported: true, errorCode: "launchAtLoginFailed" }
  }

  function removePlist() {
    try {
      unlinkSync(plistPath)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }

  function setEnabled(enabled: boolean): LaunchAtLoginState {
    if (!supported)
      throw new LaunchAtLoginError(
        "launchAtLoginUnsupported",
        "Launch at login is only supported on macOS",
      )
    const current = getState()
    if (current.errorCode)
      throw new LaunchAtLoginError(current.errorCode as "launchAtLoginFailed", "launchctl failed")

    if (enabled) {
      if (current.enabled) return current
      mkdirSync(dirname(plistPath), { recursive: true })
      writeFileSync(plistPath, launchAgentPlist(label, programArguments), "utf8")
      const result = run(["bootstrap", domain, plistPath])
      if (result.exitCode !== 0) {
        removePlist()
        throw commandError("enable", result)
      }
      const next = getState()
      if (!next.enabled || next.errorCode) {
        const cleanup = run(["bootout", service])
        removePlist()
        if (cleanup.exitCode !== 0 && !notFound(cleanup)) throw commandError("clean up", cleanup)
        throw new LaunchAtLoginError(
          "launchAtLoginFailed",
          next.errorCode
            ? "Unable to enable launch at login: launch agent status could not be verified"
            : "Unable to enable launch at login: launch agent was not loaded",
        )
      }
      return next
    }

    if (!current.enabled) {
      removePlist()
      return { enabled: false, supported: true }
    }
    const result = run(["bootout", service])
    if (result.exitCode !== 0 && !notFound(result)) throw commandError("disable", result)
    const next = getState()
    if (next.errorCode)
      throw new LaunchAtLoginError("launchAtLoginFailed", "launchctl status failed")
    if (next.enabled)
      throw new LaunchAtLoginError(
        "launchAtLoginFailed",
        "Unable to disable launch at login: launch agent is still loaded",
      )
    removePlist()
    return { enabled: false, supported: true }
  }

  return { getState, setEnabled }
}
