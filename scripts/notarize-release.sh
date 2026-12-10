#!/bin/bash
# Notarise and staple the macOS DMG that CI attached to a GitHub release, then
# put it back on the release under its final name. CI has already Developer ID
# signed the app.
#   scripts/notarize-release.sh v1.1.0
# Uses the same credentials file as release-macos.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/macos-signing-lib.sh
TAG="${1:?usage: notarize-release.sh TAG}"
load_signing_env
KC="$APPLE_KEYCHAIN"
if [ -n "${APPLE_API_KEY:-}" ]; then
  NOTARY=(--key "$APPLE_API_KEY" --key-id "${APPLE_API_KEY_ID:?}" --issuer "${APPLE_API_ISSUER:?}")
else
  NOTARY=(--keychain-profile "${APPLE_KEYCHAIN_PROFILE:?set APPLE_API_KEY or APPLE_KEYCHAIN_PROFILE}" --keychain "$KC")
fi
unlock_keychain "$KC"
step() { printf '\n==> %s\n' "$*"; }
notarize() {
  xcrun notarytool submit "$1" "${NOTARY[@]}" --wait | tee build/release/notary.log
  grep -q "status: Accepted" build/release/notary.log || { echo "notarisation was not accepted"; exit 1; }
}

mkdir -p build/release
W=build/notarize-$TAG
rm -rf "$W"; mkdir -p "$W/dmg" "$W/out"
step "Download the CI-built DMG"
gh release download "$TAG" -p '*macos*.dmg' -D "$W"
shopt -s nullglob
dmgs=("$W"/*.dmg)
shopt -u nullglob
[ "${#dmgs[@]}" -eq 1 ] || { echo "expected exactly one macOS DMG on release $TAG, found ${#dmgs[@]}: ${dmgs[*]:-none}"; exit 1; }
DMG="${dmgs[0]}"
MNT=$(hdiutil attach -nobrowse -readonly "$DMG" | tail -1 | awk -F'\t' '{print $NF}')
ditto "$MNT/Sunnen.app" "$W/dmg/Sunnen.app"
hdiutil detach -quiet "$MNT"
APP="$W/dmg/Sunnen.app"

# Notarising puts our name behind the file: be sure it is ours first.
step "Check the CI signature"
codesign --verify --deep --strict "$APP"
check_developer_id "$APP"
archs=$(lipo -archs "$APP/Contents/MacOS/Sunnen")
[[ "$archs" == *arm64* && "$archs" == *x86_64* ]] || { echo "the app is not universal: $archs"; exit 1; }

step "Notarise and staple the app"
ditto -c -k --keepParent "$APP" "$W/app.zip"
notarize "$W/app.zip"
xcrun stapler staple "$APP"

step "Rebuild, sign, notarise and staple the DMG"
ln -s /Applications "$W/dmg/Applications"
# The result IS notarised, so it must not keep the name that says it is not.
OLD_NAME=$(basename "$DMG")
NEW_NAME="${OLD_NAME/-NOT-NOTARIZED/}"
OUT="$W/out/$NEW_NAME"
hdiutil create -volname "Sunnen" -srcfolder "$W/dmg" -ov -format UDZO "$OUT" >/dev/null
codesign --force --sign "$APPLE_SIGNING_IDENTITY" --keychain "$KC" --timestamp "$OUT"
notarize "$OUT"
xcrun stapler staple "$OUT"
spctl --assess --type open --context context:primary-signature -vv "$OUT" 2>&1 | tee "$W/spctl-dmg.log"
spctl --assess --type execute -vv "$APP" 2>&1 | tee "$W/spctl-app.log"
grep -q "source=Notarized Developer ID" "$W/spctl-dmg.log" || { echo "the disk image is not accepted as notarised"; exit 1; }
grep -q "source=Notarized Developer ID" "$W/spctl-app.log" || { echo "the app is not accepted as notarised"; exit 1; }

step "Replace the DMG on the release"
gh release upload "$TAG" "$OUT" --clobber
if [ "$NEW_NAME" != "$OLD_NAME" ]; then
  gh release delete-asset "$TAG" "$OLD_NAME" --yes
  echo "removed $OLD_NAME from the release."
  echo "The release notes may still carry the NOT notarised warning: edit them (gh release edit $TAG --notes-file ...)."
fi
echo "done: $OUT"
