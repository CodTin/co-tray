#!/bin/bash
set -eu
export PROTOTYPE_MODE="${1:-manual}"
case "$PROTOTYPE_MODE" in
  manual|smoke) ;;
  *) printf 'Usage: %s [manual|smoke]\n' "$0" >&2; exit 2 ;;
esac
cd "$(dirname "$0")/.."
mkdir -p build
stage=$(mktemp -d "$PWD/build/prototype.XXXXXX")
trap 'rm -rf "$stage"' EXIT
cp hutch.config.ts package.json set-minimum-macos.ts prototype/{tray.ts,electrobun.config.ts} "$stage/"
ln -s "$PWD/node_modules" "$stage/node_modules"
swiftc -target arm64-apple-macos14 prototype/Power.swift -o "$stage/power"
"$stage/power" --icon "$stage/tray.png"
cd "$stage"
node_modules/.bin/electrobun build
cd build/dev-macos-arm64/*.app/Contents/MacOS
for binary in "$stage/power" launcher bun lib*.dylib; do
  printf '%s ' "$binary"
  otool -l "$binary" | grep minos
done
export PROTOTYPE_POWER="$stage/power"
plutil -extract LSMinimumSystemVersion raw ../Info.plist
./launcher
