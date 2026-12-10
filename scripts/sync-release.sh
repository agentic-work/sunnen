#!/usr/bin/env bash
# Copy a GitHub release's installers to an archive folder (a NAS share, say).
#
#   SUNNEN_INSTALLERS_DIR=/Volumes/share/Software/Sunnen scripts/sync-release.sh v1.2.1
#   scripts/sync-release.sh             # the newest release, draft or not
#
# CI cannot reach a private share, so this runs on a machine that has it mounted.
set -euo pipefail
DEST_ROOT="${SUNNEN_INSTALLERS_DIR:?set SUNNEN_INSTALLERS_DIR to the archive folder}"
TAG="${1:-$(gh release list -L 1 --json tagName --jq '.[0].tagName')}"
[ -d "$(dirname "$DEST_ROOT")" ] || { echo "$(dirname "$DEST_ROOT") is not mounted"; exit 1; }
dest="$DEST_ROOT/$TAG"
mkdir -p "$dest"
gh release download "$TAG" --pattern '*.dmg' --pattern '*.exe' --dir "$dest" --clobber
( cd "$dest" && shasum -a 256 *.dmg *.exe > SHA256SUMS )
ls -l "$dest"
