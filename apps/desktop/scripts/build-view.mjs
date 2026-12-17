import { execFileSync } from "node:child_process"

execFileSync("vp", ["build"], { stdio: "inherit", shell: process.platform === "win32" })
