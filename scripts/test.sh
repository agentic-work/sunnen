#!/usr/bin/env bash
# Sunnen test runner: Go formatting, vet, unit tests, then frontend typecheck + vitest.
# Every step runs (even after a failure) so the summary is complete; exits non-zero if any step failed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
export PATH="$HOME/go/bin:/opt/homebrew/bin:$PATH"

declare -a NAMES=() RESULTS=()
FAILED=0

step() {
  local name="$1"; shift
  echo
  echo "==> ${name}"
  local rc=0
  ( "$@" ) || rc=$?
  NAMES+=("$name")
  if [[ $rc -eq 0 ]]; then
    RESULTS+=("PASS")
  else
    RESULTS+=("FAIL (exit ${rc})")
    FAILED=1
  fi
}

check_gofmt() {
  # Covers tracked and untracked Go files; skips frontend (node_modules) and .git.
  local out
  out="$(find . \( -path ./frontend -o -path ./.git \) -prune -o -name '*.go' -print0 \
        | xargs -0 gofmt -l 2>&1 || true)"
  if [[ -n "$out" ]]; then
    echo "gofmt needs to be run on:"
    echo "$out"
    return 1
  fi
  echo "gofmt: clean"
}

step "gofmt -l"                 check_gofmt
step "go vet ./..."             go vet ./...
step "go test ./... -count=1"   go test ./... -count=1
step "go test (solar copy)"     bash -c 'cd third_party/solar && go vet ./... && go test ./... -count=1'
step "tsc --noEmit (frontend)"  bash -c 'cd frontend && npx tsc --noEmit'
step "vitest run (frontend)"    bash -c 'cd frontend && npx vitest run'

echo
echo "================ Sunnen test summary ================"
for i in "${!NAMES[@]}"; do
  printf '  %-28s %s\n' "${NAMES[$i]}" "${RESULTS[$i]}"
done
echo "======================================================"
if [[ $FAILED -ne 0 ]]; then
  echo "RESULT: FAIL"
  exit 1
fi
echo "RESULT: PASS"
