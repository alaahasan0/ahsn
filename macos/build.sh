#!/bin/bash
# Builds "Salary Tracker.app" on this Mac and installs it in Applications.
#
#   bash build.sh                 build, install in Applications, open
#   bash build.sh --no-install    build only (result in macos/build/)
#
# Needs Apple's free Command Line Tools (the script offers to install them).
# Nothing is downloaded; the app never connects to the internet.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
APP_NAME="Salary Tracker"
OUT="$HERE/build"
APP="$OUT/$APP_NAME.app"
INSTALL=1
[ "${1:-}" = "--no-install" ] && INSTALL=0

say() { printf "\n\033[1m%s\033[0m\n" "$*"; }

if [ "$(uname)" != "Darwin" ]; then
  echo "This script must be run on a Mac."; exit 1
fi

if ! xcrun --find swiftc >/dev/null 2>&1; then
  say "Apple's free developer tools are needed first."
  echo "A window will open now. Click \"Install\", wait until it says it is done,"
  echo "then run this same command again."
  xcode-select --install 2>/dev/null || true
  exit 1
fi

say "1/4  Compiling the app…"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/web"
ARCH="$(uname -m)"
xcrun swiftc -O -swift-version 5 -target "$ARCH-apple-macos11.0" \
  -framework Cocoa -framework WebKit \
  "$HERE/Sources/main.swift" -o "$APP/Contents/MacOS/SalaryTracker"

say "2/4  Adding the app's screens and calculations…"
cp "$HERE/Info.plist" "$APP/Contents/Info.plist"
for item in index.html css js icons; do
  cp -R "$ROOT/$item" "$APP/Contents/Resources/web/"
done

say "3/4  Making the icon…"
ICONSET="$OUT/AppIcon.iconset"
rm -rf "$ICONSET"; mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  d=$((s * 2))
  sips -z "$s" "$s" "$HERE/Resources/AppIcon.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z "$d" "$d" "$HERE/Resources/AppIcon.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
rm -rf "$ICONSET"

say "4/4  Signing it for this Mac…"
xattr -cr "$APP"
codesign --force --deep --sign - "$APP"

if [ "$INSTALL" = 1 ]; then
  DEST="/Applications"
  [ -w "$DEST" ] || DEST="$HOME/Applications"
  mkdir -p "$DEST"
  # Close a running copy before replacing it. Your data is kept.
  osascript -e "if application \"$APP_NAME\" is running then tell application \"$APP_NAME\" to quit" >/dev/null 2>&1 || true
  sleep 1
  rm -rf "$DEST/$APP_NAME.app"
  cp -R "$APP" "$DEST/"
  say "Done! \"$APP_NAME\" is now in $DEST and is opening."
  open "$DEST/$APP_NAME.app"
else
  say "Built: $APP"
fi
