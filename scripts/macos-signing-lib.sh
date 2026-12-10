#!/bin/bash
# Shared by release-macos.sh and notarize-release.sh. Source it; do not run it.

# load_signing_env reads the credentials file into shell variables WITHOUT
# exporting them: the build runs npm scripts and other tools as child
# processes, and none of them has any business seeing the signing secrets.
load_signing_env() {
  ENV_FILE="${SUNNEN_SIGNING_ENV:-$HOME/.sunnen-signing/macos.env}"
  [ -f "$ENV_FILE" ] || { echo "missing $ENV_FILE (see docs/RELEASE-SIGNING.md)"; exit 1; }
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  : "${APPLE_SIGNING_IDENTITY:?}" "${APPLE_KEYCHAIN:?}" "${APPLE_KEYCHAIN_PASSWORD:?}"
  # In case the file itself says "export".
  export -n APPLE_SIGNING_IDENTITY APPLE_KEYCHAIN APPLE_KEYCHAIN_PASSWORD \
    APPLE_API_KEY APPLE_API_KEY_ID APPLE_API_ISSUER APPLE_KEYCHAIN_PROFILE 2>/dev/null || true
}

# unlock_keychain KEYCHAIN unlocks the signing keychain. The password goes to
# `security -i` on its standard input (printf is a shell builtin), so it is
# never an argument that `ps` or another process on the machine can read.
unlock_keychain() {
  local kc="$1"
  case "$APPLE_KEYCHAIN_PASSWORD$kc" in
    *'"'* | *'\'* | *$'\n'*)
      echo 'the keychain password and path must not contain a double quote, a backslash or a line break'; exit 1 ;;
  esac
  printf 'unlock-keychain -p "%s" "%s"\n' "$APPLE_KEYCHAIN_PASSWORD" "$kc" | security -i >/dev/null
  # `security -i` does not report a failed command in its exit status: ask.
  security show-keychain-info "$kc" >/dev/null 2>&1 || { echo "could not unlock $kc"; exit 1; }
}

# check_developer_id APP fails unless APP is signed with a Developer ID
# Application certificate (the expected one, when APPLE_SIGNING_IDENTITY is
# the full certificate name) AND has the hardened runtime on. Two separate
# checks: one grep for "either" would pass with just one of them.
check_developer_id() {
  local details
  details=$(codesign -dvv "$1" 2>&1)
  grep -E "^Authority=|Timestamp|flags=" <<<"$details" || true
  grep -q "^Authority=Developer ID Application: " <<<"$details" || { echo "$1 is not signed with a Developer ID"; exit 1; }
  case "$APPLE_SIGNING_IDENTITY" in
    "Developer ID Application: "*)
      grep -qxF "Authority=$APPLE_SIGNING_IDENTITY" <<<"$details" || { echo "$1 is not signed by the expected identity"; exit 1; } ;;
    *) echo "note: APPLE_SIGNING_IDENTITY is not a full certificate name, so the signer's name was not compared" ;;
  esac
  grep -q "flags=.*runtime" <<<"$details" || { echo "$1: hardened runtime is off"; exit 1; }
}
