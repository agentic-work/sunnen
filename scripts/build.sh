#!/usr/bin/env bash
# Sunnen production build (macOS). Tries a universal (arm64+amd64) binary first,
# falls back to the native architecture if the universal build fails.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
export PATH="$HOME/go/bin:/opt/homebrew/bin:$PATH"

command -v wails >/dev/null || { echo "wails CLI not found (go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.1)"; exit 1; }

LDFLAGS="-s -w"
echo "==> wails build -clean -platform darwin/universal -trimpath -ldflags \"$LDFLAGS\""
if wails build -clean -platform darwin/universal -trimpath -ldflags "$LDFLAGS"; then
  echo "==> universal build OK"
else
  NATIVE="darwin/$(go env GOARCH)"
  echo "!! universal build failed; falling back to $NATIVE"
  wails build -clean -platform "$NATIVE" -trimpath -ldflags "$LDFLAGS"
fi

APP="$ROOT/build/bin/Sunnen.app"
if [[ ! -d "$APP" ]]; then
  echo "!! expected app bundle not found at $APP"
  ls -la "$ROOT/build/bin" 2>/dev/null || true
  exit 1
fi
echo
echo "App:  $APP"
echo "Size: $(du -sh "$APP" | cut -f1)"
echo "Arch: $(lipo -archs "$APP/Contents/MacOS/Sunnen" 2>/dev/null || echo unknown)"
