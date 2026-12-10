#!/usr/bin/env bash
# Sunnen end-to-end tests: Playwright drives the real UI in Chromium against the
# live Go backend served by `wails dev` on http://localhost:34115.
#
#   scripts/e2e.sh                 # run all specs
#   E2E_NATIVE=1 scripts/e2e.sh    # additionally require window.go.main.App bindings
#   scripts/e2e.sh tests/polar.spec.ts   # extra args go to `playwright test`
#
# Reuses a dev server already answering on :34115; otherwise starts
# `wails dev -loglevel Warning` and stops it afterwards. Wails runs are serialised
# with other agents/scripts through a shared mkdir lock.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="$HOME/go/bin:/opt/homebrew/bin:$PATH"

URL="${E2E_BASE_URL:-http://localhost:34115}"
SCRATCH="${E2E_SCRATCH:-/tmp/sunnen}"
LOCK="${E2E_LOCK:-$SCRATCH/wails.lock}"
LOG="$ROOT/e2e/artifacts/wails-dev.log"
STARTUP_TIMEOUT="${E2E_STARTUP_TIMEOUT:-300}"
export E2E_BASE_URL="$URL"

mkdir -p "$SCRATCH" "$ROOT/e2e/artifacts"

up() { curl -fs -o /dev/null --max-time 3 "$URL/" 2>/dev/null; }

HAVE_LOCK=0
WAILS_PID=""

cleanup() {
  if [[ -n "$WAILS_PID" ]]; then
    echo "e2e: stopping wails dev (pid $WAILS_PID)"
    # wails dev spawns vite + the app binary; kill the whole process group.
    kill -TERM -- "-$WAILS_PID" 2>/dev/null || kill -TERM "$WAILS_PID" 2>/dev/null
    for _ in $(seq 1 20); do kill -0 "$WAILS_PID" 2>/dev/null || break; sleep 0.5; done
    kill -KILL -- "-$WAILS_PID" 2>/dev/null || true
    # Anything still holding the dev ports (vite child, Sunnen dev binary).
    for port in 34115 5173; do
      pids="$(lsof -ti tcp:"$port" -sTCP:LISTEN 2>/dev/null || true)"
      [[ -n "$pids" ]] && kill $pids 2>/dev/null || true
    done
  fi
  if [[ "$HAVE_LOCK" == 1 ]]; then rmdir "$LOCK" 2>/dev/null || true; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM

acquire_lock() {
  until mkdir "$LOCK" 2>/dev/null; do
    # Stale if older than 20 minutes.
    if [[ -n "$(find "$LOCK" -maxdepth 0 -mmin +20 2>/dev/null)" ]]; then
      echo "e2e: removing stale lock $LOCK"
      rmdir "$LOCK" 2>/dev/null || true
      continue
    fi
    echo "e2e: waiting for wails lock $LOCK ..."
    sleep 10
  done
  HAVE_LOCK=1
}

if up; then
  echo "e2e: reusing dev server at $URL"
else
  acquire_lock
  if up; then
    echo "e2e: dev server came up while waiting; reusing $URL"
  else
    echo "e2e: starting wails dev (log: $LOG)"
    cd "$ROOT"
    # set -m: own process group so cleanup can kill wails + vite + app together.
    set -m
    wails dev -loglevel Warning >"$LOG" 2>&1 &
    WAILS_PID=$!
    set +m
    deadline=$((SECONDS + STARTUP_TIMEOUT))
    until up; do
      if ! kill -0 "$WAILS_PID" 2>/dev/null; then
        echo "e2e: wails dev exited early; last log lines:"; tail -40 "$LOG"; exit 1
      fi
      if (( SECONDS > deadline )); then
        echo "e2e: $URL did not answer within ${STARTUP_TIMEOUT}s"; tail -40 "$LOG"; exit 1
      fi
      sleep 2
    done
    # Give Wails a moment to inject the /wails/ipc bindings runtime.
    sleep 2
    echo "e2e: dev server up at $URL"
  fi
fi

cd "$ROOT/e2e"
[[ -d node_modules/@playwright/test ]] || npm ci
npx playwright test "$@"
STATUS=$?
echo "e2e: playwright exit status $STATUS (report: e2e/artifacts/report, screens: e2e/artifacts/screens)"
exit $STATUS
