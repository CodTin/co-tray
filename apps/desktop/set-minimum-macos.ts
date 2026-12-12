import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

if (process.env.ELECTROBUN_OS === "macos") {
  const dir = process.env.ELECTROBUN_BUILD_DIR!;
  const apps = readdirSync(dir).filter((name) => name.endsWith(".app"));
  if (apps.length !== 1) {
    throw new Error(`Expected one application bundle in ${dir}`);
  }
  const plist = join(dir, apps[0], "Contents", "Info.plist");
  execFileSync("/usr/bin/plutil", ["-replace", "LSMinimumSystemVersion", "-string", "14.0", plist]);
}
