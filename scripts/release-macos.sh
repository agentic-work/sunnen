#!/bin/bash
# Build Sunnen as a universal app, sign it with a Developer ID, notarise
# and staple it, then wrap it in a signed, notarised, stapled DMG.
#
#   scripts/release-macos.sh            build, sign, notarise, staple, make DMG
#   scripts/release-macos.sh install    also copy the stapled app to /Applications
#   scripts/release-macos.sh unsigned   build the DMG ad-hoc signed (no credentials)
#
# Credentials come from an env file outside the repository (default
# ~/.sunnen-signing/macos.env, or the path in SUNNEN_SIGNING_ENV).
# docs/RELEASE-SIGNING.md lists what it sets. Only the build keychain is
# unlocked, so this works over ssh.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/go/bin:/opt/homebrew/bin:$PATH"
MODE="${1:-}"

command -v wails >/dev/null || { echo "wails CLI not found (go install github.com/wailsapp/wails/v2/cmd/wails@v2.16.0)"; exit 1; }
step() { printf '\n==> %s\n' "$*"; }

if [ "$MODE" != unsigned ]; then
  # Shell variables only, not exported: the build below must not see them.
  . scripts/macos-signing-lib.sh
  load_signing_env
  KEYCHAIN="$APPLE_KEYCHAIN"
  if [ -n "${APPLE_API_KEY:-}" ]; then
    : "${APPLE_API_KEY_ID:?}" "${APPLE_API_ISSUER:?}"
    NOTARY=(--key "$APPLE_API_KEY" --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER")
  else
    : "${APPLE_KEYCHAIN_PROFILE:?set APPLE_API_KEY or APPLE_KEYCHAIN_PROFILE}"
    NOTARY=(--keychain-profile "$APPLE_KEYCHAIN_PROFILE" --keychain "$KEYCHAIN")
  fi
fi

mkdir -p build/release
step "Build"
# Shown in Settings > About, so two builds of one version can be told apart.
BUILD="${SUNNEN_BUILD:-$(date -u +%Y%m%d)}"
[[ "$BUILD" =~ ^[A-Za-z0-9.]{1,24}$ ]] || { echo "SUNNEN_BUILD may hold letters, digits and dots only"; exit 1; }
wails build -clean -platform darwin/universal -trimpath -ldflags "-s -w -X main.buildStamp=$BUILD"
APP=build/bin/Sunnen.app
BIN="$APP/Contents/MacOS/Sunnen"
VERSION=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")
archs=$(lipo -archs "$BIN")
[[ "$archs" == *arm64* && "$archs" == *x86_64* ]] || { echo "$BIN is not universal: $archs"; exit 1; }

step "Strip extended attributes"
xattr -cr "$APP"

make_dmg() {
  rm -rf build/dmg "$1"
  mkdir -p build/dmg
  ditto "$APP" build/dmg/Sunnen.app
  ln -s /Applications build/dmg/Applications
  hdiutil create -volname "Sunnen" -srcfolder build/dmg -ov -format UDZO "$1" >/dev/null
  rm -rf build/dmg
  hdiutil verify "$1" >/dev/null
}

if [ "$MODE" = unsigned ]; then
  DMG="build/release/Sunnen-$VERSION-macos-universal-NOT-NOTARIZED.dmg"
  step "Ad-hoc sign (NOT notarised: Gatekeeper will refuse it on other Macs)"
  codesign --force --deep --sign - "$APP"
  codesign --verify --deep --strict "$APP"
  make_dmg "$DMG"
  echo
  echo "done: $APP and $DMG"
  exit 0
fi
DMG="build/release/Sunnen-$VERSION-macos-universal.dmg"

step "Unlock signing keychain"
unlock_keychain "$KEYCHAIN"

sign() {
  codesign --force --sign "$APPLE_SIGNING_IDENTITY" --keychain "$KEYCHAIN" \
    --options runtime --timestamp --entitlements build/darwin/entitlements.plist "$@"
}

step "Sign (inside out, hardened runtime, secure timestamp)"
sign "$BIN"
sign "$APP"

step "Verify signature"
codesign --verify --deep --strict --verbose=2 "$APP"
check_developer_id "$APP"

notarize() {
  xcrun notarytool submit "$1" "${NOTARY[@]}" --wait | tee build/release/notary.log
  grep -q "status: Accepted" build/release/notary.log || {
    id=$(awk '/^ *id:/{print $2; exit}' build/release/notary.log)
    [ -n "$id" ] && xcrun notarytool log "$id" "${NOTARY[@]}" || true
    echo "notarisation was not accepted"; exit 1
  }
}

step "Notarise the app"
rm -f build/Sunnen-notarize.zip
ditto -c -k --keepParent "$APP" build/Sunnen-notarize.zip
notarize build/Sunnen-notarize.zip
rm -f build/Sunnen-notarize.zip

step "Staple the app"
xcrun stapler staple "$APP"
xcrun stapler validate "$APP"
spctl --assess --type execute --verbose=2 "$APP" 2>&1 | grep -v "^origin="

step "Build, sign, notarise and staple the DMG"
make_dmg "$DMG"
codesign --force --sign "$APPLE_SIGNING_IDENTITY" --keychain "$KEYCHAIN" --timestamp "$DMG"
notarize "$DMG"
xcrun stapler staple "$DMG"
spctl --assess --type open --context context:primary-signature --verbose=2 "$DMG" 2>&1 | grep -v "^origin="

if [ "$MODE" = install ]; then
  step "Install"
  rm -rf /Applications/Sunnen.app
  ditto "$APP" /Applications/Sunnen.app
  echo "installed /Applications/Sunnen.app"
fi
echo
echo "done: $APP and $DMG"
