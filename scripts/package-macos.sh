#!/usr/bin/env bash
# Package build/bin/Sunnen.app into dist/Sunnen-<version>-macOS.dmg.
#
# The app is AD-HOC SIGNED ONLY (codesign -s -). It is NOT notarized, so
# Gatekeeper will warn on first launch: right-click > Open, or run
#   xattr -dr com.apple.quarantine /Applications/Sunnen.app
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
export PATH="$HOME/go/bin:/opt/homebrew/bin:$PATH"

NAME="Sunnen"
VERSION="$(grep -m1 '"productVersion"' "$ROOT/wails.json" | sed -E 's/.*"([0-9][^"]*)".*/\1/')"
APP="$ROOT/build/bin/$NAME.app"
DIST="$ROOT/dist"
DMG="$DIST/$NAME-$VERSION-macOS.dmg"
LOCK="${WAILS_LOCK:-/tmp/sunnen/wails.lock}"

acquire_lock() {
  mkdir -p "$(dirname "$LOCK")"
  until mkdir "$LOCK" 2>/dev/null; do
    # Treat a lock older than 20 minutes as stale.
    if [[ -n "$(find "$LOCK" -maxdepth 0 -mmin +20 2>/dev/null)" ]]; then
      echo "!! removing stale wails lock $LOCK"
      rmdir "$LOCK" 2>/dev/null || true
      continue
    fi
    echo "   waiting for wails lock..."
    sleep 10
  done
  trap 'rmdir "$LOCK" 2>/dev/null || true' EXIT
}

# Hold the wails lock for the whole run so we never sign/copy an app that a
# concurrent `wails build` is still writing.
acquire_lock
BIN="$APP/Contents/MacOS/$NAME"
# A bundle without its executable (e.g. left behind by a failed build) is not
# packageable; codesign happily signs such a skeleton, so check explicitly.
if [[ ! -x "$BIN" ]]; then
  echo "==> $BIN missing; running wails build"
  command -v wails >/dev/null || { echo "wails CLI not found"; exit 1; }
  wails build -clean -trimpath -ldflags "-s -w"
fi
[[ -x "$BIN" ]] || { echo "!! app executable not found at $BIN"; exit 1; }
file "$BIN" | grep -q 'Mach-O' || { echo "!! $BIN is not a Mach-O executable"; exit 1; }

echo "==> ad-hoc signing $APP"
codesign --force --deep -s - "$APP"
codesign --verify --deep --strict "$APP"
echo "   signature: ad-hoc (NOT notarized - Gatekeeper will warn on first launch)"

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/sunnen-dmg.XXXXXX")"
trap 'rm -rf "$STAGE"; rmdir "$LOCK" 2>/dev/null || true' EXIT
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"

mkdir -p "$DIST"
rm -f "$DMG"
echo "==> hdiutil create (UDZO)"
hdiutil create -volname "$NAME" -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null
hdiutil verify "$DMG" >/dev/null

echo
echo "DMG:  $DMG"
echo "Size: $(du -h "$DMG" | cut -f1) ($(stat -f%z "$DMG") bytes)"
echo "NOTE: ad-hoc signed, not notarized. Not suitable for public distribution without a Developer ID + notarization."
